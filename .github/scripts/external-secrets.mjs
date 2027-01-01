// https://external-secrets.io/v3.0.0/guides/migration-3.0/
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { isRelease } from "./versions.mjs";

const kinds = [
  "externalsecrets",
  "clusterexternalsecrets",
  "secretstores",
  "clustersecretstores",
];

function major(version) {
  if (!isRelease(`v${version}`))
    throw new Error("Cannot determine the External Secrets chart version.");
  return Number(version.split(".")[0]);
}

/** Only an existing installation crossing into v3 needs the live migration checks. */
export async function checkUpgrade(plan, token, request = fetch) {
  const change = plan.resource_changes?.find(
    (resource) => resource.address === "helm_release.external_secrets",
  )?.change;
  if (!change?.before || !change.after) return;
  if (major(change.before.version) >= 3 || major(change.after.version) < 3)
    return;

  // Send the plan identity only to the existing GKE endpoint, never a proposed output.
  const endpoint = plan.output_changes?.api_endpoint?.before;
  if (!token || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.gke\.goog$/.test(endpoint))
    throw new Error("Missing plan credentials or invalid GKE endpoint.");

  async function get(path) {
    const response = await request(`https://${endpoint}/apis/${path}`, {
      headers: { Authorization: `Bearer ${token}` },
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok)
      throw new Error(`Cannot check ${path} (HTTP ${response.status}).`);
    // A JSON parse error can quote the response in the public CI log.
    try {
      return await response.json();
    } catch {
      throw new Error(`Invalid response from ${path}.`);
    }
  }

  for (const kind of kinds) {
    const name = `${kind}.external-secrets.io`;
    const { spec, status } = await get(
      `apiextensions.k8s.io/v1/customresourcedefinitions/${name}`,
    );
    const v1 = spec.versions.find((version) => version.name === "v1");
    if (
      !v1?.served ||
      !v1.storage ||
      spec.versions.some((v) => v.name !== "v1" && (v.served || v.storage)) ||
      status?.storedVersions?.length !== 1 ||
      status.storedVersions[0] !== "v1"
    )
      throw new Error(
        `${name}: migrate serving and storage to v1 before upgrading External Secrets.`,
      );
  }

  // A binding cannot tell us whether its subjects write stores or generators.
  // Flag potential losses for review without logging the principals.
  const affected = new Set(["admin", "edit", "external-secrets-edit"]);
  for (const resource of ["rolebindings", "clusterrolebindings"]) {
    const list = await get(`rbac.authorization.k8s.io/v1/${resource}`);
    if (!Array.isArray(list.items) || list.metadata?.continue)
      throw new Error(`Incomplete list of ${resource}.`);
    for (const { roleRef, subjects } of list.items) {
      if (
        roleRef.kind === "ClusterRole" &&
        affected.has(roleRef.name) &&
        subjects?.length
      )
        throw new Error(
          `Review ${resource} for ${roleRef.name}: External Secrets v3 removes write access to stores and generators.`,
        );
    }
  }
  console.log(
    "External Secrets v3: all four CRDs use v1 and no affected bindings were found.",
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await checkUpgrade(
      JSON.parse(readFileSync(process.argv[2], "utf8")),
      process.env.ACCESS_TOKEN,
    );
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exitCode = 1;
  }
}

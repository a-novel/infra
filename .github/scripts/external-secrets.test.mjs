import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { checkUpgrade } from "./external-secrets.mjs";

const plan = (from = "2.15.0", to = "3.0.0") => ({
  resource_changes: [
    {
      address: "helm_release.external_secrets",
      change: {
        before: from && { version: from },
        after: to && { version: to },
      },
    },
  ],
  output_changes: {
    api_endpoint: { before: "original.gke.goog", after: "proposed.gke.goog" },
  },
});

const crd = {
  spec: {
    versions: [
      { name: "v1", served: true, storage: true },
      { name: "v1beta1", served: false, storage: false },
    ],
  },
  status: { storedVersions: ["v1"] },
};
const binding = (name, kind = "ClusterRole") => ({
  roleRef: { kind, name },
  subjects: [{ kind: "ServiceAccount", name: "private-name" }],
});
const empty = { items: [] };
const rbac = "rbac.authorization.k8s.io/v1/";
const definitions = "apiextensions.k8s.io/v1/customresourcedefinitions/";

function cluster() {
  return {
    [definitions + "externalsecrets.external-secrets.io"]: structuredClone(crd),
    [definitions + "clusterexternalsecrets.external-secrets.io"]:
      structuredClone(crd),
    [definitions + "secretstores.external-secrets.io"]: structuredClone(crd),
    [definitions + "clustersecretstores.external-secrets.io"]:
      structuredClone(crd),
    [rbac + "rolebindings"]: empty,
    [rbac + "clusterrolebindings"]: empty,
  };
}

function check(resources) {
  return checkUpgrade(plan(), "test", async (url, options) => {
    assert.equal(options.headers.Authorization, "Bearer test");
    assert.equal(options.redirect, "error");
    assert.equal(options.method ?? "GET", "GET");
    const path = url.replace("https://original.gke.goog/apis/", "");
    const data = resources[path];
    assert.ok(data, `Unexpected request for ${url}`);
    delete resources[path];
    return Response.json(data);
  });
}

describe("External Secrets v3 migration", () => {
  it("skips other plans, new installs, removals and same-major updates without credentials", async () => {
    await checkUpgrade({});
    await checkUpgrade(plan(null));
    await checkUpgrade(plan("2.15.0", null));
    await checkUpgrade(plan("2.15.0", "2.16.0"));
    await checkUpgrade(plan("3.0.0", "3.0.1"));
  });

  it("reads just the four definitions and both binding lists from the existing endpoint", async () => {
    const resources = cluster();
    resources[rbac + "rolebindings"] = {
      items: [
        binding("view"),
        binding("admin", "Role"),
        { ...binding("edit"), subjects: [] },
      ],
    };
    await check(resources);
    assert.deepEqual(resources, {});
  });

  it("refuses a served beta, mixed storage, missing status or a v1 that cannot serve and store", async () => {
    for (const change of [
      (data) => (data.spec.versions[1].served = true),
      (data) => (data.spec.versions[0].storage = false),
      (data) => (data.spec.versions[0].served = false),
      (data) => data.status.storedVersions.push("v1beta1"),
      (data) => delete data.status,
    ]) {
      const resources = cluster();
      change(
        resources[definitions + "clustersecretstores.external-secrets.io"],
      );
      await assert.rejects(check(resources), /clustersecretstores.*v1/);
    }
  });

  for (const scope of ["rolebindings", "clusterrolebindings"]) {
    it(`blocks affected ${scope} without printing subjects`, async () => {
      for (const role of ["admin", "edit", "external-secrets-edit"]) {
        const resources = cluster();
        resources[rbac + scope] = { items: [binding(role)] };
        await assert.rejects(check(resources), (error) => {
          assert.ok(error.message.includes(`Review ${scope} for ${role}`));
          assert.doesNotMatch(error.message, /private-name/);
          return true;
        });
      }
    });
  }

  it("never treats failed or incomplete reads as safe", async () => {
    await assert.rejects(
      checkUpgrade(plan(), "test", async () => new Response("private-name")),
      /^Error: Invalid response from .*external-secrets\.io\.$/,
    );
    await assert.rejects(
      checkUpgrade(
        plan(),
        "test",
        async () => new Response(null, { status: 403 }),
      ),
      /HTTP 403/,
    );
    const resources = cluster();
    resources[rbac + "clusterrolebindings"] = {
      items: [],
      metadata: { continue: "more" },
    };
    await assert.rejects(check(resources), /Incomplete/);
  });

  it("fails closed on an unknown target or an untrusted endpoint", async () => {
    await assert.rejects(
      checkUpgrade(plan("2.15.0", "unknown")),
      /chart version/,
    );
    const unsafe = plan();
    unsafe.output_changes.api_endpoint.before = "host.invalid/path.gke.goog";
    await assert.rejects(checkUpgrade(unsafe, "test"), /invalid GKE endpoint/);
  });
});

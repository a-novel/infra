# Contributing to infra

This repository is A-Novel's production. Every Google Cloud resource the services run on is declared
here, from the project and the network to the cluster and each service's workloads on it. The
code on `master` is what runs. A change reaches production only through a pull request, and merging
it deploys it.

This document is about changing production by hand, from your first read to a reviewed pull
request. Workspace setup lives in the [developer guide](https://a-novel-kit.github.io/stack/). Read
the [README](README.md), then [ops basics](docs/ops-basics.md) for the pipeline and the identities,
and the [architecture](docs/architecture.md) for what runs where. The [runbooks](docs/runbooks/README.md)
cover the operations that still need a human. Two deeper pages hold what a plan cannot show:
[Change safety](docs/change-safety.md), for the traps behind a green plan, and
[Grafana coverage](docs/grafana.md), for what a workload brings to Grafana.

## From pull request to production

Every change is a pull request. CI plans bootstrap, foundation and the cluster root on each one,
with a read-only identity. It plans the Grafana and GitHub roots only when the merge would apply
them, and a person's run of those waits in the `plan` environment until a maintainer, an owner or an
admin admits it. A few kinds of change need a maintainer's label. Merging deploys the change:
[`deploy.yaml`](.github/workflows/deploy.yaml) applies the roots, and waits on the cluster's
migrations and health checks. Nobody applies by hand, except bootstrap during a rebuild from
nothing.
[Ops basics](docs/ops-basics.md#from-a-pull-request-to-production) walks through each step, and
disabling `deploy.yaml` [freezes production](docs/runbooks/deployments.md#freeze-production).

## Where code goes

Each root is split by owner and blast radius, as
[ops basics](docs/ops-basics.md#why-the-repository-is-laid-out-this-way) explains.

| Path                                       | Contents                                                                          |
| ------------------------------------------ | --------------------------------------------------------------------------------- |
| `bootstrap/`                               | Management project: state bucket, backup buckets, CI identities, secrets.         |
| `environments/production/foundation`       | The workload project, its network, the cluster, the platforms' edges, budget.     |
| `environments/production/cluster`          | Every service's workloads and database, the add-ons and the policies.             |
| `environments/production/cluster/releases` | One file per service: its release pins and secret versions.                       |
| `environments/production/grafana`          | Grafana's alerts and dashboards, applied only when they change.                   |
| `environments/production/github`           | Both organizations' repositories, rulesets, teams and environments.               |
| `environments/recovery-cluster`            | A recovery drill's throwaway cluster, which reads the restored services' backups. |
| `environments/recovery-database`           | A recovery drill's databases, restored from production's backups and checked.     |
| `modules/cluster-job`                      | One Job or CronJob on the cluster, whose restricted pods never retry.             |
| `modules/cluster-workload`                 | One gRPC or HTTP server on the cluster: its identity, pods, Service and scaling.  |
| `modules/database-operator`                | cert-manager, CloudNativePG and its Barman Cloud plugin, for the cluster.         |
| `modules/github-organization`              | One organization's repositories and their config, for the GitHub root.            |
| `modules/smoke-check`                      | The health check every service shares, which the cluster runs.                    |
| `.github/actions/`, `.github/workflows`    | The pipeline that plans, deploys and checks production.                           |
| `.github/scripts/`                         | Rules that can stop or misdeploy production, tested but for `root-changes.sh`.    |

- **Put a resource in the root that owns its lifecycle.** A service's workloads and database go in
  the cluster root, its release pins and secret versions in the cluster root's
  `releases/<service>.tfvars`, the network and the cluster in foundation, and identities, state and
  backup buckets in bootstrap.
- **Add a module** only for a second caller or a shared security invariant.
- **Wire a new service where the code cannot find it.** The cluster root names its namespace and
  budget, and reads its pins from `releases/<service>.tfvars`. Foundation names its release
  repository, and bootstrap its Barman bucket when it has a database.
  [Add a service](docs/runbooks/new-service.md) gives the order of the pull requests.

## Rules

- **Inputs go in `terraform.tfvars`.** Secret values never do. Humans add them with `gcloud`, as
  [Secrets](docs/runbooks/secrets.md) describes.
- **Let the cluster choose its own secrets through External Secrets' `Password` generator,** never
  an OpenTofu `random_password`. An `ExternalSecret` with `refreshPolicy: CreatedOnce` writes the
  value once into a Secret, so neither state nor a plan holds it. A `random_password` sits in state,
  which pull requests read, and a `kubernetes_secret_v1` fails every plan's refresh, since the plan
  identity cannot read Secrets. Authentication's counter store is the model: one generator's
  `secretKeys` gives each ACL user a password of its own.
- **Keep secrets out of a Helm release's values.** The `helm` providers set
  `helm_driver = "configmap"`, so each release's record, values included, sits in a ConfigMap the
  plan identity reads. A chart takes a secret from a Secret by name, as the counter store's
  `usersExistingSecret` names the Secret that External Secrets fills from its generator.
- **Keep Cloud Workflows from recording a secret.** Detailed execution history keeps variables, and
  call logs keep call results, so a workflow that reads a secret sets `call_log_level = "LOG_NONE"`
  and `execution_history_level = "EXECUTION_HISTORY_BASIC"`. Bootstrap's test checks both for every
  workflow it deploys.
- **Pin images and secrets exactly.** Pin an image as the `tag@digest` it was published under, and
  a secret version as a number, never `latest`.
- **Toggle a resource or a module with `lifecycle { enabled = <bool> }`,** never
  `count = cond ? 1 : 0`. The address keeps no `[0]`, and a disabled one reads as null.
- **Keep production-critical resources protected** with `prevent_destroy`, `deletion_protection` or
  `deletion_policy = "PREVENT"`. A plan that weakens the last two, or `force_destroy`, needs the
  [deletion label](docs/runbooks/deployments.md#deletions-and-weakened-protections). Removing
  `prevent_destroy` changes only the code, so no plan flags it. Say so in the pull request.
  [Retire protected resources](docs/change-safety.md#retire-protected-resources) gives the order.
- **Upgrade a PostgreSQL major during a planned downtime.** Its plan needs the `allow-downtime`
  label, as [PostgreSQL major upgrades](docs/runbooks/database.md#postgresql-major-upgrades)
  describes.
- **Let only named humans start a maintenance Job.** Authentication's are the model, as
  [Cluster](docs/architecture.md#cluster) describes: a suspended template, a role for the named
  operators, and an admission policy that holds their Jobs to the template.
- **Bring a workload's Grafana coverage with it, and keep it current.** Its thresholds, database
  queries, Services tab and silent promises come with the pull requests that deploy it. A release
  that renames a span, an attribute, a table or a column updates them in the same train, as
  [Grafana coverage](docs/grafana.md) describes.
- **Update the runbook** in the same pull request when you change a manual operation.
- **Write a runbook command for the identity that runs it.** A command ops cannot run belongs in a
  workflow. Name each `gcloud` target in the command, its `--project` and its location, as a literal
  from the sources [the runbooks](docs/runbooks/README.md) list, or a variable the same block sets.
  The reader's active `gcloud` configuration then never redirects it.
- **Comment the why.** HCL comments follow the fleet's
  [code comments](https://a-novel-kit.github.io/stack/practices/code-comments) practice.

## Tests

`tofu test` runs in every root and in each module with a `tests/` directory. It uses mocked
providers and needs no credentials.

- **Test the committed production inputs.** `tofu test` loads the root's `terraform.tfvars` by
  itself. Mock the providers, give the remote state with `override_data`, and assert the security
  contracts that matter:
  - no external IP;
  - numeric secret versions;
  - digest-pinned images;
  - deny-all egress below the allows;
  - no owner or editor roles.
- **Assert what matters, never an argument restated.** An assertion that repeats a literal from the
  code proves nothing. A test never greps docs or workflow text.
- **Test a child module through its own tests.** A root's assertions see a module's outputs, never
  its resources. A resource moved into a module takes its assertions to that module's `tests/`,
  which `validate-opentofu` runs.
- **Keep `import` blocks out of a tested root's plan.** Mocked providers panic on them, and a
  root's tests plan its real `terraform.tfvars`. Add tests to a root only once its imports are gone.
  In a root that already has tests, gate the import behind a set input its tests leave empty, as
  the cluster root's `adopted_databases` does.
- **Write a `check` block only for what the next deploy can satisfy.** The plan policy fails a plan
  on any check that reports `fail` or `error`, so a check on operational state, such as a backup's
  age, blocks the deploy that would fix it. Alert on that state instead. A check's data sources hold
  two more traps:
  - a data source that reads a CRD's kind errors on a fresh cluster, which then never installs the
    add-on that defines the kind;
  - `kubernetes_resources` without `namespace` reads only `default`.
- **Give mocks realistic values.** A service account's `email`, `member` and `name` must be
  well-formed, or provider validation fails. A data source's mock cannot override a field it does
  not compute, such as `name`.

The deploy proves admission live: after each cluster apply, `Check admission` sends the fixtures in
the cluster root's `tests/admission` as dry runs. Each refused fixture must fail on Pod Security or
an admission policy, and each admitted one must pass. The refused `load-balancer.json` proves that
only the platforms' Gateways create load balancers.

## Workflows and scripts

Check OpenTofu, the providers, Kubernetes, its operators and GitHub Actions before you write code.
Each need below has a native answer:

| Need                          | Native answer                                                        |
| ----------------------------- | -------------------------------------------------------------------- |
| Run migrations before traffic | a Job named after its image, `wait_for_completion` and `depends_on`  |
| Gate traffic on readiness     | the Deployment's startup and readiness probes, and its rollout wait  |
| Cross-root values             | `terraform_remote_state` on the producing root's outputs             |
| Deletion gate                 | a jq filter over `tofu show -json`, plus the pull request's label    |
| Image provenance and copy     | `gh attestation verify`, then `skopeo copy --all --preserve-digests` |
| Serialize deploys             | a workflow `concurrency` group with `cancel-in-progress: false`      |
| Freeze production             | `gh workflow disable deploy.yaml`                                    |

- **Call the tools in inline Bash steps.** Workflow steps call `tofu`, `gh`, `gcloud`, `skopeo`,
  `jq` and `curl` directly. A step sequence several jobs share becomes a repository composite
  action: `.github/actions/tofu` plans, enforces the policy, verifies provenance, copies the images
  and applies. `modules/smoke-check/smoke.sh` is POSIX `sh`, since it runs in each service's own
  image.
- **Put a rule that can stop or misdeploy production in a tested script.** The decisions around the
  tools, such as the downtime window and its announcements, the release pins and the release
  provenance, live in `.github/scripts` as zero-dependency `.mjs` modules, run with the runner's
  Node. Pure exported functions carry the rules, `main` runs the CLIs around them, and
  `lint-repository` runs their tests. Two such rules have no test yet.
  `.github/scripts/root-changes.sh` picks the roots a deploy applies, and whether `plan-grafana` and
  `plan-github` run. `.github/actions/tofu/policy.jq` is the gate on deletions, downtime and failed
  checks.
- **Port a step for its rules, not to shorten it.** A port runs longer than the Bash it replaces.
  Prove it before review: run the old step and the script on the same inputs, with stub CLIs that
  log their calls, and compare the calls, the outputs and the file edits.
- **Add no Node toolchain.** The repository holds no `package.json` and no dependency. CI runs
  Prettier and `renovate-config-validator` through `npx`, at the versions Renovate tracks in
  `main.yaml`.
- **Give each production root its own `plan-<root>` job.** Every `main.yaml` job ID is a required
  check, and matrix or reusable-workflow jobs report other context names. `drift.yaml` finds the
  roots on disk instead. Renaming or removing a job needs an admin-bypass merge, as
  [Other cases](docs/runbooks/deployments.md#other-cases) describes.
- **Call a local action as `$/.github/actions/<name>`,** GitHub's self-repository syntax, which
  zizmor prefers. `.github/actionlint.yaml` ignores actionlint's false positive on it.
- **Pin each third-party action to its release commit,** as `owner/repo@<sha> # vX.Y.Z`, like the
  rest of the fleet's [workflows](https://a-novel-kit.github.io/stack/practices/workflows). Here a
  moved tag would run whatever it points to with the production identity.
- **Restore caches only in jobs that ship nothing.** Lint and test jobs may restore the caches
  `master` runs save, as `validate-opentofu` restores TFLint's plugins. A job that builds, publishes
  or deploys what reaches production restores nothing, so its build state lives and dies with the
  job.
- **Run every job on label events.** A label event re-runs the whole workflow, and a skipped check
  replaces an earlier failure.
- **Keep a state change and its best-effort follow-up in separate jobs.** `downtime.yaml` writes the
  downtime in one job and hands its announcements to Google in another, so an announcement failure
  leaves the downtime job green, and **Re-run failed jobs** retries only the announcements.
- **Silence `gcloud`'s prompts.** `gcloud` asks before it cancels or deletes, and nobody answers in
  CI. Set `CLOUDSDK_CORE_DISABLE_PROMPTS: "1"` on the step, and pass `--quiet`. A test stub that
  accepts every call hides the prompt, so make stubs refuse an unconfirmed call.
- **Start timed work from Cloud Scheduler.** GitHub starts this repository's scheduled workflows
  hours late, whatever the cron. The downtime announcements run on Cloud Workflows. The
  `github-dispatch` clock dispatches each workflow that bootstrap's `github_dispatch_schedules`
  lists, at its own cron, infra's daily drift check and its sweep every 10 minutes among them. The
  cron in `drift.yaml` runs only the three-hourly downtime check.
- **Chain an admin-gated workflow with `workflow_run`.** A run dispatched with `github.token` belongs
  to `github-actions[bot]`, which `require-role admin` refuses. `deploy.yaml` therefore runs on the
  `workflow_run` of `downtime` on `master`, whose run inherits the downtime run's triggering actor.
- **Gate every job of a workflow reserved for admins.** "Re-run this job" skips the jobs the chosen
  one needs, the first job's gate among them, and `require-role` checks whoever started the re-run.
  `downtime.yaml` and `recovery.yaml` therefore call `require-role admin` in each of their jobs, and
  `deploy.yaml` calls it in each job that applies when the run is manual or follows a downtime.

## Validate locally

The checks need [OpenTofu](https://a-novel-kit.github.io/stack/sysadmins/opentofu#install) at the
pinned version, [TFLint](https://github.com/terraform-linters/tflint), Node and
[Podman](https://a-novel-kit.github.io/stack/dependencies/podman). Run them from the repository
root, the way `main.yaml` runs them. `validate-opentofu` formats, lints, validates and tests every
root and tested module:

```bash
tofu fmt -check -recursive -diff
tflint --init --config="$PWD/.tflint.hcl" && tflint --recursive --config="$PWD/.tflint.hcl"
for dir in bootstrap environments/production/* environments/recovery* $(dirname modules/*/tests | sort -u); do
  tofu -chdir="$dir" init -backend=false -lockfile=readonly && tofu -chdir="$dir" validate && tofu -chdir="$dir" test
done
```

`lint-repository` checks formatting, the Renovate config and the workflow scripts, at the versions
`main.yaml` pins:

```bash
ci=.github/workflows/main.yaml
npx --yes "prettier@$(sed -n 's/^ *prettier_version: //p' "$ci")" \
  --no-config --no-editorconfig --check .
npx --yes --package "renovate@$(sed -n 's/^ *renovate_version: //p' "$ci")" \
  -- renovate-config-validator --strict
node --test '.github/scripts/*.test.mjs'
```

It also lints the shell scripts with shellcheck, the workflows with actionlint, and both workflows
and actions with zizmor, under the fleet's config. Run them from their images, at the versions CI
pins: actionlint's in `main.yaml`, shellcheck's and zizmor's in the fleet's `lint-shell` and
`lint-workflows` actions, at the release `main.yaml` calls. Read those two pins and the zizmor
config at that release from a [kit/workflows](https://github.com/a-novel-kit/workflows) checkout,
here beside this one in the workspace:

```bash
ci=.github/workflows/main.yaml
kit=../../kit/workflows
tag="$(sed -n 's|.*/lint-shell@||p' "$ci")"
pin() { git -C "$kit" show "${tag}:$1/action.yaml" | sed -n 's/^ *version: "\(.*\)"$/\1/p'; }
zizmor_config="$(mktemp)"
git -C "$kit" show "${tag}:security-actions/lint-workflows/zizmor.yml" >"$zizmor_config"
git ls-files -z '*.sh' | xargs -0 podman run --rm -v "$PWD:/mnt:z" -w /mnt \
  "docker.io/koalaman/shellcheck:v$(pin generic-actions/lint-shell)"
podman run --rm -v "$PWD:/repo:z" -w /repo \
  "docker.io/rhysd/actionlint:$(sed -n '/depName=rhysd\/actionlint/{n;s/^ *version: //p;}' "$ci")" -pyflakes=
podman run --rm -v "$PWD:/src:ro,z" -v "$zizmor_config:/zizmor.yml:ro,z" \
  "ghcr.io/zizmorcore/zizmor:$(pin security-actions/lint-workflows)" \
  --offline --config /zizmor.yml --collect=workflows,actions /src
rm -f "$zizmor_config"
```

CI also shellchecks the Bash steps of `.github/actions/*/action.yaml`, which actionlint never
reads. kit/workflows'
[CONTRIBUTING](https://github.com/a-novel-kit/workflows/blob/master/CONTRIBUTING.md) shows how to
extract them locally.

Each job of `main.yaml` is a required check:

| Job                   | Checks                                                                              |
| --------------------- | ----------------------------------------------------------------------------------- |
| `validate-opentofu`   | Formatting, TFLint, and `validate` and `tofu test` in every root and tested module. |
| `lint-repository`     | Prettier, the Renovate config, the workflow scripts, shell and workflow linters.    |
| `scan-infrastructure` | Trivy on the repository.                                                            |
| `scan-secrets`        | gitleaks on the working tree, with the fleet baseline.                              |
| `plan-scope`          | Which of the Grafana and GitHub roots the merge would apply, and so plans.          |
| `plan-<root>`         | A production root's real plan, with a read-only identity.                           |

## Plan against production

A pure refactor must plan to zero changes. Plan it against the real state with your own
[Google Cloud CLI](https://a-novel-kit.github.io/stack/sysadmins/gcloud#configure) account:

```bash
ROOT=environments/production/foundation
GOOGLE_OAUTH_ACCESS_TOKEN="$(gcloud auth print-access-token)" tofu -chdir="$ROOT" init
GOOGLE_OAUTH_ACCESS_TOKEN="$(gcloud auth print-access-token)" tofu -chdir="$ROOT" plan -refresh=false -lock=false
```

Your account cannot read everything the plan identity can. `-refresh=false` skips refreshing the
managed resources, but the plan still reads the data sources. Stub a data source your account
cannot read in a scratch copy of the root, with its literal value from state, and never in committed
code.

### Without production access

Compare the tests' planned values instead. `tofu test -verbose` prints every run's planned values
under the mocked providers, rendered templates included, and its output is deterministic. Diff it
between `master` and your branch:

```bash
ROOT=environments/production/cluster
BASE="$(mktemp -d)"
git fetch origin master
git archive origin/master | tar -x -C "$BASE"
tofu -chdir="$BASE/$ROOT" init -backend=false
tofu -chdir="$BASE/$ROOT" test -verbose -no-color >"$BASE/master.txt"
tofu -chdir="$ROOT" init -backend=false
tofu -chdir="$ROOT" test -verbose -no-color >"$BASE/branch.txt"
diff "$BASE/master.txt" "$BASE/branch.txt"
```

## Pull requests

Tell the reviewer what each root's plan should show. List in the description the imports, in-place
changes and deletions you expect in each root, with the reason for each. The reviewer compares that
list with the plans in the job summaries.

List as well each step your change needs by hand, which no plan shows, and who holds it.
[Roles and access](https://a-novel-kit.github.io/stack/process/roles) defines the roles:

| Step                                                                                               | Who                                                                                 |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| The `allow-resource-deletion` or `allow-downtime` label                                            | A maintainer or an admin                                                            |
| A [planned downtime](docs/runbooks/downtime.md)                                                    | An admin of infra: `owners-infra` or core                                           |
| The admin-bypass merge after a [required check's rename](docs/runbooks/deployments.md#other-cases) | An admin of infra                                                                   |
| The re-run of a [deploy's failed jobs](docs/runbooks/deployments.md#a-deploy-failed)               | A developer of infra, or an admin when the deploy was manual or followed a downtime |
| A [GitHub setting](docs/runbooks/setup.md#github-settings) the GitHub root does not manage         | Core                                                                                |

- **Split the stages a label gates.** A stage that needs `allow-resource-deletion` or
  `allow-downtime` goes in its own pull request, apart from the stages that need neither, so the
  label approves only what it must.
  [Stack the pull requests](https://a-novel-kit.github.io/stack/process/pull-requests#stacked-pull-requests)
  when one depends on another.
- **Merge what a change depends on first, alone.** A new foundation output the cluster root reads,
  or a change another service needs, deploys in its own pull request before the change that uses
  it. Services deploy independently.
- **A stacked pull request plans once its parent merges.** The plan identity trusts only pull
  requests into `master`, so a stacked one's plans fail with `rejected by the attribute condition`.
  When the parent merges, GitHub retargets the child to `master` through an `edited` event, which
  `main.yaml` ignores. In a GitHub stack, GitHub then rebases the child, and its push runs the
  plans. Outside one, rebase the child onto `master` to drop the parent's commits, which `master`
  now holds as one squashed commit, then push: the push runs its plans.
- **Rebase after a release pin merges.** A pin that merges while your branch is open turns the
  branch's pins into downgrades, and its plans fail with `… lowers <image> from <version>`.
- **Re-run a plan that shows an unexpected change before you judge it.** A plan shows the state it
  read. A plan that runs during a deploy reads half-applied state: it shows a just-merged change as
  still to create, and template updates in roots your pull request never touched. Wait for the
  `deploy.yaml` runs to finish, then re-run the checks.

The labels, the approval and the merge queue work as
[ops basics](docs/ops-basics.md#from-a-pull-request-to-production) describes.

## Review a dependency update

Renovate proposes OpenTofu, provider and add-on updates only after a delay, as
[Other cases](docs/runbooks/deployments.md#other-cases) explains, and merges a minor or patch
update on its own when its plans need no label. A major waits for your review.

A Helm chart major plans green without proving anything. The plan compares the release's chart
version and values, and never renders the chart. A template's `fail`, or a changed default such as
a probe that logs in as a user our values turn off, therefore shows only at apply. Before you
approve the bump:

1. Read the chart's upgrade guide.
2. Diff the two versions' templates, and check our values against them.
3. Grep the whole repository for each renamed or removed key, the roots' `.tftest.hcl` tests
   included.
4. Land on `master` first any change that both versions read. Only what the new version alone reads
   rides on the bump, as [dependency updates](https://a-novel-kit.github.io/stack/process/dependency-updates)
   describes.

## Code license

The copyrightable source code that the Licensor owns in this repository is released under [RPL-1.5](LICENSE). [NOTICE.md](NOTICE.md) names the Licensor and holds the License Notice and the licensing history.

## Contributor agreement

Before submitting a contribution for inclusion in an official A-Novel repository, review the [Contributor License Agreement](CLA.md). The Project Owner may require a signed individual or corporate agreement before accepting the contribution. A pull request, a checkbox or a signed-off commit does not replace that signature.

If you developed the contribution for an employer or a client, or it includes third-party material, make sure you may grant the rights in the agreement, and disclose any third-party license terms.

The agreement gives the Project Owner additional rights over accepted contributions, including proprietary relicensing where lawful. It changes neither the RPL-1.5 license of public releases nor anything for the maintainers of independent forks who have not signed it.

## Submitting changes

1. Open an issue or pull request describing the proposed change.
2. Identify any incorporated third-party material and its license notices.
3. When asked, sign the agreement and identify your GitHub account, the repository and the pull request or commit it covers.
4. Keep existing copyright and license notices intact.

The Project Owner records signatures and matches them to accepted pull requests or commits. GitHub neither executes nor validates the agreement.

## Questions?

[Open an issue](https://github.com/a-novel/infra/issues) with the root name, the failing check and
sanitized logs.

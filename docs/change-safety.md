# Change safety

This document is about the changes that plan green and still fail at apply, or apply and break
something. A pull request plans bootstrap and the production roots against the state the last
deploy left, as a read-only identity: `infra-plan`, or `infra-reviewed-plan` for the Grafana and
GitHub roots. The plan never renders a chart, never meets the deploy identity's permissions and
never asks Google or a controller whether it will accept the call. Each rule below comes from a
deploy that failed or a resource that nearly went. Read the sections that match your change before
you open its pull request. [Contributing](../CONTRIBUTING.md) covers the workflow around them.

## What a plan proves

A green plan proves that the code reads well and changes what you expect. Only the apply meets the
deploy identity's permissions, Google's quotas and each controller's own validation.

- **Grant the deploy identity a permission before it needs it.** Plans never use the deploy
  identity's roles, and an apply also polls each long-running operation, which takes a permission
  of its own. When the deploy starts managing a new resource type, or takes an action it never took
  before, add the permissions in foundation first, or in bootstrap for the management project.
- **Check the deploy identity's role before you remove an `ignore_changes` entry.** OpenTofu then
  calls the APIs that set that attribute, which it never called before. Removing the entry that
  ignored a Cloud Scheduler job's `paused` failed the next deploy on `cloudscheduler.jobs.pause`.
- **Keep a quota ceiling at or above recent usage.** Google refuses a lower one at apply, as one
  that `decreases effective quota unsafely` and is `below recent quota usage`. The deploy then stops
  at foundation until a revert merges. Google's recent usage outlasts the 10-minute average its
  quota pages describe: a CPU ceiling was still refused 1.5 hours after usage fell. Set a new ceiling at the current peak and keep it. The node
  pool's maximum and the namespaces' budgets bound the actual usage.
- **Review a Helm chart major by hand.** Its plan compares the chart's version and values, and never
  renders the templates. [Review a dependency update](../CONTRIBUTING.md#review-a-dependency-update)
  shows how.
- **Check a Gateway change live.** GKE's Gateway controller refuses some values the Gateway API
  accepts, such as a `RequestRedirect` with 308 (`GWCER104`: 301 or 302 only). The refusal comes
  after a green apply, and the load balancer keeps its last good config. After the deploy,
  check that [Gateway refused](runbooks/alerts.md#gateway-refused) stays quiet, then read the live
  result, such as a response header or a backend service's `timeoutSec`.

## Move, adopt and forget

[Move, adopt or forget a resource](runbooks/state.md#move-adopt-or-forget-a-resource) gives the
blocks. A `moved` block renames an address within one state, and an `import` block in the new root
adopts a resource from another root's state. The traps lie in the import IDs and in what a destroy
takes with it.

- **Generate each import ID from the old state's attributes.** A hand-typed ID plans an import of
  something else, or nothing. The formats differ by type:

  | Resource                           | Import ID                                                          |
  | ---------------------------------- | ------------------------------------------------------------------ |
  | IAM member                         | `"<resource> <role> <member>"`, plus the condition's title, if any |
  | Logging metric                     | `"<project> <name>"`                                               |
  | Alert policy, notification channel | Its server-generated `name`                                        |

- **Check the new root locally before its imports apply.** Rename the addresses into a merged
  scratch state, point a `backend "local"` override at it, and plan with the import file removed.
  The plan should show no change. The pull request's plan then proves the import IDs, as the
  read-only identity.
- **Leave a retired root's state object in the bucket.** Nothing reads it once its resources moved,
  and the bucket's versioning keeps it recoverable.
- **Forget a resource that still holds data you keep,** with
  `removed { lifecycle { destroy = false } }`. A destroy can succeed where you expect a refusal: a
  managed folder with `force_destroy = true` goes while it still holds objects, which stay without
  the folder's grants.
- **Adopt a grant that served retired tooling, then delete it under the deletion label.** A grant
  left unmanaged keeps its access, and no plan shows it again.

Mocked providers cannot import, which limits the tests of a root with `import` blocks, as
[Tests](../CONTRIBUTING.md#tests) describes.

## Cross-root reads

Roots read each other in two ways. A reader's plan sees both reads, but only when the reader runs.

- **Applied outputs, through `terraform_remote_state`.** The cluster root reads foundation's
  outputs, bootstrap's Barman buckets and the Grafana root's Faro collectors. The GitHub root reads
  the Grafana root's Faro apps. The drill roots read bootstrap's Barman outputs, and
  `recovery-database` also reads `recovery-cluster`'s cluster. A new output, or a new key in one,
  such as a platform's edge, must deploy before a root reads it, or the reader's plan fails on a
  missing attribute. Ship the output in its own pull request first.
- **Grant a new reader the producer's state first.** Bootstrap limits the Grafana and GitHub roots'
  identities to their own state prefixes, `grafana/` and `github/`, and grants the GitHub root a
  read of `grafana/`. A new `terraform_remote_state` read in either root needs a bootstrap grant on
  the producer's prefix, deployed first.
- **Committed inputs, through `provider::terraform::decode_tfvars`.** The cluster root reads
  foundation's `terraform.tfvars` and each `releases/<service>.tfvars`. The Grafana root reads
  foundation's node pool and the cluster root's databases and counter stores. `recovery-database`
  reads the cluster root's databases, add-on images and backup server name, each release file's
  database pin and foundation's management project. Each read takes the pull request's own files,
  so the reader's plan or tests fail on a removed key. Before you remove or rename an input, grep
  the whole repository for its name, `environments/recovery*` included.
- **List a new committed input in `.github/scripts/root-changes.sh`** when bootstrap, the Grafana
  root or the GitHub root reads it. A pull request plans the Grafana and GitHub roots, and a deploy
  applies those three, only when a file that script lists for them changes. An unlisted input's
  change reaches neither the plan nor the deploy.

## Retire protected resources

[Deletions and weakened protections](runbooks/deployments.md#deletions-and-weakened-protections)
covers the label. Retiring a protected resource also takes the right order.

- **Unlock in one apply, retire in the next.** The provider reads `deletion_policy` and
  `force_destroy` from state, so a resource whose state says `PREVENT` refuses its destroy even once
  its block is gone. Both pull requests need the deletion label.
- **Retire one instance of a protected `for_each`** by moving it to an address outside the
  configuration, with a `removed` block beside it: `destroy = true`, or `false` to forget it.
  `prevent_destroy` stays on the other instances.
- **Destroy that instance's dependents first, in an earlier pull request.** The move drops the
  instance's dependency edges, so the resources that reference it no longer wait for it. A service
  account can then go before the grants that name it, and an Artifact Registry repository before
  its IAM members.
- **Delete an Artifact Registry repository's grants before the repository.** The provider drops a
  resource from state on a 404, and Artifact Registry answers 403 for a missing repository. Every
  refresh of the orphaned grants then fails, under a `removed` block too, until an operator runs a
  `tofu state rm` of each grant.
- **Forget the deploy identity's own grant on a resource the same apply deletes.** A revoke could
  run first and turn the deletion into a 403. The grant goes with the resource.

## IAM changes

- **Add a binding to widen a conditioned grant.** A binding's condition expression, title and
  description are all force-new, so changing one replaces the binding, and the plan needs the
  deletion label. A second binding with the new condition plans as an addition.
- **Expect a deploy that grants and uses a permission to fail once.** IAM takes seconds to minutes
  to propagate, and OpenTofu calls the next API at once. A role that gained
  `cloudscheduler.jobs.pause` was refused that pause 1.5 seconds later, in the same deploy. A new
  `google_project_iam_custom_role` likewise fails a grant in the apply that creates it, with
  `does not exist in the resource's hierarchy`. Re-run the failed jobs. A `depends_on` only orders
  the calls, and waits for no propagation.
- **Grant what a tainted replacement needs through a role outside its recorded dependencies.** A
  resource whose creation failed halfway is tainted, and its replacement destroys it first.
  OpenTofu orders that destroy before an update to any resource its state recorded as a dependency
  at creation, whatever the configuration says now. A permission granted through one of those
  resources arrives too late: the destroy fails, and so does every re-run. For the same reason,
  never make a resource `depends_on` an IAM role that a later change updates, such as a custom role
  that gains a permission. A fixed grant, such as a service agent's role, is safe to order on.
- **Create a newly enabled API's service agent yourself.** Google creates it lazily, and Workflows
  once refused the first workflow with `service agent does not exist`. Declare the agent with
  `google_project_service_identity`, on `google-beta`, and grant its `serviceAgent` role before the
  resource that needs it, as bootstrap does for Cloud Scheduler and Workflows.
- **Narrow the plan identity through a temporary one.** A pull request that narrows `infra-plan`
  cannot prove itself, since its plans run before it applies. Grant the narrower roles to a
  temporary identity first, plan every root as it from a draft pull request that never merges,
  then move the plan identity onto them.
- **Trust a workflow with the deploy identity before it depends on it.** Bootstrap's
  `trust_boundaries` lets only `deploy.yaml` and `recovery.yaml` on `master`, in the `production`
  environment, mint the deploy identity. Changing that federation condition is a bootstrap change,
  and only a workflow the current condition trusts can apply it. Deploy the new condition first,
  then merge the new or renamed workflow in a later pull request.

## Kubernetes resources

- **Adopt a manifest whose wait hit a request deadline.** When a `kubernetes_manifest`'s `wait`
  ends on `context deadline exceeded` rather than `timed out waiting on conditions`, the object
  exists in the cluster but not in state, and the resources that `depends_on` it are never created.
  The next apply then fails creating it. Adopt it through an `import` block whose `for_each` reads a
  set input, as the cluster root's `adopted_databases` does, and empty the input once the import
  has applied. The root's tests leave it empty, since mocked providers cannot import.
- **List in `computed_fields` every map an operator's webhook fills.** The provider plans a map with
  exactly the keys the manifest sets, and a key the webhook adds fails the apply with
  `Provider produced inconsistent result after apply`. The list replaces the provider's default, so
  keep `metadata.labels` and `metadata.annotations` in it. The databases add CloudNativePG's
  `spec.postgresql.parameters` beside them.
- **Put whatever must re-run a Job in the Job's name.** A Job's pod template is immutable, and an
  updated Job never runs again, so a change must replace the Job. The migrations Job ends its name
  with its image digest and a hash of the database lineage. A template annotation, as the servers
  carry for the lineage, plans as an in-place update the provider never sends. To change a created
  Job's template, recreate the Job with `replace_triggered_by` or a new name.
- **End a Job before the apply stops waiting on it.** Its `active_deadline_seconds` stays below its
  `timeout`, which `modules/cluster-job` validates and passes on as the Job's `timeouts.create`. A
  Job that outlives the wait stays tainted and running. The next deploy replaces it, which the plan
  policy counts as harmless, and the replacement deletes it with `Foreground` propagation, killing
  its pod mid-run.
- **Fit every wait under an hour.** The kubernetes provider reaches the cluster with one Google
  access token per apply. The migrations Job gives a migration 40 minutes, under a 45-minute wait,
  in a 60-minute deploy job.
- **Raise an existing workload's pod count with `max` above `min`.** `cluster-workload` sets a
  Deployment's pod count only when it creates the Deployment. After that, only the autoscaler moves
  it, and the module adds one when `max` exceeds `min`. `{ min = 2, max = 2 }` therefore leaves an
  existing workload at its old count. On a one-pod workload, the disruption budget that `min` adds
  then blocks every drain of the pod's node.
- **Fit a raised pod count or request in its namespace's budget.** The cluster root's
  `service_budgets` caps what a namespace's pods request. A budget covers a rollout's surge pod,
  the database's two instances and the jobs. The plan passes either way, since the tests only check
  that each quota equals its input, and the quota refuses the new pods once the change applies. A
  quota on requests also refuses a container that sets none, so each namespace's limit range gives
  such a container a small request.
- **Review a gRPC workload's call cap with its `GOMEMLIMIT`.** When a gRPC workload sets
  `GRPC_MAX_CONCURRENT_CALLS`, as GenAI does beside `GOMEMLIMIT`, the cap times one call's peak
  memory fits under `GOMEMLIMIT`. `cluster-workload` makes a gRPC workload's Service headless, so
  callers spread their calls across its pods. An HTTP workload keeps its ClusterIP.

## Network and perimeter

[Network](architecture.md#network) describes the allowlists and the perimeter.

- **Add an internet host through its one `egress_allowlist` entry,** in foundation's
  `internet-egress.tf`, which feeds both the firewall and the DNS allowlist. The cluster root's
  `internet_egress` then admits it for the pods that call it. Removing an entry deletes rules, so
  that pull request needs the deletion label.
- **Prove an allowlist change with a real call from the workload,** such as an email. A refused
  connection times out without a log, and a health probe can pass by luck.
- **Match Google's hosts through the `google-services` address group.** Google's domains answer
  each client location with another frontend, so the firewall's own lookup misses most of them. An
  FQDN rule for `smtp-relay.gmail.com` once dropped most of Authentication's mail.
- **Expect a DNS wildcard to stop at any level another rule names,** as RFC 4592 wildcards do.
  Foundation therefore denies every level above an allowed name on its own, in `dns-allowlist.tf`.
  The bypass rules need `google-beta`.
- **Read the `dns_query` logs for what was resolved, not who resolved it.** Lookups reach Cloud DNS
  through the cluster's DNS caches, so the logs never name the pod.
- **Admit DNS to both `kube-dns` and `node-local-dns`** in a default-deny network policy. GKE
  Standard turns NodeLocal DNSCache on by default since 1.34.1-gke.3720000, and each node's
  `node-local-dns` pod answers the queries sent to kube-dns' address. A policy that admits only
  `kube-dns` times out every lookup with `Errno -3`. The cluster root's test requires both.
- **Try a perimeter rule in the dry-run spec first.** The perimeter enforces its status, and its
  spec repeats the status. A rule added to the spec alone logs the calls it would refuse in the
  project's `cloudaudit.googleapis.com/policy` log, beside the calls the status refused.
  Foundation's `keeps_api_calls_inside_production` test requires the spec to equal the status, so
  the trial pull request relaxes that assertion, and the pull request that enforces the rule
  restores it. Prove the change with a real call from a workload.
- **Restrict every API the workload project enables.** Foundation's test fails a pull request that
  enables an API without adding it to the perimeter's restricted services. A new call that crosses
  the perimeter needs its rule in the same pull request.
- **Keep the management project outside the perimeter.** Its Workflows call Fluxer and GitHub,
  which a workflow inside a perimeter cannot reach.
- **Make Artifact Registry's VPC Service Controls setting `depends_on` a repository in its
  location.** A location has no setting until the project holds a repository there, so the first
  apply in a new region answered 404 without it.
- **Re-run a new region's first Cloud Scheduler jobs** when they fail with
  `Error 409: Failed to perform tenant project creation`. Google is still creating its tenant
  project for that region.

## Databases and backups

[Databases](runbooks/database.md) covers changing and inspecting them.

- **Keep a backup bucket's Object Versioning beside its retention policy.** Retention refuses to
  replace a live object, and Barman rewrites `backup.info` from `STARTED` to `DONE`. Versioning lets
  the replaced version turn noncurrent and stay retained.
- **Grant Barman three permissions beyond object access.** Bootstrap's `barmanWriter` role holds
  them, per bucket:
  - `storage.buckets.get`: the archiver reads the bucket before archiving, and counts any API error
    as lost connectivity, so a 403 exits with status 2;
  - `storage.multipartUploads.create` and `.abort`: base backups upload through Cloud Storage's XML
    multipart API, and WAL as single objects. Without them, WAL archives while every base backup
    fails with a 403.
- **Check the cluster's DNS first when Barman exits with status 4 on its token,** as the archiving
  bullet of [Grafana alerts](runbooks/alerts.md#grafana-alerts) describes.

## Service TLS

[Cluster](architecture.md#cluster) describes the services CA and each API's certificate.

- **A caller trusts the services CA through its runtime's own variable.** `cluster-workload`'s
  `service_ca` input mounts the `services-ca` ConfigMap and sets `SSL_CERT_DIR` for Go and
  `NODE_EXTRA_CA_CERTS` for Node. grpcurl and BusyBox wget read the CA file from `SSL_CERT_FILE`, as
  the health checks do. OpenSSL skips a file in `SSL_CERT_DIR` that is not named after its hash.
- **A Go service dials another with golib's `grpcf.LoadClientConfig`.** Its TLS setting comes from
  a variable of its own, such as Authentication's `SERVICE_JSON_KEYS_TLS`.
- **`cluster-workload` probes a TLS gRPC server by TCP on its port.** The kubelet's gRPC probe
  speaks only plaintext. grpcurl cannot probe it either: it resolves each method through server
  reflection, which the service-token interceptor refuses.
- **Move a live API to TLS in two deploys.** golib's `*_PLAINTEXT_PORT` keeps plaintext beside TLS
  while each caller moves, each ordered after its server and the policies that admit it. The next
  deploy closes the port.

## Read the live state

Production can differ from `master` even when drift is clean. Compare a planned diff with the image
or binary that will consume it, and fix the pins in the same change.

The plan identity reads every object on the cluster but Secrets, and never a pod's logs. Your own
account may read less. To read pods or custom resources it cannot, open a draft pull request whose
`plan-cluster` job reads them, through a data source and an output added for the purpose, and close
it unmerged once read. Pod logs stay in Grafana, and the database operators read them on the
cluster, as [Inspect a database](runbooks/database.md#inspect-a-database) shows.

## Pipeline internals

- **The tofu action releases a lock its own runner left.** OpenTofu's GCS backend creates
  `default.tflock` only if none exists, and Google's client retries a write whose answer it lost.
  When the lost write had succeeded, the retry fails on the lock it created: tofu reports the lock
  as held by its own runner, and never releases it. `.github/scripts/own-lock.mjs` finds a lock
  whose `Who` is the runner, and the action releases it by its ID. A plan then retries within its
  window. A failed apply only releases the lock, so the next deploy can take it. The action never
  releases another writer's lock, which may belong to a live run. A cancelled deploy's lock goes
  through [Remove a stale lock](runbooks/state.md#remove-a-stale-lock). One tofu attempt can retry
  for minutes, so the plan's retry window starts at the first failure.
- **The pins the last apply deployed come from the plan's `output_changes.image_copies.before`.**
  The plan's `prior_state` already holds the new outputs, so `provenance.mjs` cannot read a changed
  pin there.
- **A schedule publishes `downtime.json` before it writes `DOWNTIME`, and a clear deletes `DOWNTIME`
  before it publishes.** Any deploy applies `DOWNTIME`, so users see a downtime whenever a deploy
  can enforce one. A failed run leaves a stale notice, never an unannounced stop.
- **A downtime post's color follows its headline.** Once `start` has passed, every post that reads
  "Expected back" shows the in-progress color, whatever change it announces.

## OpenTofu and provider traps

| Trap                                                                                                                                          | What to do                                                                                                                                     |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| The `.gitignore` ignores every `*.tfvars` but `terraform.tfvars` and the cluster root's release files.                                        | Add an exception for a new committed input file.                                                                                               |
| Provider v8 returns `retention_policy.retention_period` as a string.                                                                          | Compare it with `tonumber()`.                                                                                                                  |
| `format()` errors when its string has no verb but receives arguments.                                                                         | Pass arguments only with a verb.                                                                                                               |
| A backend that reads a variable needs it on every tofu command, `state list` and `output` included.                                           | Set it once as `TF_VAR_<name>` for the whole workflow, as `recovery.yaml` does. Without it, tofu stops on "Failed to request input from user". |
| Kubernetes turns `$$` into `$` in a container's `command` and `args`, and expands `$(NAME)` from its environment.                             | Quote SQL blocks with a tag, `DO $check$ … $check$`, as the drill's check does. `smoke.sh` holds no `$$`.                                      |
| A workload identity provider's display name is capped at 32 characters, and only the apply checks it.                                         | Bootstrap's test enforces the limit.                                                                                                           |
| Cloud Workflows refuses environment variable names that begin with `GOOGLE` or `WORKFLOWS`, and only the apply checks it.                     | Bootstrap's test enforces the rule.                                                                                                            |
| TFLint cannot read OpenTofu's provider `for_each`: `terraform_required_providers` fails the whole run, and `tflint-ignore` does not reach it. | Keep one aliased provider per instance, as the GitHub root does for each organization.                                                         |

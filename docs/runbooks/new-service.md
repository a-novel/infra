# Add a service

This runbook brings a backend service to the production cluster, from its release to its first
recovery drill. narrative-engine is the worked example: each step links the pull request that did
it. A platform follows the same order without a database. Its public edge joins step 3, and its
`platforms` entry replaces the workloads in step 5. It skips the Barman bucket, the database, the
health checks and step 7. a-novel/infra#1393 gave the account platform its edge before
a-novel/infra#1404 ran it.

The pull requests merge in order, each one deployed before the next.

| Step                                                                       | Who                                       | narrative-engine                      |
| -------------------------------------------------------------------------- | ----------------------------------------- | ------------------------------------- |
| [1. Ready the service](#1-ready-the-service)                               | the service's contributors                | a-novel/service-narrative-engine#1053 |
| [2. Release it](#2-release-it)                                             | core or the service's owners              | v1.0.0, then v1.1.0                   |
| [3. Prepare its backups and registry](#3-prepare-its-backups-and-registry) | a contributor, then ops for secret values | a-novel/infra#1336                    |
| [4. Size the cluster](#4-size-the-cluster)                                 | a contributor, decided by core            | a-novel/infra#1338                    |
| [5. Run the service](#5-run-the-service)                                   | a contributor                             | a-novel/infra#1481                    |
| [6. Check the deploy](#6-check-the-deploy)                                 | a contributor                             | the deploy of a-novel/infra#1481      |
| [7. Add it to the drills](#7-add-it-to-the-drills)                         | a contributor, then ops for the drill     | a-novel/infra#1489                    |

## 1. Ready the service

The cluster runs a service only once it meets the cluster's contracts, in its own repository:

- It serves its API over TLS from the files golib's `REST_TLS_*` or `GRPC_TLS_*` variables name.
- It dials each service it calls over TLS, since the service APIs refuse plaintext.
  narrative-engine dialed plaintext until a-novel/service-narrative-engine#1053 added
  `SERVICE_JSON_KEYS_TLS` and `SERVICE_GENAI_TLS`.
- It checks its callers' service tokens against `SERVICE_TOKEN_ISSUER`, and sends its own, one per
  audience, from the files the kubelet projects.
- It answers the shared health check: a gRPC `Status` RPC, or an HTTP health endpoint that reports
  its dependencies.

## 2. Release it

Core or the service's owners cut the release from **Actions → release** in its repository. Its
`deploy` job starts infra's `pin-release.yaml`, which skips a repository infra does not pin yet, so
step 5 writes the first pins by hand. Every later release pins itself, as
[Deployments](deployments.md#release-a-service) shows.

## 3. Prepare its backups and registry

One pull request prepares them. Its deploy applies bootstrap, then foundation:

- **Bootstrap** lists a service with a database in `cluster_databases.services` and in its
  validation, in `barman.tf`, which creates its Barman bucket. Each of its secrets joins
  `secret_definitions`, which creates the container.
- **Foundation** lists it in `releases`, which creates its `a-novel-<service>` image repository
  and lets the nodes read it. A host it reaches on the internet joins `egress_allowlist`, in
  `internet-egress.tf`. A platform's host joins `platform_hosts`, in `platform-edges.tf`, which
  gives it its address, its TLS policy and its certificate.

Once it deploys, ops add version 1 of each secret value, as [Secrets](secrets.md#rotate-a-secret)
shows. External Secrets waits for it in step 5. narrative-engine has no secret and reaches no
internet host.

A platform's edge then needs its DNS records. Foundation's `platform_edges` output lists them, and
ops add them in the domain's DNS, as step 9 of [Rebuild from nothing](setup.md#rebuild-from-nothing)
shows: the certificate's authorization first, then the address. The certificate waits on the
authorization record. The cluster root reads the edge from that output in step 5, so its plan
fails until this pull request has deployed.

## 4. Size the cluster

The service's budget must fit the node pool beside every other one. Size it from its workloads at
their autoscalers' maximum, a rollout's surge pod, its database's two instances, and its jobs, with
room above. When the budgets outgrow the node pool, core decides its new size, in foundation's
`cluster`. narrative-engine moved the pool to `e2-highmem-4` nodes.

## 5. Run the service

One pull request runs it:

- **The cluster root:**
  - `releases/<service>.tfvars`: its release pins, written by hand as
    `ghcr.io/a-novel/<repository>/<image>:<tag>@<digest>`, and its secret versions. The root's test
    refuses a pin without a release tag and a digest;
  - `namespaces`, `service_budgets`, and `secrets` for its secrets;
  - `databases`, with `queries/<database>.yaml` and `queries/<database>.sql`, which the tests
    require;
  - the API it serves in `apis`, in `apis.tf`, with its callers: the table gives it its certificate,
    its network policy and its callers' egress, and its env sets
    `SERVICE_TOKEN_CALLERS = local.token_callers["<namespace>/<workload>"]`;
  - its workloads through `modules/cluster-workload`, in `<service>.tf`;
  - for a platform, instead, its entry in `platforms`, in `platforms.tf`. The list runs its `web`
    workload behind its Gateway, and grants it what every platform shares: the calls to
    Authentication, JSON Keys' public keys and profile, and the shared settings, such as
    `PUBLIC_PLATFORM_DOMAIN`;
  - its smoke and health checks, in `health_check_targets`;
  - in each API it calls, itself among the `callers` in `apis.tf`;
  - each internet host it reaches in `internet_egress`, for the pods that call it.
- **The Grafana root:** its entry in `alerts`. A stream, or work it runs after answering, goes in
  `latency_ignores`.

In its plans, the cluster plan creates everything in the new namespace, and updates in place each
service it calls, whose pods roll once to admit it.

## 6. Check the deploy

The deploy waits until the database serves and archives its WAL, the migrations Job completes and
the smoke Job passes. It does not wait on the first base backup, which follows within minutes.
Health's **Databases: last base backup** panel shows it.

The Services tab comes once the service holds real data, with the numbers that prove it works, as
[Grafana coverage](../grafana.md#add-with-the-workload) lists.

## 7. Add it to the drills

A pull request lists the service in `recovery.services` in both `recovery-cluster` and
`recovery-database`, its default and its validation. Once its database holds data, ops run one
drill, as [Recovery](recovery.md#run-the-drill) shows.

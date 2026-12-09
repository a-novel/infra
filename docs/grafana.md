# Grafana coverage

This document is about how a workload gets Grafana coverage and keeps it. Grafana watches every
workload through the Grafana root, `environments/production/grafana`, and reads each database's own
numbers through the cluster root. Most coverage comes by itself once a workload runs and exports
spans. The rest comes with the pull requests that deploy the workload, and a release that changes
what Grafana reads updates it in the same train. [Grafana alerts](runbooks/alerts.md#grafana-alerts)
lists the rules and the dashboards.

## What covers a workload by itself

The cluster root's `telemetry_env` points each workload's OTLP export at Alloy's receiver, inside
the cluster and without credentials. `OTEL_SERVICE_NAME` is the repository's name.
`OTEL_RESOURCE_ATTRIBUTES` sets `a_novel.workload` to `api` on a workload that serves requests, and
to `job` on one a schedule starts or that runs itself. Alloy alone reaches Grafana Cloud, through
its own egress.

Alloy gives each server span and root span an outcome, `a_novel.outcome`, then derives span metrics
from them. golib names a fault's type in `error.type`, which the faults and new fault alerts group
by. The Errors and Performance dashboards group the span metrics by `service_name`, so a workload
joins them once it exports spans. Health reads its namespace: pods, restarts, requests and budget.

The request span carries the useful split. golib's `httpf` router and nodelib's SvelteKit hook name
it after the route, such as `GET /v2/session/{id}`, and record the status code. A server that names
its spans otherwise folds every route into one line.

## Add with the workload

1. **Alert thresholds.** Add the repository to the Grafana root's `alerts`, in `terraform.tfvars`.
   Set its `failure_rate`, and a `p95_seconds` above the workload's measured p95, read on
   Performance. List in `latency_ignores` the spans whose duration says nothing of slowness, such as
   a stream, or the work it runs after a request, such as an email send. The entry creates the rule
   group: failing share, slow requests, faults and new fault.
2. **Database queries.** Each entry of the cluster root's `databases` needs
   `queries/<database>.yaml` and `queries/<database>.sql`, and the root's tests refuse a database
   without them. CloudNativePG runs the queries as `cnpg_metrics_exporter`, which reads no table of
   ours. The `.sql` file grants it the columns the queries read, and the `database-grants` Job runs
   it as the tables' owner after each run of the migrations. Write each query to these rules:
   - Count, never export. No email, owner, payload, key or token becomes a value or a label.
   - Run on the primary (`primary: true`, `target_databases: ["app"]`), and read through an index, a
     small table or a uuidv7 key range.
   - Return a row from an empty table: aggregate without `GROUP BY`, or `GROUP BY ROLLUP` with a
     `coalesce(<label>, 'all')`. An empty table then reads 0, and only a failing query reads as no
     data. Authentication's `short_codes` and JSON Keys' `keys` group by `usage` without a rollup,
     so an empty window or table reads as no data there.
   - Grant columns, never tables: `GRANT SELECT (<columns>) ON <table> TO cnpg_metrics_exporter;`.
     A test pins that shape.
   - Prove each query as the exporter, on the service's migrations. Run the migrations and grants as
     an owner role, then the query under `SET ROLE cnpg_metrics_exporter`, a member of `pg_monitor`.
     A superuser hides a missing grant.
3. **Services tab.** Add a tab to `dashboards/services.json` with the numbers that prove the
   workload works: what it holds, read from its database, and what it does each hour and what it
   refuses, read from its traces. Each panel's description says what the panel shows and when to
   worry. The tab comes once the service holds real data.
4. **Silent promises.** A promise that breaks without an error, such as a key's runway, a retention
   or a queue's oldest wait, gets a rule in `alerts.tf`'s `data_rules`, linked to its panel through
   `dashboard` and `panel`. Add its row and its bullet to [Grafana alerts](runbooks/alerts.md).

## Scrape a chart's metrics

Alloy scrapes Prometheus metrics through the k8s-monitoring chart's `annotationAutodiscovery`, in
the namespaces the cluster root lists there. It keeps only the pods annotated
`k8s.grafana.com/scrape: "true"`. A chart's own `prometheus.io/*` annotations make no target, so its
metrics never reach Grafana. Every alert rule maps NoData to OK, so a rule on the missing series
reads healthy.

Annotate the pod through the chart's `podAnnotations` with `k8s.grafana.com/scrape` and
`k8s.grafana.com/metrics.portName`, as `modules/database-operator` does for cert-manager's
controller. Without the port name, autodiscovery makes one target per declared container port, and
a port the network policy blocks reads down.

## Keep it current

A release that renames a span, an attribute, a route, a table or a column updates the panels,
queries and grants that read it, in the same train:

- a stale TraceQL panel reads empty;
- a query on a renamed column fails, and `cnpg_errors_total{errorUserQueries}` names it;
- a grant on a dropped column fails `database-grants`, and with it the deploy.

## Dashboard and alert traps

- **Write transformations in the v2 shape,** with the transformer in `group`:
  `{kind: "Transformation", group: "merge", spec: {options: {}}}`. Grafana stores the v1 shape,
  `{id, options}`, as an empty transformation, and `dryRun=All` accepts it all the same. A test pins
  the v2 shape.
- **Rename Tempo series with `renameByRegex`.** Tempo names a series after its labels, as
  `{span.mail.kind="register", status="unset"}`, or after its function when it has none, and gives
  its frame that name as refId, so an override by refId never matches. A series with one label
  reads as its value. Grafana anchors the regex at both ends: write `^.*\(wait\)$`, never
  `\(wait\)$`. A quantile adds `p=0.95` to the name.
- **Group one of two unlabeled queries `by (name)`.** Both take the same name, and a
  transformation's frame `filter` applies to every frame. Grouped, the series takes the span's
  name.
- **Pin a trace panel's range with `timeFrom: "24h"`.** Tempo caps a TraceQL metrics query at 24
  hours by default.
- **Read back what Grafana stored.** Post the spec to
  `/apis/dashboard.grafana.app/v2/namespaces/<stack namespace>/dashboards?dryRun=All`, and compare
  the returned spec with the source. After the deploy, read each panel's frames and display names
  live.
- **Filter Loki's structured metadata after the stream selector.** Loki indexes only the
  `service_name` and `k8s_*` labels. `job`, `level` and `reason` are structured metadata, so a
  stream selector on them returns nothing, without an error. Write
  `{service_name="integrations/kubernetes/eventhandler"} | level="Warning"`.
- **Ask Loki for an instant value in a logs alert.** Loki otherwise answers a range, which no rule
  can fire on. Set `queryType: "instant"` in the model and `query_type = "instant"` on the query.
  Grafana copies the first onto the second when it saves a rule, so one alone rewrites the rule on
  every plan. Try a new rule's exact model with `POST /api/v1/eval` first.

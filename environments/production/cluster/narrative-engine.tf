# Narrative-engine's REST API, which stores each project, the documents its plugins write and the
# plugin registry. Studio calls it for its writers (a-novel/.github#565). Its pods share the budget of
# each document and publisher limit through its counter store (counter-store.tf). golib's router limit
# (REST_RATE_LIMIT) stays in each pod and grows with their count.
locals {
  narrative_engine_env = merge(local.database_env["narrative-engine"], local.downtime_env["narrative-engine"], local.telemetry_env["narrative-engine"].api, {
    # Below the container's 512 MiB, so Go frees memory before the kernel stops the pod.
    GOMEMLIMIT              = "400MiB"
    POSTGRES_MAX_OPEN_CONNS = "10"
    POSTGRES_MAX_IDLE_CONNS = "5"
    REST_PORT               = tostring(local.service_port)
    SERVICE_JSON_KEYS_HOST  = "grpc.json-keys.svc"
    SERVICE_JSON_KEYS_PORT  = local.json_keys_env.GRPC_PORT
    SERVICE_JSON_KEYS_TLS   = "true"
    SERVICE_TOKEN_ISSUER    = local.service_token_issuer
    SERVICE_TOKEN_AUDIENCE  = "narrative-engine"
    SERVICE_TOKEN_CALLERS   = local.token_callers["narrative-engine/rest"]
    # Only Studio calls the API for its writers, so it can trust the visitor IP Studio forwards.
    REST_CLIENT_IP_HEADER = "X-Client-IP"
    # Every pod counts its rate limits in the counter store as its limiter user, and on its own
    # while the store does not answer.
    REST_RATE_LIMIT_STORE_ADDR     = "valkey.narrative-engine.svc:6379"
    REST_RATE_LIMIT_STORE_USERNAME = "limiter"
  })
  narrative_engine_secret_env = merge(local.database_secret_env, {
    REST_RATE_LIMIT_STORE_PASSWORD = { secret = local.counter_store_values.auth.usersExistingSecret, key = "limiter" }
  })
}

module "narrative_engine_rest" {
  source = "../../../modules/cluster-workload"
  lifecycle { enabled = var.custom_resources }

  name             = "rest"
  namespace        = kubernetes_namespace_v1.service["narrative-engine"].metadata[0].name
  image            = local.release_image["narrative-engine/rest"]
  port             = local.service_port
  tls              = { secret = kubernetes_manifest.service_server_certificate["narrative-engine/rest"].manifest.spec.secretName }
  service_ca       = kubernetes_manifest.service_trust_bundle.manifest.metadata.name
  http_health_path = "/v1/ping"
  env              = local.narrative_engine_env
  secret_env       = local.narrative_engine_secret_env
  service_tokens   = { (local.json_keys_env.SERVICE_TOKEN_AUDIENCE) = "SERVICE_JSON_KEYS_TOKEN_PATH" }
  ca_secret        = kubernetes_manifest.database_server_certificate["narrative-engine"].manifest.spec.secretName
  resources        = { cpu = "100m", memory = "512Mi" }
  labels           = local.database_clients
  pod_annotations  = local.database_client_annotations

  # Two keep projects up through a lost pod or node. A third, on CPU, absorbs bursts.
  replicas = { min = 2, max = 3 }

  # Its pods read the limiter's password as they start.
  depends_on = [module.migrations, kubernetes_manifest.counter_store_users]
}

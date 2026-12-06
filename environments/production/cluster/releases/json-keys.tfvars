images = {
  database   = "ghcr.io/a-novel/service-json-keys/database:v2.20.0@sha256:bfd3593b5a6ae50e6451bc0a376fd5e1fec76ca0777146acc1454de0f787d4a4"
  grpc       = "ghcr.io/a-novel/service-json-keys/grpc:v2.20.0@sha256:64976cca3c0bef8810d330c14f4a5fa25766efe96a5fa5bc6e67a502c85463d5"
  migrations = "ghcr.io/a-novel/service-json-keys/jobs/migrations:v2.20.0@sha256:de14d339289e21574ec1aae5ccf375abd1bef3df2da8c5589d2e5e4fa2c5943f"
  rest       = "ghcr.io/a-novel/service-json-keys/rest:v2.20.0@sha256:8f519d88468103a831c789f96f7fbe414729d328ef0e82d842c3ba2929453d47"
  rotatekeys = "ghcr.io/a-novel/service-json-keys/jobs/rotatekeys:v2.20.0@sha256:1a36b184c4e5a16fd5ab6607f3df10ad81646abb8a2915f29a7f80ebaf2ee139"
}

secret_versions = {
  app-master-key = 2
}

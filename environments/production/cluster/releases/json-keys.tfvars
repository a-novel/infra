images = {
  database   = "ghcr.io/a-novel/service-json-keys/database:v2.19.0@sha256:bfd3593b5a6ae50e6451bc0a376fd5e1fec76ca0777146acc1454de0f787d4a4"
  grpc       = "ghcr.io/a-novel/service-json-keys/grpc:v2.19.0@sha256:c4aaeef1bb6d5e0b40caa1d79117d446e9ffd02d21a2b5d94af41bdfa1ac54ca"
  migrations = "ghcr.io/a-novel/service-json-keys/jobs/migrations:v2.19.0@sha256:4c6426cc120fcd3f87f381dfbfe204a0160726b21db96aaf1715ce6ab46548d6"
  rest       = "ghcr.io/a-novel/service-json-keys/rest:v2.19.0@sha256:38ec08a253e0c85d855314f3db38d66fcc64260da8f0442a00441eb42bacaf92"
  rotatekeys = "ghcr.io/a-novel/service-json-keys/jobs/rotatekeys:v2.19.0@sha256:96c9fde6a16bb581ffbc730f9d907690a406fa41138eefdad381ed0ee75fbf91"
}

secret_versions = {
  app-master-key = 2
}

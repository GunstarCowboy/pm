#!/usr/bin/env sh
set -eu

cd "$(dirname "$0")/.."
docker build -t pm-mvp .
docker rm -f pm-mvp >/dev/null 2>&1 || true
docker run -d --name pm-mvp --env-file .env -p 8000:8000 pm-mvp

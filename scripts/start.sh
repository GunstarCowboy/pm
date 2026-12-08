#!/usr/bin/env sh
set -eu

cd "$(dirname "$0")/.."
if [ ! -f .env ]; then
  echo "Missing .env in $(pwd); create it with ANTHROPIC_API_KEY first." >&2
  exit 1
fi
mkdir -p data
docker build -t pm-mvp .
docker rm -f pm-mvp >/dev/null 2>&1 || true
docker run -d \
  --name pm-mvp \
  --env-file .env \
  -e DATABASE_PATH=/data/kanban.sqlite3 \
  --mount "type=bind,source=$(pwd)/data,target=/data" \
  -p 8000:8000 \
  pm-mvp

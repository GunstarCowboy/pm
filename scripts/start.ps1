$ErrorActionPreference = "Stop"

Set-Location (Join-Path $PSScriptRoot "..")
if (-not (Test-Path .env)) {
  throw "Missing .env in $PWD; create it with ANTHROPIC_API_KEY first."
}
$dataPath = Join-Path $PWD "data"
New-Item -ItemType Directory -Force -Path $dataPath | Out-Null
docker build -t pm-mvp .
docker rm -f pm-mvp 2>$null
docker run -d `
  --name pm-mvp `
  --env-file .env `
  -e DATABASE_PATH=/data/kanban.sqlite3 `
  --mount "type=bind,source=$dataPath,target=/data" `
  -p 8000:8000 `
  pm-mvp

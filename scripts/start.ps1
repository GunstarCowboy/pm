$ErrorActionPreference = "Stop"

Set-Location (Join-Path $PSScriptRoot "..")
docker build -t pm-mvp .
docker rm -f pm-mvp 2>$null
docker run -d --name pm-mvp --env-file .env -p 8000:8000 pm-mvp

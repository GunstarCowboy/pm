#!/usr/bin/env sh
set -eu

docker rm -f pm-mvp >/dev/null 2>&1 || true

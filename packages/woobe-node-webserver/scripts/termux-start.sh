#!/usr/bin/env bash
#
# Start @woobe/node-webserver on Termux (ARM64, non-root).
# Uses .env when present, otherwise locked defaults (127.0.0.1:7070).

set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

if [ -f .env ]; then
  echo "[start] starting with .env configuration..."
  exec npm run start:env
fi

echo "[start] starting with locked defaults (127.0.0.1:7070)..."
exec npm start

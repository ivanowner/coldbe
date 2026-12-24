#!/usr/bin/env bash
#
# Termux (ARM64) non-root setup for @woobe/node-webserver.
#
# Termux runs as an unprivileged user and its package manager (pkg) needs no
# root. The webserver binds 127.0.0.1:7070 (unprivileged port), so nothing in
# this setup requires elevated permissions.
#
# Usage:
#   bash scripts/termux-setup.sh

set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

# 1. Node.js. On Termux install it via pkg; elsewhere expect it to exist.
if ! command -v node >/dev/null 2>&1; then
  if command -v pkg >/dev/null 2>&1; then
    echo "[setup] installing nodejs/npm via Termux pkg..."
    pkg update
    pkg install -y nodejs npm
  else
    echo "[setup] node not found. Install Node.js 22+ and re-run." >&2
    exit 1
  fi
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "[setup] Node.js >= 22 required, found $(node --version)." >&2
  exit 1
fi
echo "[setup] node $(node --version)"

# 2. Dependencies: the webserver has zero runtime dependencies, so this only
#    materializes the lockfile. It never talks to a package registry for
#    third-party packages.
echo "[setup] npm install (no third-party dependencies)..."
npm install --no-audit --no-fund

# 3. Local configuration. .env is gitignored.
if [ ! -f .env ]; then
  cp .env.example .env
  echo "[setup] created .env from .env.example"
else
  echo "[setup] .env already present, keeping it"
fi

echo
echo "[setup] done. Start the webserver with:"
echo "        bash scripts/termux-start.sh"

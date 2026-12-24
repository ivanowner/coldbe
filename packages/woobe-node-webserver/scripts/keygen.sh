#!/usr/bin/env bash
#
# Generate the replacement key kit after the keysign device was lost.
#
# Produces an ed25519 SSH keypair in keys/ (gitignored). ed25519 keys work
# for both remote login (public key auth) and detached signatures
# (`ssh-keygen -Y sign`), which covers the usual keysign-device use cases.
#
# Keys never enter Git — keys/ is excluded by the repository .gitignore.
# Back the private key up offline; losing it again means a new rotation.
#
# Usage:
#   bash scripts/keygen.sh            # generate if none exist
#   bash scripts/keygen.sh --force    # regenerate even if keys exist

set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
KEYS_DIR="$PWD/keys"

if [ ! -d "$KEYS_DIR" ]; then
  mkdir -p "$KEYS_DIR"
  chmod 700 "$KEYS_DIR"
fi

if [ -e "$KEYS_DIR/ssh_ed25519" ] && [ "${1:-}" != "--force" ]; then
  echo "[keygen] keys already exist in $KEYS_DIR." >&2
  echo "[keygen] remove them first (or pass --force) to rotate." >&2
  exit 1
fi

if ! command -v ssh-keygen >/dev/null 2>&1; then
  echo "[keygen] ssh-keygen not found. On Termux run: pkg install openssh" >&2
  exit 1
fi

ssh-keygen -t ed25519 -f "$KEYS_DIR/ssh_ed25519" -N '' \
  -C "woobe-node-webserver-replacement-$(date +%Y%m%d)"

chmod 600 "$KEYS_DIR/ssh_ed25519"
chmod 644 "$KEYS_DIR/ssh_ed25519.pub"

echo
echo "[keygen] replacement key kit generated:"
echo "         private: $KEYS_DIR/ssh_ed25519        (keep offline, never commit)"
echo "         public:  $KEYS_DIR/ssh_ed25519.pub    (deploy to remote hosts)"
echo
echo "Deploy the public key on the remote (organized, restricted):"
echo "  ssh-copy-id -i keys/ssh_ed25519.pub user@remote-host"
echo "Then verify and rotate away any keys that belonged to the lost device."

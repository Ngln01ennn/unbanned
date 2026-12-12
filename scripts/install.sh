#!/usr/bin/env bash
# Install unbanned and point Claude Code at it (macOS / Linux).
#   1. Checks Node.js >= 20
#   2. npm i -g unbanned   (or the local checkout with --local)
#   3. unbanned setup      (keys are read with masked input, never echoed)
#   4. Backs up ~/.claude/settings.json (timestamped), then unbanned setup claude
# Idempotent. No sudo needed if your npm prefix is user-writable.
#
# Usage: bash scripts/install.sh [--local] [--uninstall]
set -euo pipefail

LOCAL=0
UNINSTALL=0
for arg in "$@"; do
  case "$arg" in
    --local) LOCAL=1 ;;
    --uninstall) UNINSTALL=1 ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

step() { printf '\033[36m==>\033[0m %s\n' "$1"; }

if [ "$UNINSTALL" -eq 1 ]; then
  step "Restoring Claude Code settings"
  if command -v unbanned >/dev/null 2>&1; then unbanned uninstall; fi
  step "Removing the global npm package"
  npm uninstall -g unbanned || true
  echo "Done. Keys and state remain in ~/.unbanned (delete that folder yourself to remove them)."
  exit 0
fi

step "Checking Node.js >= 20"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 20 or newer is required: https://nodejs.org/en/download" >&2
  exit 1
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "Node.js $NODE_MAJOR found; 20 or newer is required: https://nodejs.org/en/download" >&2
  exit 1
fi

if [ "$LOCAL" -eq 1 ]; then
  REPO="$(cd "$(dirname "$0")/.." && pwd)"
  step "Installing unbanned from the local checkout"
  (cd "$REPO" && npm install && npm run build && npm install -g .)
else
  step "Installing unbanned from npm"
  npm install -g unbanned
fi

step "Running unbanned setup (keys are masked, never echoed)"
unbanned setup

SETTINGS="$HOME/.claude/settings.json"
if [ -f "$SETTINGS" ]; then
  STAMP="$(date -u +%Y-%m-%dT%H-%M-%S-000Z)"
  cp "$SETTINGS" "$SETTINGS.unbanned-backup-$STAMP"
  step "Backed up ~/.claude/settings.json"
fi
step "Configuring Claude Code"
unbanned setup claude

cat <<'TXT'

Next: unbanned doctor, then unbanned start, then claude in another terminal.

Codex / OpenCode read the router token from UNBANNED_TOKEN. Add it to your shell profile:
  bash/zsh : export UNBANNED_TOKEN="<token from ~/.unbanned/config.json>"
  fish     : set -Ux UNBANNED_TOKEN "<token from ~/.unbanned/config.json>"
TXT

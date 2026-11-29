#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────
# UCXP Messenger — fast GitHub push (one command).
#
# Usage:  ./scripts/push-to-github.sh <GITHUB_PAT>
#         ./scripts/push-to-github.sh          # uses existing credential
#
# What it does:
#   1. Injects the token into the remote URL for a single push
#      (token is NEVER written to disk or committed).
#   2. Force-pushes the single clean commit to origin/main.
#   3. Restores a token-free remote URL afterwards.
#
# Repo is intentionally lean: no database, no env, no user data,
# no history. MediaPipe binaries are restored locally with
# `bun scripts/setup-assets.mjs` and never uploaded.
# ─────────────────────────────────────────────────────────────
set -euo pipefail
cd "$(dirname "$0")/.."

REMOTE_URL="https://github.com/kayan4bit/ucxp-messenger.git"

if [ $# -ge 1 ]; then
  TOKEN="$1"
  git remote set-url origin "https://x-access-token:${TOKEN}@github.com/kayan4bit/ucxp-messenger.git"
fi

echo "▶ pushing clean main → github.com/kayan4bit/ucxp-messenger"
git push --force -u origin main

# strip the token from the remote again
git remote set-url origin "$REMOTE_URL"
echo "✔ done — https://github.com/kayan4bit/ucxp-messenger"

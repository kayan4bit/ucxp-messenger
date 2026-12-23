#!/bin/sh
# UCXP Messenger — ZCode Sites entrypoint.
# Robust to a read-only package dir: the writable base is the stage
# dir when writable, otherwise $DATA_DIR. The vault (data/) is seeded
# from the package copy so accounts ship with the deployment.
STAGE="$(cd "$(dirname "$0")" && pwd)"
cd "$STAGE"
BASE="$STAGE"
if ! mkdir -p "$BASE/db" 2>/dev/null || [ ! -w "$BASE/db" ]; then
  BASE="${DATA_DIR:-/data}"
  mkdir -p "$BASE/db" "$BASE/data/users" "$BASE/data/groups" "$BASE/data/teams" 2>/dev/null || true
  cp -r "$STAGE/data/." "$BASE/data/" 2>/dev/null || true
fi
mkdir -p "$BASE/db" "$BASE/data/users" "$BASE/data/groups" "$BASE/data/teams" 2>/dev/null || true
export NODE_ENV=production
export PORT="${PORT:-3000}"
export HOSTNAME=0.0.0.0
export DATABASE_URL="file:$BASE/db/custom.db"
export UCXP_PROJECT_ROOT="$BASE"
exec node custom-server.mjs

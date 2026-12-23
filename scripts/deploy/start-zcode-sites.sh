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
# Stable at-rest seal key: team bodies + TOTP secrets stay readable across
# redeploys (the per-boot machine key is ephemeral on this host). Shipped in
# the stage (gitignored; generated once, preserved at .vault-at-rest.key).
if [ -f "$STAGE/.vault-at-rest.key" ]; then
  UCXP_AT_REST_KEY="$(cat "$STAGE/.vault-at-rest.key")"
  export UCXP_AT_REST_KEY
fi
# Durable persistence connector (Postgres vault mirror). The connection
# secret lives only in the stage copy (.persistence.conf, mode 600, NEVER
# committed — gitignored like .env*). Sourced here so the pre-boot
# restore, the runtime bridge daemon and instrumentation all see it.
if [ -f "$STAGE/.persistence.conf" ]; then
  # set -a auto-exports every assignment sourced from the secret file —
  # a plain source only sets a shell variable, which `exec node` would
  # never pass to the app (observed live: configured=false).
  set -a
  . "$STAGE/.persistence.conf"
  set +a
  chmod 600 "$STAGE/.persistence.conf" 2>/dev/null || true
fi
# Realtime sync token (presence push + instant membership revocation).
# Exported so the Next child AND the relay child resolve the SAME value —
# the relay's own file probe points above the stage root, so without this
# export the revoke control boots DISABLED (removed members kept the room).
if [ -f "$STAGE/.sync-token" ]; then
  UCXP_SYNC_TOKEN="$(cat "$STAGE/.sync-token")"
  export UCXP_SYNC_TOKEN
  export UCXP_REVOKE_TOKEN="$UCXP_SYNC_TOKEN"
  chmod 600 "$STAGE/.sync-token" 2>/dev/null || true
fi
export UCXP_PROJECT_ROOT="$BASE"
export UCXP_VAULT_DIR="$BASE/data"
export UCXP_DB_DIR="$BASE/db"
# Encrypted-vault RESTORE before the app boots: the package's data/ is a
# snapshot from build time; Postgres holds everything that happened on the
# live site since. Restoring first means boot hydration rebuilds the
# database from the COMPLETE vault (create-only hydration + fresh DB on
# every deploy). Failures fall through to the packaged snapshot.
if [ -n "$UCXP_PG_URL" ] && [ -f "$STAGE/scripts/pg-vault-bridge.mjs" ]; then
  export UCXP_PG_BRIDGE="$STAGE/scripts/pg-vault-bridge.mjs"
  node "$STAGE/scripts/pg-vault-bridge.mjs" --restore || echo "WARN: pg vault restore failed — using packaged snapshot"
fi
exec node custom-server.mjs

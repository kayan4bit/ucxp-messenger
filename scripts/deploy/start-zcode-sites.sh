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
# Encrypted vault <-> GitHub 'vault' branch connector config (token lives in
# the stage copy only — never committed: .vault-remote.json is gitignored).
if [ -f "$STAGE/.vault-remote.json" ]; then
  export UCXP_VAULT_REMOTE_JSON="$STAGE/.vault-remote.json"
fi
export UCXP_PROJECT_ROOT="$BASE"
# Encrypted-vault RESTORE before the app boots: the package's data/ is a
# snapshot from build time; the vault branch holds everything that happened
# on the live site since. Restoring first means boot hydration rebuilds the
# database from the COMPLETE vault (create-only hydration + fresh DB on
# every deploy). Failures fall through to the packaged snapshot.
if [ -f "$STAGE/.vault-remote.json" ] && [ -f "$STAGE/scripts/vault-bridge.mjs" ]; then
  node "$STAGE/scripts/vault-bridge.mjs" --restore || echo "WARN: vault restore failed — using packaged snapshot"
fi
exec node custom-server.mjs

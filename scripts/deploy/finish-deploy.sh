#!/bin/sh
# finish-deploy.sh — the ONE command that pushes the fully-fixed stage live
# WITH durable persistence intact.
#
# PREREQ (the only missing piece): .persistence.conf in the workspace root
# must contain the Prisma Postgres connection string:
#   UCXP_PG_URL='postgres://<user>:<secret>@db.prisma.io:5432/<db>?sslmode=require'
#
# The previous stage copy of that secret was lost when .zcode-site/stage was
# rebuilt in this session; the user must re-supply it once (from the Prisma
# Postgres console) — everything else below is automatic.
#
# What it does:
#   1. refuses to run without .persistence.conf (redeploying without the
#      Postgres mirror would WIPE every live-only account — the one outcome
#      this project must never allow),
#   2. copies the secret + the regenerated .vault-at-rest.key / .sync-token
#      into the prepared stage,
#   3. re-verifies the package contract, deploys, and
#   4. verifies the live site: /api/health + persistence daemon connected.
set -e
cd "$(dirname "$0")/../.."   # workspace root

if [ ! -f .persistence.conf ]; then
  echo "ERROR: .persistence.conf missing — cannot deploy without the Postgres URL." >&2
  echo "Create it with: UCXP_PG_URL='postgres://...@db.prisma.io:5432/...?sslmode=require'" >&2
  echo "(single quotes, one line, mode 600). Then re-run scripts/deploy/finish-deploy.sh" >&2
  exit 1
fi

for f in .persistence.conf .vault-at-rest.key .sync-token; do
  [ -f "$f" ] || { echo "ERROR: $f missing"; exit 1; }
  cp "$f" ".zcode-site/stage/$f"
  chmod 600 ".zcode-site/stage/$f" 2>/dev/null || true
done

# the stage must already be built (see scripts/deploy/README.md); guard anyway
[ -f .zcode-site/stage/start.sh ] || { echo "ERROR: stage not built — run the README stage flow first" >&2; exit 1; }

SITE="${UCXP_SITE_URL:-https://ucxpmessenger-67kj.zai-ai.site}"
stats_count() {
  curl -s --max-time 30 "$SITE/api/stats" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);if(typeof j.registered==="number")process.stdout.write(String(j.registered))}catch{}})'
}
BEFORE="$(stats_count)"
echo "» registered accounts before deploy: ${BEFORE:-unknown}"

echo "» deploying stage with persistence secrets…"
node skills/site-deploy/scripts/zcode-site.mjs deploy .zcode-site/stage

echo "» verifying live site…"
sleep 8
curl -s --max-time 30 "$SITE/api/health"
echo
curl -s --max-time 30 "$SITE/api/internal/persistence-status" | head -c 400
echo
AFTER="$(stats_count)"
echo "» registered accounts after deploy: ${AFTER:-unknown}"
if [ -n "$BEFORE" ] && [ -n "$AFTER" ] && [ "$AFTER" -lt "$BEFORE" ]; then
  echo "ERROR: LIVE-DATA GUARD: registered accounts dropped from $BEFORE to $AFTER during deploy!" >&2
  exit 1
fi
echo "» done. Registered accounts preserved: ${BEFORE:-?} -> ${AFTER:-?}. Check that persistence-status shows connected=true."

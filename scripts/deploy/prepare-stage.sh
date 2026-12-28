#!/bin/sh
# prepare-stage.sh — rebuild the ZCode Sites stage per scripts/deploy/README.md,
# minus the owner-only secrets (.persistence.conf must be re-supplied by the
# owner; .vault-at-rest.key / .sync-token are generated fresh and preserved
# for the finish-deploy.sh run).
set -e
cd "$(dirname "$0")/../.."

echo "» 1/6 stage skeleton from the standalone build"
rm -rf .zcode-site/stage
mkdir -p .zcode-site/stage
cp -r .next/standalone/. .zcode-site/stage/
rm -f .zcode-site/stage/dev.log
rm -f .zcode-site/stage/.env
# NEVER-SHIP STRIP (belt & braces — the tracing excludes cover these too,
# but the package check is the last line of defense):
#   .git/    — repo history (≈300 MB; build-info falls back to UCXP_GIT_SHA)
#   skills/  — agent tooling that happens to live in the workspace
#   upload/  — sandbox uploads (PRIVACY: nothing here may ever ship)
#   db/      — the local fallback SQLite (Postgres is primary; a fresh
#              container bootstraps its own file if it ever falls back)
rm -rf .zcode-site/stage/.git .zcode-site/stage/skills .zcode-site/stage/upload
if [ -d .zcode-site/stage/db ]; then
  find .zcode-site/stage/db -mindepth 1 -delete 2>/dev/null || true
fi
# Durable PostgreSQL store: the operator's .persistence.conf (gitignored)
# carries DATABASE_URL for the remote Prisma Postgres. src/lib/db.ts reads
# it at boot — it must ride along so the deployed site reaches the database.
if [ -f .persistence.conf ]; then
  cp .persistence.conf .zcode-site/stage/.persistence.conf
  chmod 600 .zcode-site/stage/.persistence.conf
  echo "   .persistence.conf staged (remote PostgreSQL store)"
fi

echo "» 2/6 trim below the 200 MB package limit"
(cd .zcode-site/stage/node_modules/@prisma/client/runtime 2>/dev/null && \
  rm -f query_engine_bg.{postgresql,mysql,cockroachdb,sqlserver,mongodb}.* \
        query_compiler_bg.{postgresql,mysql,cockroachdb,sqlserver,mongodb}.* ) || true
rm -rf .zcode-site/stage/node_modules/@next/swc-linux-x64-musl

echo "» 3/6 relay bundle + server + entrypoint"
mkdir -p .zcode-site/stage/scripts
cp scripts/pg-vault-bridge.mjs .zcode-site/stage/scripts/
bun build mini-services/erkama-realtime/index.ts --target=node --outfile .zcode-site/stage/relay.mjs
cp scripts/deploy/custom-server.mjs .zcode-site/stage/
cp scripts/deploy/start-zcode-sites.sh .zcode-site/stage/start.sh

echo "» 4/6 vault seed (remove nested traced copy first)"
rm -rf .zcode-site/stage/data
cp -r data .zcode-site/stage/data

echo "» 5/6 fresh stable secrets (preserved for finish-deploy.sh)"
if [ ! -f .vault-at-rest.key ]; then
  head -c 32 /dev/urandom | od -An -tx4 | tr -d ' \n' > .vault-at-rest.key
  echo "   generated new .vault-at-rest.key (live site currently runs an ephemeral key)"
fi
if [ ! -f .sync-token ]; then
  head -c 24 /dev/urandom | base64 | tr -d '/+=' > .sync-token
  echo "   generated new .sync-token"
fi

echo "» 6/6 source archive for the owner-only release download route"
node scripts/make-release-zip.mjs && cp ucxp-source.zip .zcode-site/stage/

echo "» stage ready: $(du -sh .zcode-site/stage | cut -f1), $(find .zcode-site/stage -type f | wc -l) files"
if [ -f .zcode-site/stage/.persistence.conf ]; then
  echo "» .persistence.conf staged — remote PostgreSQL store configured"
else
  echo "» WARNING: no .persistence.conf — the stage will boot on local SQLite (non-durable)"
fi

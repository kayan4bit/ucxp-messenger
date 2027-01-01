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

# SYMLINK DEREFERENCE (2026-12-29 outage, part 2): the Next standalone
# trace places .next/node_modules/@prisma/client-<hash> as a SYMLINK to
# node_modules/@prisma/client. The zcode-site packer walks directories
# by REALPATH with a visited-set: it descends through the symlink first
# (.next sorts before node_modules), records every file under the
# .next/... name, then DEDUP-SKIPS the REAL node_modules/@prisma — the
# package ships without it and the platform's generated client fails to
# resolve '@prisma/client/runtime/library.js' (every route 500s, the
# instrumentation hook cannot load). Dereference such symlinks into
# real copies so both paths have distinct realpaths and both ship.
find .zcode-site/stage/.next/node_modules -type l 2>/dev/null | while read -r lnk; do
  TARGET="$(readlink -f "$lnk")"
  if [ -n "$TARGET" ] && [ -e "$TARGET" ]; then
    rm "$lnk"
    cp -r "$TARGET" "$lnk"
    echo "   dereferenced $(basename "$lnk") (was a symlink into node_modules)"
  fi
done

echo "» 3/6 relay bundle + server + entrypoint"
mkdir -p .zcode-site/stage/scripts
cp scripts/pg-vault-bridge.mjs .zcode-site/stage/scripts/
cp scripts/preboot-data-guard.mjs .zcode-site/stage/scripts/
mkdir -p .zcode-site/stage/scripts/lib
cp scripts/lib/data-safety.mjs .zcode-site/stage/scripts/lib/
bun build mini-services/erkama-realtime/index.ts --target=node --outfile .zcode-site/stage/relay.mjs
cp scripts/deploy/custom-server.mjs .zcode-site/stage/
cp scripts/deploy/start-zcode-sites.sh .zcode-site/stage/start.sh

# STATIC CHUNKS (2026-12-29 outage, part 3): the Next standalone output
# does NOT include .next/static — the docs require copying it next to the
# standalone server. Without it every /_next/static/* 404s, the client
# never hydrates and the app is a dead SSR shell (pages render, tabs and
# forms dead). Copy the build's static chunks into the stage's .next/.
rm -rf .zcode-site/stage/.next/static
cp -r .next/static .zcode-site/stage/.next/static

# PUBLIC ASSETS (2027-01-01): the standalone output does NOT include
# public/ either. `npm run build` copies it, but the established
# production build command (NODE_OPTIONS=... next build --webpack) does
# not — so the stage shipped without robots.txt, manifest.webmanifest,
# the sw.js service worker and the landing gallery screenshots
# (/screens/*.jpg all 404'd in production). Copy explicitly; idempotent.
if [ -d public ]; then
  rm -rf .zcode-site/stage/public
  cp -r public .zcode-site/stage/public
  echo "   public/ staged ($(find public -type f | wc -l | tr -d ' ') files)"
fi

# PRISMA RUNTIME SHIM (2026-12-29 outage): the generated client
# node_modules/.prisma/client/index.js does an EXTERNAL require of
# '@prisma/client/runtime/library.js' — Next output tracing does not
# follow external requires, so after a fresh dependency reinstall the
# stage shipped without it, the instrumentation hook failed to load
# and every app route answered HTTP 500 on the platform. Ship the
# runtime files explicitly (tiny, only the library dialect is used).
mkdir -p .zcode-site/stage/node_modules/@prisma/client/runtime
for f in library.js library.mjs; do
  if [ -f "node_modules/@prisma/client/runtime/$f" ]; then
    cp "node_modules/@prisma/client/runtime/$f" ".zcode-site/stage/node_modules/@prisma/client/runtime/$f"
  else
    echo "WARN: @prisma/client/runtime/$f missing from node_modules — run prisma generate" >&2
  fi
done

echo "» 4/6 vault seed (remove nested traced copy first)"
rm -rf .zcode-site/stage/data
cp -r data .zcode-site/stage/data
# DATA SAFETY: live account vault files are NOT a deploy artifact. Ship no
# users/groups/teams snapshots so a fresh host can never resurrect old accounts.
rm -rf .zcode-site/stage/data/users .zcode-site/stage/data/groups \
       .zcode-site/stage/data/teams .zcode-site/stage/data/.sealed \
       .zcode-site/stage/data/index.jsonc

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

# BUILD PROVENANCE (2027-01-01): the stage ships without .git, so
# /api/build-info answered commit:"unknown" in production. Bake the
# repo's HEAD + schema/lock hashes into a tiny .build-info.json the
# route reads as a fallback (UCXP_GIT_SHA env still overrides).
BUILD_COMMIT="$(git rev-parse HEAD 2>/dev/null || echo unknown)"
SCHEMA_HASH="$(sha256sum prisma/schema.prisma 2>/dev/null | cut -d' ' -f1 || echo unavailable)"
LOCK_HASH="$(sha256sum bun.lock 2>/dev/null | cut -d' ' -f1 || echo unavailable)"
printf '{"commit":"%s","schemaHash":"%s","lockHash":"%s"}\n' \
  "$BUILD_COMMIT" "$SCHEMA_HASH" "$LOCK_HASH" > .zcode-site/stage/.build-info.json
echo "   .build-info.json staged (commit ${BUILD_COMMIT} *)"

echo "» stage ready: $(du -sh .zcode-site/stage | cut -f1), $(find .zcode-site/stage -type f | wc -l) files"
if [ -f .zcode-site/stage/.persistence.conf ]; then
  echo "» .persistence.conf staged — remote PostgreSQL store configured"
else
  echo "» WARNING: no .persistence.conf — the stage will boot on local SQLite (non-durable)"
fi

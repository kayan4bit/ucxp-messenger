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
echo "» MISSING for deploy: .persistence.conf (owner must re-supply UCXP_PG_URL)"

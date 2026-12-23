# Single-port deployment bridge (ZCode Sites)

The cloud runtime exposes ONE port (3000). The browser's realtime contract
is socket.io at path '/' with the gateway marker `?XTransformPort=3005`.
`custom-server.mjs` reproduces the gateway routing in-process:

  marker polling / marker WebSocket upgrades  -> 127.0.0.1:3005 (relay child)
  everything else (pages, API, assets)        -> 127.0.0.1:3001 (Next standalone)

Children (one lifecycle, auto-restart):
  relay.mjs  — mini-services/erkama-realtime bundled for Node:
               bun build mini-services/erkama-realtime/index.ts --target=node \
                 --outfile <stage>/relay.mjs
  server.js  — the unmodified Next standalone server (PORT=3001)

Stage build (from the repo root, after `bun run build`):
  rm -rf .zcode-site/stage && mkdir -p .zcode-site/stage
  cp -r .next/standalone/. .zcode-site/stage/
  rm -f .zcode-site/stage/dev.log .zcode-site/stage/.env*
  # trim below the 200 MB package limit (unused Prisma dialect engines,
  # musl swc, demo video)
  (cd .zcode-site/stage/node_modules/@prisma/client/runtime && \
    rm -f query_engine_bg.{postgresql,mysql,cockroachdb,sqlserver,mongodb}.* \
          query_compiler_bg.{postgresql,mysql,cockroachdb,sqlserver}.*)
  rm -rf .zcode-site/stage/node_modules/@next/swc-linux-x64-musl
  cp scripts/deploy/custom-server.mjs scripts/deploy/relay-bundle.mjs .zcode-site/stage/
  cp scripts/deploy/start-zcode-sites.sh .zcode-site/stage/start.sh
  node skills/site-deploy/scripts/zcode-site.mjs deploy .zcode-site/stage

Env (no secrets needed for the base app):
  UCXP_NEXT_INTERNAL_PORT (3001) · UCXP_REALTIME_PORT (3005)
  UCXP_SOCKET_AUTH_URL is set by the bridge to the internal Next port.

Live verification contract:
  curl /api/health -> {"status":"ok",...}
  socket.io connect to /?XTransformPort=3005 -> connect + erk:auth:error on
  an invalid token (proves the full bridge + relay + auth loop).


## Encrypted vault branch (durability loop)

`vault` = the dedicated GitHub branch holding ONLY the encrypted vault
(data/: user identity/mailbox files, team files, groups, index). The live
deployment and the operator workspace stay in sync through it:

  live signup  → vault-bridge pushes the encrypted files to the vault branch (seconds)
  vault branch → operator workspace pulls them within seconds (local bridge)
  redeploy     → start.sh restores the vault branch BEFORE boot → hydration
                 rebuilds every account (verified: users survive redeploys)

Config (never committed — .gitignore):
  .vault-remote.json   owner/repo/branch/token (token from the git remote URL)
  .vault-at-rest.key   stable seal key so sealed team data survives redeploys

Both files ship in the stage (the stage is gitignored). Local supervision:
watchdog.sh restarts vault-bridge.mjs like git-autosync.mjs. Message
content is E2EE ciphertext by design; team bodies sealed at rest; account
rows carry handle/display name/public keys (public by design — needed for
login and discovery), never message plaintext.

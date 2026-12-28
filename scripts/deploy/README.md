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
  mkdir -p .zcode-site/stage/scripts
  cp scripts/pg-vault-bridge.mjs .zcode-site/stage/scripts/
  bun build mini-services/erkama-realtime/index.ts --target=node \
    --outfile .zcode-site/stage/relay.mjs
  cp scripts/deploy/custom-server.mjs .zcode-site/stage/
  cp scripts/deploy/start-zcode-sites.sh .zcode-site/stage/start.sh
  # The standalone output already contains a traced data/ snapshot — cp -r
  # INTO it would nest the real vault one level deeper (data/data/…) and the
  # bridge would then mirror "data/…" keys (observed). Remove, then copy.
  rm -rf .zcode-site/stage/data
  cp -r data .zcode-site/stage/data        # packaged snapshot (seed)
  cp .persistence.conf .vault-at-rest.key .zcode-site/stage/
  chmod 600 .zcode-site/stage/.persistence.conf .zcode-site/stage/.vault-at-rest.key
  # full source archive for the owner-only live release download route
  node scripts/make-release-zip.mjs && cp ucxp-source.zip .zcode-site/stage/
  node skills/site-deploy/scripts/zcode-site.mjs deploy .zcode-site/stage

Env (no secrets needed for the base app):
  UCXP_NEXT_INTERNAL_PORT (3001) · UCXP_REALTIME_PORT (3005)
  UCXP_SOCKET_AUTH_URL is set by the bridge to the internal Next port.

Live verification contract:
  curl /api/health -> {"status":"ok",...}
  socket.io connect to /?XTransformPort=3005 -> connect + erk:auth:error on
  an invalid token (proves the full bridge + relay + auth loop).


## Postgres vault durability loop

The encrypted vault (data/: user identity/mailbox files, team files,
groups, index) mirrors to the hosted Postgres database so every account
survives the platform's ephemeral disks:

  live signup  → pg-vault-bridge upserts the encrypted files into Postgres
                 (seconds); deletions propagate as row deletes
  redeploy     → start.sh restores the vault from Postgres BEFORE boot →
                 hydration rebuilds every account (verified: users survive
                 total wipes)
  two-way      → remote changes are adopted when the local copy is
                 untouched, so hosts stay in lockstep

Config (never committed — .gitignore):
  .persistence.conf    UCXP_PG_URL connection string (stage-only delivery)
  .vault-at-rest.key  stable seal key so sealed team data survives redeploys

Both files ship in the stage (the stage is gitignored). Local supervision:
watchdog.sh restarts pg-vault-bridge.mjs. Message content is E2EE ciphertext
by design; team bodies sealed at rest; account rows carry handle/display
name/public keys (public by design — needed for login and discovery), never
message plaintext. The Postgres rows hold the SAME encrypted blobs — no
plaintext user data ever leaves the host.

## REDEPLOY SAFETY WARNING (added 2026-12-27)

The stage REQUIRES these owner-only files, and the workspace copies were
lost in the 2026-12-27 session:

- `.persistence.conf`  — RECOVERED (regenerated from POSTGRES-CONNECTION.txt,
  mode 600). Restores the vault mirror from Postgres pre-boot.
- `.vault-at-rest.key` — **NOT recoverable from outside the running
  container.** It exists only at /app/.vault-at-rest.key in the live
  deployment. Without it, UCXP_AT_REST_KEY is unset, the boot generates a
  fresh machine key, and every value sealed with the LIVE key (sealed team
  bodies, TOTP secrets) becomes UNREADABLE after the redeploy.
- `.sync-token` — regenerable; a fresh token just re-pairs presence revoke.

Before ANY future redeploy: extract `.vault-at-rest.key` from the live
container first (owner shell access), or consciously accept that sealed
at-rest data is lost and users must re-enter TOTP/team secrets.

## Status 2026-12-28 10:10 UTC (fake-account purge + clean redeploy)

- `.persistence.conf` — RECOVERED from the /tmp workspace copy (POSTGRES-CONNECTION.txt), mode 600.
- `.sync-token` — REGENERATED (root + db/sync/sync-token, 0600).
- `.vault-at-rest.key` — STILL unavailable (live-container only). Shipped WITHOUT it after verifying the restored vault contains NO at-rest-sealed keeper data: teams/ucxp has zero messages, no TOTP enabled anywhere, personal mailboxes are client-side E2EE (key-independent). Fresh machine key is harmless this time.
- FAKE ACCOUNTS PURGED in the Postgres mirror directly (78 rows tombstoned: 26 test users, 8 test teams, 2 test groups). Live rows left: ucxpproject (owner), kayan_erkama_real, memo (Mehmet), teams/ucxp (manager ucxpofficial + member mehmet). Restore skips tombstones, so they can never resurrect.
- index.jsonc rewritten in Postgres with keepers only + recomputed digest.
- FIXED LATENT BOOT BUG: src/lib/db-bootstrap.ts was stale (missing User.pqPubKey / Team.currentKeyEpoch) — a fresh empty SQLite failed hydration with P2022. Regenerated via gen-db-bootstrap.mjs (99 statements). ALWAYS regenerate after schema changes.

## Status 2026-12-28 (calls/revocation wave)

- `.persistence.conf` — present (mode 600).
- `.sync-token` — REGENERATED and present (workspace root + durable copy at
  `db/sync/sync-token`, both git-ignored, 0600). The local relay control
  port (:3006) is live; `tests/relay-revoke` 13/13 — removed members are
  evicted instantly and can no longer inject traffic.
- `.vault-at-rest.key` — STILL MISSING from the workspace (live-container
  only). Do NOT run finish-deploy.sh until the owner extracts it.
- Stage rebuilt from commit e0cf41a0 and validated with
  `zcode-site.mjs check` (status live, HTTP 200, vault hydration OK).
  Ship it with: `sh scripts/deploy/finish-deploy.sh`.

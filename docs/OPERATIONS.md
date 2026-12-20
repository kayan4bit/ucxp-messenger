# UCXP MESSENGER — OPERATIONS (setup / deployment / maintenance)

## 1. Local development

```bash
bun install                 # deps
bun run db:push             # sync prisma/schema.prisma → db/custom.db + generate client
bun run dev                 # next dev -p 3000 (tee dev.log) — keep running in background
cd mini-services/erkama-realtime && bun run dev   # relay on :3005 (bun --hot)
bun run lint                # eslint (flat config)
bunx tsc --noEmit           # strict typecheck
```

- `DATABASE_URL` lives in `.env` (absolute path `file:/home/z/my-project/db/custom.db`).
- **Never** run `bun run build` in the main directory — use an isolated copy:
  ```bash
  rsync -a --exclude node_modules --exclude .next --exclude db --exclude .git \
        --exclude dev.log ./ /tmp/build-dir/ && cd /tmp/build-dir \
        && bun install --frozen-lockfile && bunx next build
  ```
- Prisma client regeneration requires a dev-server restart to take effect
  (a running server keeps the old generated client — documented failure mode:
  `Cannot read properties of undefined (reading 'findFirst')` after a schema push).

## 2. Deployment (platform)

1. Commit → the platform packages the workspace (standalone build + db/ + start.sh).
2. Live boot (`start.sh`): `bun next-service-dist/server.js` with
   `DATABASE_URL=file:/app/db/custom.db` (packaged DB), then Caddy on :81.
3. Health gates: packaged DB must exist (boot aborts otherwise); the Next
   process must survive its first second.
4. **Before every commit that ships db/custom.db**: checkpoint WAL
   (`PRAGMA wal_checkpoint(TRUNCATE)` — see scripts/ or a bun one-liner).
   `db/custom.db-wal`/`-shm` are untracked on purpose: shipping a stale WAL
   into a fresh deploy was the corruption vector behind db/sync/corrupt-backup-20261123.
5. Deploy-failure triage: check `/tmp/boot-timeline.log` (sandbox reboot mid-deploy
   is the known killer), then simulate the package locally
   (`/tmp/build_fullstack_*/next-service-dist` boot with the packaged DB on a
   spare port) before touching code.

## 3. Maintenance playbook

| Task | Command / action |
|---|---|
| User count / integrity | `bun scripts/check-users-now.mjs` / `verify-db-state.mjs` |
| Ledger chain verify | `bun scripts/verify-db-state.mjs` (hash-chain walk) |
| Remove an account (owner op) | `bun scripts/remove-account.mjs <username>` (tombstone + disk mirror purge) |
| Purge public communities | `bun scripts/remove-account.mjs --purge-communities` |
| Live→workspace sync status | `cat db/sync/auto-sync-status.json` |
| Restart relay | `cd mini-services/erkama-realtime && bun run dev` (bun --hot autoreloads) |
| Reset a privacy row to defaults | `DELETE FROM PrivacySetting WHERE userId=…` (recreated lazily) |
| Media GC | automatic at boot + periodic (`src/lib/media-gc.ts`) |
| Session TTL | enforced per request; expired rows purged on access |

## 4. Verification harnesses (run before declaring anything done)

```bash
bun scripts/privacy-enforcement-test.mjs   # 20/20 server privacy gates + TOTP RFC 6238
bun scripts/real-accounts-test.mjs         # crypto proofs, API surface, relay E2E, 5GB pipeline
bun scripts/verify-ratchet.mjs             # Megolm ratchet vectors (db/sync/verify-ratchet.mjs)
bunx tsc --noEmit && bun run lint          # static gates
# isolated production build (deploy artifact proof) — see §1
```

## 5. Backup / recovery

- `db/custom.db` + `db/accounts/*.json` + `db/groups|messages/*.json` are the
  full state; the boot reconcile replays ledger+mirrors after any DB loss.
- `.ucxpaccount` / `.ucxpbak` exports are user-held recovery artifacts.
- Corrupt-DB recovery tooling lives in `db/sync/recovery-*.mjs` (used during the
  2026-11-23 rebuild; kept as a runbook).

## 6. Known operational constraints

- Single port externally (Caddy) — services must use `?XTransformPort=`
  (pinned to 3000/3005) — see Caddyfile audit M-5 note.
- The erkama parallel UI variant is unwired; audit fixes are ported there but
  new features (privacy system) are implemented for the live ucxp surface only.
- WebAuthn passkeys require a secure context + platform authenticator; the
  sandbox preview may not expose one (graceful degradation, TOTP is the primary
  2FA path).

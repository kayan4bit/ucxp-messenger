# UCXP MESSENGER — OPERATIONS (setup / deployment / maintenance)

## 1. Local development

```bash
npm ci                      # dependencies
npm run db:generate         # Prisma client
npm run db:migrate:deploy   # apply committed PostgreSQL migrations
npm run dev                 # Next.js dev server on :3000
cd mini-services/erkama-realtime && bun run dev   # relay on :3005 (bun --hot)
npm run lint                # eslint (flat config)
npx tsc --noEmit            # strict typecheck
```

- `DATABASE_URL` is the Supabase transaction-pooler URL used by the app. Add
  `pgbouncer=true&connection_limit=1` for the Prisma runtime on the free tier.
- `DIRECT_URL` is the direct PostgreSQL connection (or Supabase session pooler)
  used only by Prisma migrations. Add `sslmode=require` to both URLs.
- Keep both URLs private. The Supabase publishable key is not a database
  credential and is not used by this server-side Prisma integration.
- **Never** run `bun run build` in the main directory — use an isolated copy:
  ```bash
  rsync -a --exclude node_modules --exclude .next --exclude db --exclude .git \
        --exclude dev.log ./ /tmp/build-dir/ && cd /tmp/build-dir \
        && bun install --frozen-lockfile && bunx next build
  ```
- Prisma client regeneration requires a dev-server restart to take effect
  (a running server keeps the old generated client — documented failure mode:
  `Cannot read properties of undefined (reading 'findFirst')` after a schema push).

## 2. Supabase, Render, and Railway deployment

The app's HTTPS origin (`https://ucxpmessenger.space-z.ai/`) is not a database
URL. Supabase PostgreSQL is the canonical store. The Prisma datasource uses
`DATABASE_URL` for pooled application traffic and `DIRECT_URL` for migrations.
Do not use the Supabase publishable/anon key as either URL.

1. In Supabase, open **Connect** and copy the transaction-pooler URI for
   `DATABASE_URL` and a direct/session connection URI for `DIRECT_URL`. Replace
   the password placeholder with the database password, URL-encode special
   characters, and require TLS (`sslmode=require`). On the free tier keep the
   Prisma pool small (`connection_limit=1`); use the documented PgBouncer
   parameters with the transaction pooler.
2. Set both variables, plus `UCXP_SYNC_TOKEN`, in the host's secret-variable
   settings. Never commit `.env` or paste database URLs into source control.
3. Before deploying, review and manually apply the committed migrations from a
   trusted environment with the production `DATABASE_URL` and `DIRECT_URL`
   configured: `npx prisma migrate deploy`. This command changes the database;
   take a backup and approve the migration before running it. Render and
   Railway only build and start the app; they do not apply migrations.
   Then check the public `/api` health route. The user-specific `/api/status`
   endpoint is not a hosting health check. Keep one app replica: the realtime
   relay and local recovery/upload files are not shared across instances.
4. Confirm the `/api` health route, register a staging account, and verify its
   `User` row in Supabase. Then restart/redeploy, verify login and the
   authenticated `/api/status` feed before inviting users.

The free app-hosting tiers do not provide durable local disks. PostgreSQL
records persist in Supabase, but encrypted recovery mirrors and large-upload
files under `db/` do not survive a fresh Render/Railway instance. Keep the
uploads feature on a host with a persistent volume or add private object
storage before relying on large media across redeploys. Free services can also
sleep; Supabase free projects may pause when inactive. Availability and storage
quotas depend on the providers' current plans.

Create new migrations locally with `npm run db:migrate` and commit the
generated `prisma/migrations/` files. `npx prisma migrate deploy` is a
production-changing operation: review and approve it, back up Supabase, then
run it manually. Never use `prisma db push` against production.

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

- Supabase PostgreSQL is canonical; schedule/verify backups using the Supabase
  project tools. The local `db/` snapshots are a secondary recovery path, not a
  substitute for database backups.
- `.ucxpaccount` / `.ucxpbak` exports are user-held recovery artifacts.
- Never restore an old snapshot over a newer production database without
  reconciling account tombstones and ledger chains first.

## 6. Known operational constraints

- Single port externally (Caddy) — services must use `?XTransformPort=`
  (pinned to 3000/3005) — see Caddyfile audit M-5 note.
- The erkama parallel UI variant is unwired; audit fixes are ported there but
  new features (privacy system) are implemented for the live ucxp surface only.
- WebAuthn passkeys require a secure context + platform authenticator; the
  sandbox preview may not expose one (graceful degradation, TOTP is the primary
  2FA path).

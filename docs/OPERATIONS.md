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
bun scripts/audit-ratchet-test.mjs          # ratchet roundtrip + out-of-order vectors (in-order, late, no-key-loss)
bunx tsc --noEmit && bun run lint          # static gates
# isolated production build (deploy artifact proof) — see §1
```

Environment-dependent harnesses — they run against pre-seeded identities on a
populated deployment database and create no accounts themselves:
`scripts/privacy-enforcement-test.mjs` needs `@ucxp` + `@kay`,
`scripts/real-accounts-test.mjs` needs `@ghost` + `@kayan`. On a fresh database
(with only throwaway accounts) they cannot run; use the always-runnable suites
instead: `test:rls`, `test:e2e`, `tests/api-security-e2e.mjs`, `tests/realtime.mjs`,
`tests/relay-auth-timeout.mjs`, `scripts/audit-ratchet-test.mjs`.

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

---

## 7. Environment variables (exact names)

Set these in the host dashboard / secret store. `.env.example` is the canonical
list; never commit real values.

| Name | Required | Scope | Notes |
| --- | --- | --- | --- |
| `DATABASE_URL` | yes | server | Pooled (PgBouncer, port 6543). Add `?pgbouncer=true&connection_limit=1` for Prisma on small plans. |
| `DIRECT_URL` | yes (migrations) | server | Direct connection (port 5432). Only `prisma migrate` uses it. |
| `NEXT_PUBLIC_SUPABASE_URL` | optional | browser | Public project URL. Not a credential. |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | optional | browser | Public publishable/anon key. Grants no table access (RLS denies by default). |
| `SUPABASE_SERVICE_ROLE_KEY` | optional | **server only** | Only if Supabase Storage/admin API is enabled. Never `NEXT_PUBLIC_*`, never logged. |
| `UCXP_SYNC_TOKEN` | yes for operator endpoints | server | Guards `/api/account/durability`, `/api/self-heal`, `/api/owner/*`. `openssl rand -hex 32`. |
| `UCXP_AT_REST_KEY` | strongly recommended | server | AES-256-GCM key for TOTP secrets and team message bodies. Without it the key lives in `db/.machine-key` and dies with a diskless container. |
| `UCXP_DISK_MIRROR` | optional | server | `1` enables `db/` recovery mirrors + boot hydration. Requires a persistent volume. |
| `UCXP_UPLOAD_STORAGE` | optional | server | `disk` enables chunked disk uploads. Without it those routes return 503 and small media is stored in Postgres. |
| `UCXP_VAPID_PUBLIC_KEY` / `UCXP_VAPID_PRIVATE_KEY` / `UCXP_VAPID_SUBJECT` | optional | server | Web push. |
| `UCXP_ALLOWED_ORIGINS` | optional | server | Extra trusted origins for the same-origin guard. |
| `NEXT_PUBLIC_REALTIME_URL` | optional | browser | socket.io relay (`mini-services/erkama-realtime`). |
| `UCXP_AI_BASE_URL` | optional | **server only** | OpenAI-compatible base URL (e.g. `https://api.openai.com/v1`). The AI drafting control stays hidden unless this **and** `UCXP_AI_API_KEY` are set. |
| `UCXP_AI_API_KEY` | optional | **server only** | Provider key. Read only inside `/api/ai/assist`; never `NEXT_PUBLIC_*`, never returned to the client, never logged. |
| `UCXP_AI_MODEL` | optional | server | Model name for drafting (default `gpt-4o-mini`). |

Where to set them:

- **Render** — Service → Environment (or `render.yaml` `sync: false` entries).
- **Railway** — Service → Variables.
- **Vercel** — Project → Settings → Environment Variables (Production + Preview).
- **Fly.io** — `fly secrets set NAME=value`.
- **Docker / Coolify / Koyeb / HF Spaces** — container env vars / `.env` next to `docker-compose.yml`.

## 8. Teams workspaces

Routes:

| Route | Purpose |
| --- | --- |
| `/team/signup` | create a workspace; creator becomes the single manager |
| `/team/signin` | sign in with `username@team` |
| `/team/console` | manager console: provision, approve, suspend, reset, remove, transfer, retention, audit |
| `/team/chat` | member chat: channels, replies, self-destruct TTL, delete |

API: `/api/team/auth/{signup,signin,signout,password}`, `/api/team/{me,members,members/[id],settings,transfer,audit}`,
`/api/team/conversations`, `/api/team/conversations/[id]/{messages,messages/[messageId],read,members}`.

Isolation and governance guarantees (each one is covered by a test):

1. Team identities live in `TeamMember`, never in `User`; sessions are a separate
   cookie (`ucxp_team_session`) and a separate table (`TeamSession`).
2. Every query is scoped by `teamId` taken from the session, never from the request.
3. Exactly one `MANAGER` per team — enforced by a partial unique index — and the
   last manager cannot be deleted or demoted (guard trigger).
4. Manager-only operations are refused twice: the API returns 403 and the
   database RPC raises `insufficient_privilege`.
5. Messages are member-scoped: non-members get 403/404 before any row is read, and
   `senderId` always comes from the session, so a member cannot post as someone else.
6. Team message bodies are end-to-end encrypted (`bodyFormat = 'e2ee-v1'`) under
   the workspace channel key once the manager unlocks the workspace; the server
   stores ciphertext only and rejects plaintext sends afterwards. Legacy
   `sealed-v1` rows (pre-E2EE workspaces) remain at-rest sealed. See
   `docs/TEAMS-E2EE.md`.

## 9. Migration procedure (approval-gated)

Migrations are versioned SQL under `prisma/migrations/`. **Never** use
`prisma db push` and never edit production by hand.

```bash
# 1. Validate the schema and inspect what would change
npm run db:validate
npx prisma migrate status            # uses DIRECT_URL

# 2. Apply to a disposable database first (never production)
export DIRECT_URL='postgresql://.../preview'
npx prisma migrate deploy

# 3. Prove the policies with real PostgreSQL roles
DATABASE_URL="$DIRECT_URL" npm run test:rls

# 4. Review the exact SQL, then apply to production after approval
psql "$DIRECT_URL" -f prisma/migrations/<name>/migration.sql
# or, with approval: DIRECT_URL='postgresql://.../production' npx prisma migrate deploy

# 5. Verify readiness on the deployed instance
curl -fsS https://<host>/api/health | jq
```

Current migrations:

| Migration | Effect |
| --- | --- |
| `20261220170000_postgresql_initial` | baseline PostgreSQL schema |
| `20261220173500_public_api_lockdown` | revokes direct REST access (needs Supabase roles/`auth.uid()`) |
| `20261220180000_teams_and_profiles` | `Profile` (Supabase identity bridge) + teams tables |
| `20261220181000_rls_least_privilege` | RLS on every table, least-privilege grants, manager RPCs, guard triggers |

On plain PostgreSQL, apply `scripts/local-supabase-shim.sql` first — it creates the
`anon` / `authenticated` roles, `auth.uid()` / `auth.role()` stubs, and the
Supabase-style table grants, so local RLS tests fail for the same reasons they
would on Supabase.

## 10. Multi-host deployment matrix

| Host | Config | Build | Start | Migrations | Persistent disk |
| --- | --- | --- | --- | --- | --- |
| Render | `render.yaml` | `npm ci && npx prisma generate && npm run build` | `npm start` | manual (§9) | free plan: none |
| Railway | `railway.toml` | same | `npm start` | manual | optional volume |
| Vercel | `vercel.json` | `npx prisma generate && npm run build` | serverless | manual/CI | none |
| Fly.io | `fly.toml` | `Dockerfile` | container | `fly ssh console -C "npx prisma migrate deploy"` | optional volume |
| Docker / Coolify / Koyeb / z.ai Spaces / HF Spaces | `Dockerfile`, `docker-compose.yml` | multi-stage | `node scripts/serve.mjs` (app + realtime on `:7860`) | `docker compose run --rm app npx prisma migrate deploy` | optional volume |

Notes:

- `output: 'standalone'` is enabled; the Docker image ships `.next/standalone` plus
  static assets and runs as a non-root user.
- Health probe for every host: `GET /api/health` (200/503). Dockerfile, compose,
  `fly.toml` and `render.yaml` all point at it.
- The realtime relay (`mini-services/erkama-realtime`) is an **optional separate
  process**; the app works without it (the team chat polls with a single,
  properly disposed interval). No public realtime channels are created.
- Free tiers sleep (Render ~15 min, Fly `auto_stop_machines`, Railway idle) and
  cold-start in seconds. Data is unaffected because it lives in PostgreSQL.

## 11. Free-tier limits and storage behaviour

| Concern | Behaviour |
| --- | --- |
| Ephemeral disk | No SQLite, no `db/` mirror, no local uploads by default. A restart cannot lose accounts or messages. |
| Large uploads | `/api/media/init|chunk|finalize` return 503 unless `UCXP_UPLOAD_STORAGE=disk` on a volume-backed host. |
| Small media | Stored inline in PostgreSQL (encrypted), so it survives redeploys. |
| At-rest key | Must be provided as `UCXP_AT_REST_KEY` on diskless hosts, otherwise sealed values become unreadable after a restart. |
| Connection limits | Use the pooler (6543) at runtime; the direct URL (5432) is only for migrations. |

## 12. Test evidence (what was actually run)

Environment: local PostgreSQL 16 (`postgres:16-alpine`) with the Supabase shim,
then the production build served by `node .next/standalone/server.js`.

| Check | Command | Result |
| --- | --- | --- |
| Prisma schema | `npm run db:validate` | valid |
| Migrations (fresh DB) | `npx prisma migrate deploy` | 4/4 applied |
| RLS / authorization | `npm run test:rls` | **39 passed, 0 failed** |
| HTTP end-to-end | `npm run test:e2e` | **75 passed, 0 failed** |
| Typecheck | `npx tsc --noEmit` | clean |
| Production build | `npm run build` | success (standalone) |
| Lint (changed files) | `npx eslint <changed paths>` | clean |
| Lint (whole repo) | `npm run lint` | **66 pre-existing errors** in legacy components (`src/components/shell/*`, `src/components/ucxp/*`, `src/hooks/use-mobile.ts`) — none in files touched here |
| Secret scan | `git grep` for keys/URIs/refs | no Supabase key, project ref, service-role key or credentialed URI in tracked files |

Covered by `test:rls` (executed as the real `authenticated` role with a JWT `sub`):
anon sees nothing; manager sees only their team; non-manager cannot read another
team, cannot forge a sender, cannot change settings, cannot call manager RPCs;
stranger sees nothing; password hashes and team session tokens are not selectable;
profiles are self-only; every personal chat table is invisible; single-manager
index/trigger hold; manager RPC works; RLS is enabled on every public table.

Covered by `test:e2e`: health; team signup; provision → INVITED; invited sign-in
403; approve; member sign-in; wrong password 401; member denied roster/provision/
settings/transfer; manager cannot suspend or delete themselves; channel creation;
non-member read 403; manager adds member; member cannot add participants; member
posting with `senderId` spoofing is stored as themselves; TTL message + 5 s floor;
cross-team read/write/manage all 404; consumer registration; two-user isolation;
outsider read/write 404; reply sender identity; session listing; account deletion
kills the session and the login; team sign-out revokes the session; suspended
member cannot sign in; public pages render; `/app` → `/chat`.

**Not run / not proven here:** anything against the live Supabase project or the
live URL (no database password or hosting credentials were provided), Realtime
channel authorization (no Realtime usage is enabled), WebRTC/socket race fixes
(not modified in this change), and independent security review.

## 13. Remaining manual steps and blockers

1. **Database credentials are still missing.** Only a template with
   `[YOUR-DATABASE-PASSWORD]` was supplied. Provide `DATABASE_URL` (pooler, 6543)
   and `DIRECT_URL` (direct, 5432) through the host's secret store, then run §9.
2. **Nothing was applied to the linked Supabase project.** The migrations above
   are ready; applying them needs explicit approval plus the credentials.
3. **Identity bridge decision (blocker for Supabase Auth linking).** Consumer
   accounts use a username + scrypt password and a password-sealed E2EE vault, and
   the schema has no email column. Supabase Auth requires an email or phone
   identifier, so existing users cannot be migrated into `auth.users` without
   either (a) collecting a real email at next sign-in, (b) generating a synthetic
   address (rejected — it would be fake identity data), or (c) keeping the current
   auth and using `Profile.authUid` only for accounts that opt in later. `Profile`
   exists with a nullable unique `authUid` and no trigger; nothing is linked until
   a verified decision is made. No mapping was invented.
4. **Live Space is down (412) — missing database secrets.** Checked on
   2026-12-20: `https://ucxpmessenger.space-z.ai/` returns 412 with
   `Function instance exited unexpectedly`; the captured log ends at
   `ERROR: DATABASE_URL must be a PostgreSQL connection URL`. The guard has been
   in place since commit `6b6bc67`, so the Space has failed this way since that
   commit was deployed. Nothing in this environment can fix it: no Supabase
   database password, service-role key, or host token exists here, and the only
   connection text supplied was the `[YOUR-DATABASE-PASSWORD]` template. Set
   `DATABASE_URL` (6543) and `DIRECT_URL` (5432) in the Space's secret store, run
   §9 once, then `curl -fsS https://ucxpmessenger.space-z.ai/api/health` must
   return 200 with `database` and `schema` both `ok`. Code is pushed to `main`
   (`df69aff`); no further deploy step is available from here.
5. **Pre-existing hardcoded fallback key:** `src/app/api/media/gifs/route.ts` has a
   public Giphy demo key as a fallback. It predates this change and was left alone;
   move it to `GIF_GIPHY_KEY` and rotate it.
6. **Whole-repo lint debt:** 66 errors from the React Compiler rules in legacy
   components. Fixing them is a separate, larger change; changed files are clean.


## 14. Cloudflare Workers / Pages

Build command for the Pages/Workers project:

```
npm ci && npx prisma generate && npx opennextjs-cloudflare build
```

Output: `.open-next/worker.js` + `.open-next/assets` (declared in `wrangler.jsonc`).
Deploy with `npx wrangler deploy` (Workers + static assets) or let the Pages
integration run the build command above.

| Item | Value |
| --- | --- |
| `compatibility_date` | `2026-01-01` |
| `compatibility_flags` | `["nodejs_compat"]` (v2 on this date → `node:net`, `node:tls`, `node:crypto`) |
| Prisma runtime | `@prisma/adapter-pg` + `pg`, enabled by `UCXP_PG_ADAPTER=1` in `vars` |
| Secrets | `wrangler secret put DATABASE_URL` / `DIRECT_URL` / `UCXP_AT_REST_KEY` |
| Health | `GET /api/health` |

Verified in this repository: `npx opennextjs-cloudflare build` completes with
`Worker saved in .open-next/worker.js`, and `npx wrangler deploy --dry-run`
bundles it (≈11.1 MiB raw / 2.65 MiB gzip — inside the 3 MiB Workers free-plan
gzip limit).

Two pitfalls that broke the previous deployment:

1. **`bun.lock` in the repo.** OpenNext detects the package manager from the
   lockfile and ran `bun run build`, which fails in Cloudflare's image
   (`/bin/sh: 1: bun: not found`). The file is gone; `package-lock.json` is
   authoritative.
2. **`scripts/setup-assets.mjs` exiting non-zero** when an optional asset is
   missing or the pinned model cannot be fetched. `npm run build` now runs it as
   a non-fatal step, and `UCXP_ASSETS_SOFT=1` turns missing optional assets into
   warnings. Sha256 verification is unchanged — nothing unverified is written.

Runtime notes:

- Workers cannot run the `mini-services/erkama-realtime` Socket.io process; the
  app degrades to polling for team chat. No public Realtime channels are opened.
- There is no filesystem: `UCXP_DISK_MIRROR` and `UCXP_UPLOAD_STORAGE` are empty
  in `wrangler.jsonc`, so the app stays stateless and media routes answer 503
  rather than writing to a disk that does not exist.
- WebRTC calls are peer-to-peer; signaling still requires a relay
  (`NEXT_PUBLIC_REALTIME_URL`). Without one, calls cannot be established on
  Workers — this is a hosting limitation, not a build error.

## 15. z.ai Spaces / single-port deployment

The container runs three processes behind one port:

| Port | Process | Exposure |
| --- | --- | --- |
| 7860 | `scripts/serve.mjs` gateway | the only published port (`$PORT`) |
| 3000 | Next.js standalone server | loopback only |
| 3005 | erkama-realtime (socket.io) | loopback only, reached via `?XTransformPort=3005` |

Routing rule: any request whose query string or `x-transform-port` header says
`3005` goes to the relay; everything else goes to the app. WebSocket upgrades
are piped byte-for-byte with `Connection`/`Upgrade` preserved — stripping those
two headers is exactly what makes a handshake fail with "Bad request".

Setup:

1. Point the Space at this repository (Docker SDK is declared in the README
   front matter, `app_port: 7860`).
2. Add the secrets from §7 — at minimum `DATABASE_URL`, `DIRECT_URL`,
   `UCXP_AT_REST_KEY`. Nothing else is required to boot.
3. Apply migrations once (§9) — the image never runs them on boot.
4. Open the Space URL; `/api/health` must answer 200.

Free-tier behaviour: the Space sleeps when idle and wakes on the first request
(a few seconds). Because every record lives in Supabase PostgreSQL and there is
no local SQLite or upload directory, sleeping, restarting or rebuilding the
container loses nothing.

Verified locally in this repository: the full stack behind `scripts/serve.mjs`
on `:7860` — `/api/health` 200, `/` 200, 39/39 RLS assertions, 75/75 HTTP e2e
assertions, and the realtime smoke test (`tests/realtime.mjs`: socket connects
through the gateway, relay rejects an invalid session token).

### Diagnosing a Space that answers 412

A 412 from `https://<space>.space-z.ai/` is the platform reporting that the
container exited — the app never saw the request. Read the JSON body's `Logs`
field first; the useful line is the last one.

The container no longer exits when the database is unreachable: `start.sh`
warns and the app boots in **degraded mode**, so the marketing pages load, the
sign-in forms explain themselves, and `/api/health` names the failing check
instead of the platform returning an empty 412. Degraded mode is a diagnostic
state, not a supported production mode — accounts and chat need the database.
The boot lines to look for:

| Last log line | Meaning | Fix |
| --- | --- | --- |
| `WARN: DATABASE_URL is missing or is not a PostgreSQL URL` | variable missing, empty, or still a `file:`/SQLite URL | set `DATABASE_URL` to the pooled Supabase URI (port 6543) |
| `WARN: DIRECT_URL is not set` | migration URL missing | set `DIRECT_URL` to the 5432 URI |
| `[DATABASE] connection failed after retries — booting in degraded mode` | variable present but the boot hook cannot connect | check the password, project ref, and that the database is not paused |

The password is never in this repository and never in the Space's build logs.
Fetch it from the Supabase dashboard (Project Settings → Database) and paste it
into the Space's secret store, not into a commit, an issue, or a chat message.

### Pooler TLS: `SELF_SIGNED_CERT_IN_CHAIN` against `*.pooler.supabase.com`

The IPv4 transaction/session poolers present a certificate signed by the
**Supabase Root 2021 CA** — a private root that Node's bundled trust store does
not contain. With `sslmode=require` the pg driver / Prisma adapter verifies the
presented chain, so the first database query fails with
`Error opening a TLS connection: self-signed certificate in certificate chain`.
This is a trust-store issue, not a MITM: port 443 traffic shows real public CAs,
only the pooler's private root is missing. Fix — point `NODE_EXTRA_CA_CERTS` at
Supabase's published CA bundle (`https://supabase.com/prod-ca-2021.crt`, or the
chain captured from the pooler itself) in the host's environment settings; no
code change is needed and `sslmode=require` semantics are preserved. Hosts whose
base images already carry the CA (or direct `db.<ref>.supabase.co:5432`
connections over IPv6) are unaffected.

After the secrets are set, the deploy is only half done: migrations must run
once against the same database (§9), and `/api/health` must report
`status: "ok"` with `database` and `schema` both `ok`. A 503 with
`database: "error"` means the URI is wrong; a 503 with `schema: "error"` means
the tables are missing.

## Realtime membership revocation

Removing a member from a group now revokes their live socket immediately.

- The API calls the relay's private control listener after the membership
  delete: `POST http://127.0.0.1:${UCXP_REALTIME_CONTROL_PORT ?? 3006}/revoke`
  with `x-erkama-revoke-token: $UCXP_REVOKE_TOKEN`.
- The relay force-leaves the socket from `conv:<id>` and emits
  `erk:conv:revoked`; the client drops the thread and shows a notice.
- Set the same `UCXP_REVOKE_TOKEN` for the app and the relay
  (`openssl rand -hex 32`). Without it the control plane stays off and only
  the TTL re-check applies.
- `UCXP_MEMBERSHIP_TTL_MS` (default 20000) bounds how long a room membership
  is trusted without asking the API. Lower it for stricter revocation at the
  cost of more `/api/socket-auth` traffic.

Verification: `npm run test:relay-revoke` (13 checks — member receives traffic,
gets revoked, receives nothing afterwards, cannot inject).

## Test suites refuse to write to a remote database

`tests/_guard.mjs` aborts any suite that creates data when `DATABASE_URL` does
not point at a local host. This exists because a "local" run wrote throwaway
accounts into a live Supabase project once.

    # disposable database
    DATABASE_URL=postgresql://...@127.0.0.1:5432/ucxp npm run test:e2e

    # explicit acknowledgement (writes real rows)
    UCXP_ALLOW_REMOTE_TESTS=1 npm run test:e2e

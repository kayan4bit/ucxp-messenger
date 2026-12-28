# Deployment Security

Status: 2026-12-28. This document describes how to deploy UCXP Messenger
without exposing credentials or losing data, and states what has not been
verified. Always treat the current repository as authoritative over stale
notes.

## 1. Architecture summary

- **App**: Next.js 16 (standalone build) on Node.js; API routes in
  `src/app/api/**`, Prisma 6 client.
- **Database**: PostgreSQL is the primary store when `DATABASE_URL` is a
  `postgres://`/`postgresql://` URL (`src/lib/db.ts`). If `DATABASE_URL` is
  missing or not a Postgres URL, the app falls back to the local SQLite file
  store for bootability. `prisma/schema.prisma` declares the PostgreSQL
  provider.
- **Operator config**: `<root>/.persistence.conf` (gitignored) can pin the
  database URL and takes priority over placeholder host env values.
- **File mirror**: JSONC files under `data/` (`data/users`, `data/groups`,
  `data/teams`) seed missing rows on boot (`hydrateFromDisk`, create-only).
  Since ISA-001, user identity mirrors contain public profile data only — no
  password hashes, vault blobs, salts, or key-backup blobs. Team member
  mirrors no longer contain password hashes.
- **Durability**: hash-chained `AccountLedger` in the database plus sealed
  snapshots in `db/accounts/` (and optionally a remote vault relay). Ledger
  replay restores a missing account only if the same at-rest key is available
  to open sealable values where needed; disk snapshots are sealed with
  `enc1:...`.
- **Realtime relay**: Socket.IO service `mini-services/erkama-realtime`
  (default port 3005; internal control port 3006). App/relay share
  `UCXP_SYNC_TOKEN` (or `UCXP_REVOKE_TOKEN` for the control port).
- **Remote vault relay** (optional): `mini-services/remote-vault-relay`
  stores only sealed snapshots + tombstones in its own Postgres and replays
  them to `/api/internal/vault-sync` with the sync token.

## 2. Environment variables

| Variable | Required | Purpose | Notes |
|---|---|---|---|
| `DATABASE_URL` | Production: yes | PostgreSQL connection string (`postgres://...`) | Store only as a deployment/project secret. Never commit, paste in chat, or bake into images. Rotate immediately if exposed. The schema uses `postgresql`. |
| `UCXP_AT_REST_KEY` | Production: strongly recommended; mandatory on ephemeral hosts | 256-bit key sealing TOTP secrets, durability snapshots, relay payloads | Exactly 64 hex chars (`openssl rand -hex 32`) or 32-byte base64. Weak passphrases are refused since ISA-020 unless `UCXP_ALLOW_LEGACY_AT_REST_PASSPHRASE=1` (legacy migration only). Must stay stable or sealed values become unreadable. |
| `UCXP_ALLOW_LEGACY_AT_REST_PASSPHRASE` | No | Opt-in escape hatch for old passphrase-derived keys | Set to `1` only temporarily while rotating; logs a warning. |
| `UCXP_SYNC_TOKEN` | Yes for operator/internal endpoints and relay | Guards `/api/internal/vault-sync`, presence push, operator/durability endpoints, default relay revoke token | Generate with `openssl rand -hex 32`; share app and relay. |
| `UCXP_REVOKE_TOKEN` | Optional | Separate token for relay revoke control port | Falls back to sync token. |
| `UCXP_VAPID_PUBLIC_KEY` / `UCXP_VAPID_PRIVATE_KEY` / `UCXP_VAPID_SUBJECT` | Optional (Web Push) | Web Push signing | Generate with `npx web-push generate-vapid-keys`. Private key is a secret. Without keys push is disabled (fail closed). |
| `UCXP_ALLOWED_ORIGINS` | Optional | Extra allowed origins for same-origin checks | Empty = same-origin only. Keep tight. |
| `UCXP_EXTERNAL_VAULT` | Optional | Directory for the external mirror of `.machine-key` (default `../ucxp-vault`) | Outside the app folder in most setups. Protect it like a secret; it is not included in backups. |
| `UCXP_UPLOAD_STORAGE` | Optional | `inline` (default) or `disk` for large uploads | Disk mode needs a persistent volume. |
| `UCXP_DISK_MIRROR` | Optional | `0` disables JSONC mirror | Not recommended. |
| `UCXP_GIT_SYNC`, `UCXP_GIT_SYNC_INTERVAL_MS` | Optional | Vault git sync daemon controls | Push credentials must come from the checkout's remote/credential helper, never committed files. |
| `UCXP_AI_BASE_URL` / `UCXP_AI_API_KEY` | Optional | AI drafting | Opt-in per deployment; key is a secret. |
| `UCXP_APP_PORT` / `UCXP_REALTIME_PORT` / `UCXP_REALTIME_CONTROL_PORT` / `UCXP_APP_ORIGIN` / `UCXP_SOCKET_AUTH_URL` / `UCXP_PRESENCE_URL` / `UCXP_MEMBERSHIP_TTL_MS` | Optional | Relay and single-port gateway wiring | Defaults in scripts/relay. |
| `UCXP_RELAY_DATABASE_URL` (remote vault relay) | If relay used | Relay's own Postgres | Separate from app DB. |
| `UCXP_LOCAL_DB` | Tests only | Forces local SQLite fallback | Do not set in production. |

`.env` and `.env.*` are gitignored (only `.env.example` may be tracked).
**Note:** `.env.example` in the repository is outdated (describes SQLite-only
storage, says `postgres://` is ignored, and allows passphrases). Trust
`src/lib/db.ts`, `src/lib/at-rest.ts`, and this table until `.env.example` is
updated.

Secret storage rules:
- Use the hosting platform's secret manager / project settings for
  `DATABASE_URL`, `UCXP_AT_REST_KEY`, `UCXP_SYNC_TOKEN`, VAPID private key,
  AI keys, and CI secrets.
- Never put secret values in source, `README`, docs, commit messages, issue
  comments, screenshots, logs, or chat. If a secret was ever exposed, rotate
  it (see `INCIDENT-RESPONSE.md`).
- A Postgres URL pasted in chat is compromised. Rotate the password at the
  provider, then save the new URL as the project secret `DATABASE_URL`.

## 3. Database setup and migrations

1. Provision PostgreSQL (managed or self-hosted) with TLS required
   (`sslmode=require` or stricter) and a dedicated least-privilege role for
   the app. Do not reuse a personal superuser.
2. Set `DATABASE_URL` in the host secret store. Confirm the host is not
   overriding it with a placeholder; `.persistence.conf` exists for that.
3. Apply schema:
   - Prototyping/empty DB: `npx prisma db push`
   - Existing DB with migrations: `npx prisma migrate deploy`
4. Verify `/api/health` and a login against a throwaway account.
5. Take a backup before and after schema changes. Never run tests that create
   users against production; `tests/_guard.mjs` blocks remote hosts unless
   `UCXP_ALLOW_REMOTE_TESTS=1` is set, and that override must not be used for
   production.

### Persistence requirements
- **Postgres** is the durable store for accounts, conversations, messages,
  keys, teams, ledger, and security events.
- **Local disk** is still needed for JSONC mirrors (`data/`), sealed
  durability snapshots (`db/accounts/`), machine-key fallback
  (`db/.machine-key`), SQLite fallback, and uploads in disk mode. On
  ephemeral hosts, set `UCXP_AT_REST_KEY` (otherwise `db/.machine-key`
  disappears on redeploy and all sealed values become unreadable) and either
  accept losing local mirrors or mount a persistent volume.
- The remote vault relay stores sealed snapshots/tombstones off-host for
  disaster recovery. It never holds the at-rest key; without that key its
  snapshots cannot be ingested (`/api/internal/vault-sync` unseal fails).
- Replay is create-only for existing accounts and refuses tombstoned
  identities (ISA-002/ISA-011). It cannot overwrite newer account data.

## 4. TLS, reverse proxy, and headers

- Terminate TLS at a reverse proxy or hosting gateway. The app sets HSTS
  (`max-age=63072000; includeSubDomains`) — only deploy behind HTTPS.
- Configured response headers (`next.config.ts`): `X-Frame-Options: DENY`,
  `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
  `Permissions-Policy` (camera/mic/display-capture self only; geolocation,
  payment, USB, serial, bluetooth, idle-detection disabled),
  `Cross-Origin-Opener-Policy: same-origin`,
  `Cross-Origin-Resource-Policy: same-origin`, `X-DNS-Prefetch-Control: off`,
  `Origin-Agent-Cluster: ?1`, and a CSP: `default-src 'self'`,
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'` (dev adds
  `'unsafe-eval'`; production does not), `style-src 'self' 'unsafe-inline'`,
  `connect-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`,
  `base-uri 'self'`, `form-action 'self'`; images allow data/blob and specific
  GIPHY/Wikimedia hosts; `poweredByHeader` is off. `'unsafe-inline'` scripts
  are required by Next.js hydration and remain a residual XSS-surface risk;
  keep dependencies patched and review any new inline script.
- Forward `X-Forwarded-For` correctly. Rate limiting uses the **last** hop in
  that header (`rateKeyFromRequest`); a proxy that appends client IPs is
  required for meaningful per-IP limits. Do not let clients spoof arbitrary
  chains to the app.
- Same-origin enforcement (`assertSameOrigin`) uses configured origins; keep
  `UCXP_ALLOWED_ORIGINS` minimal.
- Bind internal services (realtime relay 3005, control port 3006, vault relay
  port) to loopback or a private network. Only the public HTTPS proxy should
  be internet-facing. The relay's own `allowRequest` restricts browser origins
  to same host / known platform domains / localhost, and every socket still
  authenticates per connection.

## 5. Build and release

- CI: `.github/workflows/security.yml` runs `npm ci`, `prisma generate`,
  `tsc --noEmit`, `npm audit --audit-level=high`, PQXDH/ratchet/security
  regression scripts, and `npm run build`. DB integration tests run only with
  secrets and only outside pull requests (use a disposable DB).
- Install from the lockfile (`npm ci`). Current security overrides in
  `package.json`: `sharp` ^0.35.6, `deepmerge-ts` ^8.0.3, `effect` ^3.22.6,
  `terser` ^5.51.4. `npm audit` reports 0 vulnerabilities as of 2026-12-28.
- `npm run build` produces `.next/standalone`, copies static assets, prunes
  the bundle, stages the Prisma and Postgres runtimes. Run
  `node scripts/serve.mjs` (or the platform's process manager) in production;
  do not run `next dev` publicly.
- Build artifacts, `node_modules`, `.next`, `db/`, `backups/`, `.env*` must
  never be committed. `.gitignore` covers them; `data/users/`,
  `data/teams/*/members.jsonc`, and `data/index.jsonc` are ignored too.
- Before publishing a release, run the secret scan
  (`npx tsx scripts/security-regression.mjs`) and check that no generated
  keys, database dumps, release zips containing DB/credentials, or
  `.machine-key` files are staged. Git history is forever; if a secret was
  committed, rotate it rather than only deleting the file.

## 6. Backups and restore

`scripts/backup-db.sh [dest]`:
- Runs a WAL checkpoint (`scripts/wal-checkpoint.mjs`), copies `custom.db*`,
  `dev.db` (if present), and `db/accounts/`, runs with `umask 077`, removes
  `.machine-key`, `sync`, and `uploads`, chmods the backup to owner-only, and
  keeps the last 30 copies.
- It intentionally does **not** back up secrets (`db/.machine-key`,
  `db/sync/` tokens, VAPID keys, `.env`). Store the at-rest key separately in
  your secret manager with its own backup/access control. A backup of sealed
  snapshots without the key cannot be restored.
- For PostgreSQL, use the provider's automated backups / PITR in addition to
  (or instead of) local file copies. Test restore into a disposable database
  before relying on it.

Restore outline (disposable/test first):
1. Provision a fresh host or database with the same secret store access.
2. Restore the Postgres dump or point-in-time backup.
3. Restore `db/accounts/` if used, and ensure `UCXP_AT_REST_KEY` matches the
   key that sealed those snapshots (or restore the older `.machine-key` to a
   protected location on a persistent volume).
4. Start the app, check `/api/health`, run durability checks, sign in with a
   test account, open a conversation and confirm old messages decrypt.
5. **Not verified in this sandbox:** a full backup/restore drill. Schedule
   one before relying on this procedure for real users.

## 7. Monitoring and health

- `GET /api/health` exposes database status, at-rest key source
  (`configured` vs `ephemeral-disk`), and durability status. Alert if an
  ephemeral host reports `ephemeral-disk`; sealed values will vanish on
  redeploy.
- Watch hosting/application error rates, relay connectivity, login failures
  and `LOCKDOWN`/`KEY_ROTATION`/`ACCOUNT_DELETION` spikes (`SecurityEvent`),
  and certificate expiry.
- Application logs must never include message plaintext, keys, passwords,
  tokens, cookies, or full database URLs. Review any new `console.log`.
- Run `npm audit` and review GitHub advisories regularly; subscribe to
  advisories for Next.js, sharp, Socket.IO/engine.io, Prisma, and web-push.

## 8. Hardening checklist before going public

- [ ] `DATABASE_URL` set as a project secret to a newly rotated credential;
      old posted credential revoked.
- [ ] `UCXP_AT_REST_KEY` = 64 hex chars (or 32-byte base64), stored in secret
      manager, backed up separately; `/api/health` says `configured`.
- [ ] `UCXP_SYNC_TOKEN` strong and distinct from other secrets;
      `UCXP_REVOKE_TOKEN` set if relay control port is enabled.
- [ ] TLS enforced; HSTS present; security headers verified on `/`.
- [ ] Relay (3005) and control port (3006) not exposed publicly; vault relay
      token-protected.
- [ ] `.env`, `db/`, `data/users`, backups, release ZIPs not in git; secret
      scan clean; history checked for past credentials.
- [ ] CI passing (typecheck, audit, crypto/regression tests, build); DB
      integration job run once against a disposable Postgres and the
      `load-baseline.mjs` gap resolved.
- [ ] Backup/restore drill completed with the real at-rest key.
- [ ] Privacy page and `.env.example` updated to match current behavior.

## 9. What was not verified in this pass

- No production or test database was connected in the sandbox; the Postgres
  connection, schema push, and DB-backed suites were not executed.
- The Postgres URL pasted in chat was deliberately not used; it must be
  rotated and set as the project secret.
- No Docker/container hardening, WAF/CDN rules, OS patching, or network
  firewall configuration was tested.
- Load tests (100/500/1,000 connections) were not run; the CI-referenced
  `scripts/load-baseline.mjs` does not exist yet.
- No third-party penetration test has been performed.

## Clean install is mandatory (R3-001)

Always install from the lockfile: `npm ci`. Never reuse a `node_modules`
directory across branches or commits, and never `npm install --no-save` on a
host.

A stale dependency tree produces a build that compiles but fails to resolve
runtime imports. Reproduced on 2026-12-27 with a tree left over from an older
branch:

```
Module not found: Can't resolve '@noble/post-quantum/ml-kem.js'
Module not found: Can't resolve '@scure/bip39'
```

Both packages are declared in `package.json` and pinned in
`package-lock.json`; only the install was wrong. `npm ci && npm run build`
exits 0 on the same commit. CI (`.github/workflows/security.yml`) enforces
`npm ci` + build on every push, and runs `node scripts/osv-scan.mjs` so the
advisory sweep is not a manual step.

## Pooled connections need `pgbouncer=true` (R4-001)

Supabase's transaction pooler (`…pooler.supabase.com:6543`) and any PgBouncer in
transaction mode give each transaction a different backend connection. Prisma
prepares statements server-side and names them per connection, so the second
client to reuse a backend fails every query:

```
PostgresError { code: "42P05", message: "prepared statement \"s2\" already exists" }
```

Only the *second* instance fails, which is why this surfaces as "the app broke
after a redeploy" rather than "the database is down": the old container keeps
serving while the new one boots degraded.

`src/lib/db-url.ts` normalises the URL at bootstrap — pooled URLs get
`pgbouncer=true`, `connection_limit=1` and `pool_timeout=20` when the operator
has not set them. Direct `:5432` URLs and SQLite are left untouched, so a
self-hosted deployment keeps prepared statements and their speed. The rewrite is
string-based so the password is never re-encoded.

Recommended layout, both on the same host:

| Variable | Port | Used by | Notes |
|---|---|---|---|
| `DATABASE_URL` | 6543 (pooler) | Prisma at runtime | normalised automatically |
| `DIRECT_URL` | 5432 (direct) | `prisma migrate` | never used at runtime |

Verified by booting two instances against the same pooler: both report
`{"status":"ok"}`, zero `42P05` in either log. `tests/db-url-pooler.mjs` (19
assertions) runs in CI.

## Security contact and discovery (R4-002)

* `/.well-known/security.txt` — RFC 9116, private-advisory contact URL, future
  `Expires`, scope and rules of engagement. `/security.txt` redirects to it.
* `/.well-known/change-password` — RFC 8615, where password managers look;
  redirects to `/settings`.
* `tests/public-hardening.mjs` asserts both, plus the response headers a browser
  actually receives (CSP, HSTS, `nosniff`, `frame-ancestors 'none'`, no
  `X-Powered-By`, no `'unsafe-eval'` in production).

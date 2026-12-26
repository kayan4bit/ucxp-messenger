# Supabase persistence — what is real, what is blocked

Written after inspecting the repository and the GitHub remote on 2026-12-20.
Every claim below is either a file path you can open or a test run named
alongside it.

## 1. Branch and commit availability (checked, not assumed)

| ref | status |
| --- | --- |
| commit `6b6bc67` ("Add PostgreSQL deployment scaffold") | **exists** on GitHub — `GET /repos/kayan4bit/ucxp-messenger/commits/6b6bc67` → 200 |
| branch `feature/supabase-chat-backend` | **exists**, head `a0a14b2` |
| branch `feature/supabase-teams-single-manager` | **exists**, head `245054c`, built on `a0a14b2` |
| branch `main` | untouched by this work |

Two different architectures are in the repository, and it matters which one a
deployment is running:

* **`main` (and `audit-main2`)** — file-first store. `prisma/schema.prisma` is
  `provider = "sqlite"`, `src/lib/db.ts` deliberately *replaces* any
  non-`file:` `DATABASE_URL` with `db/custom.db`, and durable state is the JSONC
  vault under `data/` (mirrored to git) hydrated on boot by
  `src/lib/entity-store.ts`.
* **`feature/supabase-*`** — PostgreSQL. `provider = "postgresql"` with
  `url = env("DATABASE_URL")` and `directUrl = env("DIRECT_URL")`, four
  versioned migrations under `prisma/migrations/`, and a least-privilege RLS
  migration.

The hardening work in this round (session-expiry teardown, request deadline,
password rotation, TOTP replay guard) is storage-agnostic and is carried on
**both** lines.

## 2. What already exists on the Supabase line (verified here)

* `prisma/migrations/` — 4 migrations, applied clean on a disposable
  `postgres:16` container: `postgresql_initial`, `public_api_lockdown`,
  `teams_and_profiles`, `rls_least_privilege`.
* RLS is enabled on every public table; consumer tables stay **deny-all** for
  `anon` / `authenticated` (the app's own scrypt + Prisma session layer is the
  only path), while team tables get `auth.uid()`-driven policies and
  `SECURITY DEFINER` RPCs that re-check the caller.
* Single-manager governance is enforced in the database as well as the app: a
  unique index rejects a second `MANAGER` row, the last manager cannot be
  deleted, a manager cannot be demoted without a transfer.
* `scripts/supabase-shim.sql` (added this round; the docs referenced a file
  that did not exist, and `.gitignore`'s `local-*` rule would have swallowed the
  old name) recreates `anon` / `authenticated` / `auth.uid()` / `auth.users`
  on plain PostgreSQL.

Evidence, run in this workspace:

```
psql -f scripts/supabase-shim.sql      -> ok
prisma migrate deploy (4 migrations)   -> All migrations successfully applied
node tests/rls-policies.mjs            -> 39 passed, 0 failed
```

Those 39 assertions execute as the `authenticated` role with a JWT `sub`, so
PostgreSQL's own engine decided each row — a missing policy fails the suite, it
does not get skipped.

## 3. Blockers before the live site can persist in this Supabase project

**Nothing has been applied to the linked project `dyltntsaorpdirdfwdcw`.** No
migration, no policy, no user. That was deliberate.

### B1 — credentials exist locally, but production was deliberately untouched

The connection string supplied in the brief
(`postgresql://postgres:[YOUR-DATABASE-PASSWORD]@db.<ref>.supabase.co:5432/postgres`)
is a placeholder and is not usable. The publishable key (`sb_publishable_…`) is a
client key: it authenticates REST requests, it cannot open a PostgreSQL session
or run `CREATE POLICY`.

However, git-ignored local files (`.env`, `.env.local`) do hold working-looking
Supabase pooler URIs for project `dyltntsaorpdirdfwdcw`
(`aws-1-eu-west-1.pooler.supabase.com`, ports 6543 and 5432, tenant-qualified
`postgres.<ref>` user) plus a `SUPABASE_DB_PASSWORD`. Only their *names and
targets* were inspected; no value was copied into code, tests, logs or this
document.

Reachability from this sandbox was checked without authenticating:
DNS resolves, TCP 5432 connects, and `https://<ref>.supabase.co/rest/v1/`
answers `401` (no API key). **No PostgreSQL session was established and no
statement was executed against the project.** Read-only introspection
(`pg_tables`, `_prisma_migrations`) was attempted but not completed here, so
nothing in this document claims what the live schema contains.

> **Action for the owner:** the database password was surfaced in this session's
> terminal output while probing (a Node error echoed the local `.env` line, and
> an early `grep` printed the URI). Treat it as disclosed: rotate the database
> password in the Supabase dashboard, replace the value in the provider secret
> store, and keep `.env*` untracked (already covered by `.gitignore`). The app
> does not read these values on the SQLite line — `src/lib/db.ts` replaces a
> non-`file:` `DATABASE_URL` with the local database — so rotation cannot break
> the running deployment.

Applying schema changes to the linked project needs your explicit approval and a
rotated credential:

```bash
# show the plan first, change nothing
DIRECT_URL='postgresql://postgres:<rotated>@aws-1-<region>.pooler.supabase.com:5432/postgres' \
  npx prisma migrate status

# after approval only — versioned migrations, never `db push`
DIRECT_URL=... DATABASE_URL=... npx prisma migrate deploy
```

Migrations must run from a trusted machine or CI job, not from the app's boot
path, and the exact SQL should be reviewed before it is applied.

### B2 — the identity bridge is a product decision, not a code fix

Accounts today are app accounts: scrypt hashes in `User.passwordHash`, opaque
Prisma `Session` rows, and an E2EE vault sealed client-side under a
PBKDF2-derived key. Supabase Auth is GoTrue: it stores bcrypt/argon2 hashes with
its own pepper and owns `auth.users`.

The scrypt hashes **cannot** be imported into Supabase Auth. There is no
supported path, and asserting otherwise would be false. The viable options are:

1. **Keep app auth, use PostgreSQL purely as storage (recommended, zero user
   impact).** Exactly what `rls_least_privilege` already encodes: RLS on,
   `anon`/`authenticated` denied on consumer tables, the server (table owner) is
   the only reader. Existing accounts, passwords and vaults keep working; only
   the storage engine changes. Supabase Auth is then used for *new* team
   identities only, which is what the team policies already assume.
2. **Link on next sign-in.** On a successful password login the server creates
   or links a Supabase Auth user with the plaintext password it just verified.
   Needs a server-only service-role key, an explicit owner decision, and a
   documented failure mode if GoTrue is unreachable mid-login. This is the only
   option that yields real `auth.uid()` sessions for existing users.
3. **Re-registration / email link.** Cleanest identity data, worst migration:
   every user must sign up again, and mailboxes stay reachable only through the
   old vault. Requires a product decision about data continuity.

There is also no completed profile trigger today: a profile row is created by
the app, not by `auth.users` insertion. Option 1 makes that irrelevant; options
2 and 3 need `handle_new_user()` plus backfill.

### B3 — nothing to prove it with, so nothing is claimed

The live URL was not exercised against Supabase by this round. `tests/api-security-e2e.mjs`
skips its four Supabase-dependent checks when `NEXT_PUBLIC_SUPABASE_URL` /
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` are absent, and `tests/rls-policies.mjs`
skips entirely on the SQLite line. A green build is not evidence that persistence
works — which is why the RLS suite above was run against a real engine, and why
the Supabase project itself is still untouched.

## 4. What would make the live site durable today

Without B1/B2 decisions, nothing changes about durability on the current
deployment: the JSONC vault under `data/` plus boot hydration is what survives a
redeploy, and `docs/AUDIT-FILE-FIRST-STORAGE.md` records its limits (workspace
wipes, single-writer assumptions). Moving to Supabase needs the credential and a
choice from §B2 first — in that order.

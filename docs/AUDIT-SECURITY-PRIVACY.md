# Security & privacy audit — independent pass (2026-12-23)

Scope: `main` of `ucxp-messenger` (Next.js 16 + Prisma 6). The runtime
database on `main` is **PostgreSQL** (Supabase, provider `postgresql` in the
schema, `DATABASE_URL`/`DIRECT_URL` in `.env`); the SQLite file remains only as
the no-database-URL fallback. Every finding below was reproduced against a build of
this branch on a throwaway database before it was fixed, and the fix was
re-verified on a rebuilt server. Nothing in this document was inferred from
the code alone where a runtime check was possible.

Environment: local `node .next/standalone/server.js` on ports 3120 (pre-fix
build) and 3121 (post-fix build), SQLite at a disposable path, vault daemons
off. Suites: `tests/privacy-behaviour.mjs` (new), `tests/messaging-behaviour.mjs`,
`tests/api-security-e2e.mjs`, `tests/team-e2e.mjs`.

## Findings

### P-1 (high) — redeploy "data loss": the project root resolved into build output

`src/lib/paths.ts` finds the real project root by walking up from
`process.cwd()`. Next's standalone server runs `process.chdir(__dirname)`, so
at runtime the working directory is `<root>/.next/standalone` — and Next copies
`package.json` (`name: ucxp-messenger`) and `prisma/schema.prisma` into that
directory. Both are the markers `looksLikeRoot()` looks for, so the walk stopped
inside the build output.

Consequences on any host that builds in place (`npm start`, Docker, Render,
Railway, Fly): the SQLite database, sealed account snapshots, uploads, and the
vault all lived under `.next/standalone/`, which the next build replaces. That
is the mechanism behind "accounts and messages disappear after a redeploy".

Fix: `isStandaloneOutput()` rejects `<...>/.next/standalone` as a root, so the
walk continues to the real project root. `scripts/serve.mjs` also pins
`UCXP_PROJECT_ROOT` for the app process, removing the ambiguity entirely.

Verified: a fake repo (`/tmp/fakeroot` with `package.json`,
`prisma/schema.prisma`, and `.next/standalone/`) launched from inside the build
output now writes `db/custom.db` and `db/accounts/*.snap` to `/tmp/fakeroot`
and creates nothing under `.next/standalone`.

### P-2 (high) — same bug in the remaining absolute-path call sites

`src/lib/account-durability.ts` (sealed snapshots, external vault mirror),
`src/app/api/account/route.ts` (avatar purge), `src/app/api/account/data/route.ts`
(disk-snapshot probe), `src/lib/push.ts` (VAPID keys), and `src/lib/sync-token.ts`
(`.env` + `db/sync/sync-token`) each built their own `process.cwd()` paths and so
inherited P-1. All now resolve through `projectRoot()` / `dbDir()`. `grep -rn
process.cwd() src` returns only `src/lib/paths.ts`.

### P-3 (medium) — a block did not hide the profile it is supposed to sever

`GET /api/users/:id` returned `toPublicUser()` plus `mutualGroups` without
consulting block records, while the search directory (`/api/users`) did honour
them. A blocked account could therefore read the blocker's last-seen time and
enumerate the group conversations they both belong to.

Fix: the route now calls `isBlockedPair()`. The handle stays resolvable (an
existing chat must not error), but `lastSeenAt` is nulled and `mutualGroups` is
empty when either side has blocked the other.

Reproduced pre-fix (`tests/privacy-behaviour.mjs`): `mutualGroups=[{name:
"shared…"}]`, `lastSeenAt=2026-12-23T09:54:57Z`. Post-fix: empty list, null
timestamp, own-profile reads unchanged.

### P-4 (medium) — team retention was not enforced on read

`GET /api/team/conversations/:id/messages` relied on `purgeExpired()`, which is
throttled to once a minute and fires only for the team of the caller. A message
whose per-message TTL or team `messageRetentionDays` had elapsed was still
served until the next purge tick.

Fix: the query filters `expiresAt IS NULL OR expiresAt > now`, mirroring the fix
already applied to personal conversations. Verified: a `ttlSeconds: 5` team
message was served immediately, and absent after 7 s (`privacy-behaviour.mjs`),
against a pre-fix build that kept returning it.

## Audited and found sound (with the check used)

- **Session cookies** — `httpOnly`, `SameSite=Lax`, `Secure` on HTTPS, explicit
  `maxAge` only for "remember me", zeroed on logout (`src/lib/auth.ts`).
- **CSRF** — `requireUser()` calls `assertSameOrigin()` for every mutating
  method; no state-changing `GET` route exists (audited all 77 routes by method).
- **Password hashing** — scrypt with parameter-encoded `scrypt2$N$r$p$salt$hash`,
  N=2^15, timing-safe compare, legacy rows upgraded on successful login.
- **Session revocation IDOR** — account A deleting account B's session id
  returns 404 and B's session survives (probe).
- **Conversation keys** — outsiders get 404 for `/api/conversations/:id/keys`
  (probe).
- **Direct chats** — adding a third member to a DIRECT conversation is rejected
  (probe).
- **Media** — `/api/media/:id` allows owner, or a member of a conversation the
  asset was sent into, nothing else; inline uploads refuse oversized bodies and
  consume the actual stored bytes against a per-owner quota. Disk-backed
  uploads are disabled unless `UCXP_UPLOAD_STORAGE=disk` (probe: 503 on a host
  without a persistent disk).
- **GIF proxy** (`/api/media/gifs/fetch`) — https only, strict host allowlist,
  no ports/credentials, `redirect: 'error'`, 15 s timeout, 25 MB cap, per-user
  rate limit. No SSRF path found.
- **Message retraction** — `mode: EVERYONE` is sender-only; membership is
  asserted first.
- **Group governance** — rename/avatar changes require OWNER/ADMIN (or the
  earliest member for legacy groups); member add/remove in teams requires the
  manager.
- **Account deletion** — requires the scrypt password in the body; test
  artifacts are the only documented exception.
- **Pairing (UCXP-LINK-v1)** — 8-char code, 120 s TTL, approval binds the code
  to the approver, delivery re-checks `row.userId === user.id`, poll is
  IP-rate-limited.
- **Moderation reports** — self-ban only (`me.id`), metadata and on-device
  scores, no plaintext. A forged report cannot ban another account.
- **Owner endpoints** — `isOwnerUser()` gate on all three; anonymous access is
  401 (probe).
- **Privacy settings** — `ghostMode` / `presence: false` are enforced
  server-side in `toPublicUser`; peers' read state is never exposed by the API
  (only the caller's own `lastReadAt`), so turning receipts off is not bypassed
  by reading conversation JSON.
- **Bounded request bodies** — every route that parses JSON calls
  `assertBoundedBody` (checked by enumerating `req.json()` call sites).
- **SQL** — the only raw query (directory search) binds the pattern and declares
  `ESCAPE`, wildcards are escaped; no interpolation of user input.
- **XSS sinks** — four `dangerouslySetInnerHTML` uses: the theme bootstrap, two
  QR SVGs generated locally from digit-only payloads, and the chart component
  (repo-generated CSS variables). None renders user content.
- **Security headers** — CSP without `unsafe-eval` in production,
  `frame-ancestors 'none'`, HSTS, COOP/CORP, `Referrer-Policy: no-referrer`,
  Permissions-Policy denying geolocation/USB/serial/etc.
- **Secrets** — a pattern scan over all tracked files
  (`sk-…`, `ghp_…`, `github_pat_…`, private-key blocks,
  `postgres://user:pass@…`, `service_role`) returns only documentation
  placeholders and the scanner's own regexes. The vault/sync scripts read
  `GITHUB_TOKEN` / `UCXP_VAULT_TOKEN` from the environment at runtime and never
  log them.
- **Log leakage** — no route logs passwords, tokens, vault blobs, or ciphertext.
  Durability logs name a restored username, which is operational inventory, not
  message content.

### P-5 (medium) — a TOTP code could be used twice inside its own window

`verifyTotp` accepted any code whose step was within ±1 of now (±30 s, so a
90-second band) and never remembered what it had accepted. A code observed once
— shoulder-surf, screen share, a proxy log, a phished code pasted by the victim
"to confirm" — could therefore sign the attacker in for the rest of that band.
RFC 6238 §5.2 requires the verifier to reject a reused code.

Fix: `verifyTotpOnce(userId, secret, code)` in `src/lib/totp.ts` remembers the
last accepted step per user and only accepts a strictly later one. Login
(`action: "verify-login"`) uses it. `enable`/`disable` keep the plain check —
they are not an authentication boundary, and demanding a later step there would
break "enable then immediately test the login".

Evidence: `tests/totp-replay.mjs` is 6 passed / 1 failed against the previous
build (`the same code cannot be replayed — status=200`) and 7/7 after. Note the
guard is per process, so a restart re-opens at most one 90-second band; that is
the exact pre-fix exposure, never worse.

### P-6 (medium) — per-account JSON answered with no `Cache-Control` at all

Next stamps `no-store` on some route handlers and not on others. Probed with a
live session on the previous build:

    /api/conversations   200 | cache-control: (none)
    /api/auth/me         200 | cache-control: (none)
    /api/users           200 | cache-control: (none)

Nothing in browsers caches those bodies by default, but any reverse proxy, CDN
or corporate MITM that ignores cookies could reuse one account's conversation
list or profile for the next visitor of the same URL. `next.config.ts` now
declares `no-store, private` for the per-account prefixes, with the public GIF
proxy explicitly exempted because it is a cache, not a leak.

### P-7 (low-medium) — the recovery file handed out a password hash on session auth alone

`GET /api/account/durability/export` returned the `.ucxpaccount` snapshot, which
by design contains the account's scrypt hash (that is what makes a
password-intact restore possible) — reachable with nothing but a session cookie
and, being a GET, appendable to a URL that ends up in a log or history entry. A
stolen session would then give an attacker offline cracking material and,
through password reuse, other accounts.

Fix: `POST` with `{"password"}` and a real `verifyPassword` check, mirroring
account deletion; `GET` answers 405. Nothing in `src/` ever called the endpoint,
so no user-facing flow changes; operators who scripted it need the password in
the body. `tests/privacy-behaviour.mjs` covers 405 / 400 / 401.

## Residual risks (not defects, but must be stated plainly)

1. **Team channels are not end-to-end encrypted.** They are sealed at rest with
   a machine-local key (`enc1:` AES-256-GCM) and decrypted by the server to
   serve them, so the operator can read them. Personal DMs are client-side E2EE.
   The `/security` page and README state this split; do not describe team
   channels as E2EE.
2. **Metadata is not hidden from the server**: who talks to whom, timestamps,
   message sizes, and device sessions. The vault (ciphertext, handles, contact
   and group graphs) is mirrored into the *private* GitHub repository, so repo
   collaborators and GitHub can read that metadata. It is not in a public repo —
   verified the repository is private — but it is off-server storage the privacy
   page should keep describing.
3. **The at-rest key lives beside the data** (`db/.machine-key`, mirrored to
   `../ucxp-vault/.machine-key`). On a host with an ephemeral parent directory
   the key and the sealed snapshots are lost together; set
   `UCXP_AT_REST_KEY` (32-byte hex) on such hosts.
4. **Ephemeral disk is still the storage model.** Accounts survive redeploys
   only through the sealed snapshot + GitHub vault restore path, not because the
   filesystem is persistent. Hosts with a volume (Render disk, Fly volume,
   Railway volume, Docker volume) remove that dependency; the free tiers of
   Render/Koyeb sleep and Railway/Fly restart, so a boot-time restore must stay
   reliable.
5. **Not verified here**: TLS termination behaviour behind each host's proxy
   and WAF/CDN configuration. The Postgres/RLS layer *was* inspected against the
   linked database — see "Supabase, measured" below.

## Test results (post-fix build, port 3131 / 3132)

```
privacy-behaviour.mjs    16 passed, 0 failed
messaging-behaviour.mjs  17 passed, 0 failed
api-security-e2e.mjs     27 passed, 0 failed, 4 skipped  (SQL-only checks skip on SQLite)
team-e2e.mjs             75 passed, 0 failed
totp-replay.mjs           7 passed, 0 failed
tsc --noEmit             clean
next build               clean
```

Negative controls, because a passing suite proves nothing on its own:

* `privacy-behaviour.mjs` against the pre-fix build: 10 passed, 3 failed
  (P-3, P-4), and later 13 passed, 3 failed before P-7's checks were added.
* `totp-replay.mjs` against the pre-fix build: 6 passed, 1 failed (P-5).
* `privacy-behaviour.mjs` on the build after P-7: `recovery export refuses GET`
  / `needs the password` / `rejects a wrong password` — all three fail on the
  previous build, all three pass now.

## Redeploy durability — measured, not assumed

P-1 was about the project root resolving into `.next/standalone`. Reasoned
proof is not enough, so the claim "accounts and messages survive a redeploy"
was exercised end to end on a scratch copy of the standalone build:

```bash
cp -a .next/standalone/. /tmp/r4/ && cp -a data /tmp/r4/data
cd /tmp/r4 && PORT=3140 HOSTNAME=127.0.0.1 node server.js &
# register, create a DIRECT conversation, send kind:"TEXT"
kill <pid whose /proc/<pid>/cwd is /tmp/r4>   # must really be dead…
curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3140/api/health   # 000
rm -f db/custom.db db/custom.db-wal db/custom.db-shm                       # simulate total DB loss
PORT=3140 HOSTNAME=127.0.0.1 node server.js &
```

Observed after the restart:

```
[DURABILITY] restored redep5dul from EXTERNAL vault mirror
login-after-wipe      200
msgs-after-wipe       200  1  survive-me
```

Both the account (original password) and the message ciphertext came back from
the sealed vault mirror. Two honest caveats:

* The first attempt at this test was **invalid and initially looked successful**:
  `pkill -f "node server.js"` does not match the process (Next renames it
  `next-server`), so the old process still owned the deleted inode and answered
  the login. Only after killing by exact PID — and confirming `health` returned
  `000` — did the numbers mean anything. Anyone repeating this must verify the
  port is really closed.
* This proves the *recovery path*, not that any host's disk is persistent. On a
  host that wipes the whole project directory, `db/`, `db/.machine-key` and the
  vault go together; set `UCXP_AT_REST_KEY` and mount a volume (see below).

## Live deployment state (checked 2026-12-23)

`https://ucxpmessenger.space-z.ai/` answers **HTTP 410 Gone** with a "Recycled"
page — the z.ai Space has been torn down, so `/api/health` is gone with it. No
live verification of accounts, messaging or the realtime connector is possible
until the Space is recreated and this branch is deployed to it. Any data that
was in that Space is not recoverable from here; the sealed vault mirror in
`db/accounts/` only helps if a copy of that directory still exists somewhere.

## Multi-host readiness (what is and is not provable from here)

| Host | Long-running process | Disk | What must be set |
| --- | --- | --- | --- |
| z.ai Spaces / Docker | yes | volume recommended | `UCXP_AT_REST_KEY`, volume on `/app/db` |
| Render free | spins down after idle | ephemeral | `UCXP_AT_REST_KEY`; paid disk for `db/` |
| Railway | restarts on deploy | volume optional | `UCXP_AT_REST_KEY`, attach volume |
| Fly.io | yes (auto-stop) | volume required | `UCXP_AT_REST_KEY`, `[mounts]` |
| Koyeb | yes, scale-to-zero | ephemeral | `UCXP_AT_REST_KEY` |
| Vercel | serverless, no writes | read-only except `/tmp` | **not supported for this storage model** |

`/api/health` reports `app`, `database`, `schema` and `vault` separately so a
broken volume shows up as `vault: error` instead of a silent data reset. No host
was deployed from this environment. With `DATABASE_URL` set (Postgres) the disk
question only applies to uploads and the machine-local seal key.

## Supabase, measured against the linked project

Read-only inspection over `DIRECT_URL` (no writes beyond the app's own boot
reconcile, no migrations applied, no `db push`):

```
server        PostgreSQL 17.12
public tables 31
RLS           enabled on 30/31 (only _prisma_migrations is bare — Prisma's ledger)
policies      1 each on personal chat tables; 2-3 on Profile / Team /
              TeamConversation / TeamConversationMember / TeamMessage
policies with an unconditional `true` predicate: 0
grants to anon: 0 tables
grants to authenticated: 6 tables only — Profile, Team, TeamAudit,
              TeamConversation, TeamConversationMember, TeamMessage
migrations    8 applied, latest 20261222100000_fk_indexes_and_grant_cleanup
rows          78 Profile · 19 Conversation · 30 Message · 48 Team · 72 TeamMember
```

Policy shapes, quoted from `pg_policies`:

```
Profile.select   using ((authUid IS NOT NULL) AND (authUid = ucxp_auth_uid()::text))
Team.select      using ucxp_is_team_member(id)
Team.update      using ucxp_is_team_manager(id)   with check ucxp_is_team_manager(id)
TeamMessage.ins  check ((senderId = ucxp_team_member_id())
                        AND ucxp_is_conversation_member(conversationId))
TeamMessage.sel  using ucxp_is_conversation_member(conversationId)
TeamMessage.del  using ((senderId = ucxp_team_member_id()) OR ucxp_is_team_manager(teamId))
```

Every `ucxp_team_admin_*` RPC is `SECURITY DEFINER` with
`search_path=public, pg_temp` pinned, re-checks `ucxp_is_team_manager()` inside
the body before touching a row, refuses `p_role = 'MANAGER'` (manager changes go
through `ucxp_team_admin_transfer_manager`), and deletes the member's sessions
when it resets a password. That is the single-manager boundary enforced in
Postgres, not only in the API. Personal chat tables stay deny-by-default for
`authenticated`; the app reaches them through Prisma as the owner.

Two things that inspection did find, shipped here as **migration files only**:

1. `20261223120000_revoke_ddl_privileges` — `authenticated` still holds
   `TRUNCATE, TRIGGER, REFERENCES` on those six tables. RLS does not apply to
   `TRUNCATE` and PostgREST cannot issue it, so it is dead weight today; it is
   also an escape hatch the day any SQL surface appears. Revoked, plus
   `ALTER DEFAULT PRIVILEGES` so new tables do not inherit it.
2. `20261223121000_scope_team_member_identity` — `ucxp_team_member_id()`
   returned the caller's first active membership across *all* teams
   (`LIMIT 1`, no ordering), while the insert policy compares `senderId` to it.
   A member of two teams could be refused as "not themselves" in the second
   team. Fails closed, so nothing leaked, but it is a real functional bug:
   the function is now team-scoped and the policies call the scoped form.

Neither has been applied to the linked project. `prisma migrate status` was not
run against it either; the applied list above comes from `_prisma_migrations`.

### The repository has two main lineages, and they disagree about storage

Measured on 2026-12-23:

```
dd21f70  (PR base of the first attempt)  prisma/schema.prisma: provider = "postgresql"
                                         directUrl, @prisma/adapter-pg, PrismaPg client
3f844a1  (current main)                  prisma/schema.prisma: provider = "sqlite"
                                         db.ts: "deliberately dropped
                                         Supabase/PostgreSQL"; a postgres:// URL is
                                         replaced with the local file at boot
leaked   9 postgres migration files still in prisma/migrations on current main
```

`prisma migrate deploy` against current main therefore fails immediately:

```
Error code: P1012
error: Error validating datasource `db`: the URL must start with the protocol `file:`.
```

So current main is SQLite-only by decision, the Supabase migrations are stranded
on it, and the earlier Postgres lineage (`dd21f70`) is a different history —
`git merge-base` shows them 86 commits apart in one direction. Nothing in this
branch flips that provider: doing so is the product decision listed above, and
it changes where every existing account lives.

The migrations themselves do replay cleanly: on a disposable `postgres:17`
container, with Supabase's `anon` / `authenticated` / `service_role` roles
created by hand, `prisma migrate deploy` applied all ten (20261220170000 →
20261223121000) with no error. That is where the two new SQL files were proven —
not against the linked project.

### What is still missing for the stated Supabase goals

- **Supabase Auth is not the identity provider.** Accounts are app rows with
  scrypt hashes; `Profile.authUid` and `TeamMember.authUid` exist but nothing
  populates them from `auth.users` yet. Scrypt hashes cannot be imported into
  Supabase Auth (it stores bcrypt/argon2 and would re-hash them as unknown), so
  a real migration needs one of: (a) keep app auth and never use `auth.uid()`
  (then RLS is defence-in-depth for REST only), (b) force a password reset on
  first Supabase login per user, or (c) add Supabase Auth as a *second*
  factor-style gate. That is a product decision, not something to fake.
- **No profile trigger on `auth.users`**, and no Realtime publication/channel
  authorization in the project — nothing subscribes today, so nothing leaks.
- The live host answers 410 (see above), so end-to-end "register on the live
  site and still have the account after a redeploy" has not been demonstrated.

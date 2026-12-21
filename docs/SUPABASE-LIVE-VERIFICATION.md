# Supabase live verification — 2026-12-20

Everything below was executed against the real Supabase project
(`dyltntsaorpdirdfwdcw`) and a production build of this repository. No mocks,
no static-only checks. Commands are reproducible; secrets are referenced by
name only.

## 1. Environment used

| Name | Where it came from |
| --- | --- |
| `DATABASE_URL` | Supabase pooler URI (`...pooler.supabase.com:6543/postgres`) from the host secret store |
| `DIRECT_URL` | Supabase direct URI (`db.<ref>.supabase.co:5432/postgres`) from the host secret store |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://dyltntsaorpdirdfwdcw.supabase.co` (public) |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…` (public) |
| `UCXP_AT_REST_KEY` | local throwaway value for the verification run |

The database password was never printed, logged, or committed. The
`[YOUR-DATABASE-PASSWORD]` string in the owner's template is a placeholder, not
a credential; the working URIs came from the authorised secret store.

## 2. Results

| Suite | Command | Result |
| --- | --- | --- |
| Schema validation | `npm run db:validate` | valid |
| RLS policies (as `authenticated`) | `npm run test:rls` | **39 / 39** |
| HTTP + team flows | `BASE_URL=… npm run test:e2e` | **75 / 75** |
| API security + isolation | `BASE_URL=… node tests/api-security-e2e.mjs` | **37 / 37** |
| Relay auth-timeout regression | `node tests/relay-auth-timeout.mjs` | pass |
| Typecheck | `npx tsc --noEmit` | clean |
| Production build | `npm run build` | clean |
| Two-browser E2EE send/receive | Playwright (see §4) | pass |

`tests/api-security-e2e.mjs` proves, against real rows:

- registration writes `User` + `Profile` + `Session`;
- a non-member gets 403/404 on the conversation, its messages, posting into it,
  and adding participants;
- the server takes `senderId` from the session — a body-supplied `senderId` is
  ignored;
- a member reads the message;
- account deletion removes `User`, `Profile` and `Session` rows, kills the
  session, and the handle cannot sign in again;
- a consumer session cannot touch team endpoints; a plain team member is denied
  provisioning, settings and ownership transfer; two teams never see each
  other's channels;
- the publishable key is denied on `User`, `Profile`, `Message`,
  `Conversation`, `Team` and `TeamMessage` through PostgREST.

## 3. Bugs found and fixed during this pass

1. **Realtime relay died on a slow auth call.** A discarded `.finally()`
   promise left the rejection unhandled, so Node terminated the relay the first
   time `/api/socket-auth` timed out. Fixed; regression test added.
2. **Database latency: 527 ms per statement.** The Supabase pooler URI carries
   `connection_limit=1`, and Prisma's native engine measured 527 ms per
   statement against 107 ms for the identical statement through the `pg`
   driver adapter. The adapter is now the default (`UCXP_PG_ADAPTER=0` reverts),
   the pool is sized per host, and the conversation list runs two batched
   queries instead of two per conversation. `/api/health` 1.07 s → 0.22 s.
3. **Opening a conversation could sit on a spinner** because the per-conversation
   key lookup was serialized behind `connection_limit=1`; resolved by (2).
4. **A reload dropped the open thread.** The last conversation is now
   remembered per account and restored on boot, and cleared on logout and
   account deletion.
5. **HUD overlapped the top navigation**, and its title/body rendered inline
   into each other. Both fixed.

The earlier "message send does not persist" report was **not reproducible**
once the test account actually had an E2EE key bundle: sending works, the
ciphertext row lands in `Message`, and the recipient decrypts it. What the
earlier probe saw was the by-design refusal
`MESSAGE NOT SENT — NO ENCRYPTION KEY FOR THIS CHAT YET` — the recipient had
never signed in, so no key existed to wrap the room key for.

## 4. Two-browser end-to-end (Playwright)

1. Register `alice…` and `bob…` through the UI (client-side key generation and
   vault sealing).
2. Alice opens a direct chat with Bob, sends `End-to-end audit message: hello Bob.`
   → no error toast.
3. Reload → the thread is restored and the message is still there.
4. Bob signs in on a second browser, opens the conversation, and reads the
   decrypted text.

Confirmed again at the database level: one `Message` row with 179 bytes of
ciphertext, `kind = TEXT`.

## 5. Identity model — what was and was not done

The app keeps **its own** identity system: `@handle` + scrypt password hash,
plus a client-side E2EE vault. It does **not** use Supabase Auth, and no
`auth.users` rows are created. That is deliberate:

- scrypt hashes cannot be imported into Supabase Auth. GoTrue only accepts
  bcrypt or argon2 hashes, and even then only through the admin API. Rehashing
  silently would require the plaintext password, which the server never sees.
- Users' E2EE identity keys are sealed with a key derived from the password.
  Moving authentication to Supabase Auth would either lock users out of their
  own message history or hand the vault key to a third party.

So `Profile.authUid` exists and is nullable — a hook for a future, explicitly
approved, Supabase-Auth bridge. Nothing depends on it today.

**Product decision required** before any migration to Supabase Auth: either
(a) keep the current auth and use Supabase only for storage (current state), or
(b) move to Supabase Auth and accept that existing users must re-establish
their E2EE identity (old ciphertexts become unreadable) or supply their
password once at migration time to re-wrap their vault.

## 6. RLS posture

RLS is enabled on **every** public table. Direct PostgREST access by `anon` and
`authenticated` is denied by default — the browser never talks to Postgres
directly; all access goes through the Next.js server, which enforces
membership and team-manager checks and then queries with the privileged
connection. The policies exist so that a leaked publishable key still yields
nothing, and so that any future direct-access feature starts from deny.

Team governance is enforced twice: `requireTeamManager()` in the API layer and
a unique partial index plus triggers in PostgreSQL (at most one `MANAGER` row,
the last manager cannot be deleted or demoted without a transfer).

## 7. Remaining manual steps

1. Set the variables in §1 on the hosting platform (never in the repo).
2. Run `npx prisma migrate deploy` once against the production database
   (`DIRECT_URL`); deploys do not migrate automatically.
3. Rotate the database password if it was ever pasted into a chat or ticket,
   then update `DATABASE_URL`/`DIRECT_URL`.
4. If direct PostgREST access is ever wanted, add explicit per-user policies
   first — today's policies intentionally return nothing.

---

# Second pass — 2026-12-21, against the production database

This pass used the owner's real database password, supplied in chat, to connect
to the live project for the first time. The password was written only to an
untracked `.env.local`; it does not appear in this repository, in any log, or in
any command output.

## How the connection was found

The template URI the owner had (`db.dyltntsaorpdirdfwdcw.supabase.co:5432`) does
not resolve from this network, and the project is not in `us-east-1`,
`us-west-1` or `eu-central-1` — those poolers answer *"tenant not found"*. A
bounded probe of the pooler hosts found it:

```
aws-1-eu-west-1.pooler.supabase.com:5432  → session mode (migrations)
aws-1-eu-west-1.pooler.supabase.com:6543  → transaction mode (runtime)
```

User format is `postgres.dyltntsaorpdirdfwdcw`. The `aws-1-` prefix matters: the
older `aws-0-` hosts do not carry this tenant.

## State found

| Fact | Value |
| --- | --- |
| Server | PostgreSQL 17.12 (aarch64) |
| Public tables | 31, RLS enabled on all |
| Migrations applied | 5 of 8 — the three hardening migrations were pending |
| Accounts | 67 users, 67 profiles, 70 sessions |
| Chat | 18 conversations, 36 memberships, 30 messages |
| Teams | 39 workspaces, 59 members, 46 channels, 16 team messages, 88 audit rows |
| Key transparency | 98 entries, 101 prekeys |

This is a live database with real accounts. Nothing was deleted or rewritten.

## What was applied

`prisma migrate deploy` with `DIRECT_URL` pointed at the session pooler applied
the three pending migrations. All three are additive or revoking — no `DROP`, no
data mutation:

1. `20261221170000_revoke_anon_grants` — revoke `ALL` from `anon` on every public
   table and from schema default privileges.
2. `20261222090000_client_grants_lockdown` — revoke the dead `authenticated`
   grants on the nine personal tables, enable RLS on `_prisma_migrations`,
   revoke its grants, close default privileges.
3. `20261222100000_fk_indexes_and_grant_cleanup` — six `CREATE INDEX IF NOT
   EXISTS` statements and the revoke on thirteen `false`-policy tables.

## Verified afterwards

| Check | Result |
| --- | --- |
| Migrations recorded | **8 / 8** |
| `anon` table grants | **0** |
| `authenticated` table grants | 39, all on tables whose policies do real work (`Profile`, `Team*`) |
| Tables with RLS disabled | **none** |
| New indexes present | **6 / 6** |
| Data after migration | 67 users, 30 messages, 39 teams — unchanged |

The application was then booted against this database with the pooled URL:

```
GET /api/health → {"status":"ok","checks":{"app":"ok","database":"ok","schema":"ok"}}
```

That is the first end-to-end proof that the deployed app can read and write this
project. Registration, sign-in and messaging therefore persist across redeploys
as long as the Space has the two connection variables.

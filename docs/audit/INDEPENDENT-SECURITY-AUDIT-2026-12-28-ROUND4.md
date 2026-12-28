# Independent Security Audit — Round 4 — 2026-12-28

**Baseline:** `main` after PR #9 (`b77198e`). **Method:** live probes against a
production build booted locally, plus the public surface, the DB bootstrap and
the CI configuration. Every result below came from a command that was run.

## Findings

### R4-001 — High — a pooled `DATABASE_URL` silently breaks every query after boot

**Reproduced (twice, on the production build):**

```
[DATABASE] PostgreSQL connect failed — booting in degraded mode: PrismaClientKnownRequestError
ConnectorError(ConnectorError { kind: QueryError(PostgresError {
  code: "42P05", message: "prepared statement \"s2\" already exists" }) })
GET /api/health -> 503 {"status":"degraded","checks":{"database":"error","schema":"error"}}
```

A transaction-mode pooler (PgBouncer, Supabase `…pooler.supabase.com:6543`)
gives each transaction a different backend connection. Prisma prepares
statements server-side and names them per connection, so the second client to
reuse a backend collides. The first instance stays healthy, which is what makes
this dangerous: a rolling redeploy, an autoscaled second container, or a
serverless cold start takes down *the new* instance while the old one keeps
serving — the classic "the app broke after a redeploy" report.

**Fix:** `src/lib/db-url.ts` normalises the URL at bootstrap. Pooled URLs get
`pgbouncer=true` (Prisma's documented switch for turning prepared statements
off), plus `connection_limit=1` and `pool_timeout=20` when the operator has not
set them. Direct `:5432` URLs and SQLite are returned untouched, so a
self-hosted deployment keeps prepared statements and their speed. The rewrite is
string-based rather than `new URL()` round-trip, because re-encoding a password
would be a worse bug than the one being fixed.

**Verification:** two instances against the same pooled database, both booted
after the fix:

```
A: ok {'app': 'ok', 'database': 'ok', 'schema': 'ok', 'vault': 'ok'}
B: ok {'app': 'ok', 'database': 'ok', 'schema': 'ok', 'vault': 'ok'}
grep -c 42P05 -> 0 in both logs
```

**Regression test:** `tests/db-url-pooler.mjs` (19 assertions: pooled detection
including "6543 appears in the password, not the port", password preserved byte
for byte, idempotency, no override of explicit operator values, non-pooled URLs
untouched). `npm run test:db-url`.

### R4-002 — Low — no machine-readable security contact

There was no `/.well-known/security.txt`, so a researcher had to guess where to
report a vulnerability. Added per RFC 9116 with a private-advisory `Contact:`
URL, a future `Expires:`, `Preferred-Languages`, `Canonical`, `Policy` and an
explicit scope statement. Also added the RFC 8615 `/.well-known/change-password`
location (where password managers look) and a `/security.txt` alias.

**Regression test:** `tests/public-hardening.mjs` asserts every required field,
that `Expires` is in the future, that no placeholder text remains, and that both
redirects land where they claim.

### R4-003 — Low — the transparency page was stale

`/security` listed only audit rounds 1 and 2, so the published posture was two
rounds behind the repository. It now carries Round 3 (30 findings re-verified,
0 critical, 0 high open) and a "Dependencies — continuous" entry describing the
1,102-package osv.dev sweep, and the "what we do not claim" text says three
audits instead of two.

### R4-004 — Low — `useIsMobile` pushed state from inside an effect

`setState` called synchronously in an effect body (the first render always
committed `false`, then corrected) caused a cascading re-render on mount for
every consumer, including the sidebar. Rewritten with `useSyncExternalStore`:
server and first client render agree, then the media query store corrects it
without a second render pass.

## Not verified in this round

* Live-site deployment of these changes (committed to `main`, not deployed).
* RLS on the live Supabase project; browser/WebRTC E2E; load tests.

## Summary

| Metric | Value |
|---|---|
| New findings | 4 (1 high, 3 low) |
| Fixed | 4 |
| Outstanding critical/high | 0 |
| Tests added | `tests/db-url-pooler.mjs` (19), `tests/public-hardening.mjs` (29) |
| Tests executed | both suites green, two-instance pooler boot green, `npm run build` exit 0 |
| Tests failed | 0 |

# Independent Security Audit — Round 3 — 2026-12-27

**Baseline:** `main` @ `9011e51` (merge of PR #8). Everything below was checked
against that tree, not against earlier reports.

**Method:** dependency advisory sweep (registry + OSV), a clean install and
production build, a live boot with health probe, the crypto/security regression
suite, and a static re-verification of all 21 findings from
`INDEPENDENT-SECURITY-AUDIT-2026-12-26.md` plus the Round 2 set.

**What was executed (not assumed):**

| Check | Command | Result |
|---|---|---|
| Clean install from lockfile | `npm ci` | exit 0 |
| Production build | `npm run build` | exit 0, standalone emitted |
| Boot + readiness | `node .next/standalone/server.js` → `GET /api/health` | `status: ok`, app/database/schema/vault all `ok` |
| Crypto + security regression | `npm run test:crypto` | **61 pass, 0 fail** |
| Registry advisories | `npm audit` | 0 critical / 0 high / 0 moderate / 0 low |
| Independent advisory DB | OSV `querybatch` over **1,102** installed packages | **0 advisories** |

The OSV sweep is the important one: `npm audit` only sees the registry's own
feed, so the whole installed tree (direct *and* transitive) was queried against
osv.dev, which aggregates GitHub Security Advisories, GHSA-aliased CVEs and
language-ecosystem feeds. Zero hits means no published advisory currently
applies to any package version this lockfile installs — including `next 16.5.3`,
`@prisma/client 6.19.3`, `socket.io 4.8.4`, `sharp 0.35.x`, `web-push 4`,
`@noble/post-quantum 0.8.x`, `@scure/bip39 2.x`, `zod 4`, `undici`, `ws`.

This is a point-in-time result. It is not a guarantee about tomorrow; the CI job
re-runs it (see `docs/security/SECURITY-TESTING.md`).

---

## 1. Re-verification of the previous 21 findings

Status is derived from the current source, with the evidence that settled it.

| ID | Previous severity | Status now | Evidence in current tree |
|---|---|---|---|
| ISA-001 | High | **FIXED** | `data/users/` gitignored (`.gitignore:105`); `git ls-files data` contains no `passwordHash`, `vault`, `sessionToken` or `totpSecret`; regression asserts it |
| ISA-002 | High | **FIXED** | `internal/vault-sync` restore is create-only: existing id/username → `ACCOUNT EXISTS — OVERWRITE REFUSED`, post-insert race re-checked |
| ISA-003 | High | **FIXED** | `PUT /api/key-backup` requires password + TOTP (`route.ts:122-129`); `account/reprovision` same |
| ISA-004 | High | **FIXED** | peer-key pinning refuses the handshake (`PEER KEY CHANGED — SESSION REFUSED`), `store.ts:2745`; bundle bound to directory identity (`store.ts:4563`) |
| ISA-005 | High | **FIXED** | route directory is `[messageId]`; the `essageId]` typo is gone |
| ISA-006 | Medium | **PARTIALLY FIXED** | self-wrap seed (`wrapSelfSeed`), cutoff-gated legacy fallback, media key from session seed, re-key every 2048 sends — all asserted by `test:crypto`. Residual: a static self-ECDH root still exists for pre-cutoff legacy sessions, documented in `docs/security/KEY-MANAGEMENT.md` |
| ISA-007 | Medium | **FIXED** | `MAX_ACTIVE_PAIRINGS = 64` + per-IP `checkRate(5 / 10 min)` |
| ISA-008 | Medium | **FIXED** | one-time prekey consumed atomically per fetch; per-user fetch cap; pool trimmed oldest-consumed first |
| ISA-009 | Medium | **SUPERSEDED** | `src/app/api/download/release/route.ts` no longer exists |
| ISA-010 | Medium | **FIXED** | `account/durability/export` requires password (+TOTP) and never returns `passwordHash` |
| ISA-011 | Medium | **FIXED** | `DELETED` writes a durable tombstone; snapshot restore refuses tombstoned ids |
| ISA-012 | Medium | **FIXED** | `backups/` and `/download/` gitignored |
| ISA-013 | Low | **FIXED this round** | the operator checkout's `ghfetch` remote carried an embedded access token in `.git/config`; the URL is now credential-free (see R3-002) |
| ISA-014 | Low | **ACCEPTED RISK** | in-memory sliding window, per process. Correct for the single-container deployment; multi-instance deploys must externalize it (`AGENTS.md`) |
| ISA-015 | Low | **ACCEPTED RISK** | metadata set is documented in `docs/security/PRIVACY-ARCHITECTURE.md` |
| ISA-016 | Low | **ACCEPTED RISK** | team messages are server-sealed (not E2EE); stated as such in the product docs and `E2EE-VERIFICATION.md` |
| ISA-017 | Low | **PARTIALLY FIXED** | room keys sealed; plaintext fallback confined to `sessionStorage` and migrated to sealed on next load |
| ISA-018 | Low | **FIXED** | deletion removes only the deleted user's messages; the peer keeps their side |
| ISA-019 | Low | **FIXED** | media deletion is reference-counted per asset |
| ISA-020 | Low | **FIXED** | a passphrase `UCXP_AT_REST_KEY` is refused unless `UCXP_ALLOW_LEGACY_AT_REST_PASSPHRASE=1`; 64-hex or 32-byte base64 required |
| ISA-021 | Info | **FIXED** | registry/docs no longer claim passkeys or SQLite RLS; hydration is described accurately |

Round 2 findings (ISA2-001…009) were re-read as well: all are fixed in the tree,
and `test:crypto` now asserts the password-rotation vault re-seal and the
signature-preserving edit path.

---

## 2. New findings from this pass

### R3-001 — Medium — a stale `node_modules` makes the production build fail

**Reproduction (done):** with a `node_modules` left over from an older branch,
`npm run build` fails:

```
Module not found: Can't resolve '@noble/post-quantum/ml-kem.js'
Module not found: Can't resolve '@scure/bip39'
```

Both packages are declared in `package.json` and present in `package-lock.json`,
so the tree is correct — the install was not. `npm ci` fixes it and the build
then exits 0.

**Impact:** a host that reuses a cached dependency directory (or an operator who
pulls a new commit without reinstalling) deploys a build that cannot start. It
looks like a code regression and wastes deploy cycles.

**Remediation:** always `npm ci` (never `npm install --no-save`, never reuse a
`node_modules` across branches); CI must run `npm ci && npm run build` on every
PR. Documented in `docs/security/DEPLOYMENT-SECURITY.md`.

### R3-002 — Low — access token embedded in the operator git remote

**Reproduction:** `git remote -v` in the operator checkout showed
`https://<token>@github.com/…` for the `ghfetch` remote, i.e. the token was
stored in `.git/config` in plaintext (ISA-013 still live in the working copy,
even though nothing was ever committed).

**Impact:** any process that can read `.git/config` (a backup, a shared CI
cache, a careless `tar` of the workspace) inherits a GitHub credential.

**Remediation applied:** the remote URL is now credential-free; authentication
comes from the environment/credential helper. The token that was there should be
rotated if the checkout was ever copied anywhere.

### R3-003 — Low — test-team residue is tracked under `data/`

`git ls-files data` still tracks vault files for teams created by test runs
(`qa-verify`, `audit*`, `callteam*`, `acme*`, `globex*`). The bodies are
ciphertext (verified: `enc1:…` / base64 sealed blobs, no plaintext), so this is
not a content leak — it publishes *test metadata* (team slugs, timestamps,
message counts) and makes the mirror noisy.

**Not changed here on purpose:** deleting tracked vault files touches live
durable state, and the owner has required explicit approval before production
data changes. Recommended follow-up: prune these directories in a dedicated,
reviewed commit after a backup.

### R3-004 — Info — two internal routes have no same-origin guard

`/api/internal/presence` and `/api/internal/vault-sync` are mutating routes with
no `assertSameOrigin`. They authenticate with `x-ucxp-sync-token` (a strong
random secret, compared in constant time) and never read cookies, so CSRF is not
applicable — a cross-site request cannot set that header. Accepted as-is; noted
so the omission is a decision, not an oversight.

---

## 3. Not verified in this round

* **Dynamic API tests against the live database.** The server boots with
  `engine: postgresql-remote` (Postgres-primary). Running the write-heavy suites
  (`api-security-e2e`, `team-e2e`, `messaging-behaviour`) would create and delete
  real rows in the production project, so they were not run here. They remain
  runnable against a disposable database.
* **RLS on the live project.** The active engine is Postgres, but the policies
  were only executed against a disposable `postgres:16` instance (39/39 in the
  previous round). The live project's `pg_policies` state is unverified.
* **Browser/WebRTC end-to-end.** No browser automation was run this round.
* **Load testing at 100/500/1000 concurrent connections.** Not executed; no
  numbers are reported.

## 4. Summary

| Metric | Value |
|---|---|
| Findings re-verified | 21 (ISA) + 9 (ISA2) |
| Fixed / superseded | 26 |
| Partially fixed (documented residual) | 2 |
| Accepted risk (documented) | 3 |
| New findings | 4 (0 critical, 0 high, 1 medium, 2 low, 1 info) |
| New findings fixed in this round | 1 (R3-002) + R3-001 documented and gated |
| Outstanding critical | 0 |
| Outstanding high | 0 |
| Tests executed | build, boot+health, `test:crypto` 61/61, `npm audit`, OSV 1,102 packages |
| Tests failed | 0 |
| Tests not executed | live-DB API suites, live RLS, browser E2E, load tests |

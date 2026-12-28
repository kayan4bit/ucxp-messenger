# Security Regression Results — 2026-12-28

**Environment:** Linux workspace sandbox, Node.js **v24.22.1**, npm, `tsx` 4.x
devDependency. No database reachable; no `DATABASE_URL` test secret configured.
**Scope:** the security hardening pass of 2026-12-28 on branch
`freebuff/92b546f9760007dc7297e726` (working tree on top of `bc05e8e`).
**Rule:** only observed results are listed as PASS. Anything not run is marked
**NOT EXECUTED** and was not used as evidence.

---

## 1. Summary

| # | Suite | Command | Result | Count |
|---|---|---|---|---|
| 1 | TypeScript strict check | `npx tsc --noEmit` | **PASS** (exit 0) | whole `src/` |
| 2 | Production build | `npm run build` | **PASS** (exit 0, re-run after final fixes and main merge) | Prisma generate + Next build + standalone staging |
| 3 | PQXDH / hybrid post-quantum vectors | `npx tsx scripts/verify-pqxdh.mjs` | **PASS** | 6 / 6 |
| 4 | Ratchet in-order / out-of-order / cursor | `npx tsx scripts/audit-ratchet-test.mjs` | **PASS** | all assertions |
| 5 | Security regression suite | `npx tsx scripts/security-regression.mjs` | **PASS** | 61 / 61 (14 crypto + 45 source guards + 2 secret-scan) |
| 6 | Dependency audit | `npm audit` | **PASS** | 0 vulnerabilities (was 14: 6 high, 8 moderate) |
| 7 | RLS / DB isolation (disposable local PostgreSQL) | `npm run test:rls` | **PASS** | 39 / 39 |
| 8 | Fresh schema migration | `prisma migrate deploy` + `prisma migrate diff` | **PASS** | shim + 9 migrations; diff empty |

Executed suites failed: **0**. Tests not executed are listed in §3.

Note on ordering: `npm run build`, `tsc --noEmit`, the crypto suites and the
security regression suite were re-run **after** the final F1–F6 fixes and after
merging main (`3cf7c14`), so those results match the current tree. The RLS run
used a fresh local PostgreSQL 17 database (`scripts/local-supabase-shim.sql` →
`prisma migrate deploy`) on 127.0.0.1; it exposed and verified the fix for
schema drift (new migration `20261228190000_schema_drift_sync`).

---

## 2. Per-suite detail

### 2.1 `npx tsc --noEmit` — PASS

TypeScript strict check over the app, API routes, crypto modules and components.
Exit code 0 after the final F1–F6 edits.

### 2.2 `npm run build` — PASS (earlier in session)

`prisma generate` → asset setup → `next build` → copy static/public into
standalone → `scripts/prune-standalone.mjs` (204.8 MB → 173.7 MB) →
`scripts/stage-prisma-runtime.mjs` → `scripts/stage-pg-runtime.mjs`.
All routes compiled; output listed in the build log tail.

### 2.3 `npx tsx scripts/verify-pqxdh.mjs` — 6/6 PASS

| Check | Result |
|---|---|
| PQXDH roots match initiator↔responder (quad-DH + ML-KEM-1024) | PASS |
| ML-KEM secret binds the root (≠ classical X3DH root) | PASS |
| KEM ciphertext tamper → root mismatch (implicit rejection) | PASS |
| Downgrade rejected (`pqCt` stripped breaks v2 transcript signature) | PASS |
| Hybrid wrap roundtrip (wrap→unwrap with PQ private key) | PASS |
| Hybrid wrap without PQ private key rejected (must-break-both) | PASS |

Summary line: `6 pass, 0 fail — PQXDH ALL GREEN`.

### 2.4 `npx tsx scripts/audit-ratchet-test.mjs` — ALL PASS

| Check | Result |
|---|---|
| In-order encrypt/decrypt 0..2, cursor index = 2 | PASS |
| Out-of-order open message 4 first, cursor index = 4 | PASS |
| Late message 3 opens; cursor unchanged at 4 (not poisoned) | PASS |
| Message 5 after out-of-order sequence (no key loss) | PASS |

### 2.5 `npx tsx scripts/security-regression.mjs` — 61/61 PASS

Independent re-run for this report: `61 pass, 0 fail — SECURITY REGRESSION ALL GREEN`.

**Part A — live crypto proofs (14 checks)**

- `wrapSelfSeed` / `unwrapSelfSeed` (dual-key identity + signing HKDF wrap):
  roundtrip; fails with wrong signing key; fails with wrong identity key; bound
  to conversation id; cannot be opened by the static-ECDH identity KEK; rejects
  ciphertext tamper.
- PQ hybrid wrap carries `pqCt` and fails without the PQ private key; classical
  wrap carries no `pqCt`.
- `deriveMediaKeyFromSeed`: encrypt/decrypt roundtrip; deterministic for same
  seed + conversation; fails across conversations; differs from legacy
  static-ECDH media key; legacy static key still decrypts legacy ciphertext.
- Hybrid KEK is domain-separated (`ERKAMA-PQ-HYBRID-WRAP-v1` vs another domain).

**Part B — source-level regression guards (45 checks)**

Guards fail if the vulnerable pattern returns or if the fix marker disappears.
Coverage:

| Area | Guards |
|---|---|
| ISA-001 mirrors (user mirror, team member mirror) | 3 |
| ISA-002 create-only restore / vault-sync | 2 |
| ISA-011 durable tombstone | 1 |
| ISA-003 rotation/reprovision re-auth, version guards, PQ ciphertext | 4 |
| ISA-008 group governor gate (POST keys + PUT key-backup) | 2 |
| ISA-010 sanitised POST export | 1 |
| ISA-007 pair request per-IP rate limit | 1 |
| ISA-008 OTK shared-conversation gate | 1 |
| ISA-014 lockout counter | 1 |
| ISA-020 strict at-rest env key | 1 |
| ISA-012 backup script secret exclusion | 1 |
| ISA-018 DM preservation on account deletion | 1 |
| ISA-019 media ref-count purge (4 routes) | 4 |
| Relay connection socket error handlers (CVE-2026-160211-class mitigation) | 1 |
| ISA-004 X3DH bundle ↔ directory identity binding; no silent swallow | 2 |
| ISA-006 dual-key self wrap, cutoff-gated static root, self-row adoption, seed media key, 2048 rekey, legacy media fallback | 6 |
| Reprovision PQ + password; core header/export claims | 3 |
| Rotation F1 self-wrap fresh key, F6 fresh keyVersion (2 UI files × 2) | 4 |
| F2 export Bearer token; F4 post-delete mirror refresh; F5 vault-sync purge parity | 3 |
| Dependency pins + removed unused vulnerable packages | 2 |

**Part C — working-tree secret scan (2 checks)**

Scans repository files (skipping `node_modules`, `.next`, `.git`, `db`,
`backups`, `downloads`, binaries) for PostgreSQL URLs with inline passwords,
Prisma `sk_` API keys, private key blocks, AWS access-key IDs and GitHub PATs;
plus `.gitignore` coverage of `.env*`, `db/`, `node_modules`. Working tree:
no findings. This is a pattern scan, **not** a full git-history scan.

### 2.6 `npm audit` — 0 vulnerabilities

Before: 14 (6 high, 8 moderate). After removing two unused packages, upgrading
`sharp` to 0.35.6 and pinning transitive `deepmerge-ts@^8.0.3`,
`effect@^3.22.6`, `terser@^5.51.4`, `npm audit` reports `found 0 vulnerabilities`.
See `SECURITY-REMEDIATION-REPORT.md` Appendix A for advisory mapping. This is
point-in-time on 2026-12-28.

---

## 3. NOT EXECUTED (honest status)

| Suite / check | Command / file | Why not run | Status |
|---|---|---|---|
| RLS / DB isolation policies | `npm run test:rls` → `tests/rls-policies.mjs` | **Now PASS 39/39** on disposable local PostgreSQL (see §2.6) | PASS |
| Team E2E | `npm run test:e2e` → `tests/team-e2e.mjs` | Same | NOT EXECUTED |
| Messaging behaviour | `npm run test:messaging` → `tests/messaging-behaviour.mjs` | Same | NOT EXECUTED |
| Realtime relay smoke | `npm run test:realtime` → `tests/realtime.mjs` | Needs app + relay running | NOT EXECUTED |
| API security E2E | `npm run test:security` → `tests/api-security-e2e.mjs` | Needs running app + DB | NOT EXECUTED |
| Relay auth/revoke/call-ring suites | `tests/relay-auth-timeout.mjs`, `tests/relay-revoke.mjs`, `tests/call-ring-relay.mjs`, `tests/team-call-relay.mjs` | Needs relay + app | NOT EXECUTED |
| Team call relay | `npm run test:team-call` | Needs relay + app | NOT EXECUTED |
| IP shield | `npm run test:ip-shield` | Not run | NOT EXECUTED |
| Debug suites | `tests/debug-40.mjs`, `tests/debug-80.mjs`, `npm run test:debug` | Need live instance | NOT EXECUTED |
| Browser E2E (Playwright) | manual/dev harness | Not run | NOT EXECUTED |
| Server-storage inspection (DB rows contain no plaintext) | manual SQL procedure in `docs/security/E2EE-VERIFICATION.md` §5 | No DB | NOT EXECUTED |
| Load tests 100 / 500 / 1,000 connections | no script exists in repo | Not implemented | NOT EXECUTED |
| Semgrep / CodeQL / OWASP ZAP / Trivy | — | Not configured/run in this pass | NOT EXECUTED |
| Fuzzing / property-based tests | — | Not written | NOT EXECUTED |
| Coverage metrics | — | Not measured | NOT EXECUTED |
| Backup restore drill | `scripts/backup-db.sh` + restore | No live DB | NOT EXECUTED |
| Production deployment / production DB connection | — | Not performed in sandbox | NOT EXECUTED |
| Independent third-party (human) audit | — | Only AI-driven independent audits exist | NOT EXECUTED |

**Important credential note.** A PostgreSQL connection URL was pasted into the
project chat during this task. It was **not** used, stored, or committed
anywhere, and the working-tree secret scan is clean. Treat that password as
compromised and rotate it at the database provider; save the new URL as a
host/project secret named `DATABASE_URL` (never in a file or commit).

---

## 4. CI workflow

`.github/workflows/security.yml` (added 2026-12-28):

- **Job `static-and-crypto`** (push to `main`, pull requests, manual dispatch;
  `permissions: contents: read`):
  1. `npm ci --no-audit --no-fund`
  2. `npx prisma generate`
  3. `npx tsc --noEmit`
  4. `npm audit --audit-level=high`
  5. `npx tsx scripts/verify-pqxdh.mjs`
  6. `npx tsx scripts/audit-ratchet-test.mjs`
  7. `npx tsx scripts/security-regression.mjs`
  8. `npm run build` (with `NEXT_TELEMETRY_DISABLED=1`)
- **Job `db-integration`** (only on non-PR runs when the repository secret
  `DATABASE_URL` is non-empty; uses secrets `DATABASE_URL`, `UCXP_AT_REST_KEY`,
  `UCXP_SYNC_TOKEN`):
  - `npx prisma db push --skip-generate`
  - `npm run test:rls`, `test:e2e`, `test:messaging`, `test:realtime`,
    `test:security`
  - The earlier draft referenced a non-existent `scripts/load-baseline.mjs`
    step; that step was removed. Load testing remains unimplemented.

The DB job must point at a **disposable/staging** database, never production.

---

## 5. How to run the unexecuted DB-backed suites safely

1. Create a disposable PostgreSQL database (local container or dedicated test
   instance). Do not use production.
2. Export test-only values in your shell (never commit them):
   ```bash
   export DATABASE_URL='postgresql://<test-user>:<test-pass>@<test-host>:5432/<test-db>?sslmode=require'
   export UCXP_AT_REST_KEY="$(openssl rand -hex 32)"
   export UCXP_SYNC_TOKEN="$(openssl rand -hex 32)"
   ```
3. Apply schema on plain PostgreSQL: run `scripts/local-supabase-shim.sql`
   first, then `npx prisma migrate deploy` (9 migrations, verified drift-free).
   Do not use `prisma db push` against production.
4. Start the app and the realtime relay in test terminals
   (`npm run dev` or build + start; relay:
   `node mini-services/erkama-realtime/index.ts`), set `BASE_URL` for the HTTP
   suites.
5. Run:
   ```bash
   npm run test:crypto        # pqxdh + ratchet + security-regression (no DB)
   npm run test:rls
   npm run test:e2e
   npm run test:messaging
   npm run test:realtime
   npm run test:security
   ```
   Then relay-only suites when the relay is running.
6. `tests/_guard.mjs` refuses non-local hosts unless `UCXP_ALLOW_REMOTE_TESTS=1`
   is set — never set that against production.
7. Perform the manual server-storage inspection in
   `docs/security/E2EE-VERIFICATION.md` §5 and record its output here.

Expected new-coverage gaps to add with a DB available:

- `POST /api/internal/vault-sync` replay of an existing account returns
  `skipped` and does not modify the row; `DELETED` writes a ledger tombstone
  that survives a reconcile pass.
- `PUT /api/key-backup` without password (real account) → 400; wrong password
  → 401; correct password + TOTP → 200.
- `DELETE /api/account` leaves the peer's DIRECT messages and conversation
  intact; peer mailbox mirror contains no deleted user's messages.
- `GET /api/account/durability/export` → 405; POST without password → 400.
- Prekey fetch by a non-shared-conversation user returns `oneTimePrekey: null`
  and leaves the pool unconsumed.
- Group member (non-governor) publishing `keyVersion > max` → 403; same via
  `PUT /api/key-backup` → entry skipped.
- `/api/auth/pair/request` 6th request from one IP within 10 minutes → 429.

# Security Testing

Status: 2026-12-28. This document is the reproducible test inventory for UCXP
Messenger: what exists, exact commands, what was actually executed in this
sandbox, and what was **not** executed.

Golden rule: results below are only what was observed. Anything marked
"NOT EXECUTED" is unverified and must not be reported as passing.

## 1. Test layers

| Layer | Tooling | Location | Needs DB/server? |
|---|---|---|---|
| TypeScript strict check | `tsc --noEmit` | whole `src/` | no |
| Production build | `next build` + post-build scripts | `npm run build` | no (Prisma generate only) |
| Cryptographic proofs (PQXDH, hybrid wrap, downgrade) | `tsx` + WebCrypto / Node crypto | `scripts/verify-pqxdh.mjs` | no |
| Ratchet proofs (in-order, out-of-order cursor) | `tsx` | `scripts/audit-ratchet-test.mjs` | no |
| Security regression suite (crypto + source guards + secret scan) | `tsx` | `scripts/security-regression.mjs` | no |
| Dependency audit | `npm audit` | lockfile | network |
| DB-backed API/security/team/messaging/realtime suites | Node scripts + running app + disposable Postgres | `tests/*.mjs` | **yes** |
| CI | GitHub Actions | `.github/workflows/security.yml` | hosted |
| Static analysis (Semgrep/CodeQL/Trivy/ZAP) | not configured in repo | — | — |
| Load testing (100/500/1000 connections) | no script present | — | — |

## 2. Executed on 2026-12-28 (sandbox)

Environment: Linux workspace, Node.js 24.x. Earlier runs had no database;
the RLS, migration and final build results below were run on a **disposable
local PostgreSQL 17** on 127.0.0.1 (never production) after merging main.

| Check | Command | Result |
|---|---|---|
| TypeScript | `npx tsc --noEmit` | **PASS** (exit 0) |
| Build | `npm run build` | **PASS** (re-run after final fixes and main merge; standalone bundle pruned, Prisma/Postgres runtime staged) |
| Fresh DB migrations | `scripts/local-supabase-shim.sql` → `prisma migrate deploy` → `prisma migrate diff` | **PASS** (9 migrations applied; diff empty after new `20261228190000_schema_drift_sync` fixed schema drift) |
| RLS / DB isolation | `npm run test:rls` | **PASS 39/39** |
| PQXDH + hybrid wrap | `npx tsx scripts/verify-pqxdh.mjs` | **PASS 6/6** |
| Ratchet in-order/out-of-order | `npx tsx scripts/audit-ratchet-test.mjs` | **PASS** (all lines PASS) |
| Security regression | `npx tsx scripts/security-regression.mjs` | **PASS 61/61** (14 crypto + 45 source/regression guards + 2 secret-scan guards) |
| Dependency audit | `npm audit` | **0 vulnerabilities** (was 14: 6 high, 8 moderate before fixes) |
| Release APK | `bash scripts/apk-build.sh` + `apksigner verify` | **PASS** — signed v2 APK 3.5 MB, package `space.z.ucxp.messenger` 1.2.0 (SDK 26–37), includes `OnlineKeepService`; not run on a device |
| Production database (via project secret) | `pg` connection + read-only `prisma migrate diff` | **PASS** — reachable, schema matches (only extra legacy table `vault_objects`), RLS enabled on all 34 public tables; no destructive tests run |

### What `scripts/security-regression.mjs` proves (61 checks)

- **Part A — crypto (14 checks)** on the new code:
  - `wrapSelfSeed`/`unwrapSelfSeed` roundtrip with identity + signing private
    keys; fails with a wrong signing key, wrong identity key, wrong
    conversation id; fails on ciphertext tamper; cannot be opened by the
    static-ECDH identity KEK.
  - Hybrid ML-KEM-1024 wrap carries `pqCt` and fails without the PQ private
    key; classical wrap carries no `pqCt`.
  - `deriveMediaKeyFromSeed`: encrypt/decrypt roundtrip, deterministic per
    seed+conversation, fails across conversations, differs from the legacy
    static-ECDH media key; legacy static key still decrypts legacy
    ciphertext.
  - Hybrid KEK is domain-separated (`ERKAMA-PQ-HYBRID-WRAP-v1` vs other
    domain).
- **Part B — source regression guards (37 checks)** that fail if a fixed
  vulnerability pattern returns: ISA-001, ISA-002, ISA-003, ISA-004, ISA-006,
  ISA-007, ISA-008, ISA-010, ISA-011, ISA-012, ISA-014, ISA-018, ISA-019,
  ISA-020, CVE-2026-160211 relay socket handlers, dependency pins, removed
  unused packages.
- **Part C — secret scan (2 checks)**: scans every git-tracked or
  untracked-but-not-ignored file (via `git ls-files`; gitignored runtime files
  such as `.env.local`, `.pg/`, `db/`, `www/`, keystores are excluded by
  design) for Postgres URLs with inline passwords, Prisma `sk_` keys, private
  key blocks, AWS keys and GitHub PATs. A tracked `.env*` file fails. Confirms
  `.gitignore` keeps `.env`, `db/`, `node_modules`, `.pg/` and
  `android/keystore.properties` untracked. Note: pattern scan, not a full
  history scan.

### What `scripts/verify-pqxdh.mjs` proves (6 checks)

1. PQXDH roots match initiator↔responder (quad-DH + ML-KEM-1024).
2. The ML-KEM secret binds the root (differs from classical X3DH root).
3. Tampered KEM ciphertext → root mismatch (implicit rejection).
4. Stripping `pqCt` breaks the v2 transcript signature (downgrade rejected).
5. Hybrid wrap roundtrip with PQ private key.
6. Hybrid wrap without PQ private key is rejected (must-break-both).

### What `scripts/audit-ratchet-test.mjs` proves

Sequential encrypt/decrypt 0..2; out-of-order open of message 4 first; late
message 3 does not poison the cursor (stays at 4); message 5 after
out-of-order sequence still opens.

## 3. NOT EXECUTED (honest status)

| Suite | Command | Why not run | Status |
|---|---|---|---|
| RLS / DB isolation policies | `npm run test:rls` (`tests/rls-policies.mjs`) | **now PASS 39/39** on disposable local PostgreSQL (see §2) | **PASS** |
| Team E2E | `npm run test:e2e` (`tests/team-e2e.mjs`) | same | **NOT EXECUTED** |
| Messaging behaviour | `npm run test:messaging` (`tests/messaging-behaviour.mjs`) | same | **NOT EXECUTED** |
| Realtime relay smoke | `npm run test:realtime` (`tests/realtime.mjs`) | needs relay/gateway running | **NOT EXECUTED** |
| API security E2E | `npm run test:security` (`tests/api-security-e2e.mjs`) | needs running app + DB | **NOT EXECUTED** |
| Relay auth timeout / revoke / call ring | `tests/relay-auth-timeout.mjs`, `tests/relay-revoke.mjs`, `tests/call-ring-relay.mjs`, `tests/team-call-relay.mjs` | needs relay + app | **NOT EXECUTED** |
| Team call relay | `npm run test:team-call` | needs relay + app | **NOT EXECUTED** |
| IP shield | `npm run test:ip-shield` | not run | **NOT EXECUTED** |
| Debug suites | `tests/debug-40.mjs`, `tests/debug-80.mjs`, `npm run test:debug` | need live instance | **NOT EXECUTED** |
| Browser E2E (Playwright) | manual/dev harness | not run | **NOT EXECUTED** |
| Load tests (100 / 500 / 1,000 connections) | `scripts/load-baseline.mjs` referenced in CI | **script does not exist in the repository yet**; load testing is not implemented | **NOT EXECUTED** |
| Semgrep / CodeQL / OWASP ZAP / Trivy | — | not configured in this pass | **NOT EXECUTED** |
| Fuzzing / property-based tests | — | not written | **NOT EXECUTED** |
| Coverage metrics | — | not measured | **NOT EXECUTED** |
| Restore-from-backup drill | `scripts/backup-db.sh` + restore | not run in sandbox (no live DB) | **NOT EXECUTED** |
| Independent third-party audit | — | only AI-driven audits exist | **NOT EXECUTED** |

## 4. CI (`.github/workflows/security.yml`)

Job `static-and-crypto` runs on push to `main`, pull requests, and manual
dispatch with read-only token:

1. `npm ci --no-audit --no-fund`
2. `npx prisma generate`
3. `npx tsc --noEmit`
4. `npm audit --audit-level=high`
5. `npx tsx scripts/verify-pqxdh.mjs`
6. `npx tsx scripts/audit-ratchet-test.mjs`
7. `npx tsx scripts/security-regression.mjs`
8. `npm run build`

Job `db-integration` is gated on repository secrets `DATABASE_URL`,
`UCXP_AT_REST_KEY`, `UCXP_SYNC_TOKEN` and does not run on pull requests. It
applies the schema with `prisma db push --skip-generate`, then runs
`test:rls`, `test:e2e`, `test:messaging`, `test:realtime`, `test:security`,
then a load-baseline step (`scripts/load-baseline.mjs --connections 100`).

**Known gap:** CI references `scripts/load-baseline.mjs`, which is not in the
repository as of 2026-12-28. Until that script exists, the `db-integration`
job will fail at the load-baseline step after the test suites run. Either add
the script or remove that step. Also, the DB job must target a
**disposable/staging** database, never production; the test guard
(`tests/_guard.mjs`) refuses non-local hosts unless
`UCXP_ALLOW_REMOTE_TESTS=1` is explicitly set.

## 5. Running DB-backed suites safely

1. Prepare a disposable PostgreSQL database (local container or dedicated
   test instance).
2. Export test-only values in the shell (never commit them):
   - `DATABASE_URL=postgresql://user:pass@localhost:5432/ucxp_test`
   - `UCXP_AT_REST_KEY=$(openssl rand -hex 32)`
   - `UCXP_SYNC_TOKEN=$(openssl rand -hex 32)`
   - `UCXP_LOCAL_DB=1` when your `.persistence.conf` points at production and
     you deliberately want the local SQLite fallback.
3. Apply schema: `npx prisma db push` (or `prisma migrate deploy` where
   migrations exist).
4. Start the app/relay in a test terminal (`npm run dev` or start scripts)
   and set `BASE_URL` for the HTTP suites.
5. Run: `npm run test:rls`, `npm run test:e2e`, `npm run test:messaging`,
   `npm run test:realtime`, `npm run test:security`, plus relay tests when the
   relay is running.
6. Never run destructive suites against production. The guard blocks remote
   hosts unless explicitly overridden; do not override it for production.

## 6. Dependency and supply-chain checks

- Install with `npm ci` from `package-lock.json` only.
- `npm audit` is part of CI and locally run. After the 2026-12-28 fixes:
  `sharp` 0.35.6, overrides `deepmerge-ts` 8.0.3, `effect` 3.22.6, `terser`
  5.51.4; unused `@mdxeditor/editor` and `react-syntax-highlighter` removed.
  `next` resolves to 16.5.3, `socket.io` 4.8.4 with patched `engine.io`.
- Online incident/CVE review for these tools is recorded in
  `docs/audit/SECURITY-REMEDIATION-REPORT.md`.
- Secret scanning: `scripts/security-regression.mjs` Part C is a lightweight
  working-tree pattern scan. Enable GitHub secret scanning/push protection and
  run a history scan before publishing.

## 7. Adding new regression tests

For every fixed security issue, add either:

- a pure-crypto proof in `scripts/security-regression.mjs` (preferred when the
  logic is in `src/lib/e2ee/`), or
- a source guard in Part B that checks the vulnerability pattern is absent and
  the fix marker is present, or
- a DB/API test in `tests/` when a disposable database is available.

Keep tests deterministic and free of real credentials. A test must fail on
the vulnerable code and pass on the fixed code; verify that by temporarily
reverting the fix locally when practical.

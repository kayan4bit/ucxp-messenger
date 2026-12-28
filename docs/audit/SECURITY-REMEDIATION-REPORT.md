# Security Remediation Report — 2026-12-28

**Project:** UCXP Messenger (`kayan4bit/ucxp-messenger`)
**Report date:** 2026-12-28
**Scope:** Combined remediation status for
- `docs/audit/INDEPENDENT-SECURITY-AUDIT-2026-12-26.md` (ISA-001 … ISA-021)
- `docs/audit/INDEPENDENT-SECURITY-AUDIT-2026-12-26-ROUND2.md` (ISA2-001 … ISA2-009)
- new independent read-only re-audit of the 2026-12-28 changes (F1 … F7, section 4)
- dependency/supply-chain findings from the online CVE review (appendix A)

The two historical audit reports above (and their `-FULL` / triage sections) are
kept **unchanged** as a record. This report supersedes their status columns.

> Evidence rule: a finding is marked **FIXED** only when the current working tree
> contains the fix and a regression check catches the old pattern. Dynamic test
> gaps are stated explicitly — see `docs/audit/SECURITY-REGRESSION-RESULTS.md`.

---

## 1. Method

1. Re-read each prior finding against the current source (not the old docs).
2. Reproduced the vulnerable code paths by inspection, then changed the smallest
   safe surface while keeping legacy data readable.
3. Added regression coverage: `scripts/security-regression.mjs` (14 crypto
   proofs + 45 source guards + 2 secret-scan guards) plus the existing
   `scripts/verify-pqxdh.mjs` and `scripts/audit-ratchet-test.mjs`.
4. Ran `npx tsc --noEmit`, `npm run build`, `npm audit`, and all three headless
   crypto/regression suites.
5. Commissioned a second, independent, read-only audit of the diff. Its findings
   F1–F7 were fixed and re-checked before this report was written.

---

## 2. Security summary (all findings, all audits)

| Metric | Count |
|---|---|
| Total findings (ISA 21 + ISA2 9 + re-audit F1–F7 7) | **37** |
| Critical | 0 |
| High | 6 |
| Medium | 12 |
| Low | 14 |
| Informational | 5 |
| **Fixed** | **27** |
| Partially fixed (residual documented) | 4 |
| Accepted risk (documented, by design) | 5 |
| Not reproducible (false positive) | 1 |
| **Unresolved Critical** | **0** |
| **Unresolved High without documented residual** | **0** (ISA-004 is partially fixed with residual limitation, see below) |
| Tests executed and passed | 6 suites + dependency audit + RLS 39/39 (see §6) |
| Tests failed in executed suites | 0 |
| Tests not executed | Remaining app-backed DB suites (team E2E, messaging, realtime, API E2E), browser E2E, load tests, SAST/DAST, fuzzing, restore drill, production deploy (see §6) |

Severity/status break-down:

| Severity | Total | Fixed | Partially fixed | Accepted risk | Not reproducible |
|---|---|---|---|---|---|
| Critical | 0 | 0 | 0 | 0 | 0 |
| High | 6 | 4 | 1 (ISA-004) | 0 | 1 (ISA-005) |
| Medium | 12 | 11 | 1 (ISA-006) | 0 | 0 |
| Low | 14 | 11 | 1 (ISA-014) | 2 (ISA-015, ISA-017) | 0 |
| Info | 5 | 1 | 1 (ISA-021) | 3 (ISA2-007, ISA2-008, F7) | 0 |
| **Total** | **37** | **27** | **4** | **5** | **1** |

CVSS: the 2026-12-26 audit reported qualitative severity only; the table below
keeps its severities. Where a CVSS v4.0 vector is stated it is an indicative
base score derived from the audit's own impact description, **not** a
third-party CVSS assessment.

---

## 3. Remediation status — ISA-001 … ISA-021 (2026-12-26 audit)

| ID | Sev. | Title (short) | Status | Evidence (current code) | Regression guard |
|---|---|---|---|---|---|
| ISA-001 | High | Password hashes + sealed vaults mirrored to git JSONC | **FIXED** | `src/lib/entity-store.ts` `writeUserFile`: mirror is version 5 and contains no `passwordHash`, `vaultBlob`, `vaultSalt`, `keyBackupBlob`; `writeTeamMembersFile` omits `passwordHash`; `hydrateFromDisk` skips public-only v5 mirrors instead of warning. Mirrors are gitignored/untracked (earlier commit). | `scripts/security-regression.mjs` (3 guards) + secret scan |
| ISA-002 | High | `/api/internal/vault-sync` overwrites live accounts | **FIXED** | `src/lib/account-durability.ts` `restoreFromSnapshot(snap, {createOnly:true})` never overwrites (`update: {}`); `src/app/api/internal/vault-sync/route.ts` refuses existing id/username (`ACCOUNT EXISTS — OVERWRITE REFUSED`), refuses tombstoned identities, and double-checks after a create race. | source guards + (DB test NOT EXECUTED) |
| ISA-003 | High | Rotation / reprovision need only a session; `PUT /key-backup` bypasses version guards | **FIXED** | `src/app/api/key-backup/route.ts` PUT and `src/app/api/account/reprovision/route.ts` POST require current password + TOTP when enabled, rate-limited; PUT skips stale versions (`< maxVersion`), new versions in GROUPs only for governors, equal-version overwrite only for own row or governor, validates/stores `pqCt` and optional `pqPublicKey`; `RotateKeysBody`/`ReprovisionBody` carry `password`/`totp`; both rotation UIs (`src/components/shell/security.tsx`, `src/components/ucxp/key-shield.tsx`) prompt and send them, preserve/generate the ML-KEM-1024 pair and PQ ciphertext; login reprovision (`src/lib/store.ts`) sends password + fresh PQ key. | source guards |
| ISA-004 | High | Prekey bundle not bound to peer identity; no peer key-change warning | **PARTIALLY FIXED** | Fixed: `initiateX3dh` in `src/lib/store.ts` canonicalJWK-compares `bundle.identityKey`/`signingKey` with `peer.publicIdentityKey`/`signingPublicKey` and throws `PEER KEY MISMATCH`; `createDirect` shows a loud error instead of silently falling back; `getRatchetSeedInner` returns null on failure; verify modal flags key change vs stored fingerprint. Residual (accepted, documented): no automatic chat-header banner driven by key-transparency head; ML-KEM public key is not identity-signed (only `pqCt` binding in the signed X3DH transcript). | source guards (binding, no silent swallow) |
| ISA-005 | High | Retraction route unreachable (directory typo) | **NOT REPRODUCIBLE** | Routes live at `src/app/api/conversations/[id]/messages/[messageId]/route.ts` and team equivalent; the `essageId]` name was a display-swallowing artefact (maintainer triage confirmed with `od`); client call matches. | n/a |
| ISA-006 | Medium | Forward-secrecy gaps (server-held root, static media, seed fallback) | **PARTIALLY FIXED** | Fixed/improved: initiator self-recovery row uses dual-key `wrapSelfSeed` (HKDF over identity + signing private scalars, conversation salt + AAD; legacy rows still unwrap); new DIRECT chats (created ≥ 2026-12-28) require PQXDH/X3DH — static root only for legacy `keyVersion 0` conversations before the cutoff (`LEGACY_STATIC_ROOT_CUTOFF`); DIRECT media key = HKDF of current session seed (`deriveMediaKeyFromSeed`) with legacy static-ECDH decrypt fallback in `loadMediaUrl`; DIRECT auto-rekey every 2048 sends (`RATCHET_ROTATE_AT_DIRECT = 2048`); core header/comment overclaim corrected; honest docs. Residual: hash ratchet (stored local seed), no DH ratchet / post-compromise security; valid ciphertext replay under a new server message id within the same session would decrypt; large-file chunked engine `src/lib/e2ee/file-crypto.ts` `mediaKeyFor` still derives legacy static media key for DIRECT. | 14 crypto proofs + source guards |
| ISA-007 | Medium | Pairing-queue exhaustion (unauthenticated) | **FIXED** | `src/app/api/auth/pair/request/route.ts`: per-IP `checkRate('pair-req:'+rateKeyFromRequest(req), 5, 10 min)` in an in-memory bucket (no IP stored), global pending cap 64 retained. | source guard |
| ISA-008 | Medium | Any member publishes group key version; OTK drain by any user | **FIXED** | `src/app/api/conversations/[id]/keys/route.ts`: OWNER/ADMIN (or earliest member for legacy governor-less groups) required for `keyVersion > maxVersion`; `src/app/api/key-backup/route.ts` applies the same gate; `src/app/api/prekeys/route.ts`: one-time prekey consumed only when requester shares a conversation with the target, plus 10/hour per-requester-pair cap. Trade-off: group rotation/heal waits for a governor online (documented). | source guards |
| ISA-009 | Medium | Owner release endpoint exports DB + vault | **FIXED** | Route `src/app/api/download/release/route.ts` removed (earlier 2026-12-26 fix; `src/app/api/download` no longer exists). Releases are offline scripts only. | n/a |
| ISA-010 | Medium | Account export returns password hash/vault without re-auth | **FIXED** | `src/app/api/account/durability/export/route.ts`: GET removed; POST + same-origin + bounded body + password (+TOTP) + rate limit; returns a sanitised client E2EE envelope with **no** `passwordHash`, TOTP or verifier fields. `src/lib/api.ts` `durabilityExport` sends Bearer token + credentials; `src/components/ucxp/durability-panel.tsx` collects password/TOTP and downloads the blob. | source guards + F2 guard |
| ISA-011 | Medium | Relay `DELETED` tombstone undone by reconcile | **FIXED** | `src/app/api/internal/vault-sync/route.ts` DELETED: purges rows (sessions, contacts, owned media + disk unlink, uploads, matrixLink, sender messages, keys, membership), deletes user, calls exported `tombstoneAccount` (ledger DELETED + erases credential history + removes disk snapshot), works even when no live row exists, purges user files, refreshes peer mailboxes; bumps group `keyEpoch`/writes group file/revokes realtime membership. | source guards |
| ISA-012 | Medium | Backups copy at-rest key + sync token; stray artefacts | **FIXED** | `scripts/backup-db.sh`: `umask 077`, copies only `custom.db*`/`dev.db*` and `db/accounts/`, explicitly removes `.machine-key`, `sync`, `uploads`, prints guidance to store the at-rest key separately. `/backups/` was already gitignored by the prior fix. | source guard |
| ISA-013 | Low | Credential embedded in git remote URL | **FIXED (deploy stage)** | `.git/config` is untracked; origin currently has no embedded credential. Operators must use a credential helper; the previously exposed credential should be revoked (triage 2026-12-26). | working-tree secret scan |
| ISA-014 | Low | In-memory rate limits; lockout resets counter | **PARTIALLY FIXED** | Fixed: `registerFailedLogin` in `src/lib/auth.ts` no longer resets `failedLoginCount` on lockdown; counter clears only on successful login or verified password reset. Accepted (documented): per-IP rate buckets are still in-memory/per-process — suitable for single-container deployment; multi-instance needs shared store. | source guard |
| ISA-015 | Low | Plaintext metadata exceeds documentation | **ACCEPTED RISK (documented)** | Metadata categories (group name/topic/avatar, membership/roles, contacts graph, `lastReadAt`, `lastSeenAt`, message kind/replyTo/TTL/timestamps/ciphertext length/sender) are documented in `docs/security/PRIVACY-ARCHITECTURE.md`, `docs/security/THREAT-MODEL.md` and `docs/METADATA-PROTECTION.md`; hiding them is not implemented. | n/a |
| ISA-016 | Low | Team messages server-readable, key co-located | **FIXED** | Team channels now use E2EE (`e2ee-v1`, `src/lib/team-e2ee.ts`, `/api/team/keys`, per-workspace key epochs; manager re-bootstraps fresh epoch after restore via `rotationRequired`). Legacy `sealed-v1` rows remain readable by the server and are documented as non-E2EE. `writeTeamMembersFile` no longer mirrors `passwordHash`. | docs + source guard (mirror) |
| ISA-017 | Low | Prekey privates + session token persisted in browser | **ACCEPTED RISK (documented)** | Prekey privates are device-sealed in browser storage (plaintext `sessionStorage` only for the single-tab QR hand-over, cleared on completion); session token is device-sealed; `docs/ENCRYPTION.md` and `docs/security/KEY-MANAGEMENT.md` now state this honestly. | docs |
| ISA-018 | Low | Account deletion destroys peer's DM history | **FIXED** | `src/app/api/account/route.ts`: DIRECT conversations are kept for the surviving peer; only caller's membership, wrapped keys, messages (User cascade) and owned media are removed; empty shell deleted only when no members remain; surviving peers' mailbox/group mirrors refreshed **after** `db.user.delete` (F4). | source guard + F4 guard |
| ISA-019 | Low | Shared media deleted with any referencing message/group | **FIXED** | Ref-count guard added in `src/app/api/conversations/route.ts` (`purgeExpired`), `src/app/api/conversations/[id]/route.ts` (`disbandGroup`), `src/app/api/conversations/[id]/members/route.ts` (`disbandGroup`), `src/app/api/conversations/[id]/messages/[messageId]/route.ts` (delete): asset deleted only if no remaining message references it. | 4 source guards |
| ISA-020 | Low | At-rest env key may be unsalted SHA-256 of passphrase | **FIXED** | `src/lib/at-rest.ts` `envKey()` accepts only 64 hex chars or 32-byte base64; a weak passphrase throws unless `UCXP_ALLOW_LEGACY_AT_REST_PASSPHRASE=1` (warn-once legacy escape hatch); invalid key fails closed in `machineKey`. `.env.example` updated. | source guard |
| ISA-021 | Info | Documentation/registry overclaims | **PARTIALLY FIXED** | Docs corrected in this pass: `SECURITY.md`, `docs/ENCRYPTION.md` (passkeys marked not implemented, prekey persistence, metadata list, PQXDH/ratchet honesty), `docs/SECURITY-PROPERTIES.md` (Postgres RLS scope, ratchet limits), `.env.example`, privacy page. Residual: in-app `src/lib/privacy/registry.ts` still lists passkeys/biometrics as `on`/`partial` (lines ~270, 284, 286) — tracked for a follow-up UI copy change. | docs |

---

## 4. Remediation status — ISA2-001 … ISA2-009 (Round 2, 2026-12-26)

| ID | Sev. | Title (short) | Status | Evidence |
|---|---|---|---|---|
| ISA2-001 | High | Password change did not re-seal vault | **FIXED** | `/api/account/password` requires re-sealed blob+salt when a vault exists; settings re-packs vault client-side before hash rotation (triage 2026-12-26, verified still present in working tree). |
| ISA2-002 | Medium | Team message DELETE not mirrored to vault | **FIXED** | Team delete route syncs conversation files; triage says fixed, code path present. |
| ISA2-003 | Medium | Channel-key wrap allowed while `rotationRequired` | **FIXED** | `wrap` / provision return 409 `ROTATION PENDING — BOOTSTRAP THE NEW EPOCH FIRST` before any row write. |
| ISA2-004 | Low | `before` cursor skipped same-timestamp messages | **FIXED** | Compound `(createdAt, id)` cursor on API + client. |
| ISA2-005 | Low | Message GET lacked `Cache-Control: no-store` | **FIXED** | `Cache-Control: no-store` set on personal + team message GETs (e.g. `src/app/api/conversations/[id]/messages/route.ts:180`). |
| ISA2-006 | Low | Tracked `data/index.jsonc` exposed handles | **FIXED** | Untracked + gitignored; regenerated from DB mirror at deploy (triage). |
| ISA2-007 | Info | Raw session token in auth JSON bodies | **ACCEPTED RISK** | Deliberate Bearer/socket-auth model; sessions hashed at rest, responses `no-store`; future short-lived socket ticket noted in triage. |
| ISA2-008 | Info | In-memory rate limiter + typing beacons | **ACCEPTED RISK** | Single-container deployment by design; documented; multi-instance must externalize. |
| ISA2-009 | Info | PATCH edit accepted `signature: null` | **FIXED** | Signed rows require a new signature on edit. |

---

## 5. New independent re-audit of the 2026-12-28 diff (F1–F7)

A fresh read-only sub-agent auditor reviewed the uncommitted diff, the crypto
changes, the API routes, and the client rotation/export flows. Findings and
resolution:

| ID | Sev. | Finding | Status | Fix |
|---|---|---|---|---|
| F1 | Medium | Identity rotation wrapped the user's OWN group-key row to the OLD cached public key (`member.publicIdentityKey`), so reload/new device could not unwrap its own row | **FIXED** | `security.tsx` / `key-shield.tsx`: for `member.id === me.id` wrap with `fresh.identityPubJwk` (and `pq.pub`). Guard added to `security-regression.mjs`. |
| F2 | Medium | Recovery-file export `fetch` omitted `Authorization: Bearer` (and `credentials`), failing in Bearer-only sessions | **FIXED** | `src/lib/api.ts` `durabilityExport` adds Bearer header when token present and `credentials: 'same-origin'`. Guard added. |
| F3 | Medium | ISA-008 governor restriction bypassable via `PUT /api/key-backup` (any member could publish a new GROUP key version there) | **FIXED** | `src/app/api/key-backup/route.ts`: per-conversation governor map; entries with `keyVersion > maxVersion` allowed only for governors (OWNER/ADMIN, or earliest member for legacy groups); equal-version overwrite only for own row or governor. Non-governor rotation clients publish only a self-heal row at the current version. Guards added. |
| F4 | Low/Med | Account deletion refreshed peer/group JSONC mirrors before my messages were actually deleted (stale ciphertext left in mirrors) | **FIXED** | `src/app/api/account/route.ts`: collect affected peers/groups and refresh `writeMailboxFile` / `writeGroupFile` **after** `db.user.delete`. Guard added. |
| F5 | Low | `vault-sync` DELETED purge parity gaps (no epoch bump, no realtime revoke, no disk unlink for owned media, stale group mirrors) | **FIXED** | `src/app/api/internal/vault-sync/route.ts` `purgeAccountRows`: unlinks `storagePath` on owned media, revokes realtime membership for each conversation, bumps group `keyEpoch` + `writeGroupFile` (deletes empty groups). Guard added. |
| F6 | Low | Rotation computed `keyVersion = conv.keyVersion + 1` from cached list; stale list could make server skip all wraps after identity replacement | **FIXED** | Rotation tabs fetch fresh `api.keys(conv.id)` and use `max(server rows, conv.keyVersion, 1) + 1`; server PUT skip rule still protects stale entries. Guards added. |
| F7 | Info | Informational notes: v5 mirror loses login-restore from JSONC (trade-off), legacy passphrase flag required for old `UCXP_AT_REST_KEY`, invalid env key reported as `'disk'` in health, JSONC header still `4`, governor-availability trade-off, file-crypto legacy media key, replay within session | **ACCEPTED / DOCUMENTED** | JSONC header fixed to 5 in `writeJsonc(...)`; other items documented in `docs/security/*.md`, `.env.example`, this report. |

Residual risks explicitly carried forward (no unresolved Critical/High
vulnerability without documented residual):

1. **ISA-004 residual** — peer key-change is detected on verification/bundle
   mismatch, but there is no automatic per-message "identity changed" banner
   derived from key transparency for peers; ML-KEM public keys are not
   identity-signed.
2. **ISA-006 residual** — one-way hash ratchet with locally stored seed, no
   Double Ratchet/DH ratchet → no full post-compromise security; ciphertext
   replay under a new server message id within the same session decrypts;
   chunked large-file engine still uses legacy DIRECT media key.
3. **Metadata** — server/relay can see social graph, timestamps, sizes, kinds,
   group names/topics; no sealed-sender in this version.
4. **Availability trade-off from ISA-008** — group rotation/healing requires an
   OWNER/ADMIN (or earliest member for legacy groups) online.
5. **Single-process rate limiter** — in-memory buckets reset on restart; no
   shared store for multi-instance deployments.
6. **In-app privacy registry** — passkey/biometric copy still overclaims
   (ISA-021 residual).
7. **Operator responsibilities** — `UCXP_AT_REST_KEY` must be a real key and
   kept stable; `DATABASE_URL`, `UCXP_SYNC_TOKEN`, VAPID keys must be secrets;
   a Postgres URL pasted into chat must be treated as compromised and rotated.
8. **Point-in-time dependency audit** — `npm audit` was 0 on 2026-12-28; new
   advisories can appear later. CI re-runs the audit.

---

## 6. Verification results (2026-12-28)

Executed in the Linux workspace (Node v24.x; local disposable PostgreSQL on
127.0.0.1 after the main merge, never the production database):

| Check | Command | Result |
|---|---|---|
| TypeScript strict | `npx tsc --noEmit` | **PASS** (re-run after final F1–F6 fixes) |
| Production build | `npm run build` | **PASS** (re-run after final F1–F6 fixes and after merging main `3cf7c14`; standalone staging completed) |
| Fresh DB migration | `prisma migrate deploy` on empty local PostgreSQL (shim + 9 migrations) | **PASS** — schema drift fixed by `20261228190000_schema_drift_sync`; `prisma migrate diff` is now empty |
| RLS / DB isolation policies | `npm run test:rls` against disposable local PostgreSQL | **39/39 PASS** |
| Release APK build | `bash scripts/apk-build.sh` → `apksigner verify` | **PASS** (BUILD SUCCESSFUL, v2 signature verifies; see Appendix C) |
| PQXDH / hybrid PQ proofs | `npx tsx scripts/verify-pqxdh.mjs` | **6/6 PASS** |
| Ratchet ordering proofs | `npx tsx scripts/audit-ratchet-test.mjs` | **ALL PASS** |
| Security regression suite | `npx tsx scripts/security-regression.mjs` | **61/61 PASS** (14 crypto + 45 source + 2 secret-scan; re-run after final fixes) |
| Dependency audit | `npm audit` | **0 vulnerabilities** (14 before: 6 high, 8 moderate) |
| Working-tree secret scan | part C of regression suite | **PASS** (no live URLs with inline passwords, `sk_` keys, private key blocks, AWS keys, GitHub PATs) |

**NOT EXECUTED (not claimed as passing):**

- App-backed DB suites: `tests/team-e2e.mjs`, `tests/messaging-behaviour.mjs`,
  `tests/realtime.mjs`, `tests/api-security-e2e.mjs`, relay tests, IP-shield
  test, debug suites — the workspace hit its resource limit before these ran
  against a booted app + relay. (`tests/rls-policies.mjs` did run: 39/39.)
- Server-storage inspection test (DB rows contain no plaintext).
- Browser E2E (Playwright) and real two-browser call tests.
- Load tests at 100 / 500 / 1,000 concurrent connections (no load script).
- Semgrep / CodeQL / OWASP ZAP / Trivy, fuzzing, coverage metrics.
- Backup restore drill, production deployment, production database connection.

See `docs/audit/SECURITY-REGRESSION-RESULTS.md` for per-test detail and how to
run the DB-backed suites.

---

## 7. Notable non-finding changes shipped with this pass

- **Relay crash hardening:** `mini-services/erkama-realtime/index.ts` attaches
  `'connection' → socket.on('error')` handlers to both the Socket.IO HTTP
  server and the control server, closing the class of unhandled-socket-error
  crashes reported against Socket.IO/engine.io during aborted handshakes
  (CVE-2026-160211-class field report; handler-only mitigation).
- **Dependencies:** see Appendix A.
- **CI:** `.github/workflows/security.yml` runs Prisma generate, `tsc`,
  `npm audit --audit-level=high`, the three crypto/regression suites and the
  production build on push/PR; a separate job gated on the `DATABASE_URL` secret
  runs the DB-backed suites.
- **Docs/env:** `.env.example` rewritten for PostgreSQL primary + strict
  at-rest key; run instruction that a pasted DB URL is compromised and must be
  rotated; all eight `docs/security/*.md` required docs created.
- **Merge with main (2026-12-28):** merged `20e5764`, `99850e4` and `3cf7c14`
  (native call/message notifications, ring sound, `scripts/serve.mjs`). The
  cron commit `3cf7c14` had committed 103 MB of local PostgreSQL binaries/data
  under `.pg/`; those files were untracked and `.pg/` added to `.gitignore`.
- **Database migration drift (new finding, FIXED):** the 8 existing migrations
  did not create columns/tables used by `prisma/schema.prisma`
  (`Team.currentKeyEpoch`, `TeamKeyWrap`, `PasswordResetToken`, etc.), so a
  fresh `prisma migrate deploy` produced an unusable schema. Added migration
  `20261228190000_schema_drift_sync` (RLS on, no client grants on new tables),
  restored the six FK indexes in `schema.prisma`, and added the missing
  `scripts/local-supabase-shim.sql` that docs already referenced.
- **APK:** `bash scripts/apk-build.sh` builds a signed release APK into
  `download/UCXP-Messenger.apk` with project-local JDK/SDK, a gitignored
  keystore and random password (see Appendix C).

---

## Appendix C — Release APK (2026-12-28, rebuilt after main merge)

| Item | Value |
|---|---|
| File | `download/UCXP-Messenger.apk` (gitignored artifact, 3.5 MB) |
| Package | `space.z.ucxp.messenger`, versionCode 2, versionName 1.1.0, label "UCXP Messenger" |
| SDK | minSdk 26, targetSdk/compileSdk 37 |
| SHA-256 | `7c7ca2fb852da772f8d09fdb170dd583839011060f6c1c665c176b8ed7d6ecf2` |
| Signing | APK Signature Scheme v2 verifies (RSA 4096, cert `CN=UCXP Messenger, OU=Erkama, O=UCXP, C=NL`, cert SHA-256 `c489ffa630c49409f5e393353458c0c42180689dcd4359ac54e5d92e87aa04a6`) |
| Build | `bash scripts/apk-build.sh` → `BUILD SUCCESSFUL in 34s`; includes merged main native shell (`UcxpCallBridge`, notification channels, ring/effects) |
| Keystore | `ucxp-release.keystore` + `android/keystore.properties` are local and gitignored (`chmod 600`, random password). Back them up — the same keystore is needed for future updates. |

Not verified on a physical device or emulator: runtime behaviour of the Android
shell (call screen, notifications, ring) was not exercised in this sandbox.

---

## Appendix A — Dependency and online-incident remediation (2026-12-28)

Point-in-time `npm audit` before: 14 vulnerabilities (6 high, 8 moderate).

| Package / advisory area | Before | Action | After |
|---|---|---|---|
| `sharp` (libvips / libheif / librsvg CVEs; `<0.35.0` advisory, installed 0.34.5) | High | Upgraded to `^0.35.6` (+ override so nested copies match) | Fixed |
| `@prisma/config` → `deepmerge-ts` (`<8.0.0`) | High | Override `deepmerge-ts@^8.0.3`; `prisma generate` verified working | Fixed |
| `@prisma/config` / `@hookform/resolvers` → `effect` (`<=3.22.0`, ReDoS GHSA-7589-6fvf-x4pw) | High | Override `effect@^3.22.6` (4.x broke Prisma config — not used) | Fixed |
| `@opennextjs/cloudflare` → `@opennextjs/aws` → `@node-minify/terser` → `terser` (`5.0.0–5.51.2`, sourcemap leak moderate) | Moderate | Override `terser@^5.51.4` | Fixed |
| `@mdxeditor/editor` → `js-yaml` (high) | High | Package was unused in `src/` — removed from dependencies | Fixed |
| `react-syntax-highlighter` → `prismjs`/`refractor` (moderate) | Moderate | Package was unused in `src/` — removed | Fixed |
| Next.js (`next` resolved 16.5.3) | — | Already on patched 16.5.x line (safe ≥ 16.5.2 for the 2026 React-Server-Components/RSC advisories); no downgrade | OK |
| Socket.IO 4.8.4 / engine.io (patched 6.6.13) | — | Already on fixed engine.io line; added connection socket `'error'` handler workaround for the 2026 aborted-connection crash report | Mitigated |

`npm audit` after all changes: **found 0 vulnerabilities**.

Caveats: this is a point-in-time result from the public npm advisory database on
2026-12-28. It does not cover vulnerabilities in transitive code with no
advisory yet, nor the hosting platform, browser, OS or reverse proxy.

---

## Appendix B — Files changed in the 2026-12-28 pass (code)

`src/lib/entity-store.ts`, `src/lib/account-durability.ts`,
`src/app/api/internal/vault-sync/route.ts`, `src/app/api/key-backup/route.ts`,
`src/app/api/account/reprovision/route.ts`,
`src/app/api/account/durability/export/route.ts`, `src/app/api/account/route.ts`,
`src/app/api/auth/pair/request/route.ts`, `src/app/api/prekeys/route.ts`,
`src/app/api/conversations/[id]/keys/route.ts`, `src/app/api/conversations/route.ts`,
`src/app/api/conversations/[id]/route.ts`,
`src/app/api/conversations/[id]/members/route.ts`,
`src/app/api/conversations/[id]/messages/[messageId]/route.ts`,
`src/lib/e2ee/core.ts`, `src/lib/store.ts`, `src/lib/auth.ts`,
`src/lib/at-rest.ts`, `src/lib/api.ts`, `src/lib/contracts.ts`,
`src/components/shell/security.tsx`, `src/components/ucxp/key-shield.tsx`,
`src/components/ucxp/durability-panel.tsx`, `mini-services/erkama-realtime/index.ts`,
`src/app/privacy/page.tsx`, `scripts/backup-db.sh`, `scripts/security-regression.mjs`,
`package.json`, `package-lock.json`, `.env.example`,
`.github/workflows/security.yml`, plus `docs/security/*` and this audit set.

---

## Round 3 — 2026-12-27 (`main` @ `9011e51`)

Independent re-audit of the latest tree. Full detail:
[`INDEPENDENT-SECURITY-AUDIT-2026-12-27-ROUND3.md`](./INDEPENDENT-SECURITY-AUDIT-2026-12-27-ROUND3.md).

**Executed, not assumed:** `npm ci` → `npm run build` (exit 0, standalone) →
boot → `GET /api/health` (`status: ok`) → `npm run test:crypto`
(**61 pass, 0 fail**) → `npm audit` (0) → OSV `querybatch` over **1,102**
installed packages (**0 advisories**).

**Previous findings:** all 21 ISA findings and 9 ISA2 findings re-verified
against the current source. 26 fixed/superseded, 2 partially fixed with the
residual documented (ISA-006 legacy static-ECDH root cutoff; ISA-017 sealed room
keys with a `sessionStorage` fallback), 3 accepted risks (ISA-014 in-memory
limiter, ISA-015 metadata set, ISA-016 server-sealed team messages).

**New this round**

| ID | Severity | Title | Status |
|---|---|---|---|
| R3-001 | Medium | A stale `node_modules` breaks the production build (`@noble/post-quantum`, `@scure/bip39` unresolved) — reproduced, then cleared by `npm ci` | FIXED by process; CI already gates `npm ci` + build, `DEPLOYMENT-SECURITY.md` now says it explicitly |
| R3-002 | Low | Access token embedded in the operator's `ghfetch` remote URL (`.git/config`) | FIXED — remote URL is credential-free; token should be rotated if the checkout was ever copied |
| R3-003 | Low | Test-team residue tracked under `data/teams/*` (ciphertext only, but test metadata is published) | OPEN — deliberately not deleted; needs a reviewed prune after a backup |
| R3-004 | Info | `/api/internal/{presence,vault-sync}` have no same-origin guard | ACCEPTED — token-authenticated, no cookie auth, so CSRF does not apply |

**Automation added:** `scripts/osv-scan.mjs` + a CI step, so the advisory sweep
runs on every push instead of only when someone remembers to run it.

**Outstanding:** 0 critical, 0 high. 1 medium (process, gated), 1 low (R3-003),
1 info (accepted).

---

## Round 4 — 2026-12-28 (`main` after PR #9)

Full detail: [`INDEPENDENT-SECURITY-AUDIT-2026-12-28-ROUND4.md`](./INDEPENDENT-SECURITY-AUDIT-2026-12-28-ROUND4.md).

The headline finding was reproduced twice on the production build: a **pooled**
`DATABASE_URL` (Supabase `:6543`, PgBouncer transaction mode) made every query
fail with `42P05 prepared statement "s2" already exists` — but only on the
*second* instance to connect. A rolling redeploy, an autoscaled container or a
serverless cold start therefore took down the new instance while the old one
kept serving. Fixed by normalising pooled URLs at bootstrap
(`src/lib/db-url.ts`: `pgbouncer=true`, `connection_limit=1`,
`pool_timeout=20` when unset; direct `:5432` and SQLite untouched).

| ID | Severity | Title | Status |
|---|---|---|---|
| R4-001 | High | Pooled `DATABASE_URL` breaks every query on the second instance (42P05) | **FIXED** — two instances against the same pooler now both report `ok`, 0 errors; `tests/db-url-pooler.mjs` 19/19 |
| R4-002 | Low | No `/.well-known/security.txt` (RFC 9116) and no `/.well-known/change-password` (RFC 8615) | **FIXED** — `tests/public-hardening.mjs` asserts fields, future `Expires`, no placeholders, both redirects |
| R4-003 | Low | `/security` listed only audit rounds 1–2 | **FIXED** — Round 3 + continuous dependency sweep published |
| R4-004 | Low | `useIsMobile` set state inside an effect (cascading re-render on mount) | **FIXED** — `useSyncExternalStore` |

**Outstanding:** 0 critical, 0 high. Tests added: 48 assertions across two
suites, both green.

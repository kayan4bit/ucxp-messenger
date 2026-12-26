# Independent Security Audit — Round 2 — 2026-12-26

**Auditor:** zero-context independent sub-agent (read-only static analysis, no prior
exposure to this codebase or the prior audit).
**Scope:** the code as of `feature-pack-100` (message edit API, account password
change, team key lifecycle incl. the rotation flag, typing beacons, markdown-lite,
emoji picker, tab-sync, `before`-cursor pagination) plus the auth/crypto core and
git hygiene.
**Method:** every claim verified against source (`file:line`), CONFIRMED vs LIKELY
marked per finding.

## Findings summary

| ID | Severity | Title | Status (maintainer triage) |
|---|---|---|---|
| ISA2-001 | High | Personal password change never re-seals the password-sealed vault → next sign-in bricks E2EE unlock | **FIXED (same day).** Route now requires the re-sealed blob/salt when a server vault exists and writes hash + blob atomically; the settings card re-packs the vault client-side first (team flow mirrored 1:1). |
| ISA2-002 | Medium | Team message DELETE not mirrored to vault → deleted messages resurrect after redeploy/restore | **FIXED.** DELETE now calls `syncTeamConversationFiles` + rate limit + `no-store`. |
| ISA2-003 | Medium | Channel-key wraps/provisioning allowed against a compromised epoch while `rotationRequired` is pending | **FIXED.** `wrap` and provision-with-channelWrap now 409 `ROTATION PENDING — BOOTSTRAP THE NEW EPOCH FIRST`; the check runs BEFORE the member row is created so nothing half-provisions. |
| ISA2-004 | Low | `before` cursor paginated on `createdAt` alone — same-timestamp messages permanently skipped | **FIXED.** Compound `(createdAt, id)` cursor on both sides (API + client). |
| ISA2-005 | Low | Message GET responses (personal + team) lacked `Cache-Control: no-store` | **FIXED.** Both GETs set `no-store`. |
| ISA2-006 | Low | Tracked `data/index.jsonc` published real user handles | **FIXED.** Untracked + gitignored; regenerated from the Postgres mirror at deploy. |
| ISA2-007 | Info | Personal auth returns the raw `sessionToken` in JSON bodies | **ACCEPTED (documented tradeoff).** The client's Bearer/socket-auth model needs the token in JS; sessions are hash-at-rest and the responses are `no-store`. Team equivalents already return cookie-only. A future hardening would be a short-lived socket ticket. |
| ISA2-008 | Info | Rate limiter + typing beacons are in-memory per-process | **ACCEPTED.** Single-container deployment by design; multi-instance deploys must externalize both (documented in AGENTS.md). |
| ISA2-009 | Info | PATCH edit accepted `signature: null`, letting the sender strip their own signature | **FIXED.** Edits of signed rows now require a new signature. |

## Auditor's own summary

> The E2EE architecture is genuinely sound: the server never holds plaintext
> personal message bodies, team channel keys are ECIES-wrapped per member with
> server-assigned epochs, sessions are hash-at-rest, and the PATCH edit route is
> sender-only with a server-enforced 15-minute window and correct ratchet
> re-seal. The rendering stack (markdown-lite, emoji picker, tab-sync) is
> XSS-safe by construction. No injection, privilege-escalation, or
> ciphertext-exposure path was found in the audited surface.

## What the auditor checked and found solid (excerpt)

- Message edit: sender-only, TEXT-only, membership re-check, 15-min window
  server-enforced, 32 KB body bound, strict base64/ratchet-prefix validation,
  30/min rate limit, vault mirror, `no-store`.
- Edit ratchet correctness: re-seal via `compositeSeal` + persisted
  `ratchetOut`; receivers use the memoized seed-walk ratchet open (handles any
  index above/below the cursor); signature verified before decryption.
- Account password route: same-origin, current-password re-verify with the
  sign-in scrypt2 helper, 10..128 policy, hash-to-hash session revocation,
  security events, 5/min limit, no user enumeration.
- Team E2EE core: server-assigned epochs in a transaction, bootstrap wrap
  target validation, plaintext rejected once epoch > 0, restore forces
  `rotationRequired` when epoch > 0, orphaned wrap cleanup on key replacement
  and credential resets, team password change requires the re-sealed key.
- Team auth: token hashes at rest, session↔team binding, per-team query
  scoping, lockout, anti-enumeration, same-origin on every mutation.
- Typing beacon: session-derived member id (no spoofing), membership enforced,
  60/min, 200-typer cap, 5 s window, caller excluded.
- markdown-lite: React text nodes only (no HTML injection surface), URL regex
  only `http(s)`/`www.` so `javascript:` is unreachable, safe rel attributes.
- Auth core: centralized same-origin, banned-user defense, scrypt2 N=2^15
  with maxmem, error responses never log Prisma message bodies.
- Git hygiene: no credentials in tracked files (scanned for `postgres://`,
  `sk-` keys, long base64); team conversation bodies are at-rest-sealed only.

## Full auditor report

The complete, unabridged auditor output is preserved verbatim in
`docs/audit/INDEPENDENT-SECURITY-AUDIT-2026-12-26-ROUND2-FULL.md` (same commit).

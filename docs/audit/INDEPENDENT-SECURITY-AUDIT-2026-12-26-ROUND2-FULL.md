# Independent Security Audit — Round 2 — 2026-12-26 (verbatim auditor output)

> This file preserves the unedited report of the zero-context independent
> auditor, exactly as it was returned. The maintainer triage lives in
> INDEPENDENT-SECURITY-AUDIT-2026-12-26-ROUND2.md.

## Findings table

| ID | Severity | Title | Location | Status |
|---|---|---|---|---|
| ISA2-001 | High | Personal password change never re-seals the password-sealed vault → next sign-in bricks E2EE unlock | src/app/api/account/password/route.ts; src/components/shell/settings.tsx; src/lib/e2ee/vault.ts; src/lib/store.ts | CONFIRMED |
| ISA2-002 | Medium | Team message DELETE not mirrored to vault → deleted messages resurrect after redeploy/restore | src/app/api/team/conversations/[id]/messages/[messageId]/route.ts; src/lib/entity-store.ts | CONFIRMED |
| ISA2-003 | Medium | Channel-key wraps/provisioning allowed against a compromised epoch while rotationRequired=true | src/app/api/team/keys/route.ts; src/app/api/team/members/route.ts | CONFIRMED (code path) / LIKELY (impact) |
| ISA2-004 | Low | before cursor paginates on createdAt alone — same-timestamp messages permanently skipped | src/app/api/conversations/[id]/messages/route.ts; src/lib/store.ts | CONFIRMED (logic) |
| ISA2-005 | Low | Message GET responses (personal + team) lack Cache-Control: no-store | both messages routes | CONFIRMED |
| ISA2-006 | Low | Tracked data/index.jsonc publishes real user handles (data-minimization gap) | data/index.jsonc | CONFIRMED |
| ISA2-007 | Info | Personal login/register/totp/pair return the raw sessionToken in the JSON body | src/app/api/auth/* | CONFIRMED (deliberate tradeoff) |
| ISA2-008 | Info | Rate limiter + typing beacons are in-memory and per-process | src/lib/auth.ts; typing route | CONFIRMED |
| ISA2-009 | Info | PATCH edit accepts signature: null → sender strips own signature (row renders UNVERIFIED) | messages/[messageId]/route.ts; store.ts | CONFIRMED |

## Detailed findings (auditor's own words, excerpts)

### ISA2-001 — High
The server-side vault is PBKDF2-sealed under the login password; `/api/account/password`
only rotated the scrypt hash. After changing the password the user's current device kept
working (its vault copy is device-key-sealed), but every FRESH sign-in failed at vault
unlock — the blob was still sealed under the OLD password while auth accepted only the
new one; the reprovision path triggers only when the server vault is missing, not when
it is sealed under a stale password. Fix: mirror the team design — require and persist a
re-packed blob/salt sealed under the new password, atomically with the hash rotation.

### ISA2-002 — Medium
Personal DELETE calls syncConversationFiles and the team POST syncs, but the team DELETE
had no mirror sync; the mirror (conversations.jsonc, last 500/conversation) still carried
the deleted row and hydration is create-only per message id — a manager's moderation
deletion silently reverts on the next redeploy/restore.

### ISA2-003 — Medium
Between removal and the manager's next bootstrap the server actively extended the
compromised-epoch window by equipping late joiners (wrap action + provision
channelWrap) with the key a removed member still holds. Nothing server-side refused
the stale-epoch wrap. Fix: reject when rotationRequired is set; bootstrap first.

### ISA2-004 — Low
Cursor filtered createdAt < before while the sort tie-breaks on id — messages sharing a
timestamp at the page boundary were excluded from the current page AND every subsequent
page. Fix: compound (createdAt, id) cursor.

### ISA2-005 / ISA2-006 / ISA2-007 / ISA2-008 / ISA2-009
As summarized in the triage table; 005 (no-store on authenticated message GETs),
006 (handle registry in git), 007 (raw token in personal auth bodies — accepted
tradeoff, mitigated by no-store + hash-at-rest), 008 (in-memory rate limiter/typing
maps, single-container by design), 009 (signature-null stripping, sender-only).

## What was checked and found solid (auditor's list)

- Message edit (PATCH): server-enforced sender-only, TEXT-kind only, membership
  re-checked, 15-min window, 32 KB bound, strict B64/ratchet-prefix validation,
  IV/signature caps, 30/min rate limit, vault mirror, no-store — no window bypass.
- Edit ratchet correctness: receivers use openCompositeWithHistory → ratchetOpen with
  memoized seed-walk handling any index above/below the cursor; signature verified
  before decryption; plaintext cache written only after verification.
- Account password route (minus ISA2-001): same-origin, 4 KB bound, current-password
  re-verify via the exact sign-in scrypt2 helper, 10..128 policy, hash-to-hash session
  revocation keeping the caller, PASSWORD_CHANGED / PASSWORD_CHANGE_FAIL events, 5/min.
- Team E2EE core: server assigns epochs in a transaction; bootstrap validates wrap
  targets are ACTIVE keyed members and the manager holds the new epoch; plaintext
  rejected once epoch > 0 (no downgrade oracle); restore conservatively forces
  rotationRequired when epoch > 0; register drops orphaned wraps on key replacement;
  member reset/rotate deletes dead wraps and revokes sessions; team password change
  requires the re-sealed key.
- Team auth: session tokens SHA-256 at rest; session↔team binding; every query scoped
  by session teamId; assertConversationMembership checks team AND conversation;
  signin dummy-hash anti-enumeration; 6-strike lockout; all 17 team route files call
  assertSameOrigin on every mutating verb; DTOs leak no hashes or key material.
- Typing beacon: map key is the session-derived member.id; membership enforced;
  60/min; 512 B bound; 200-typer cap with oldest-eviction; 5 s window; caller excluded.
- markdown-lite: XSS-safe by construction — React text nodes only, no
  dangerouslySetInnerHTML anywhere; URL regex only http(s)/www so javascript: is
  unreachable; rel="noopener noreferrer nofollow"; fenced/inline code literal.
- emoji-picker / tab-sync: localStorage reads try/catch + type-filtered + capped;
  BroadcastChannel events carry only {uid, topic}.
- Auth core: centralized same-origin (x-forwarded-host aware); banned-user
  deep-defense; scrypt2 N=2^15 with maxmem; atomic lockout counters; errorResponse
  never logs Prisma message bodies.
- Git hygiene: no credentials in tracked files (postgres://, sk- keys, 500+ char
  base64 scans clean); team conversation bodies at-rest-sealed only.

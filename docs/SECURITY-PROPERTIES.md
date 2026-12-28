# Security properties — what this build actually guarantees

This page exists because "end-to-end encrypted" is easy to write and hard to
mean. Every claim below is tied to code in this repository, and the limits are
stated as plainly as the guarantees. **Last reviewed: 2026-12-28** (see the
dated update at the end; the detailed architecture is in
`docs/security/CRYPTOGRAPHIC-ARCHITECTURE.md`).

## Messaging encryption (`src/lib/e2ee/core.ts`, `src/lib/store.ts`)

**Protocol name:** `UCXP-MEGOLM-v2` (ratchet) + `E4` armor layer. It is a
custom construction, not Signal, and it has no third-party protocol audit.

What it does:

- **Handshake (DIRECT):** X3DH/PQXDH-style key agreement over P-256 ECDH
  (triple-DH with signed-prekey and optional one-time prekey) plus **ML-KEM-1024**
  when the peer published a PQ key. The initiator verifies the signed prekey
  signature AND binds the bundle's `identityKey`/`signingKey` to the peer's
  directory identity keys (canonical JWK comparison) before deriving the root.
  The handshake transcript is ECDSA-signed; the v2 transcript binds `pqCt`
  (downgrade protection).
- **New DIRECT conversations** (created from 2026-12-28) require a real
  handshake. The deterministic static-ECDH root is used only for legacy
  conversations with `keyVersion === 0` created before the cutoff, for read
  compatibility.
- **Ratchet:** message keys come from a one-way HMAC-SHA256 chain:
  `CK(i+1) = HMAC(CK(i), 0x01)`, with per-message keys derived by HKDF and
  AES-256-GCM with a fresh random IV; the header (index + salt) is bound as
  AAD. Every message carries an ECDSA P-256 signature (legacy unsigned rows
  remain readable but are flagged UNVERIFIED).
- **DIRECT re-key:** after 2048 sends from one device (minimum 30 s apart),
  the client generates a fresh random session seed and wraps it (hybrid when
  possible) for both peers at the next key version.
- **Self-recovery row** (initiator's own root, for reloads): wrapped with a
  dual-key HKDF over the identity + signing private scalars (conversation salt
  + AAD). Legacy rows wrapped under the static identity KEK still unwrap.
- **GROUP:** random 32-byte room key, wrapped per member via
  ECDH+HKDF (hybrid with ML-KEM-1024 when the member has a PQ key); membership
  changes bump `keyEpoch`; only OWNER/ADMIN (or the earliest member of a legacy
  governor-less group) may publish a NEW key version; otherwise a member can
  replace only their own wrap row at the current version. Group sessions rotate
  automatically near the 65,536-128 ceiling (governor required).
- **Media keys:** GROUP media uses the room key. DIRECT media uses
  `HKDF(session seed, salt=conversationId, info=ERKAMA-MEDIA-KEY-v2-SESSION)`.
  Legacy DIRECT media encrypted with the static-ECDH key remains decryptable
  through a fallback in `loadMediaUrl`. The chunked large-file engine
  (`src/lib/e2ee/file-crypto.ts`) still derives the legacy static DIRECT media
  key and is a documented gap.
- **Server storage:** ciphertext, IV, signature, and routing/envelope metadata
  only; wrapped keys are opaque; no private E2EE key or message plaintext is
  stored.

What it does **not** do:

- **No Double Ratchet.** There are no periodic fresh DH ratchets, so there is
  **no post-compromise security**: if a device/key leaks, an attacker who also
  has the chain state can follow the session forward until a new session or
  identity rotation.
- **The seed is retained.** `RatchetState` keeps `seedB64` alongside `chainB64`
  so out-of-order messages can still be decrypted. A single leaked state object
  recovers the whole session (earlier and later messages). Forward secrecy is
  therefore *within-session / bounded*, not absolute.
- **Replay within a session.** `ratchetOpen` re-derives from the seed for any
  index up to 65,536; a valid ciphertext replayed under a new server message id
  would decrypt again. Dedupe relies on server message ids/threads.
- **PQ is partial.** ML-KEM-1024 protects the root and key wraps when the peer
  has a PQ key; identity/signing keys, fingerprints/SAS and the E4 armor layer
  are classical P-256; the PQ public key is not identity-signed.
- **Legacy paths** (v0 static roots, legacy static media keys, classical wraps
  without PQ, legacy self-recovery KEK wraps, legacy 310k vaults, team
  `sealed-v1`) exist only for old data and are weaker.
- **No independent protocol audit.** No third party has audited this protocol;
  the 2026-12-26 and 2026-12-28 audits are AI-driven independent read-only code
  audits. Do not treat UCXP as equivalent to Signal.

If you need Signal-grade guarantees, the honest options are to integrate a
maintained Double Ratchet implementation (and ideally a PQ ratchet), or to
constrain the product claims. Both are product decisions, not something a patch
can settle.

## IP Shield (`src/lib/ip-shield.ts`, `src/lib/calls.ts`)

Calls are peer-to-peer WebRTC; the relay carries SDP and ICE candidates only.

IP Shield drops `host` ICE candidates that carry a raw private address
(RFC1918, link-local, loopback, IPv6 ULA) and passes everything else: mDNS
`.local` names, `srflx`/`prflx` (needed for NAT traversal) and `relay`.

- **It hides LAN topology. It does not hide your public IP.** A STUN-reflexive
  candidate carries the public address, and the peer must reach it.
- The connectivity watchdog relaxes the shield automatically if ICE has not
  connected after ~2.5s and restarts negotiation, so the filter cannot wedge a
  call. A strict filter previously left some networks with zero usable routes.
- **TURN-only mode is the only way to hide addresses.** The server-side
  variables exist (`UCXP_TURN_URL`, `UCXP_TURN_USER`, `UCXP_TURN_CRED`) but no
  TURN server is deployed by default, and `iceTransportPolicy: 'relay'` is not
  forced. Until a TURN relay is provisioned, treat IP Shield as best-effort
  protection against local-IP leaks.

## Realtime authorization (`mini-services/erkama-realtime/index.ts`)

- Every socket authenticates with a session token; membership is fetched from
  the app, never trusted from the client.
- Room membership is re-verified against the API at least once per
  `UCXP_MEMBERSHIP_TTL_MS` (default 20s), so a stale room cannot outlive that
  window.
- Removal is immediate: the API calls the relay's private control listener
  (`POST /revoke`, shared `UCXP_REVOKE_TOKEN`), which force-leaves the room and
  emits `erk:conv:revoked` to the affected sockets. The client drops the thread
  and shows a notice.
- The control listener is disabled unless a token is configured (fail closed).
- Since 2026-12-28 both the Socket.IO HTTP server and the control server attach
  a socket `'error'` handler on every incoming connection, closing the class of
  unhandled-error crashes triggered by clients aborting a handshake (the
  CVE-2026-160211-class field report).

Regression test: `npm run test:relay-revoke` — fails on the pre-fix code
(a removed member could still inject relay traffic) and passes on the fixed
code (NOT EXECUTED in the 2026-12-28 sandbox — needs running relay + app).

## Database authorization

The Prisma datasource provider is **PostgreSQL** (`.env`: `DATABASE_URL`).
Row-level security policies are provided for the PostgreSQL deployment in
`tests/rls-policies.mjs` / `docs/DATABASE.md`; application-level authorization
(membership/ownership checks in every route) is the primary control and is
enforced regardless of RLS. The RLS policy suite was **not executed** in the
2026-12-28 sandbox (no test database), so RLS coverage is unverified here.
Direct anon/authenticated REST access to Postgres should be denied by default;
use a least-privilege application role.

---

## Update 2026-12-28 — hardening pass

Resolved in code (details and evidence:
`docs/audit/SECURITY-REMEDIATION-REPORT.md`):

- **ISA-001** user/team JSONC mirrors no longer contain `passwordHash`,
  `vaultBlob`, `vaultSalt`, `keyBackupBlob` (user mirror v5 public-only).
- **ISA-002** vault-sync restore is create-only; existing accounts are never
  overwritten; tombstoned identities are never resurrected.
- **ISA-003** identity rotation (`PUT /api/key-backup`) and re-provisioning
  require password + TOTP (when enabled); rotation enforces key-version guards,
  stores PQ ciphertext, and both rotation UIs preserve/generate the PQ pair.
- **ISA-004** X3DH bundle is bound to directory identity keys; errors are
  surfaced, not silently swallowed.
- **ISA-006** DIRECT self-recovery uses dual-key HKDF wrap; new chats require
  handshake; DIRECT media keys derive from the session seed; 2048-send re-key.
- **ISA-007/008** pairing-request per-IP limit; OTKs consumed only for
  shared-conversation requesters; governor-only group key versions in both key
  routes.
- **ISA-010** export is POST + password/TOTP, no password hash.
- **ISA-011** relay DELETED writes a durable ledger tombstone and purges rows.
- **ISA-012** backup script excludes `.machine-key`, sync tokens, uploads.
- **ISA-014** lockdown keeps `failedLoginCount`.
- **ISA-018** account deletion preserves the peer's DIRECT history.
- **ISA-019** media assets deleted only when unreferenced.
- **ISA-020** `UCXP_AT_REST_KEY` must be 64 hex or 32-byte base64; weak
  passphrase refused unless `UCXP_ALLOW_LEGACY_AT_REST_PASSPHRASE=1`.
- Dependencies: `npm audit` 0 on 2026-12-28 (`sharp` 0.35.6; overrides
  `deepmerge-ts` 8.0.3, `effect` 3.22.6, `terser` 5.51.4; unused
  `@mdxeditor/editor` and `react-syntax-highlighter` removed).
- Fixes from the independent re-audit F1–F6 (self-wrap old-key bug, export
  Bearer token, PUT governor bypass, stale peer mirrors, vault-sync purge
  parity, stale rotation version) are in the working tree with regression
  guards.

Still true / accepted limitations: no Double Ratchet, hash ratchet seed
retained, replay within session, partial PQ (classical identity/armor), metadata
visible (no sealed sender), group rotation waits for a governor, in-memory rate
limiters, prekey privates device-sealed in browser storage, legacy
`sealed-v1` team rows and `file-crypto.ts` legacy DIRECT media key, chunked
engine gap, in-app privacy registry still lists passkeys as "on" (ISA-021
residual), and DB-backed/browser/load tests not executed in this pass.

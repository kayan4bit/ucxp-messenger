# Security properties — what this build actually guarantees

This page exists because "end-to-end encrypted" is easy to write and hard to
mean. Every claim below is tied to code in this repository, and the limits are
stated as plainly as the guarantees.

## Messaging encryption (`src/lib/e2ee/core.ts`)

**Protocol name:** `UCXP-MEGOLM-v2`. It is a custom construction, not Signal.

What it does:

- Key agreement is ECDH (P-256) between device identity keys. Older
  conversations without prekey bundles fall back to **static ECDH** — the
  weakest supported mode.
- Message keys come from a one-way HMAC-SHA256 chain: `CK(i+1) = HMAC(CK(i), 0x01)`.
- Every message is sealed with an AEAD (AES-GCM) using the derived key.
- The server stores ciphertext, an IV and routing metadata only.

What it does **not** do:

- **No Double Ratchet.** There are no periodic fresh DH ratchets, so there is
  no post-compromise security: if a device key leaks, an attacker who also has
  the chain state can follow the session forward.
- **The seed is retained.** `RatchetState` keeps `seedB64` alongside `chainB64`
  so out-of-order messages can still be decrypted. That is convenient, and it
  also means the whole session — earlier and later messages — is recoverable
  from a single leaked state object. Forward secrecy is therefore *bounded*,
  not absolute.
- **No independent review.** No third party has audited this protocol. Do not
  treat it as equivalent to Signal.

If you need Signal-grade guarantees, the honest options are to integrate a
maintained Double Ratchet implementation, or to constrain the product claims.
Both are product decisions, not something a patch can settle.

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

Regression test: `npm run test:relay-revoke` — fails on the pre-fix code
(a removed member could still inject relay traffic) and passes now.

## Database authorization

Row-level security is enabled on every exposed table; direct anon/authenticated
REST access is denied by default and personal vs. team rows are isolated. See
`docs/DATABASE.md` and `tests/rls-policies.mjs`.

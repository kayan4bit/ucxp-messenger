# Blood Native — smallest real native messaging path (scope)

**Status: scope only. Not implemented. No new APK is shipped with this
document.** The v8 APK still opens `/chat` in `WebPanel.java` (a WebView)
for encrypted messaging and WebRTC calls. This document defines the
smallest path that removes that WebView without faking cryptocurrency or
changing the protocol.

## 1. Goal and non-goals

Goal: the Blood Native app signs in with the account password, sends and
receives real end-to-end encrypted text with the **existing web clients**,
and later makes calls — with no WebView, no iframe and no second crypto
protocol.

Non-goals for the first slice:

- No new protocol. The server and web clients must not need a release.
- No server-side decryption, no "encrypted" field that is really plaintext,
  no stub/hardcoded keys, no test-only crypto.
- The first slice is **1:1 TEXT only**, between accounts that have published
  PQ keys (all accounts created since 2026-12-30). No groups, media, edits,
  reactions, polls, status, teams, multi-device sync or backup kits.
- The first slice is **native-initiated conversations only** (see Phase 1b
  for adopting a session started by the web client).

## 2. What exists today

- **Blood app (v8 branch `freebuff/...`)**: pure-Blood screens for sign-in,
  conversation list (envelopes only), QR scan, account, sessions. HTTP is
  done through host network commands; the session token is kept in app
  storage. It shows "Encrypted text · open the messenger to read" because it
  has no decryptor.
- **`blood/android-src/WebPanel.java`**: the only WebView. It loads
  `https://ucxpmessenger-67kj.zai-ai.site/chat`, grants camera/mic to that
  origin and has **no JavaScript bridge**. The 40-check audit
  (`scripts/blood-audit.py`) requires the overlay to be exactly this one
  file and no other WebView use.
- **Host extensibility**: `scripts/blood-apk-build.sh` patches the pinned
  Blood Native `MainActivity.java` to add command cases
  (`ucxpWeb.reload`, `ucxpWeb.clear`, …) and view types (`UCXPWeb`,
  `ExpoCamera`). New native modules (crypto, WebRTC) plug in there. The
  build already adds a jar to the APK (`zxing`), so a BouncyCastle jar can
  be added the same way.
- **Web crypto (authoritative code on `main`)**:
  - `src/lib/e2ee/core.ts` — P-256 ECDH/ECDSA, HKDF, AES-256-GCM, v3
    ratchet (`E3:`), E4 armor (`E4:`), composite seal/open, hybrid/PQ
    wrapping, signature transcripts.
  - `src/lib/e2ee/pq.ts` — ML-KEM-1024 (FIPS 203) via `@noble/post-quantum`.
  - `src/lib/e2ee/pq-sig.ts` — ML-DSA-65 (FIPS 204).
  - `src/lib/e2ee/vault.ts` — password vault (PBKDF2-SHA256 600k +
    AES-256-GCM; holds identity/signing/PQ/DSA private keys).
  - `src/lib/store.ts` — handshake initiation (`initiatePQKem` ~L5197),
    responder adoption (`adoptDirectSeed` ~L4862), ratchet state, seed
    history and re-key. This is where the hard concurrency bugs were fixed
    on 2027-01-01 (commit `0d001d6`); a native port must mirror those rules.
  - `docs/ENCRYPTION.md` — protocol summary.

## 3. The smallest real path (Phase 1)

Native client = initiator, single device, 1:1 TEXT, PQ-capable peer.

### 3.1 Crypto primitives to host in Java

Use **BouncyCastle 1.80** (`bcprov-jdk18on`, ML-KEM + ML-DSA are in it;
the APK already bundles jars) plus JCA. No hand-written primitives.

| Web primitive | Java implementation |
| --- | --- |
| ECDH P-256 | JCA `KeyAgreement` `ECDH` |
| ECDSA P-256 | JCA `SHA256withECDSAinP1363Format` (web uses raw r‖s, not DER) |
| AES-256-GCM | JCA `AES/GCM/NoPadding`, 128-bit tag |
| HKDF-SHA256 | ~30 lines over `Mac` `HmacSHA256` (RFC 5869) |
| HMAC-SHA256 | JCA `Mac` |
| PBKDF2-SHA256 600k | JCA `SecretKeyFactory` `PBKDF2WithHmacSHA256` |
| ML-KEM-1024 | BC `MLKEM` engine / JCA `ML-KEM` with `MLKEMParameterSpec` |
| ML-DSA-65 | BC `MLDSASigner` / JCA `ML-DSA-65` |

Key sizes and encodings to match exactly: ML-KEM public key 1568 bytes
(base64 2092), private 3168 bytes; ML-DSA-65 public 1952, private 4032;
signatures raw bytes (base64), not DER. JWK canonicalization must match
`canonicalJWK` (sorted keys, no whitespace).

### 3.2 Wire steps (all already implemented on the server)

1. **Sign in** — existing `POST /api/auth/login` (already native). The
   response includes `vault: {blob, salt}` (`src/app/api/auth/login/route.ts`
   L247). Decrypt it locally with the password:
   PBKDF2 → AES-GCM → `{identityPrivJwk, signingPrivJwk, pqPriv, dsaPriv}`.
   Never store the password or raw private keys; keep the vault sealed at
   rest.
2. **Pick peer** — `GET /api/conversations` / `GET /api/users` (exists).
   Require `peer.pqPublicKey`, `peer.pqSigningPublicKey`,
   `peer.signingPublicKey`, `peer.publicIdentityKey`.
3. **Ensure a DIRECT conversation** — `POST /api/conversations` with the
   peer id (same call the web client makes). Reuse an existing DIRECT
   conversation only if it has no session rows yet (Phase 1).
4. **Fetch peer bundle** — `GET /api/prekeys?userId=<peer>`. Verify:
   - bundle `identityKey` and `signingKey` equal the peer's directory keys
     (`canonicalJWK` equality, fails closed on mismatch);
   - ML-DSA signature on the PQ signed prekey:
     `dsaVerify(peer.pqSigningPublicKey, spk.signature, "UCXP-PQPREKEY-SIG-v1|<peerId>|<keyId>|<canonical {k,pk}>")`
     (`store.ts` ~L5215);
   - one-time PQ prekey signature, if present, the same way.
5. **PQKEM handshake** (`initiatePQKem`, `store.ts` L5197):
   - `enc1 = ML-KEM-Encap(spk.pubJwk)`; `enc2 = ML-KEM-Encap(otk.pubJwk)` if
     a one-time prekey exists;
   - `root = HKDF-SHA256(enc1.ss || enc2.ss, salt=conversationId)` via
     `pqKemRoot` (`core.ts` L1330/L1707);
   - transcript JSON `{t:'PQKEM-INIT', c:conversationId, s:spkId, o:opkId,
     a:ctSpk, b:ctOtk}`; sign with ML-DSA-65; payload also carries
     `spkId/opkId/ctSpk/ctOtk/sig`;
   - wrap payload to peer with ML-KEM-only `wrapBytesForPQ` (target:
     `peer.pqPublicKey`, else the signed PQ prekey); wrap `root` to own
     `pqPub` for the self-recovery row;
   - `POST /api/conversations/{id}/keys` with two rows at
     `version = max(existing keyVersion, local version) + 1`:
     peer row `{wrappedKey, iv, keyVersion, pqCt, wrapMode:'PQ'}`, self row
     same with own wrap (`store.ts` ~L5278);
   - persist `{seedB64: root, version}` locally (sealed).
6. **Send TEXT** (`compositeSeal`, `core.ts` L1597; `store.ts` ~L5986):
   - ratchet step: `CK(i+1)=HMAC-SHA256(CK(i), 0x01)`, message key via HKDF
     with the v3 layout, plaintext padded as `PAD1:` + uint32 length +
     payload padded to 256/512/1K/…/16K buckets, AES-GCM with AAD
     `UCXP-AADV1|convId|senderId|kind|index|saltB64`, packed as
     `E3:` + base64(`0x03` + uint32BE index + salt + ct);
   - E4 armor: DIRECT key = static ECDH `identityPriv × peerIdentityPub` as
     IKM → HKDF-SHA256 (salt `UCXP-ARMOR-SALT-v1|convId`, info
     `UCXP-ARMOR-KEK-v1`) → AES-GCM with AAD
     `UCXP-ARMOR-AAD-v1|convId|senderId|kind`; wire ciphertext is `E4:` +
     base64(`0x04` + armor IV + armor ct); DTO `iv` is the inner ratchet IV;
   - sign `UCXP-SIGV2|convId|iv|ciphertext` with ECDSA (P1363) and with
     ML-DSA-65 (`signature`, `signaturePq`);
   - `POST /api/conversations/{id}/messages` body
     `{kind:'TEXT', ciphertext, iv, signature, signaturePq}` (exact fields
     from `SendMessageBody` in `src/lib/contracts.ts`).
7. **Receive TEXT** (`store.ts` message sync + `compositeOpen`, `core.ts`
   L1615):
   - `GET /api/conversations/{id}/messages`; for each message from the peer
     verify ECDSA + ML-DSA signatures, peel E4 armor, run `ratchetOpen`
     with the receiver cursor (seed → walked chain; handles out-of-order
     indices), strip `PAD1` padding, decode JSON text payload.
   - The receiver needs the chain state derived from the same seed; persist
     `ratchetIn` cursors per conversation + seed version. Message id +
     ciphertext must be stored only as a local cache if needed (sealed).
8. **New message delivery** — Phase 1 can poll the conversation list / open
   thread every few seconds. Real-time push needs the relay (socket.io
   protocol) — defer to Phase 2; polling is honest and simple.

### 3.3 Not in Phase 1 (must be named in the UI, not silently broken)

- Adopting a session started by the web client (responder path
  `adoptDirectSeed`: unwrap INIT row, verify ML-DSA transcript, decapsulate
  with own PQ prekey private keys, handle self-recovery row, seed history).
- Legacy X3DH/hybrid fallback for accounts without PQ keys (`initiateX3dh`).
- Re-key after 2048 sends, convergence guard, seed history across reloads,
  multi-device hand-off.
- Groups, attachments, reactions, edits, burn/capsule/polls, status, teams.

## 4. Work packages and size (one experienced Android/crypto engineer)

| # | Package | Estimate |
| --- | --- | --- |
| 0 | Java host module layout + BouncyCastle jar + audit allowlist (allow `NativeCrypto.java`, keep WebView ban; DEX check instead of “only WebPanel.java”) | 2–3 days |
| 1 | Crypto primitives + unit vectors, checked **both ways** against Node web code (same key → same root; seal in Java → open in web; seal in web → open in Java) using fixtures from `tsx` scripts | 4–6 days |
| 2 | Vault unlock + handshake initiator (steps 4–5) + send/receive TEXT (steps 6–7) in a JVM test against a local test API | 5–8 days |
| 3 | Blood screens: chat list → thread view, bubbles, send box, error states; sealed local key/cursor storage; polling | 4–6 days |
| 4 | On-device interop test: web browser ↔ emulator/phone, new account pair, sign in, first message, reply, reload, decrypt on both sides; keep as a repeatable script | 3–5 days |
| 5 | Phase 1b: responder adoption + seed history/re-key/convergence + hybrid fallback | 2–3 weeks |

Phase 1 (packages 0–4) is **about 3–4 weeks**; full 1:1 parity with the web
client is **6–8 weeks**. The existing web protocol has many subtle state
rules (see commit `0d001d6`); a shortcut port will produce "Encrypted
message" failures or, worse, wrong decryption. Do not ship without the
two-way vector tests and the on-device test.

## 5. Calls (separate phase — not started)

WebRTC cannot be written in Blood. Native calling needs:

- **Engine**: bundle a WebRTC AAR (e.g. `io.getstream:stream-webrtc-android`
  or `org.webrtc:google-webrtc`), a Java host module owning
  `PeerConnectionFactory`, audio device module (`MODE_IN_COMMUNICATION`,
  audio focus, speaker/earpiece routing), camera capturer, and a foreground
  service; camera/mic runtime permissions and a full-screen incoming-call
  notification.
- **Signaling**: the web client uses socket.io at
  `https://ucxpmessenger-67kj.zai-ai.site/socket.io/?XTransformPort=3005`
  (auth via `erk:auth` with the session token, REST `/api/socket-auth`).
  Events: `erk:call:invite`, `erk:call:ring`, `erk:call:join`,
  `erk:call:joined`, `erk:call:signal` (SDP/ICE), `erk:call:state`,
  `erk:call:hangup`, `erk:call:leave`, plus the same for team calls
  (`src/lib/realtime.ts`, `src/lib/calls.ts`, `src/lib/team-calls.ts`,
  `mini-services/erkama-realtime/index.ts`). Java needs a socket.io client
  (e.g. `socket.io-client-java`) or a minimal Engine.IO/Socket.IO v4
  implementation; a port of the call state machine (`calls.ts` ~2000+
  lines: perfect negotiation, ICE restart, ring/answer/decline, quality
  switching, IP shield, face anonymizer) is the large part.
- **Media security honesty**: WebRTC media is encrypted by DTLS-SRTP
  peer-to-peer (not app-level E2EE); the signaling relay sees call metadata
  (participants, timing, IPs where ICE exposes them). TURN/STUN must be
  configured for real networks; the emulator WebView 83 failure we saw has
  nothing to do with WebRTC itself.
- `UcxpCallBridge.java` in `android/` only posts notifications and audio
  focus hooks for a web page; it is **not** a call engine and cannot be
  reused as one.

Estimate: **3–5 weeks** for 1:1 audio/video calls on top of the native
session (signaling client, engine wrapper, permissions, ringing, audio
routing, two-device tests); team calls add ~1–2 weeks. Verification needs
two real devices (or two emulators with virtual cameras/mics).

## 6. Sign-in and the website session

"Sign in once in the app, then be signed in on the site" is not a cookie
problem alone. The session cookie name is `erkama_session` and the login
response's `sessionToken` is the same token, so a native login could set it
in a WebView. But the browser's E2EE vault is unlocked with the
password-derived key; without that key `/chat` cannot decrypt anything and
asks the user to unlock or re-provision. Once the native path above exists,
the app does not need the website session for messaging or calling at all.

## 7. Acceptance tests for Phase 1 (must pass before any APK ships)

1. `NativeCrypto` JVM tests: HKDF, AES-GCM, ratchet chain, E4 armor,
   `pqKemRoot`, ML-KEM encap/decap, ML-DSA sign/verify — vectors produced
   by the web code on `main`.
2. Initiator root in Java equals the web responder's derived root for the
   same bundle; web `compositeOpen` decrypts a Java-sealed message; Java
   `compositeOpen` decrypts a web-sealed reply (including out-of-order
   messages and padding buckets).
3. Live two-account test (web browser + Android device): sign in, start a
   chat from the app, send text, reply from web, reload both, decrypt
   history; tamper with ciphertext/IV/kind/AAD → decryption fails with a
   visible error, never plaintext.
4. Audit: no WebView APIs in the app DEX/source; no JS bridge; no hardcoded
   keys; no unpinned crypto; APK signed with the same release key.
5. Only after 1–4: build the new APK and remove the "Messenger" WebView tab
   from the app entirely.

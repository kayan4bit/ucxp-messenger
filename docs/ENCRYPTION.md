# UCXP MESSENGER — ENCRYPTION WORKFLOWS

> Updated 2026-12-28. This page summarizes workflows; authoritative, detailed
> guarantees and limits are in `docs/security/CRYPTOGRAPHIC-ARCHITECTURE.md`,
> `docs/security/E2EE-VERIFICATION.md` and `docs/security/THREAT-MODEL.md`.

## 1. Identity lifecycle

1. **Registration (client)**: generate ECDH P-256 identity pair + ECDSA P-256
   signing pair + **ML-KEM-1024 (FIPS 203) post-quantum pair** → path-sealed
   vault (PBKDF2-SHA256 600k + AES-256-GCM; all private keys, classical and
   lattice) → POST /api/auth/register with public halves only (including the
   canonical ML-KEM public key, exactly 1568 bytes). Server stores public keys;
   KeyTransparencyEntry seq 1 anchored.
2. **Unlock**: password → PBKDF2 → AES-GCM open vault → identity/signing/PQ
   private keys are held in memory (zustand `vault`), never persisted
   unencrypted. **Honest persistence note:** signed/one-time prekey private
   keys and the session token *are* persisted in browser storage, sealed under
   a device key (`localStorage`); a plaintext `sessionStorage` copy exists only
   for the single-tab QR device hand-over and is cleared on completion.
3. **Backup**: optional passphrase-encrypted `.ucxpbak` key backup (PBKDF2
   210k + AES-GCM, independent of the server vault). The `.ucxpaccount`
   recovery export is now a **POST** requiring the current password (and TOTP
   when enabled); it returns a sanitised client E2EE envelope with **no**
   `passwordHash`, TOTP secret or recovery verifier.
4. **Recovery kit (zero-knowledge)**: Settings → Generate recovery kit produces
   a 24-word BIP-39 phrase (256-bit entropy, checksummed). Client-side only,
   the phrase derives (a) a PBKDF2-SHA256(600k) **verifier fingerprint** stored
   server-side and (b) an AES-GCM wrap of the FULL key bundle
   (`User.recoveryWrapBlob`). See section 10.
5. **Identity rotation / re-provisioning**: requires the current account
   password **and** TOTP (when enabled), is rate-limited, preserves or
   generates the ML-KEM-1024 pair, re-wraps group keys with `pqCt`, appends a
   key-transparency entry and refreshes the durability snapshot.

## 2. 1:1 conversations (PQXDH-style)

- Each user publishes signed prekeys (Prekey rows; ECDSA signature verified
  server-side at upload) plus one-time prekeys. One-time prekeys are consumed
  only when the requester shares a conversation with the target (and are
  rate-capped per requester/target pair).
- Initiator fetches the peer's bundle and **binds it to the peer's directory
  identity keys** (canonical JWK equality for `identityKey` and `signingKey`;
  mismatch → `PEER KEY MISMATCH`, handshake refused). Then: X3DH triple-DH
  (P-256 ECDH, HKDF-SHA256) **+ ML-KEM-1024** when the peer published a PQ key
  → 32-byte session root. The initiator signs the transcript; the v2 transcript
  binds the KEM ciphertext (`pqCt`) so stripping it breaks the signature.
- The handshake payload and root are exchanged only as public INIT data +
  a **dual-key self-recovery wrap** for the initiator's own reloads
  (HKDF over identity + signing private scalars, conversation-bound AAD).
- Messages: `UCXP-MEGOLM-v2` one-way HMAC-SHA256 chain (`CK(i+1) = HMAC(CK(i),
  0x01)`), per-message HKDF key, AES-256-GCM with a fresh random IV, header
  bound as AAD, wrapped in the E4 armor layer. Every message carries an ECDSA
  P-256 signature over `UCXP-SIGV2|convId|iv|ct` (legacy unsigned rows stay
  readable but flagged UNVERIFIED).
- **New conversations created from 2026-12-28 require a real handshake.**
  The deterministic static-ECDH root is only a read-compat fallback for legacy
  conversations with `keyVersion === 0` created before the cutoff.
- **DIRECT re-key:** after 2048 sends from one device (min 30 s apart), the
  client generates a fresh random seed and wraps it (hybrid when possible)
  for both peers at the next key version.
- **Limits:** no Double Ratchet / DH ratchet → no post-compromise security;
  session seed retained locally → within-session forward secrecy only, not
  absolute; a valid ciphertext replayed under a new server message id within
  the same session would decrypt.

## 3. Group conversations (Megolm-style ratchet)

- Random 32-byte room key wrapped per recipient via **HYBRID KEK =
  HKDF-SHA256(ECDH P-256 ss || ML-KEM-1024 ss)** whenever the recipient
  published a lattice key; the KEM ciphertext rides the ConversationKey row
  (`pqCt`, base64 1568 bytes). Recipients without a PQ key keep the classical
  ECDH-only wrap — history never breaks during the upgrade.
- `ratchetOut` advances a chain per send; `ratchetIn` restores peer chains;
  `cipherLog` is the hash-chained record enabling out-of-order delivery.
- keyEpoch (server column) bumps on membership change → clients re-sync keys.
- **Governance (2026-12-28):** only OWNER/ADMIN (or the earliest member of a
  legacy governor-less group) may publish a NEW key version; this applies to
  both `POST /api/conversations/[id]/keys` and `PUT /api/key-backup`. Other
  members can only replace their own wrap row at the current version. Rotation
  after a member removal therefore waits for a governor to be online. Removed
  members keep old room keys and old history but lose access to future
  messages once rotation lands.
- Group sessions auto-rotate near the 65,536-128 send ceiling (governor
  required).

## 4. Media & files

- **Media key:** GROUP media uses the room key itself. DIRECT media uses
  `HKDF-SHA256(session seed, salt=conversationId,
  info=ERKAMA-MEDIA-KEY-v2-SESSION)`, so the static identity key alone no
  longer decrypts media. Legacy DIRECT media sealed with the static-ECDH key
  (info `ERKAMA-MEDIA-KEY-v1`) stays readable through a decrypt fallback in
  `loadMediaUrl`. **Documented gap:** the chunked large-file engine
  (`src/lib/e2ee/file-crypto.ts` `mediaKeyFor`) still derives the legacy static
  DIRECT media key, so large-file DIRECT uploads do not get the seed-bound key.
- Client encrypts file bytes with AES-GCM and uploads ciphertext (inline ≤5 MB
  or chunked up to 5 GB with per-chunk IV/nonce handling). The server stores
  ciphertext + a generic MIME type; real MIME/filename/caption live inside the
  encrypted message metadata.
- **EXIF/GPS stripping (`src/lib/e2ee/media.ts`)**: images are canvas
  re-encoded BEFORE encryption — camera model, GPS coordinates, timestamps,
  orientation and device fingerprints never leave the device. Filenames in
  the sealed payload are neutralized. Canvas unavailable (exotic format)
  fails open to the original bytes — a send never dies on the privacy filter.
- **Fixed-bucket padding**: every ratchet envelope's plaintext is framed
  `PAD1:` + uint32BE(len) + payload + CSPRNG pad, padded to buckets
  256/512/1K/2K/4K/8K/16K(+4K steps) — packet-size traffic analysis sees
  noise, not conversation shape. Receivers strip transparently; legacy
  unpadded envelopes still read.
- Download: fetch ciphertext → decrypt locally → object-URL (LRU-tracked,
  revoked on logout/panic-wipe).

## 5. Statuses

- Fresh random content key per post; wrapped per audience member via ECDH
  (StatusKey rows); server-set 24 h expiry.

## 6. Calls (WebRTC)

- Signaling via relay (socket.io) — SDP/ICE only, never media.
- DTLS-SRTP encrypts media peer-to-peer (browser stack). This is encrypted
  transport/WebRTC media security, not a custom E2EE media protocol; the
  signaling relay sees call metadata (participants, timing, IPs where exposed
  by ICE).
- IP Shield: filters outbound `host` ICE candidates carrying private addresses
  while on. It does **not** hide your public IP (STUN-reflexive/relay
  candidates expose it unless a TURN-only relay is deployed), and the
  connectivity watchdog relaxes the shield after ~2.5 s without ICE
  connectivity so calls do not wedge.
- Face privacy: the outgoing video track is a processed canvas stream; the raw
  camera track never enters the RTCPeerConnection while anonymization is on.

## 7. Two-factor authentication

- TOTP: RFC 6238 HMAC-SHA1, base32 secret, ±1 step window; server verifies at
  login (`/api/auth/totp verify-login`) after the password stage issues a
  120 s single-use login token. TOTP secret is sealed at rest. Verified
  end-to-end against an independent RFC implementation in
  `scripts/privacy-enforcement-test.mjs`. TOTP is also required for identity
  rotation, re-provisioning, account export (when enabled) and account
  deletion password re-auth.
- **Passkeys (WebAuthn): NOT implemented.** A `WebAuthnCredential` table
  exists in the schema, but there is no `navigator.credentials` flow and no
  registration/authentication route in `src/`. Any UI or privacy-registry copy
  claiming passkeys are "on" is an overclaim (ISA-021 residual).

## 8. Privacy AI (on-device)

- MediaPipe FaceDetector (BlazeFace short-range, self-hosted tflite + WASM
  under /public/mediapipe) compiled in-browser — CSP grants `wasm-unsafe-eval`
  for WASM compilation only (JS eval stays blocked).
- Detection output = normalized boxes + confidence ONLY. No embeddings, no
  identity inference, no storage, no network calls.
- Anonymization renders into a canvas (blur/pixelate/solid with expanded boxes)
  and the export is a canvas re-encode — which also strips 100% of container
  metadata (EXIF/GPS/ICC/XMP/IPTC).

## 9. Threat-model notes (honest)

- The server is trusted for: availability, metadata routing, enforcement of
  blocks/audiences, ban moderation (device tokens), serving client code. NOT
  trusted for: message content (unreadable), private E2EE key material
  (password-sealed client-side). A malicious server can serve modified client
  code — no reproducible-build/integrity guarantee is claimed.
- **Metadata stored in plaintext** includes: account handles/profile, contact
  graph, group name/topic/avatar/isPublic, membership + roles, `lastReadAt`
  per member, `lastSeenAt` (unless ghost mode), per-message `kind`,
  `replyToId`, `ttlSeconds`, `createdAt`, ciphertext length, sender, and
  envelope/padding bucket sizes. No IP column is stored; IPs are processed
  transiently in memory for rate limiting; session rows keep only a coarse
  device class. Push payloads are metadata-only (no message plaintext).
- The relay sees ciphertext + routing metadata (sender, conversation,
  timestamps) — like every transport operator. IP addresses are processed
  transiently for connection handling/rate limits.
- "Governments get nothing" is **false** as stated: the operator can be
  compelled to produce metadata, ciphertext, public keys, password hashes and
  sealed blobs; it cannot produce message plaintext or private E2EE keys from
  the server alone. Device compromise, a malicious client and metadata analysis
  remain risks. See `docs/security/THREAT-MODEL.md` §7.

## 10. Zero-knowledge password reset (`/api/auth/recovery` + `/api/auth/reset`)

1. **Lookup** (public, rate-limited 30/15min/IP): returns the sealed kit wrap +
   salts for a username. Unknown users and kit-less users both answer
   `hasRecovery:false` (constant shape, anti-enumeration).
2. **Proof**: client computes `proof = SHA-256(PBKDF2-SHA256(phrase,
   verifierSalt, 600k))` and submits it. Server compares timing-safe against
   `User.recoveryVerifier`. 5 wrong proofs (per-user counter) → 15-minute
   lockout + all-session revoke. Valid proof → single-use reset token minted:
   RAW returned once, SHA-256 hash stored (`PasswordResetToken`, 15-min expiry).
3. **Confirm**: consume the token atomically (`usedAt` set — replay dead),
   verify the new password differs, rotate the scrypt2 hash, install the
   client-re-sealed vault (packed under the NEW password), optionally
   re-publish the PQ key, revoke EVERY live session, force a durability
   snapshot sync (an old snapshot can never resurrect the pre-reset
   credential), and sign the caller in with a fresh session.
4. **Server never sees**: the phrase, any phrase-derived key material, the old
   password, or the new password (only its scrypt2 hash).

## 11. Duress PIN (panic wipe)

- `duressVerifier = SHA-256(PBKDF2(pin, salt, 600k))` — arm/disarm via
  `/api/account/duress` (authenticated).
- Entering the PIN shape (4-12 digits) on the sign-in screen triggers the
  server-side recomputation: a match revokes EVERY session instantly +
  `DURESS_WIPE` audit event, answered as `{duress:true}` so the client also
  wipes its local vault + device seal. A wrong PIN is indistinguishable from
  a wrong password (no oracle — same failure path, same constant-work).

## 12. 2026-12-28 hardening update (quick list)

- User/team JSONC mirrors no longer contain credential hashes or sealed vaults
  (`writeUserFile` is a public-only v5 mirror).
- Vault-sync restore is create-only; live accounts cannot be overwritten by a
  replayed snapshot; tombstoned identities cannot be resurrected.
- At-rest key must be 64 hex or 32-byte base64 (weak passphrase refused unless
  `UCXP_ALLOW_LEGACY_AT_REST_PASSPHRASE=1`).
- At-rest backups exclude `.machine-key`, `sync/`, `uploads/` (`umask 077`).
- Account deletion leaves the peer's DIRECT history intact.
- Media asset deletion checks message references first.
- Lockout keeps `failedLoginCount` across lockdowns.
- Pairing requests per-IP rate-limited; OTK drain restricted to shared
  conversations; group new-key versions restricted to governors.
- Socket.IO relay + control server get socket `'error'` handlers (CVE-2026-160211-class crash mitigation).
- Dependencies upgraded/pinned; `npm audit` 0 vulnerabilities on 2026-12-28.
- Full status table: `docs/audit/SECURITY-REMEDIATION-REPORT.md`.

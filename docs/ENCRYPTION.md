# UCXP MESSENGER — ENCRYPTION WORKFLOWS

## 1. Identity lifecycle

1. **Registration (client)**: generate ECDH P-256 identity pair + ECDSA P-256
   signing pair + **ML-KEM-1024 (FIPS 203) post-quantum pair** → scrypt2-sealed
   SSSS vault v2 (ALL private keys — classical and lattice — AES-GCM-encrypted
   with a PBKDF2 key from the password) → POST /api/auth/register with public
   halves only (including the canonical ML-KEM public key, exactly 1568 bytes).
   Server stores public keys; KeyTransparencyEntry seq 1 anchored.
2. **Unlock**: password → PBKDF2 → AES-GCM open vault → private keys in memory
   only (zustand `vault`), never persisted unencrypted.
3. **Backup**: optional passphrase-encrypted `.ucxpbak` (independent of the
   server vault) + `.ucxpaccount` durability export.
4. **Recovery kit (zero-knowledge)**: Settings → Generate recovery kit produces
   a 24-word BIP-39 phrase (256-bit entropy, checksummed). Client-side only,
   the phrase derives (a) a PBKDF2-SHA256(600k) **verifier fingerprint** stored
   server-side and (b) an AES-GCM wrap of the FULL key bundle
   (`User.recoveryWrapBlob`). See section 10.

## 2. 1:1 conversations (X3DH-style)

- Each user publishes signed prekeys (Prekey rows; ECDSA signature verified
  server-side at upload).
- Initiator fetches the peer's signed prekey bundle → triple-DH → conversation
  root key → AES-256-GCM per-message with AAD `UCXP-AADV1|convId|senderId|kind`.
- Every message carries an ECDSA signature over `UCXP-SIGV2|convId|iv|ct`.

## 3. Group conversations (Megolm-style ratchet)

- Room key wrapped per-recipient via **HYBRID KEK = HKDF-SHA256(ECDH P-256 ss combined with ML-KEM-1024 ss)** whenever the recipient published a lattice key; the KEM ciphertext rides the ConversationKey row (`pqCt`, base64 1568 bytes). Recipients without a PQ key keep the classical ECDH-only wrap — history never breaks during the upgrade.
- `ratchetOut` advances a chain per send; `ratchetIn` restores peer chains;
  `cipherLog` is the hash-chained record enabling out-of-order delivery.
- keyEpoch (server column) bumps on membership change → clients re-sync keys.

## 4. Media & files

- Client generates a random media key → AES-GCM encrypt → upload ciphertext
  (inline ≤5 MB or chunked 5 GB with per-chunk IV XOR nonces).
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
- DTLS-SRTP encrypts media peer-to-peer (browser stack).
- IP Shield: outbound host-candidate filtering (no host IPs leaked when on).
- Face privacy: the outgoing video track is a processed canvas stream; the raw
  camera track never enters the RTCPeerConnection while anonymization is on.

## 7. Two-factor authentication

- TOTP: RFC 6238 HMAC-SHA1, base32 secret, ±1 step window; server verifies at
  login (`/api/auth/totp verify-login`) after the password stage issues a
  120 s single-use login token. Verified end-to-end against an independent
  RFC implementation in `scripts/privacy-enforcement-test.mjs`.
- Passkeys (WebAuthn): server tracks credentials for the phishing-resistant
  track; private keys never leave the platform authenticator.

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
  blocks/audiences, ban moderation (device tokens). NOT trusted for: content
  (unreadable), key material (vault-sealed client-side).
- The relay sees ciphertext + metadata (sender, conv, timestamps) — like every
  transport-layer operator. Metadata minimization: no IP logging, coarse device
  class, metadata-only push payloads.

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

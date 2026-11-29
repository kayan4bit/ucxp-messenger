# UCXP MESSENGER — ENCRYPTION WORKFLOWS

## 1. Identity lifecycle

1. **Registration (client)**: generate ECDH P-256 identity pair + ECDSA P-256
   signing pair → scrypt2-sealed SSSS vault (private keys AES-GCM-encrypted
   with a PBKDF2 key from the password) → POST /api/auth/register with public
   halves only. Server stores public keys; KeyTransparencyEntry seq 1 anchored.
2. **Unlock**: password → PBKDF2 → AES-GCM open vault → private keys in memory
   only (zustand `vault`), never persisted unencrypted.
3. **Backup**: optional passphrase-encrypted `.ucxpbak` (independent of the
   server vault) + `.ucxpaccount` durability export.

## 2. 1:1 conversations (X3DH-style)

- Each user publishes signed prekeys (Prekey rows; ECDSA signature verified
  server-side at upload).
- Initiator fetches the peer's signed prekey bundle → triple-DH → conversation
  root key → AES-256-GCM per-message with AAD `UCXP-AADV1|convId|senderId|kind`.
- Every message carries an ECDSA signature over `UCXP-SIGV2|convId|iv|ct`.

## 3. Group conversations (Megolm-style ratchet)

- Room key wrapped per-recipient via ECDH (ConversationKey rows, keyVersion).
- `ratchetOut` advances a chain per send; `ratchetIn` restores peer chains;
  `cipherLog` is the hash-chained record enabling out-of-order delivery.
- keyEpoch (server column) bumps on membership change → clients re-sync keys.

## 4. Media & files

- Client generates a random media key → AES-GCM encrypt → upload ciphertext
  (inline ≤5 MB or chunked 5 GB with per-chunk IV XOR nonces).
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

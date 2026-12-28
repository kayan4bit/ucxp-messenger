# UCXP vs Established Messengers — Honest Comparison (2026-12-28)

**Purpose:** compare UCXP Messenger with Signal, WhatsApp, Element/Matrix and
Telegram on security-relevant properties without marketing language. UCXP does
**not** beat Signal overall; this document identifies where UCXP is genuinely
stronger, where it is clearly weaker, and what would be required to claim
parity.

**Sources:** UCXP claims are tied to this repository (see
`docs/security/CRYPTOGRAPHIC-ARCHITECTURE.md`, `E2EE-VERIFICATION.md`,
`THREAT-MODEL.md`). Competitor entries use each project's public documentation
and whitepapers as of late 2026 (Signal protocol specifications, Signal SPQR
announcement 2025-10-02, Signal Secure Backups documentation, WhatsApp
Encryption Overview whitepaper 2026-02, Matrix/Element specification docs,
Telegram public FAQ). Vendor documentation changes; re-verify before external
use. Entries describe defaults/typical deployments, not every optional feature.

---

## 1. Comparison matrix

| Dimension | UCXP Messenger | Signal | WhatsApp | Element / Matrix | Telegram |
|---|---|---|---|---|---|
| **Cryptographic architecture** | Custom `UCXP-MEGOLM-v2` hash ratchet + E4 armor layer; PQXDH-style handshake (P-256 ECDH triple-DH + optional ML-KEM-1024); AES-256-GCM; ECDSA P-256; no formal proof | Signal Protocol: X3DH/PQXDH key agreement + Double Ratchet + (rolling out) SPQR Triple Ratchet; formally analyzed specs | Signal Protocol (X3DH + Double Ratchet; per-message DH ratchet), AES-256 / HMAC-SHA256; documented whitepaper | Olm (X3DH + Double Ratchet) for 1:1, Megolm for groups, AES-GCM; public spec | MTProto 2.0; cloud chats encrypted client↔server (server can read); Secret Chats add E2EE |
| **Key management** | Client-held identity keys in password-sealed vault (PBKDF2 600k + AES-GCM); server stores public keys + sealed vault; signed prekeys + one-time prekeys; key transparency hash chain only for own account UI | Client-held keys; safety numbers; key transparency for contacts (public directory auditing) | Client-held keys; server-mediated key distribution; safety numbers | Cross-signing + session verification; self-managed device keys; key backup | Server manages cloud-chat keys; Secret Chat keys device-bound |
| **Device management** | Multi-device via QR link pairing + password-sealed vault; session list/revoke; one identity per account (shared across devices); device compromise requires identity rotation/session revocation | Multi-device with per-device keys, device linking, device lists in groups | Primary phone + linked devices | Multi-device (Element) with cross-signing | Multi-device for cloud chats; Secret Chats are per-device |
| **Forward secrecy** | **Bounded/within-session**: one-way HMAC chain; per-message keys deleted; seed retained locally; DIRECT re-key every 2048 sends; legacy static-root fallback only for pre-2026-12-28 v0 chats | Strong: Double Ratchet chain + DH ratchet; backward secrecy after each message/round trip; SPQR adds PQ-forward-secret ratchet | Strong: hash ratchet + DH ratchet per message round trip | Strong for Olm 1:1; Megolm groups are hash-ratchet sessions with periodic new sessions (no per-message DH) | Cloud chats: none (server-readable); Secret Chats: MTProto ratchet |
| **Post-compromise security** | **No** DH ratchet → no recovery after device compromise within a session; only new session/re-key helps | Yes: DH ratchet restores security after compromise; SPQR extends to PQ | Yes (Double Ratchet) | Yes for Olm 1:1; limited for Megolm groups until new session | Secret Chats: yes within MTProto design; cloud chats: N/A |
| **Post-quantum protection** | **Partial**: ML-KEM-1024 hybrid in PQXDH root + key wraps (`pqCt` bound by signed transcript); identity keys, signatures and armor remain classical P-256; PQ key not identity-signed; only when peer published PQ key | PQXDH (2023) for key agreement; SPQR Triple Ratchet rolling out since Oct 2025 (ML-KEM-768); public specs | Not described as post-quantum in the Oct 2026 whitepaper reviewed | Standard Matrix E2EE not PQ by default as publicly documented; research ongoing | Not publicly documented as post-quantum |
| **Metadata protection** | **Weak-to-moderate**: server sees social graph, group names/topics/members/roles, timestamps, sizes, kinds, read receipts, presence; no sealed sender; IPs not stored in DB but processed transiently | **Strong**: sealed sender hides sender identity from server; minimal metadata; private groups; phone number can be hidden with usernames | Weak-to-moderate: Meta sees extensive metadata; phone-number-based; address-book uploads | Server sees room membership/events/timestamps; no sealed sender; homeserver operator sees metadata | Cloud chats fully server-visible (content + metadata); Secret Chats protect content only |
| **Group security** | Room key wrapped per member (hybrid PQ when available); `keyEpoch` bump on membership change; **governor-only** new key versions; removed member keeps old keys/history, loses future after rotation; rotation waits for a governor online | Sender Keys distributed over pairwise sessions; group membership hidden from server; automatic rotation | Sender Keys over pairwise sessions; membership managed by server | Megolm sessions per sender, per-epoch rotation on membership change; server holds membership | Cloud chats/groups are server-readable; no E2EE for groups/channels |
| **Backup security** | Optional client-side passphrase-sealed `.ucxpbak` key backup (PBKDF2 210k + AES-GCM); `.ucxpaccount` export now requires password/TOTP and contains no password hash; durability snapshots sealed at rest on server for restore | Signal Secure Backups: opt-in, 64-char recovery key (E2EE); hosted service adds rotating TEE-held key | Optional end-to-end encrypted cloud backups (iCloud/Google Drive) on top of provider storage | Server-side encrypted key backup protected by recovery key | Cloud chat backups are server-held; Secret Chats not backed up |
| **Open-source transparency** | Repository + security docs + audits published; custom protocol **not** independently reviewed by a third-party cryptography team; heavy AI-assisted development | Clients + server open source, long public protocol specs, multiple independent audits | Clients closed-source; protocol whitepaper public | Clients + homeserver open source (Apache-2.0); spec public; many independent audits of Olm/Megolm over years | Clients open source; server closed-source |
| **Infrastructure / deployability** | Self-hostable Next.js + PostgreSQL + Socket.IO relay; no phone number or email required (optional username/alias); zero-knowledge BIP-39 account recovery; single-operator deployment | Operated by Signal Foundation; self-hosting server not supported in production | Operated by Meta; not self-hostable | Federated, self-hostable homeservers (Element/Synapse) | Operated by Telegram; not self-hostable |
| **Usability** | Premium minimal custom UI; messaging, groups, communities, teams (E2EE workspaces), calls (WebRTC), TOTP 2FA, recovery kit; smaller ecosystem, fewer clients, young product | Polished multi-platform apps, mature UX, large ecosystem | Very polished, huge reach | Feature-rich but more complex; federation UX can be rough | Very polished, huge feature set, huge reach |
| **Performance** | Not benchmarked in this pass (no load tests executed); encryption is WebCrypto P-256/AES-GCM with per-message HKDF; 2048-send DIRECT re-key adds occasional wrapped-key uploads | Mature, extensively optimized mobile/desktop clients | Mature, optimized | Depends on homeserver/client | Fast cloud messaging; Secret Chat performance varies |

---

## 2. Where UCXP genuinely does better or differently

These are real, code-backed advantages — narrow but worth stating:

1. **Truthful, self-hostable, user-controlled deployment.** UCXP can run on an
   operator's own PostgreSQL + Node/Next.js host with no phone number, no Meta
   or Telegram account, and no centralized identity provider. Element/Matrix is
   the only competitor here that is also self-hostable; Signal, WhatsApp and
   Telegram are not.
2. **Zero-knowledge account recovery.** A 24-word BIP-39 phrase derives a
   client-side wrap of the full key bundle and a one-way verifier fingerprint
   the server can check but cannot invert (`/api/auth/recovery`, `/api/auth/reset`).
   Signal's Secure Backups require keeping a 64-character recovery key;
   WhatsApp depends on cloud providers; Telegram has no comparable E2EE-key
   recovery for secret chats. UCXP's recovery design is genuinely user-friendly
   for an E2EE product — provided the phrase is kept safe.
3. **Post-quantum hybrid wraps on every key distribution path.** When a peer
   publishes ML-KEM-1024, X3DH roots, group room-key wraps and identity-rotation
   wrapped keys all carry an ML-KEM ciphertext mixed into the KEK; rotation
   preserves or generates the PQ pair and stores `pqCt`. Signal's PQXDH predates
   UCXP's effort and now includes SPQR (stronger overall), but UCXP applies
   hybrid PQ to group and rotation wraps as well. WhatsApp and Telegram have no
   comparable public PQ story; Matrix is still catching up.
4. **E2EE team workspaces with epoch enforcement.** Team channels have
   per-workspace E2EE keys, server-assigned epochs, `rotationRequired`
   enforcement on restore, and member-specific wraps. Consumer messengers do
   not ship an equivalent workspace/team model.
5. **Security engineering transparency during this pass.** This repository
   includes an explicit threat model, cryptographic architecture, privacy
   architecture, incident response, deployment security guide, two independent
   read-only audits + a third re-audit of the fixes, and an honest competitor
   comparison. Most competing products do not publish a comparable self-critical
   document set for a single release (though Signal/Matrix publish protocol
   specs and audits).
6. **Smaller metadata surface in one respect.** UCXP does not require a phone
   number and does not upload address books; accounts are username/handle based
   (an optional private sign-in alias may be set).

---

## 3. Where UCXP is clearly behind

1. **No Double Ratchet.** UCXP's hash ratchet retains the session seed on the
   device; a device compromise exposes the current session, and there is no DH
   ratchet step, so there is **no post-compromise security**. Signal and
   WhatsApp have had this for years; Signal's SPQR adds a PQ ratchet.
2. **Weaker metadata protection.** Signal has sealed sender and minimizes
   metadata by design. UCXP's server sees who talks to whom, group rosters,
   timestamps, sizes, message kinds, read receipts and presence. "A government
   cannot get anything" is false for metadata; only message plaintext and
   private keys are out of reach.
3. **Post-quantum is partial and classical-authenticated.** ML-KEM-1024 protects
   the handshake and wraps when both sides have published PQ keys, but identity
   signatures, fingerprint/SAS, and the E4 armor layer remain P-256. Signal's
   PQXDH + SPQR is more complete and publicly specified.
4. **Custom protocol with no third-party cryptographic audit.** "UCXP-MEGOLM-v2"
   and the E4 armor layer are custom. They have internal tests, PQXDH vectors and
   AI-driven independent code audits, but no published academic/third-party
   protocol review. Signal, Matrix/Olm and (to a lesser degree) MTProto have
   years of public scrutiny.
5. **Group security trade-offs.** Removed group members keep old room keys and
   old history (same as Matrix Megolm stock behaviour), rotation requires a
   governor (OWNER/ADMIN) to be online, and there is no sender-key automatic
   rotation schedule beyond the 65,536-128 ceiling. Signal re-keys automatically
   and hides group membership from its server.
6. **Replay and legacy paths.** A valid ciphertext replayed under a new server
   message id within the same session would decrypt again; legacy v0 static
   roots, legacy static-ECDH media keys, legacy 310k vaults and the chunked
   large-file engine's legacy DIRECT media key remain for backward
   compatibility.
7. **Ecosystem, platform maturity and performance evidence.** Signal and
   WhatsApp have mature mobile/desktop clients, large user bases and years of
   performance work. UCXP has no executed load tests at 100/500/1,000
   connections, no browser E2E in this pass, no mobile app-store hardening
   evidence in this pass, and a much smaller security community.
8. **Dependency/CI posture only just established.** CI security workflow and
   automated crypto regression tests were added in this pass. Mature messengers
   have years of continuous fuzzing, external audits and bug-bounty history.
9. **Legacy/at-rest team messages.** Old `sealed-v1` team messages are
   server-readable (at-rest only) and remain readable; only new `e2ee-v1` rows
   are E2EE. Competitors never had a plaintext-era team mode.

---

## 4. Honest overall verdict

| Question | Answer |
|---|---|
| Is UCXP as secure as Signal overall? | **No.** Signal has a stronger protocol (PQXDH + Double Ratchet + SPQR), sealed-sender metadata protection, mature implementations, and years of independent review. |
| Is UCXP better than Telegram for private messaging? | **Yes for personal/group/team content**, because E2EE is the default for those chats in UCXP while Telegram cloud chats are server-readable and Secret Chats are opt-in. Telegram remains far more polished and widely used. |
| Is UCXP comparable to Element/Matrix? | **Roughly comparable in architecture** (self-hostable, Megolm-style group sessions, per-device keys), with UCXP adding PQ hybrid wraps and team workspaces, while Matrix has stronger cross-signing, federation and a longer audited history. |
| Can UCXP claim "quantum-safe"? | **No.** Claim "hybrid post-quantum handshake and key wraps when the peer has a PQ key; classical authentication remains." |
| Can UCXP claim "governments cannot get anything"? | **No.** They cannot get message plaintext or private keys from the server (assuming no client compromise), but they can get metadata, ciphertext, public keys, password hashes, sealed blobs; a device compromise exposes the current session until rotation; a compromised server can serve modified client code and attempt key substitution (mitigated by bundle↔directory binding and safety-code verification). |
| Where can UCXP genuinely compete? | Self-hosted/privacy-first deployments that need zero-knowledge recovery, E2EE team workspaces and PQ hybrid wraps without phone-number identity. That is a real niche — not a claim of beating Signal. |

---

## 5. What would be required for parity with Signal

1. Replace the hash-ratchet seed model with a maintained Double Ratchet (and
   ideally a PQ ratchet like SPQR), or integrate a vetted implementation.
2. Add sealed sender / metadata minimization (private contact discovery,
   encrypted group metadata, minimal retention, padded envelopes beyond current
   buckets).
3. Complete PQ authentication: PQ identity signatures (ML-DSA) or a hybrid
   signature scheme, and bind the ML-KEM public key into the identity signature.
4. Publish protocol specifications and commission independent third-party
   cryptographic and application audits.
5. Verified builds and reproducible releases, plus bug-bounty/continuous fuzzing
   and stored evidence from executed DB/E2E/load suites.
6. Automatic group re-keying without requiring a governor online, and stronger
   removed-member forward secrecy.

Until then, UCXP should describe itself as a **self-hostable, zero-knowledge
recovery, PQ-hybrid E2EE messenger with a custom, unaudited protocol** — with
the limitations in this document and `docs/security/THREAT-MODEL.md` stated
wherever security is marketed.

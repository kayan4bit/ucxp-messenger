# Security Policy — UCXP Messenger

**Supported versions.** Only the deployment that reports the latest commit on
[`/api/build-info`](docs/REPRODUCIBLE-BUILDS.md) is supported. Older builds may
contain fixed vulnerabilities and should be redeployed.

## Reporting a vulnerability (coordinated disclosure)

Please **do not** open a public GitHub issue for security problems.

1. **Preferred — GitHub private vulnerability reporting** on this repository
   ("Security" → "Report a vulnerability"). This keeps the report private until
   a fix is released.
2. **If that is unavailable:** open a minimal public issue containing only the
   words `security report` and a way to contact you. The maintainers will reply
   with a private channel. Do not include any technical detail in the public issue.

Include, where possible: the affected component or route, a reproduction
recipe, the impact you observed, and whether the issue is exploitable without
an account.

### What to expect

| Step | Target time |
|---|---|
| Acknowledgement of your report | 3 business days |
| Initial triage and severity assessment | 7 business days |
| Fix or mitigation released | 30 days for High/Critical, best effort otherwise |
| Public disclosure (with credit, unless you prefer otherwise) | After the fix is deployed |

Reports are triaged with **CVSS v4.0** (CVSS v3.1 vectors in older reports are
kept for continuity). High and Critical reports take precedence over feature
work.

### Safe-harbour rules

- Test only against your own accounts and data. Never access another user's
  conversations, keys or metadata.
- No denial-of-service, spam, or automated credential guessing.
- Do not exfiltrate data beyond the minimum needed to prove the issue, and
  delete anything you did copy after the fix is confirmed.
- Researchers acting in good faith within these rules will not be pursued
  legally for the access that was necessary to demonstrate the issue.

### Out of scope

- Self-XSS or issues that require the victim to install malicious browser extensions.
- The hosting platform's own infrastructure (report those to the platform).
- "Missing" features that are documented limitations (see
  `docs/SECURITY-PROPERTIES.md` and `docs/security/THREAT-MODEL.md`), unless the
  documentation is wrong about them.

## What UCXP does and does not protect

A precise, evidence-backed description lives in `docs/SECURITY-PROPERTIES.md`
and `docs/security/`. The short version (updated 2026-12-28):

- **Personal direct messages** use a PQXDH-style handshake (P-256 triple-DH,
  plus ML-KEM-1024 when the peer has a PQ key) over signed prekey bundles that
  are bound to the peer's directory identity, followed by a **one-way
  HMAC-SHA256 hash ratchet** (`UCXP-MEGOLM-v2`) with an E4 armor layer. The
  server stores ciphertext only. This is **not** a Double Ratchet: there is no
  DH ratchet and therefore no post-compromise security; the session seed is
  kept locally for catch-up, and DIRECT sessions are re-keyed every 2048 sends.
- **New direct conversations (created from 2026-12-28)** never use the legacy
  deterministic static-ECDH root; only older v0 conversations may still fall
  back to it for read compatibility. DIRECT media keys derive from the current
  session seed (legacy static-ECDH media key remains as a decrypt fallback and
  in the large-file chunked engine).
- **Why we can't hand over message content.** The server holds no message
  plaintext and no private E2EE keys. That does **not** mean "governments get
  nothing": the operator still has metadata (who talks to whom, group rosters,
  timestamps, sizes, message kinds, read receipts, presence), ciphertext,
  public keys, password hashes and sealed key blobs. A compromised device or a
  malicious server serving modified JavaScript is outside what E2EE alone can
  stop. See `docs/security/THREAT-MODEL.md`.
- **Group conversations** use a random 32-byte room key wrapped per member
  (hybrid ML-KEM-1024 when the member published a PQ key). Membership changes
  bump `keyEpoch`; only an OWNER/ADMIN (or the earliest member of a legacy
  group) may publish a new key version, so rotation waits for a governor to be
  online. Removed members keep old keys and old history, and lose future
  messages once rotation lands. There is no automatic group rotation schedule
  before the 65,536-128 ceiling.
- **Team workspaces** are end-to-end encrypted (`e2ee-v1`) with per-workspace
  key epochs and member-specific key wraps (`docs/TEAMS-E2EE.md`). Legacy
  `sealed-v1` team rows are encrypted at rest only and remain server-readable.
- **Media**: images are EXIF/GPS-stripped client-side before encryption; media
  is AES-GCM encrypted client-side. GROUP media uses the room key; DIRECT media
  uses a session-seed-derived key (legacy fallback as above).
- **Calls** use WebRTC; signaling (SDP/ICE) goes through the relay, media is
  DTLS-SRTP (browser stack). "IP Shield" filters local host candidates while
  on, but public IPs are still exposed unless a TURN-only relay is deployed.
- **Metadata**: the server stores social graph, group names/topics/roles,
  timestamps, message kinds, read receipts and presence. No IP column is
  stored; IP addresses are processed transiently for rate limiting. See
  `docs/METADATA-PROTECTION.md` and `docs/security/PRIVACY-ARCHITECTURE.md`.
- **Account recovery / backups**: a 24-word BIP-39 kit seals a copy of the key
  bundle client-side; the server stores only a one-way verifier fingerprint.
  Key backups (`.ucxpbak`) are sealed with a user passphrase (PBKDF2 210k).
  The `.ucxpaccount` export now requires password (+ TOTP) and contains **no**
  password hash. Forgotten password + lost recovery phrase = keys gone; there
  is no server back door.
- **Identity rotation and re-provisioning** require the account password (and
  TOTP when enabled). Self-recovery rows use a dual-key wrap (identity +
  signing private keys), not the static identity KEK.
- **Neither the account owner nor the operator can read message plaintext.**

## Known limitations (honest)

- **No Double Ratchet** → no post-compromise security; a device compromise
  exposes the current session until re-key/identity rotation. A valid
  ciphertext replayed under a new server message id within the same session
  would decrypt again (dedupe relies on server message ids).
- **Post-quantum protection is partial**: ML-KEM-1024 hybrid handshake and key
  wraps when a peer published a PQ key; identity signatures, fingerprints and
  armor remain classical P-256; the PQ public key is not identity-signed. Do
  not market UCXP as "quantum-safe".
- **Metadata is visible** to the server/relay; there is no sealed sender.
- **Peer key-change warning** is enforced on bundle mismatch at handshake time
  and in the verification modal, but there is no automatic per-message
  "identity changed" banner derived from key transparency for peers.
- **A malicious/compromised server** can still serve modified client code and
  attempt key substitution; bundle↔directory identity binding and safety-code
  verification mitigate the latter, and independent reproducible builds /
  client integrity are not solved.
- **Operator responsibilities**: set a real `UCXP_AT_REST_KEY` (64 hex or
  32-byte base64; weak passphrases are refused unless the legacy flag is set),
  keep `DATABASE_URL` / sync tokens / VAPID keys out of git, rotate any
  database URL that was ever pasted in chat or logs, and back up `.machine-key`
  / the at-rest key separately from database backups.
- **Dependency audit is point-in-time**: `npm audit` reported 0 vulnerabilities
  on 2026-12-28 after the hardening pass; re-check continuously.
- **DB-backed test suites, browser E2E and load tests were not executed** in
  the 2026-12-28 sandbox (no test database). See
  `docs/audit/SECURITY-REGRESSION-RESULTS.md`.
- Platform trackers outside the application (OS, browser, network) are out of
  the project's control.
- See the independent audits in `docs/audit/` and the remediation status in
  `docs/audit/SECURITY-REMEDIATION-REPORT.md`. Historical audit files are kept
  unchanged; that report supersedes their status columns.

## Security documentation index

- `docs/security/THREAT-MODEL.md`
- `docs/security/CRYPTOGRAPHIC-ARCHITECTURE.md`
- `docs/security/KEY-MANAGEMENT.md`
- `docs/security/E2EE-VERIFICATION.md`
- `docs/security/PRIVACY-ARCHITECTURE.md`
- `docs/security/SECURITY-TESTING.md`
- `docs/security/INCIDENT-RESPONSE.md`
- `docs/security/DEPLOYMENT-SECURITY.md`
- `docs/audit/SECURITY-REMEDIATION-REPORT.md`
- `docs/audit/SECURITY-REGRESSION-RESULTS.md`
- `docs/audit/COMPETITOR-COMPARISON.md`

# UCXP Messenger — Threat Model

Last reviewed: 2026-12-28. Scope: the UCXP Messenger web/standalone app in this
repository (personal messenger, groups/communities, teams workspace, realtime
relay, remote vault relay). This model describes what the system protects, who
it protects against, and — just as important — what it cannot protect.

---

## 1. Assets

| Asset | Where it lives | Protection goal |
|---|---|---|
| Message plaintext | Client memory only | Confidentiality, integrity, authenticity |
| Attachments, images, audio/video messages, chunked files | Ciphertext in DB/disk + client cache | Confidentiality, integrity |
| Team channel message content | `e2ee-v1` ciphertext in DB; legacy `sealed-v1` at-rest | Confidentiality (new), integrity |
| Identity private keys (ECDH/ECDSA), PQ private key | Password-sealed vault blob (server) + device-sealed local storage | Confidentiality |
| Password | scrypt2 hash on server; plaintext only at login/reauth | Confidentiality |
| Session seeds / room keys / ratchet states | Device-sealed local storage; wrapped rows opaque on server | Confidentiality, integrity |
| Prekey private halves | Device-sealed prekey store | Confidentiality |
| Recovery phrase + key backup passphrase | User only (never transmitted) | Confidentiality |
| TOTP secret | Server, sealed with at-rest key | Confidentiality |
| Durability ledger / account snapshots | Server DB (+ optional remote relay, sealed) | Integrity, availability; erasure on delete |
| Account metadata | Server DB: usernames, display names, profile, public keys, contacts, conversation membership, message timestamps/kinds/TTLs, read times, push subscriptions, session metadata | Privacy (minimized, but visible to operator) |
| Operational secrets (`UCXP_AT_REST_KEY`, `UCXP_SYNC_TOKEN`, DB credentials, VAPID keys, TURN creds) | Environment / secret manager | Confidentiality |
| Service availability | App server + DB + relay | Availability |

---

## 2. Trust boundaries and components

1. **Client endpoint (trusted for plaintext).** Browser or Capacitor webview.
   Holds unsealed keys in memory after password unlock. If the endpoint is
   compromised, E2EE is defeated for that user's readable messages.
2. **Network (untrusted).** TLS is assumed enforced by the deployment reverse
   proxy; app-level same-origin checks and session cookies guard CSRF.
3. **Application server (honest-but-curious by design).** Sees plaintext
   metadata, ciphertext, public keys, wrapped key blobs, sealed vault blobs,
   password hashes, contacts, and can modify/delete data and serve client JS.
   It must not be able to read message/media content.
4. **Database / storage (semi-trusted).** Contains ciphertext, credential
   hashes, sealed vaults, key wraps, public keys, metadata. DB compromise must
   not yield message plaintext or private keys (except via offline guessing of
   PBKDF2-sealed vault blobs if the password is weak).
5. **Realtime relay (`mini-services/erkama-realtime`).** Authenticates sockets
   with session tokens, enforces conversation membership (TTL re-check +
   immediate revoke), routes ciphertext, presence and call signaling. Sees
   message ciphertext, conversation ids, presence, call events/SDP/ICE. Not
   trusted with plaintext.
6. **Remote vault relay + operator machine.** Receives sealed account snapshots
   (and DELETED tombstones) from the app over an authenticated channel; stores
   only sealed payloads. Replay into the app is create-only and tombstone-aware.
7. **Push service.** Receives metadata-only push payloads (no message text in
   push body). Provider sees subscription endpoint + timing.
8. **WebRTC peers / STUN / optional TURN.** Call media flows P2P via
   DTLS-SRTP; STUN reveals public IP to peers; TURN (if configured) relays
   encrypted media and sees IPs.
9. **Third-party code supply chain.** npm dependencies (`next`, `sharp`,
   `socket.io`, `@noble/post-quantum`, Prisma, etc.), browser WebCrypto, CDN/
   fonts if configured. Not covered by app crypto.

---

## 3. Adversaries and outcomes

| # | Adversary | Capabilities | What they can do | What still protects the user | Residual risk |
|---|---|---|---|---|---|
| A1 | Passive network observer | Record TLS traffic (not decrypt TLS), observe sizes/timing | Traffic analysis, endpoint identification via SNI/IP | TLS; fixed-bucket padding on ratchet plaintext; E2EE | Metadata (who/when/size buckets); TLS termination at operator |
| A2 | Active network attacker / MITM on transport | Modify/inject packets, strip/alter handshake payloads | Attempt downgrade, key substitution, replay | TLS; prekey signatures; bundle↔directory identity binding (ISA-004); v2 transcript binds `pqCt`; envelope ECDSA; GCM AAD | If TLS is terminated by a compromised operator (A5), app-level checks are the only barrier |
| A3 | Curious server operator / DB read access | Read all DB rows, logs, sealed snapshots, wrapped keys | Learn social graph, metadata, ciphertext, password hashes, public keys; offline-guess weak passwords against vault blobs | Messages/media/team `e2ee-v1` content unreadable; vault/PQ private keys sealed; privacy fields minimized; credentials/private keys removed from JSONC mirrors (ISA-001); export omits passwordHash (ISA-010) | Metadata, ciphertext analysis, password guessing, key-change visibility |
| A4 | Malicious/compromised server (active) | Serve modified JS, alter directory, withhold/drop, replay snapshots, inject rows | Backdoor future clients; attempt key substitution; denial of service; resurrect/tamper accounts | Client bundle↔directory key binding + fingerprint verification (TOFU) + key-transparency log detect key swaps *if* user verifies; vault-sync replay refuses overwrite (ISA-002); tombstones durable (ISA-011); signed messages detect ciphertext tampering | **Compromised served JavaScript defeats E2EE for future loads** (no reproducible builds yet); unverified first contact (TOFU) can be MITMed by a malicious server; availability |
| A5 | Account takeover via stolen session token / XSS | Call APIs as user within session | Read user's own chats from that client, change data, attempt identity swap | Identity rotation/reprovision/export now require password (+TOTP) re-auth (ISA-003/010); session revocation; CSP/headers; origin checks; lockout | Existing session can read current chats/devices' data (same endpoint authority) until revoked |
| A6 | Credential stuffing / brute force | Guess passwords online or offline | Online: lockout after 5 failures/15 min (counter no longer resets on lock, ISA-014); offline: scrypt2 / PBKDF2 600k | Strong password requirement, rate limits, TOTP | Weak passwords remain guessable offline if DB + vault leak |
| A7 | Another user / revoked group member | Legit account; was in group/team; tries cross-account access or post-removal reads | Probe IDOR, read cached old keys, replay old ciphertext rows | Membership checks on every route; realtime room revocation (immediate + TTL); wrapped keys removed; new group key epoch/rotation governor-only (ISA-008) | Removed member retains old room keys/history by design; can read future traffic only if remaining members fail to rotate (rotation waits for governor online); removed team member holds old epoch until manager bootstraps |
| A8 | Malicious group/community member | Member with keys | Publish bogus new room key version (DoS), spam, poison wraps | New group versions restricted to OWNER/ADMIN/earliest member (ISA-008); split-brain conflict guard; rate limits | A governor can still DoS the room or see group traffic (they hold the key); plain members can still wrap current version/join |
| A9 | Prekey harvester | Authenticated account probing `/api/prekeys` | Drain one-time prekeys, enumerate bundles | OTK consumed only when requester shares a conversation with target + 10/hour/pair (ISA-008); global prekeys rate limit; 3-DH fallback still secure | Signed prekey is public; metadata of who is registered |
| A10 | Device thief / lost laptop | Possession of unlocked or locked device | Read local storage, cached plaintext in memory, localStorage blobs | Unsealed vault sealed under non-extractable IndexedDB key; session/token/nonce caches device-sealed; panic wipe/duress PIN revokes sessions; screens/log out on password change | Unlocked device or live memory = full access to that user's messages; IndexedDB fallback plaintext if unavailable |
| A11 | Government / legal compulsion of operator | Subpoena/warrant for data, code, or operator assistance | Obtain DB contents, logs, sealed blobs, metadata, hashes; compel code change to serve backdoored client | Content is ciphertext the operator cannot decrypt; no plaintext storage; no key escrow; no IP-address table in app DB; erasure tombstones purge credential history; transparency-friendly architecture | **Operator can hand over metadata, ciphertext, password hashes, public keys, account/social graph, push endpoints; can be compelled to log future metadata or modify the served client.** UCXP is not "nothing to give": it minimizes content exposure, not metadata or future-client trust |
| A12 | Coercion of the user | Compel password/device | Unlock user's own account | Duress PIN (panic wipe, revokes sessions), recovery kit separation | Coerced unlocked device reveals that user's chats; no cryptographic deniability |
| A13 | Harvest-now-decrypt-later quantum adversary | Record ciphertext/handshakes now; decrypt later with CRQC | Break ECDH P-256 (and AES-128/SHA-256 margins) | PQXDH root with ML-KEM-1024 when both sides have PQ keys → root requires breaking both; hybrid wraps when recipient published PQ key; v2 transcript prevents stripping `pqCt` | **Not fully post-quantum:** identity/signature keys and DIRECT armor are classical P-256; legacy v0 static sessions, classical-only wraps (peers without PQ keys), team E2EE, and key-backup/recovery KDFs are not PQ-hybrid; ML-KEM public key is not identity-signed |
| A14 | Malicious insider / rogue admin | App-level privileges, DB writes, key transparency access | Ban/delete users, read metadata, attempt account replacement | E2EE content unreadable; reauth for sensitive identity ops; vault-sync create-only; ledger hash chain; audit security events | Admin can disrupt availability and read metadata; can write DB rows; cannot read plaintext without client keys |
| A15 | Supply-chain attacker | Compromise npm dep, build pipeline, or browser | Backdoor client or server | Lockfile pinned, `npm audit` 0 known vulnerabilities (2026-12-28), unused vulnerable deps removed, dependency overrides, CI checks, no postinstall scripts reviewed | New 0-days, compromised maintainer accounts, build environment compromise |
| A16 | Spammer / abusive caller / DoS | Flood HTTP/WS, huge bodies, reset sockets, fake pairing | Resource exhaustion, queue filling, crashes | Rate limits (login, pair request per-IP + global cap, keys, prekeys, messages, account reauth), bounded bodies, Socket.IO payload cap, connection error handlers (CVE-2026-160211 mitigation) | Volumetric DDoS at network edge is out of app scope; no load tests executed yet for 100/500/1000 concurrency |

---

## 4. Metadata exposure (what UCXP still sees)

The server (and DB) can observe and store, by design:

- Account identity: username, display name, bio, avatar, accent, public keys
  (IK, signing, PQ), status, `createdAt`, throttled `lastSeenAt` (minute-level,
  subject to privacy settings).
- Contacts (owner→target edges), conversation and group membership, roles,
  group name/topic/avatar/join code, key epochs, message counts.
- Per message: conversation id, sender id, kind (TEXT/IMAGE/FILE/VOICE/…),
  ciphertext, iv, ECDSA signature, reply link, TTL/expiry timestamps,
  `createdAt`/`editedAt`/`deletedAt`, read state (per-user lastReadAt).
- Media metadata: owner id, size/length, storage paths, upload sessions,
  timestamps, conversation linkage, and a generic `mimeType` column
  (default `application/octet-stream`). The real MIME type, file name and
  caption travel inside the encrypted message metadata.
- Presence/typing/read receipts via the realtime relay while connected.
- Session/device metadata: hashed session token, coarse device class, expiry,
  hashed device token (ban enforcement), new-device security events.
- Call metadata: caller/callee ids, conversation id, call id, timing, SDP/ICE
  blobs routed by relay (media itself P2P DTLS-SRTP).
- Push subscription endpoint + keys; notification payloads are metadata-only.
- IP addresses: **not stored in the application database**; the app extracts
  the client IP transiently for in-memory rate limiting (`checkRate`) and abuse
  controls. Reverse proxy/gateway/CDN logs (outside app code) will normally
  contain IPs unless disabled by the operator.
- Errors/audit events: security event kinds and text (no plaintext message
  content, no passwords/tokens); server console logs contain operational
  messages; logs should be access-controlled.

What the server cannot see: message plaintext, media plaintext, team `e2ee-v1`
plaintext, private keys, recovery phrase, key backup passphrase, room keys,
session seeds, user passwords (only hashes), TOTP secret plaintext (sealed at
rest, readable by server process during verification — not E2EE).

Traffic analysis: ciphertext length buckets (256 B … 16 KB then +4 KB steps for
text envelopes) and media sizes/timing remain visible. Presence, read receipts
and typing indicators reveal activity patterns if enabled.

---

## 5. Security assumptions

1. TLS is correctly terminated and enforced end-to-end to the app by the
   deployment; HSTS/proxy configuration is operator-managed.
2. The user's device/browser and WebCrypto are not compromised; the password,
   recovery phrase, and backup passphrase are chosen with adequate entropy.
3. The served client code is the code from this repository (no malicious
   server-side injection/replacement). Reproducible builds/client attestation
   are future work.
4. Users verify fingerprints out-of-band for high-assurance contacts; TOFU
   applies to unverified contacts (key-transparency chain + modal key-change
   warnings are detection aids, not a substitute for verification).
5. `@noble/post-quantum` ML-KEM-1024, WebCrypto P-256/AES-GCM/HKDF/PBKDF2 and
   SHA-256 behave as specified; random source is the platform CSPRNG.
6. Database uses least-privilege credentials; at-rest key (`UCXP_AT_REST_KEY`
   or `db/.machine-key`) and `UCXP_SYNC_TOKEN` are strong and kept out of
   backups/source. Backup script now excludes `.machine-key`, `sync/`,
   `uploads/`.
7. New deployments set `UCXP_AT_REST_KEY` (64 hex or 32-byte base64) so
   ephemeral hosts do not orphan sealed snapshots; weak passphrases are
   refused by code unless legacy flag is set.
8. Prisma DB is PostgreSQL in production; local SQLite fallback, JSONC mirrors
   and durability ledger paths are for persistence, not additional crypto.

---

## 6. Explicitly out of scope

- Compromised endpoint (malware, malicious extension, rooted device, keylogger,
  screen capture) before or after unlock.
- A malicious operator modifying the served JavaScript bundle; browser 0-days;
  npm/registry/build-chain compromise; hardware/firmware backdoors.
- Network-level censorship or volumetric DDoS beyond app rate limits.
- Legal/political outcomes of compelled disclosure; UCXP reduces what can be
  disclosed (no plaintext content, no escrowed keys, no IP table) but cannot
  make metadata or account existence disappear.
- Call media beyond browser WebRTC DTLS-SRTP: no custom insertable-streams /
  double E2EE layer; signaling server could theoretically tamper with SDP
  fingerprints; no anonymous calling; TURN is optional/off by default and IP
  Shield only hides LAN host candidates, not public reflexive IPs.
- Physical coercion or "rubber-hose" cryptanalysis.
- Third-party services (push providers, STUN servers, Cloudflare/other CDN if
  deployed, database host).

---

## 7. Honest answers to "can you give governments anything?"

- **Message and media content:** No plaintext exists on the server. The
  operator can disclose only ciphertext, public keys, key wraps, sealed vaults,
  password hashes, and metadata. Without client keys, content is not readable
  (subject to A13 quantum caveats and A6 weak passwords).
- **Metadata:** Yes — account identifiers, contacts, conversation membership,
  timestamps, sizes, session metadata, push endpoints, sealed backups. The app
  minimizes and avoids storing IPs, raw user agents, geolocation, and message
  content in logs, but metadata remains disclosable and useful for social-graph
  analysis.
- **Future compromise:** A government can compel the operator to log more or to
  serve modified client code; UCXP cannot technically prevent that while the
  app is centrally served. Self-hosting + independent client builds + fingerprint
  verification reduce this risk.
- **No warrant canary, no "we cannot comply" claim:** none is made here.

---

## 8. Hardening applied in the 2026-12-28 pass (threat-relevant)

| Threat | Change |
|---|---|
| Plaintext-adjacent credential leaks in mirrors (A3) | ISA-001: JSONC user/team mirrors drop password hashes and vault/key-backup blobs |
| Snapshot replay overwriting newer accounts (A4/A14) | ISA-002: vault-sync restore is create-only; ID/username collision refused |
| Resurrected deleted accounts (A4/A11) | ISA-011: vault-sync DELETED writes durable tombstone (even without live row), purges rows |
| Hijacked session rotating identity/exporting secrets (A5) | ISA-003/010: rotation, reprovision and recovery export require password + TOTP when enabled; export is POST and omits passwordHash |
| Server substituting prekey bundles (A2/A4) | ISA-004: bundle identity/signing keys must equal directory keys; loud failure, no silent static fallback |
| Static root / static media allowing later IK compromise to decrypt sessions (A10/A13) | ISA-006: dual-key self-recovery wrap; no static root for new chats (legacy v0 read-compat only); seed-derived DIRECT media key with legacy fallback; DIRECT re-key every 2048 sends |
| Pairing queue flood / OPK drain / non-governor key rotation (A9/A16) | ISA-007 per-IP pairing limit; ISA-008 OTK shared-conversation + per-pair limit, governor-only new group versions |
| Backups leaking secrets (A10/A11) | ISA-012: backup excludes `.machine-key`, `sync/`, `uploads/`, `umask 077` |
| Login lockout reset granting fresh guesses (A6) | ISA-014: failed counter persists across lockdown |
| Deleting account destroys peer's history (availability) | ISA-018: DIRECT conversation preserved for peer |
| Shared media asset deletion (integrity) | ISA-019: reference-count check before asset purge |
| Weak at-rest passphrase (A11/A3) | ISA-020: 256-bit key required; legacy passphrase opt-in flag |
| Socket.IO crash on aborted handshake (CVE-2026-160211) (A16) | Connection `error` handlers on relay + control server |
| Dependency CVEs (A15) | sharp ≥0.35.6, overrides deepmerge-ts/effect/terser, removed unused vulnerable deps; `npm audit` = 0 |

See `docs/audit/SECURITY-REMEDIATION-REPORT.md` for finding-level status and
`docs/audit/SECURITY-REGRESSION-RESULTS.md` for executed tests and limitations.

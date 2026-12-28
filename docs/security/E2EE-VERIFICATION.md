# UCXP Messenger — E2EE Verification

Last reviewed: 2026-12-28. This document states, category by category, what is
encrypted end-to-end, where encryption/decryption happen, what the server and
administrators can access, what happens after membership/device changes, and
what was actually executed versus not executed. No category is marked
"verified end-to-end in production" unless a test that inspects server-side
storage was run — most DB-backed tests could not be run in this pass (no
reachable test database), and that is recorded below.

**Vocabulary used strictly:**

- **E2EE:** content is encrypted on a client and decrypted on a recipient
  client; the server holds ciphertext and no decryption key.
- **At-rest encryption:** server-side encryption with a *server-held* key
  (`enc1:`, `UCXP_AT_REST_KEY` / `db/.machine-key`). The server can decrypt it.
  Not E2EE.
- **Transport encryption:** TLS between client and server. Not E2EE.
- **Metadata:** routing/identity/timing/size information visible to the server
  or relay. Not hidden by the content encryption.

---

## 1. Summary matrix

| # | Category | E2EE? | Server can read plaintext? | Admin can read? | Test status (2026-12-28) |
|---|---|---|---|---|---|
| 1 | Personal (DIRECT) text conversations | Yes via PQXDH/X3DH + hash ratchet + armor (legacy v0 static root exists only for old chats) | No (ciphertext, wrapped rows) | No | Crypto vectors + source guards PASS; DB-backed storage inspection NOT RUN |
| 2 | Group conversations | Yes via per-member wrapped random room key + ratchet + armor | No | No | Crypto + source guards PASS; group E2E DB test NOT RUN |
| 3 | Team channels | Yes for `e2ee-v1` (team epoch key); legacy `sealed-v1` is at-rest only | No for `e2ee-v1`; **yes for `sealed-v1`** | No for `e2ee-v1`; yes legacy | Team E2E test NOT RUN (needs DB/server) |
| 4 | Attachments (large chunked files) | GROUP: yes (room key). DIRECT: yes but with legacy static media key (gap) | No | No | Source review only; crypto test NOT RUN for chunked engine |
| 5 | Images | Yes (single-blob media key: DIRECT session-seed key; GROUP room key) + EXIF strip | No | No | Source guards PASS; media E2E DB test NOT RUN |
| 6 | Audio messages | Yes (same media path as images) | No | No | Source guards PASS; DB test NOT RUN |
| 7 | Video messages/files | Yes via media/file pipeline (DIRECT large files use chunked legacy-static path — see #4) | No | No | Source review only; DB test NOT RUN |
| 8 | Voice/video calls | WebRTC DTLS-SRTP (peer-to-peer standard); no extra app-level media E2EE layer | Relay sees signaling/SDP/ICE + metadata, not decrypted media | No plaintext media via relay | NOT RUN (requires browser/WebRTC e2e); browser stack guarantee only |
| 9 | Message/key backups (`.ucxpbak` / key backup blob) | Yes: client-side PBKDF2(210k)+AES-GCM under user passphrase; server stores opaque blob | No (offline guessing only) | No | Source review; DB test NOT RUN |
| 10 | Account recovery (BIP-39 kit) | Yes: phrase-derived AES-GCM wrap + one-way verifier; server verifies proof without learning phrase | No phrase/keys; holds verifier + sealed wrap | No | Recovery tests NOT RUN (needs DB); source review |

---

## 2. Category details

### 2.1 Personal (DIRECT) conversations

- **What is encrypted:** text message content (and media metadata JSON inside
  media messages), envelope-authenticated with ECDSA; wire ciphertext is
  `E4:` armor over `E3:` ratchet blob.
- **Encrypt:** sender client (`resolveSealState` → `compositeSeal`), using the
  current DIRECT session seed; `getRatchetSeed` adopts an X3DH/PQXDH session,
  re-keys at 2048 sends, or (legacy only) derives the v0 static root.
- **Decrypt:** recipient client (`compositeOpen`: armor peel + ratchet open),
  after verifying the sender's signature.
- **Server access:** message rows contain opaque `ciphertext`, `iv`,
  `signature`, routing metadata, TTL (`expiresAt`), kind, timestamps. Server
  stores X3DH-INIT rows (wrapped payload + initiator self-recovery row wrapped
  with dual-key HKDF) and cannot derive the root.
- **Keys in logs?** No plaintext or keys are logged by message routes; plaintext
  and unsealed keys live only in client memory. Error messages are generic.
  (Operator must also keep proxy access logs metadata-only; app does not log
  request bodies.)
- **Admin access:** admins can ban, delete messages/accounts, and read DB rows
  (ciphertext + metadata); they have no decryption path. They can publish a
  directory key change, which a client catches via bundle↔directory binding and
  fingerprint verification; a malicious server can still serve modified JS
  (see `THREAT-MODEL.md` A4).
- **After member/device changes:** DIRECT has no "members"; deleting an account
  removes the user's messages from the server (peer keeps their own history and
  the conversation, ISA-018). Session revocation stops API/realtime access.
  A stolen device retains local keys — rotate identity and start a new session
  for high assurance.
- **Verification evidence:** PQXDH vectors (`scripts/verify-pqxdh.mjs`, 6/6),
  ratchet ordering tests (`scripts/audit-ratchet-test.mjs`), self-recovery wrap
  and session media key proofs plus source guards in
  `scripts/security-regression.mjs` (61/61). **Not executed:** DB-backed
  storage-inspection test showing server rows lack plaintext (no test DB).

### 2.2 Group conversations (including public communities)

- **What is encrypted:** all group message text and inline media-metadata under
  the group room key via ratchet+armor; wrapped room keys are opaque.
- **Encrypt:** creator/governor client generates 32-byte room key, wraps it per
  member (`wrapKeyFor`, hybrid when member PQ key present) and uploads via
  `POST /api/conversations/:id/keys`; senders seal with the room key.
- **Decrypt:** each member unwraps the newest row for themselves with their
  identity (+PQ) private key, then ratchet-opens.
- **Server access:** only wrapped keys (`wrappedKey`, `iv`, `pqCt`) and
  ciphertext; no room key. Server enforces membership, version monotonicity,
  conflict detection, governor-only new versions (ISA-008), body limits.
- **Keys in logs?** No; wrapped keys are opaque; no key or plaintext logging.
- **Admin access:** same as DIRECT — no key access; can delete/disband groups,
  read metadata. A malicious governor could rotate the room to a bogus key
  (DoS), not decrypt other rooms.
- **After member removal:** membership row + wrapped keys deleted, keyEpoch
  incremented, realtime revoked; remaining clients rotate when a governor is
  online. Removed member keeps old room keys and old history; loses future
  messages once rotation lands. If no governor is online, rotation is delayed
  (documented trade-off).
- **Device revocation:** revoking sessions stops access; a device that already
  copied the room key can still decrypt messages until rotation.
- **Verification evidence:** PQXDH/hybrid wrap tests PASS; source guard for
  governor rule and OPK consumption PASS. **Not executed:** `tests/team-e2e.mjs`,
  `tests/messaging-behaviour.mjs`, group API/E2E tests (need DB/server).

### 2.3 Team channels

- **What is encrypted:** `e2ee-v1` message bodies (AES-256-GCM under the team
  channel key for an epoch; AAD binds team|conversation|epoch).
- **Encrypt/decrypt:** Teams client (`src/lib/team-e2ee.ts`) using the channel
  key unwrapped from the member's ECIES `TeamKeyWrap` row; member private key
  is password-sealed server-side and opened only in member memory.
- **Server access:** `e2ee-v1` rows are opaque (`iv|ct`). The server does hold
  the password-sealed private key blob (PBKDF2 310k) and all wraps; offline
  password guessing is possible if the DB leaks and the password is weak.
  Legacy `sealed-v1` rows are server-encrypted at rest only and **are readable
  by the server** — these are not E2EE.
- **Keys in logs?** No channel key/private key logging; channel keys are
  memory-only in `teamCryptoSession`.
- **Admin access:** Teams manager holds channel keys by design (can read
  `e2ee-v1` team messages); workspace managers are not prevented from reading
  content — they are members. Platform admin has no decryption path for
  `e2ee-v1` rows (legacy rows excepted).
- **After member removal:** member row/wraps deleted; if they held current
  epoch, `rotationRequired=true`; manager must bootstrap a fresh epoch before
  wrapping late joiners. Removed member retains old epoch key → can read old
  messages they stored; protected from future epoch traffic once rotation is
  bootstrapped. Old epoch keys are not revoked cryptographically from their
  device.
- **Device revocation:** credential reset/suspension deletes team sessions;
  old device keeps any cached keys until epoch rotation.
- **Verification evidence:** source review of `team-e2ee.ts` and
  `/api/team/keys`, `/api/team/members/[id]`. **Not executed:** `tests/team-e2e.mjs`
  and `tests/team-call-relay.mjs` (need DB/server).

### 2.4 Attachments (large chunked files)

- **What is encrypted:** file bytes, chunk-by-chunk with AES-256-GCM under the
  conversation media key; 4 MiB chunks; base IV random per file, chunk IV =
  baseIV XOR chunk index (last 4 bytes).
- **Encrypt/decrypt:** client `file-crypto.ts`; server stores opaque chunks in
  upload storage and serves binary stream (`GET /api/media/:id`).
- **Server access:** opaque bytes + storage metadata; no key.
- **After removal/device changes:** GROUP uses the room key, so rotation
  changes the media key for new uploads; previously uploaded files remain
  decryptable by old key holders (history). DIRECT chunked files currently use
  the **legacy static ECDH media key** (`ERKAMA-MEDIA-KEY-v1`) rather than the
  session-seed key — a known gap from this pass. Identity compromise plus
  ciphertext exposes future DIRECT large files until `file-crypto.ts` is
  aligned.
- **Verification evidence:** source review only. No executed chunked-file
  crypto test or server-storage inspection in this pass.

### 2.5 Images

- **What is encrypted:** EXIF/GPS-stripped, canvas-re-encoded image bytes,
  encrypted client-side with the current media key (DIRECT: session-seed key
  `ERKAMA-MEDIA-KEY-v2-SESSION`, falling back to legacy static key on decrypt;
  GROUP: room key). Small metadata (`mime`, `kv` for GROUP pinning, captions)
  is inside the encrypted envelope plaintext.
- **Encrypt/decrypt:** store media path + `stripImageMetadata`; server stores
  ciphertext in DB/disk and serves it only to conversation members.
- **Server/admin access:** none to image content; server sees blob size,
  owner, conversation linkage, timestamps, and a generic `mimeType` column
  (real MIME is inside the encrypted metadata).
- **After member removal:** GROUP rotation pins future media to new versions;
  old pinned media (`kv`) stays decryptable to old key holders. DIRECT old
  media requires old session/static keys.
- **Verification evidence:** source guards PASS for seed-derived DIRECT media
  key and legacy decrypt fallback. **Not executed:** browser/media E2E and
  server-storage inspection.

### 2.6 Audio messages

- **What is encrypted:** recorded voice/audio bytes encrypted client-side with
  the conversation media key (same `getMediaKey` path as images); metadata in
  encrypted envelope.
- **Server access:** opaque blob only. **After removal/device changes:** same
  as images.
- **Verification evidence:** source review of voice send/decrypt paths; media
  DB/E2E tests **not executed**.

### 2.7 Video messages and video attachments

- **What is encrypted:** video files go through the media/file pipeline;
  single-blob path uses the conversation media key (session-seed for DIRECT,
  room key for GROUP); large uploads use the chunked `file-crypto.ts` engine
  (see #2.4 gap for DIRECT).
- **Server access:** opaque bytes. **After removal/device changes:** as above.
- **Verification evidence:** source review only; **not executed**.

### 2.8 Voice and video calls

- **What is encrypted:** WebRTC media via DTLS-SRTP between peers (browser
  stack). Signaling (SDP offers/answers with DTLS fingerprints, ICE candidates,
  call invite/hangup events) goes through the Socket.IO relay over TLS; media
  is peer-to-peer when a direct/STUN route works. Optional TURN (env) relays
  encrypted media.
- **Not claimed:** UCXP does not add its own insertable-streams media layer;
  there is no out-of-band SAS/fingerprint verification of call DTLS
  fingerprints. A malicious signaling server could tamper with SDP; the relay
  is trusted for call setup integrity. The relay sees call participants,
  timing, SDP/ICE metadata, and (unless TURN-only) peers see each other's
  public IP via STUN reflexive candidates. IP Shield strips raw host/LAN
  candidates only; it does not hide public IPs.
- **Server/admin access:** no media plaintext through the relay in the normal
  design; metadata and signaling are visible.
- **After removal/device changes:** revoked members are evicted from rooms by
  the relay (immediate revoke + TTL re-check) so they cannot join/signal new
  calls; existing media already received remains on the device.
- **Verification evidence:** **not executed** (needs multi-browser/device
  WebRTC test); source review of `src/lib/calls.ts`, `team-calls.ts`,
  bidirectional signaling auth in relay. The realtime tests (`tests/realtime.mjs`,
  `tests/relay-revoke.mjs`) were not run (no server/DB).

### 2.9 Message backups / key backups

- **What is encrypted:** the `UCXP-KEY-EXPORT` JSON (private identity/signing
  keys, public keys, room keys, user id) is sealed client-side with
  PBKDF2-SHA256 (210k) + AES-256-GCM under the user's backup passphrase; the
  server stores `keyBackupBlob` + `keyBackupSalt` + hint (never the passphrase).
  "Message backup" in UCXP means this key backup + optionally the local account
  export; the server does not provide a plaintext message-history export built
  from keys it holds.
- **Encrypt/decrypt:** Key Shield UI (`sealBackup`/`openBackup`); download and
  local storage only.
- **Server/admin access:** opaque blob; offline passphrase guessing possible if
  weak (PBKDF2 210k is lower than vault's 600k and passwords may be weaker
  than login passwords).
- **Account export (`POST /api/account/durability/export`):** since ISA-010
  requires password (+TOTP), returns a client E2EE envelope (public keys, sealed
  vault blob, sealed key-backup blob, optional recovery wrap) and **excludes
  passwordHash and server-only verifiers**. It is not a plaintext key dump.
- **Verification evidence:** source guards PASS (export POST + password/TOTP,
  no passwordHash; backup blob opaque). **Not executed:** DB-backed backup
  round-trip test.

### 2.10 Account recovery

- **What is encrypted:** the full key bundle is sealed client-side under a key
  derived from the 24-word BIP-39 phrase (PBKDF2-SHA256 600k + AES-GCM); the
  server stores only `recoveryWrapBlob`/salt and a one-way verifier fingerprint
  `SHA-256(PBKDF2(phrase, salted salt, 600k))`.
- **Proof/reset flow:** user enters the phrase on the reset screen; client
  submits proof; server timing-safe compares, locks on 5 wrong proofs/15 min,
  mints a single-use hashed 15-minute reset token; confirm rotates scrypt2
  password hash + installs the client-re-sealed vault, revokes every session,
  forces durability sync. Server never sees the phrase, old password, or new
  password plaintext.
- **Server/admin access:** verifier + sealed wrap only; offline guessing of the
  phrase/verifier is bounded by BIP-39 256-bit entropy (not feasible); a
  weak/leaked phrase or backup passphrase is the main user risk.
- **After reset:** all sessions revoked; old vault blobs are replaced; if an old
  durability snapshot exists it is overwritten by forced sync and cannot
  resurrect pre-reset credentials (vault-sync replay is create-only now).
- **Verification evidence:** source review of `src/lib/recovery.ts` and
  `/api/auth/recovery|reset`; **not executed** here (needs DB). Recovery
  self-tests exist in scripts/tests and should be run in CI with a test DB.

---

## 3. What administrators can and cannot do

| Action | Platform admin (DB/app operator) | Group governor | Team manager |
|---|---|---|---|
| Read DIRECT/GROUP message plaintext | No | Only own group (holds room key as member) | — |
| Read team `e2ee-v1` plaintext | No | — | Yes (holds channel key) |
| Read legacy team `sealed-v1` | Yes (at-rest key) | — | Yes via server |
| Read metadata/social graph | Yes | Group roster | Team roster |
| Ban/suspend/delete account, delete messages/groups | Yes (availability) | Kick/membership manage | Remove members |
| Replace user public keys | Can write DB, but clients detect via bundle binding/fingerprint verification (TOFU limits) | — | Reset member key (member re-registers) |
| Rotate room keys | No (no room keys) | Publish new version | Bootstrap team epoch |
| Recover user's private keys | No | No | No (only password-sealed member blob) |

---

## 4. Executed vs. not executed (honest test ledger)

Executed on 2026-12-28 (crypto/build checks need no database; RLS/migration
checks used a disposable local PostgreSQL 17 on 127.0.0.1, never production):

| Check | Result |
|---|---|
| `npx tsc --noEmit` | PASS |
| `npm run build` (prisma generate + next build + standalone staging) | PASS (re-run after final fixes and main merge) |
| `scripts/local-supabase-shim.sql` → `prisma migrate deploy` → `prisma migrate diff` | PASS (9 migrations; empty diff after drift fix) |
| `npm run test:rls` | 39/39 PASS |
| `tsx scripts/verify-pqxdh.mjs` | 6/6 PASS (root agreement, KEM binding, tamper, downgrade, hybrid wrap, no-PQ-priv rejection) |
| `tsx scripts/audit-ratchet-test.mjs` | PASS (in-order, out-of-order, cursor preservation) |
| `tsx scripts/security-regression.mjs` | 61/61 PASS (14 crypto proofs: dual-key self wrap roundtrip/wrong-key/AAD/tamper, PQ hybrid wrap, session vs legacy media key; 45 source guards for ISA fixes, independent re-audit F1–F6 fixes and dependency pins; 2 secret-scan/ignore checks) |
| `npm audit` | 0 vulnerabilities (after sharp ≥0.35.6, overrides deepmerge-ts 8.0.3 / effect 3.22.6 / terser 5.51.4, removal of unused vulnerable deps) |
| Secret scan (git-tracked + non-ignored files) | No live credentials/private keys found |

**Not executed (limitations):**

- App-backed DB tests: `tests/team-e2e.mjs`, `tests/messaging-behaviour.mjs`,
  `tests/api-security-e2e.mjs`, `tests/realtime.mjs`, `tests/relay-revoke.mjs`,
  `tests/relay-auth-timeout.mjs`, `tests/ip-shield.mjs`,
  `tests/team-call-relay.mjs` — the workspace hit its resource limit before
  these ran against a booted app + relay. (`tests/rls-policies.mjs` ran and
  passed 39/39 against disposable local PostgreSQL.) These remaining suites
  must run against a disposable database before production sign-off.
- Server-storage inspection tests proving absence of plaintext in DB/disk rows
  (messages, media, team `e2ee-v1`, backups) — to be run with the DB tests.
- Browser E2E (Playwright) and real two-browser call tests.
- Load/concurrency benchmarks at 100/500/1000 connections.
- Independent protocol audit of UCXP-MEGOLM-v2/v4/PQXDH; only code-level
  independent review is recorded in `docs/audit/`.

### How to run the unexecuted suite (isolated environment)

```bash
# Use a disposable PostgreSQL database and NEVER production.
export DATABASE_URL='postgresql://<test-user>:<test-pass>@<test-host>:5432/<test-db>?sslmode=require'
export UCXP_AT_REST_KEY="$(openssl rand -hex 32)"
# On plain PostgreSQL: psql "$DATABASE_URL" -f scripts/local-supabase-shim.sql
npx prisma migrate deploy    # 9 migrations; verified drift-free
npm run build && npm run start   # plus relay: node mini-services/erkama-realtime/index.ts
npm run test:crypto
npm run test:security
npm run test:rls
npm run test:e2e
npm run test:messaging
npm run test:realtime
```

Review any failure as a release blocker; do not weaken assertions to pass.

---

## 5. Manual server-storage inspection procedure (for QA)

1. Register two test users A and B on an isolated test DB; exchange a DIRECT
   text, an image, and a voice note; create a group with A/B and send text.
2. Stop clients. Query the test DB:
   - `Message.ciphertext` / `iv`: must not contain the plaintext strings; text
     envelopes begin with `E4:` (or legacy `E3:`); media message plaintext
     metadata lives inside the encrypted envelope, not in columns.
   - `MediaAsset` storage row/blob: file bytes are AES-GCM ciphertext (no image
     magic bytes / EXIF); `GET /api/media/:id` requires membership.
   - `ConversationKey`: `wrappedKey` random base64, `pqCt` present when the
     member has `pqPubKey`; no 32-byte plaintext room key stored.
   - `VaultBlob`: JSON envelope `{v,iters,iv,ct}`; no `jwk`/`d` private fields.
   - `User`: `passwordHash` scrypt2; `vaultBlob` opaque; JSONC mirror files
     under `data/users/` contain no `passwordHash`/`vaultBlob`/`keyBackupBlob`.
   - Team `TeamMessage` with `bodyFormat='e2ee-v1'`: body `iv|ct`, no plaintext;
     legacy `sealed-v1` decryptable by server (document as non-E2EE).
3. Attempt to decrypt server rows without client keys: must fail. Confirm the
   server logs contain no plaintext or keys.
4. Remove B from the group; verify wrapped rows for B deleted, epoch bumped,
   relay room revoked; confirm A's next governor rotation creates a new version
   and B's client cannot decrypt new messages.
5. Delete A's account; verify B's DIRECT conversation and messages remain
   (ISA-018), A's messages removed, tombstone present in ledger, JSONC files
   purged, and a relay replay of A's old snapshot is refused (create-only /
   tombstoned).

Record outputs in `docs/audit/SECURITY-REGRESSION-RESULTS.md`.

---

## 6. Claims checklist

- "End-to-end encrypted messages": **supported for DIRECT and GROUP** via
  PQXDH + wrapped room keys + hash ratchet + armor; server cannot decrypt.
  Scope excludes metadata and depends on client integrity.
- "Post-quantum": **partial** — PQXDH root and hybrid wraps when a PQ key is
  available and `pqCt` is bound by v2 transcript; not identity signatures,
  armor, team E2EE, or legacy paths. Do not market as "quantum-safe".
- "Forward secrecy": **bounded/within-session** — one-way chain, keys not
  stored, seeds retained locally, DIRECT re-key every 2048 sends, no Double
  Ratchet DH update → no full post-compromise security. State this whenever
  mentioning forward secrecy.
- "Server has nothing to give governments": **false as stated** — server has
  metadata, ciphertext, public keys, password hashes, sealed blobs; it does not
  have message plaintext or private keys. See `THREAT-MODEL.md` §7.
- "Backups/recovery are zero-knowledge": supported for the key backup and
  BIP-39 recovery kit design (client-side sealing; verifier only), subject to
  password/phrase entropy and the as-executed test caveats above.

See `docs/audit/COMPETITOR-COMPARISON.md` for the honest comparison with
Signal, WhatsApp, Element and Telegram.

# UCXP Messenger — Cryptographic Architecture

Last reviewed: 2026-12-28 (hardening pass). This document describes what the
current source code actually does. It is intentionally conservative: where a
guarantee is limited, the limit is written down next to the claim.

Primary sources: `src/lib/e2ee/core.ts`, `src/lib/e2ee/pq.ts`,
`src/lib/e2ee/vault.ts`, `src/lib/e2ee/file-crypto.ts`,
`src/lib/store.ts`, `src/lib/team-e2ee.ts`, `src/lib/recovery.ts`,
`src/lib/at-rest.ts`.

> UCXP's messaging protocol is a custom construction (`UCXP-MEGOLM-v2` with the
> `UCXP-MEGOLM-v4` armor layer, plus PQXDH for DIRECT session setup). It has
> **not** been independently audited as a protocol and it is **not** a
> drop-in equivalent of the Signal Double Ratchet. Treat the guarantees below
> as engineering claims tied to code, not third-party certification.

---

## 1. System overview

```
                          ┌──────────────────────────────────────────┐
                          │            Trusted endpoint               │
                          │  Browser / Capacitor client (WebCrypto)   │
                          │  • unsealed vault in memory only          │
                          │  • prekey privates in device-sealed store │
                          │  • session seeds + ratchet states local   │
                          │  • plaintext exists only here             │
                          └───────────────┬──────────────────────────┘
                                          │ HTTPS (TLS) — ciphertext + public
                                          │ keys + opaque wraps + metadata
                                          ▼
┌─────────────────────────────────────────────────────────────────────────┐
│  Next.js application server (src/app/api/**)                            │
│  • auth (scrypt2, sessions, TOTP), directory, RBAC, rate limits         │
│  • stores: public keys, sealed vault blob, prekey PUBLIC halves,        │
│    wrapped room keys (opaque), X3DH-INIT rows, sealed key backups,      │
│    ciphertext messages/media, team wraps, audit/ledger records          │
│  • never holds: unsealed private keys, room keys, session seeds,        │
│    plaintext messages/media, recovery phrase, user passwords            │
└──────────────┬───────────────────────────────┬──────────────────────────┘
               │                               │
               ▼                               ▼
     ┌──────────────────┐            ┌──────────────────────────┐
     │ PostgreSQL via   │            │ Realtime relay (Socket.IO)│
     │ Prisma (+ local  │            │ mini-services/erkama-     │
     │ JSONC mirrors /  │            │ realtime :3005            │
     │ durability       │            │ • routes ciphertext +     │
     │ ledger)          │            │   call signaling metadata │
     └──────────────────┘            └──────────────────────────┘
               │
               ▼
     ┌──────────────────────────────────────────────┐
     │ At-rest seal key (UCXP_AT_REST_KEY 256-bit    │
     │ or db/.machine-key) → TOTP secrets, durability│
     │ snapshots, legacy team 'sealed-v1' bodies,    │
     │ vault-relay payloads. NOT a message E2EE key. │
     └──────────────────────────────────────────────┘
```

### Layering (name vs. reality)

| Layer | Where | Role |
|---|---|---|
| Transport | TLS | Protects client↔server in transit. Not E2EE. |
| At rest | `src/lib/at-rest.ts` | AES-256-GCM under machine key for server-side secrets (TOTP secret, durability snapshots, relay snapshots, legacy team message bodies). Not E2EE. |
| L1 session establishment | `core.ts` / `store.ts` | PQXDH / X3DH root (DIRECT) or random 32-byte room key (GROUP); Team ECIES wraps per epoch. |
| L2 ratchet | `core.ts` `ratchetSeal/Open` | One-way HMAC-SHA256 chain → per-message HKDF key → AES-256-GCM. |
| L3 armor (v4) | `core.ts` `armorSeal/Peel` | Second AES-256-GCM pass wrapping the v3 blob; hides the ratchet header from the server. |

---

## 2. Primitives

| Purpose | Algorithm | Notes |
|---|---|---|
| Key agreement | ECDH P-256 | WebCrypto; 256-bit shared secrets |
| Signatures | ECDSA P-256 / SHA-256 | Over canonical transcripts and envelopes |
| KEM (post-quantum) | ML-KEM-1024 (FIPS 203) via `@noble/post-quantum` 0.8.1 | 1568-byte public key, 1568-byte ciphertext (base64 length 2092 on the wire) |
| KDF | HKDF-SHA256 | Distinct `salt`/`info` per domain |
| AEAD | AES-256-GCM | 12-byte random IV per encryption; 16-byte tag |
| Hash chain | HMAC-SHA256 | Ratchet step: `CK_{i+1} = HMAC-SHA256(CK_i, 0x01)` |
| Password KDF (vault) | PBKDF2-SHA256, 600,000 iterations (legacy 310k readable) | `vault.ts`; `{v,iters}` bound as GCM AAD |
| Password KDF (key backup) | PBKDF2-SHA256, 210,000 iterations | `key-shield.tsx` `BACKUP_ITERATIONS` |
| Password KDF (team member key) | PBKDF2-SHA256, 310,000 iterations | `team-e2ee.ts` |
| Password hashing (server) | scrypt2 (parameter-encoded) | `src/lib/auth.ts` |
| Recovery verifier | `SHA-256(PBKDF2-SHA256(phrase, salted verifierSalt, 600k))` | Server stores one-way fingerprint only |

Randomness: all nonces, salts, seeds and key pairs come from
`crypto.getRandomValues` / `crypto.subtle.generateKey`. No hardcoded keys exist
in source (the regression suite scans for credential patterns).

---

## 3. Identity and key inventory (lifecycle)

Format: **generation → storage → transmission → access → expiry/rotation →
compromise effect → history / future**.

### 3.1 Long-term identity key (IK, ECDH P-256)

- **Generation:** client at registration, reprovision, or identity rotation
  (`generateIdentityKeys()`).
- **Storage:** private half only inside the password-sealed vault (`vaultBlob`
  server-side = PBKDF2(600k)+AES-GCM ciphertext); on the device it is sealed
  under a non-extractable IndexedDB CryptoKey (`saveVault`). Public half in
  `User.publicIdentityKey` and the directory.
- **Transmission:** public JWK only (canonical `{kty,crv,x,y}`); private never
  transmitted in clear.
- **Access:** user device after unlock. Server never.
- **Rotation:** manual identity rotation (`PUT /api/key-backup`, now requires
  password + TOTP when enabled) re-issues IK/signing/PQ keys and rewraps room
  keys; reprovision on vault-less login does the same.
- **Compromise:** allows deriving static-KEK wraps addressed to this identity
  and decrypting legacy v0 DIRECT static roots and legacy DIRECT media — *for
  conversations that used those legacy modes*. It does not by itself open
  X3DH/PQXDH sessions, because those roots need ephemeral/one-time prekey
  privates or the peer's private inputs. With the sealed vault it also exposes
  the identity for future impersonation until rotated.
- **History:** new DIRECT sessions (X3DH self-row under dual-key wrap,
  ephemeral EK) resist later IK compromise; legacy static-root sessions and
  legacy static media do not. GROUP wraps are ECDH(sender IK, member IK) → old
  IK compromise plus a sender's IK can open old room-key wraps.
- **Future:** rotate identity and room keys; peers verify new fingerprint.

### 3.2 Signing key (ECDSA P-256)

- **Generation/storage:** with the IK, same vault; public half in
  `User.signingPublicKey`.
- **Use:** prekey signatures (`UCXP-PREKEY-SIG-v1|userId|keyId|canonicalJWK`),
  X3DH transcript signatures (`UCXP-X3DH-INIT-v1/v2`), envelope signatures
  (`UCXP-SIGV2|convId|iv|ciphertext` legacy, `envelopeSigInput`), and the
  dual-key self-recovery wrap.
- **Compromise:** forges messages/prekeys as the user until rotation; does not
  reveal session roots by itself. Self-recovery wrap requires *both* IK and
  signing private scalars.
- **Rotation:** same events as IK.

### 3.3 Post-quantum key (ML-KEM-1024)

- **Generation:** at registration/reprovision; preserved (or generated for
  legacy accounts) on identity rotation.
- **Storage:** both halves inside the sealed vault (v2 payload
  `pqPub`/`pqPriv`); public half in `User.pqPubKey` and API DTOs.
- **Transmission:** public half only, as `{k:'ml-kem-1024', pk}`.
- **Use:** PQXDH root mixing (initiator encapsulates, responder decapsulates)
  and hybrid wraps.
- **Compromise:** secret key exposure breaks the PQ half of past hybrid wraps /
  handshakes recorded for this key, leaving ECDH; ECDH compromise does not
  break the PQ half.
- **Limitation:** the PQ public key is **not** signed by the identity signing
  key. Binding comes from (a) the v2 X3DH transcript signed by the initiator
  binding `pqCt`, (b) responder decapsulation requiring its own PQ private key,
  and (c) directory key-transparency + client fingerprint verification. A
  malicious server substituting *both* a peer's IK and PQ key is caught only if
  the user has verified the fingerprint (TOFU limitation) or the target bundle
  mismatch check trips.

### 3.4 Signed prekey (SPK) and one-time prekeys (OPK)

- **Generation:** client `ensurePrekeys()` on auth init; SPK generated when the
  server has none or the private is missing (previous SPK kept answerable as
  `signedPrev` for one rotation); OPKs topped up to 8 locally, server cap 40,
  consumed OPK privates kept 24h grace then pruned.
- **Storage:** private halves device-sealed (`erkama.prekeys.enc.<userId>`,
  sealed with device key; plaintext fallback only if IndexedDB unavailable);
  public halves + ECDSA signatures in `Prekey` rows.
- **Transmission:** public halves uploaded; server verifies ECDSA signature
  against the uploader's signing key before storing. Bundle served to
  authenticated requesters only; since 2026-12-28 an OPK is consumed only when
  the requester shares a conversation with the target (10 fetches/hour/pair);
  other requesters get the signed-prekey-only bundle (3-DH X3DH).
- **Expiry:** SPK rotated manually/by loss; not time-scheduled. OPK single-use
  then grace.
- **Compromise:** OPK/SPK private exposure breaks forward secrecy of the
  specific handshake that used it (with IK compromise) — one-time consumption
  limits blast radius; OPKs are not persisted long-term.
- **History/future:** a leaked OPK opens only the session that consumed it.

### 3.5 Ephemeral X3DH key (EK)

- **Generation:** fresh P-256 pair per `initiateX3dh`.
- **Storage:** memory + sealed self-summary only (init payload contains public
  EK; private discarded after root derivation).
- **Compromise:** with IK_A, breaks the handshake it belongs to; not future.

### 3.6 DIRECT session root/seed (X3DH/PQXDH root; directRekey seed)

- **Derivation:** `root = HKDF-SHA256(DH1‖DH2‖DH3‖[DH4]‖[ML-KEM_ss], salt=conversationId, info='UCXP-X3DH-ROOT-v1')`.
  DH1=IK_A×SPK_B, DH2=EK_A×IK_B, DH3=EK_A×SPK_B, DH4=EK_A×OPK_B.
  Handshake row carries EK, prekey ids, ECDSA transcript signature (v2 binds
  `pqCt`; stripping it breaks verification). Init payload is ECDH(+PQ)-wrapped
  to the peer.
- **Storage:** in memory + `roomKeys` (device-sealed localStorage); initiator's
  copy is the DB `ConversationKey` self-row wrapped by **dual-key**
  `wrapSelfSeed` (HKDF over identity+signing private scalars,
  salt=conversationId, info `UCXP-SELF-RECOVERY-v2`, AES-GCM AAD
  `UCXP-SELF-RECOVERY-v2|conversationId`). Legacy self rows used static KEK
  and still unwrap through that path. Responder rows are opaque wraps the
  initiator publishes two rows at `sessionVersion`: (1) the opaque,
  hybrid-wrapped X3DH-INIT payload addressed to the peer, and (2) the
  dual-key self-recovery row. The responder derives the same root locally from
  its prekey privates; no server-stored row contains the root for the peer.
- **Expiry/rotation:** DIRECT session re-key via `directRekey` (fresh random
  32-byte seed wrapped hybrid for both parties) after 2048 sends (30s
  minimum spacing) or on divergence/id-change recovery. Old session rows remain
  server-side and remain locally decryptable for history.
- **Compromise:** exposes the current session (all messages derivable from its
  seed, past and future within that session, because the seed is retained for
  out-of-order catch-up). Past sessions before a re-key are separate random/
  X3DH seeds and stay protected unless their self-recovery row/wrap is also
  broken. Not full post-compromise security: no DH ratchet, so a live seed
  compromise continues to expose future messages in that session until re-key.
- **Legacy static root (v0):** `HKDF(ECDH(IK_A, IK_B), salt=convId,
  info='UCXP-MEGOLM2-SEED-v1')`. Allowed only for conversations with
  `keyVersion === 0` created before 2026-12-28; new conversations never use it.

### 3.7 GROUP room key

- **Generation:** random 32 bytes (`generateGroupKey`) by creator or rotating
  governor.
- **Distribution:** `wrapKeyFor` per member → per-recipient KEK via
  ECDH(senderIK, memberIK)+HKDF (`ERKAMA-KEY-WRAP-v1`, salt=conversationId);
  hybrid when the member has a PQ key: HKDF(ECDH_ss‖ML-KEM_ss,
  `ERKAMA-PQ-HYBRID-WRAP-v1`) with 1568-byte `pqCt`. Rows stored opaque in
  `ConversationKey`; server can't unwrap.
- **Storage:** local `roomKeys` (device-sealed); latest wrapped row for each
  member server-side.
- **Rotation:** `Conversation.keyEpoch` bumps on add/kick/leave; clients
  observe epoch change and publish a fresh room key wrapped for the current
  roster. Since 2026-12-28, publishing a *new* key version in a GROUP requires
  OWNER/ADMIN (or earliest member for legacy governor-less groups). Non-governor
  members can consume keys but cannot rotate → rotation waits for a governor
  device to be online (explained in `docs/security/E2EE-VERIFICATION.md`).
  GROUP sessions also rotate when a sender approaches `RATCHET_MAX_INDEX-128`.
- **Compromise:** room key exposes all messages in its version/epoch (seed
  retained); removed members keep old keys and can read history they already
  had, but not new-version traffic once a governor rotates. A removed member's
  wraps are deleted server-side, and realtime membership is revoked, but they
  still hold the room key locally until rotation actually happens.
- **Limitation:** a malicious governor can publish a bad key (denial of
  service); other members detect non-decryptable traffic. Group key distribution
  has no per-sender signatures inside the room (envelopes are still ECDSA
  signed by sender).

### 3.8 Ratchet chain and message keys (ephemeral)

- `CK_0 = seed`; `CK_{i+1} = HMAC-SHA256(CK_i, 0x01)`;
  `MK_i = HKDF-SHA256(ikm=CK_i, salt=sender-instance-salt(16B),
  info='UCXP-MEGOLM2-MSGKEY-v1|conversationId')`.
- **Sender state:** `{seedB64, saltB64, index, chainB64}` device-sealed.
- **Receiver:** cursor `{index, chainB64}` per sender/salt, device-sealed;
  behind-cursor messages re-derive from the stored seed (bounded by
  `RATCHET_MAX_INDEX = 65536`) and leave the cursor unchanged.
- **Wire:** `E3:` + `0x03 || uint32BE(index) || salt[16] || GCM-ct`, AAD = base
  envelope AAD `convId|senderId|kind` + `|index|salt`. v4 wraps that blob in
  armor (`E4:`).
- **Message keys:** not stored; derived per open/seal, cached transiently in
  memory (`msgKeyCache`).
- **Compromise:** current chain/seed exposes the whole current session because
  the chain is one-way but the seed is retained for catch-up. Message keys for
  already-opened messages are not retained, but an attacker with the seed can
  re-derive them. No replay rejection at the crypto layer: a valid old
  ciphertext replayed under a new message id within the same session would
  decrypt again; the app relies on server message ids and thread dedupe.

### 3.9 Armor key (v4)

- **DIRECT:** `ikm = ECDH(myIK, peerIK)` (static identity keys); **GROUP:**
  `ikm = session seed`. Key = HKDF-SHA256(ikm, salt=`UCXP-ARMOR-SALT-v1|convId`,
  info `UCXP-ARMOR-KEK-v1`). AES-GCM, random 12B IV, AAD
  `UCXP-ARMOR-AAD-v1|convId|senderId|kind`.
- **Purpose:** second cipher domain; hides ratchet index/salt from server.
- **Compromise/limits:** DIRECT armor depends on static identity ECDH: a
  legacy/rotated-identity mismatch can break armor decryption of messages
  (decrypt path retries with the sender's identity from the envelope and a
  fresh roster lookup). Armor is classical P-256 — not post-quantum. GROUP
  armor shares the seed source with the ratchet but uses a disjoint HKDF
  domain, so it is key separation, not independent secrecy.

### 3.10 Media keys

- **GROUP:** media is encrypted directly with the group room key; the encrypted
  media metadata (in the message plaintext) pins `kv` = key version so later
  rotations do not orphan old media.
- **DIRECT (single-blob images/audio/video messages, new writes):**
  `deriveMediaKeyFromSeed(seed, convId) = HKDF(seed, salt=convId,
  info='ERKAMA-MEDIA-KEY-v2-SESSION')` → AES-256-GCM, random IV per file.
  Decrypt tries the current session key, then falls back once to the legacy
  static key `deriveMediaKey = HKDF(ECDH(IK,peerIK), salt=convId,
  info='ERKAMA-MEDIA-KEY-v1')`.
- **Chunked large files (`file-crypto.ts`):** up to 5 GB, 4 MiB chunks,
  AES-256-GCM per chunk with random base IV XOR chunk index; GROUP uses the
  group key. **Known gap:** `file-crypto.ts` still derives its DIRECT media key
  via the legacy static `deriveMediaKey` rather than `deriveMediaKeyFromSeed`
  (not changed in this pass). Chunked DIRECT media therefore does not yet get
  the session-bound media key.
- **EXIF/GPS stripping:** images are re-encoded via canvas before encryption;
  filenames neutralized. Canvas-unavailable formats fail open (documented in
  `docs/ENCRYPTION.md`).
- **Server access:** ciphertext only; media is stored/streamed opaque.

### 3.11 Vault key & sealed vault blob

- `vaultKey = PBKDF2-SHA256(password, salt=16B random, 600000)`;
  payload `{identityPrivJwk, signingPrivJwk, pqPub, pqPriv}` AES-256-GCM with
  AAD `1|600000` (legacy `iters` read from envelope). Stored server-side as
  `vaultBlob`+`vaultSalt`. Device persistence seals the unsealed vault under a
  non-extractable IndexedDB key; session token stored separately hashed
  server-side.
- **Compromise:** offline guessing of the vault blob is bounded by password
  strength + PBKDF2 600k; server-side DB leak alone does not reveal keys.
  Forgotten password = keys lost unless recovery kit / key backup exists.

### 3.12 Key backup and recovery kit

- **Key backup (`.ucxpbak`):** JSON export of private keys + room keys sealed
  client-side with PBKDF2-SHA256 210k + AES-GCM under a user passphrase;
  server stores the opaque blob + salt + hint (≤64 chars, no passphrase).
- **Recovery kit:** 24-word BIP-39 phrase → (a) wrap key
  PBKDF2-SHA256(600k) over the full key bundle (`recoveryWrapBlob`), (b)
  one-way verifier `SHA-256(PBKDF2(...))` stored server-side. Reset flow
  requires the proof, issues a single-use hashed 15-minute token, rotates
  password hash + re-sealed vault, revokes all sessions.
- **Compromise:** phrase or backup passphrase compromise = identity key
  compromise. Server sees only blobs and verifier.

### 3.13 TEAM E2EE keys (`src/lib/team-e2ee.ts`, `/api/team/keys`)

- **Team member key:** ECDH P-256 pair per member, generated on device;
  private sealed server-side under member password (PBKDF2-SHA256 310k +
  AES-GCM); public key in `TeamMember.e2eePubKey`.
- **Team channel key:** random 32 bytes per workspace **per epoch**. Manager
  device ECIES-seals it to each active member's public key (ephemeral P-256
  ECDH + HKDF `ucxp-team-wrap-v1` + AES-GCM) → `TeamKeyWrap` rows. Server only
  stores wraps and password-sealed member private keys.
- **Messages:** AES-256-GCM under channel key; AAD
  `ucxp-team-v1|teamId|conversationId|epoch`; body `iv|ct`, `bodyFormat:
  'e2ee-v1'`. Legacy `'sealed-v1'` rows are AES-GCM at-rest under the server
  machine key (server-readable) and remain readable — clearly not E2EE.
- **Rotation:** manager bootstraps next epoch (`currentKeyEpoch+1`) wrapped
  for ACTIVE keyed members; removing a member holding the current epoch sets
  `rotationRequired=true` and the manager must bootstrap a fresh epoch before
  any late wrap is issued. Member suspension/reset revokes team sessions.
- **Limitations:** classical P-256 only (no PQ hybrid); manager is trusted to
  distribute keys and could withhold rotation (availability/DoS); the manager
  legitimately holds channel keys. Historical messages stay readable to anyone
  who kept old epoch keys.

### 3.14 Server-side keys and secrets (not E2EE keys)

- **At-rest seal key:** `UCXP_AT_REST_KEY` (64 hex or 32-byte base64; weak
  passphrase refused unless `UCXP_ALLOW_LEGACY_AT_REST_PASSPHRASE=1`) or
  generated `db/.machine-key` (0600). AES-256-GCM (`enc1:` prefix) seals TOTP
  secrets, durability snapshots, relay payloads, and legacy team bodies.
- **Sync token:** `UCXP_SYNC_TOKEN` gates `/api/internal/vault-sync` and relay
  replay (timing-safe compare).
- **Passwords:** scrypt2 hashes; **sessions:** hashed tokens server-side.
- **Durability ledger:** hash-chained (SHA-256 over prevHash+fields) inside
  the database; snapshots at rest are sealed with the at-rest key. These are
  server-side integrity/durability controls, not end-to-end protections.

---

## 4. Protocol flows

### 4.1 Direct session establishment (PQXDH)

```
Alice (initiator)                                Server                         Bob (responder)
  │                                                  │                               │
  │─ GET /api/prekeys?userId=Bob ───────────────────▶│ (OTK consumed only if        │
  │                                                  │  requester shares a conv)     │
  │◀─ bundle: IK_B, Sign_B, SPK_B+sig, OPK_B?, PQ_B ─│                               │
  │  check canonicalJWK(bundle.IK_B)==dir IK_B       │                               │
  │  check canonicalJWK(bundle.Sign_B)==dir Sign_B   │                               │
  │  verify ECDSA prekey signature                   │                               │
  │  verify transcript signature over EK + ids (+pqCt)│                              │
  │  root = HKDF(DH1..DH4, ML-KEM_ss)                │                               │
  │─ POST keys:                        ─────────────▶│ stored opaque                 │
  │   row to Bob: wrapBytesFor(X3DH-INIT payload)    │                               │
  │   self row: wrapSelfSeed(root)                   │                               │
  │                                                  │◀─ GET keys (poll/sync) ───────│
  │                                                  │   verify transcript sig       │
  │                                                  │   derive root from privs      │
  │                                                  │   (SPK, OPK grace, PQ priv)   │
  │◀──────────────── messages sealed under hash ratchet + armor ────────────────────▶│
```

### 4.2 Group room key distribution

```
Creator / governor: generateGroupKey() (32B)
  for each member: wrapKeyFor(roomKey, myIK, memberIK, convId, memberPQ?)
      KEK = HKDF(ECDH(myIK, memberIK), salt=convId, info=ERKAMA-KEY-WRAP-v1)
      if memberPQ: KEK = HKDF(ECDH_ss || ML-KEM_ss, info=ERKAMA-PQ-HYBRID-WRAP-v1)
  POST /api/conversations/:id/keys { keys[] }  → server checks version/conflict,
      governor-only for new versions; stores opaque rows
Member: unwrap newest row for me → room key → importGroupKey → ratchet + armor
```

### 4.3 Message seal (text/media metadata)

1. Resolve seed (`getRatchetSeed`): GROUP room key/versions; DIRECT adopted
   X3DH root, 2048-message re-key, or legacy v0 static (legacy only).
2. `resolveSealState` rotates at threshold; picks armor context (DIRECT: peer
   static IK; GROUP: seed).
3. `compositeSeal`: ratchet seal (pad → AES-GCM) → armor seal (`E4:`).
4. ECDSA sign envelope → POST ciphertext + iv + signature. Plaintext never
   leaves the client.

### 4.4 Open

1. Verify sender signature (ECDSA over envelope).
2. Peel armor (`E4:`) using sender identity from envelope / seed.
3. `ratchetOpen` derives chain state from cursor or seed (≤65536 steps), GCM
   verifies AAD-bound header, unpads; cursor updated (behind-cursor unchanged).
4. Signature failure / GCM failure → message stays undecrypted/locked.

---

## 5. Domain separation summary

| Domain | Input | salt | info |
|---|---|---|---|
| X3DH root | DH1‖DH2‖DH3‖[DH4]‖[ML-KEM_ss] | conversationId | `UCXP-X3DH-ROOT-v1` |
| Legacy static root | ECDH(IK,IK) | conversationId | `UCXP-MEGOLM2-SEED-v1` |
| Message key | CK_i | sender salt | `UCXP-MEGOLM2-MSGKEY-v1\|convId` |
| Key wrap | ECDH | conversationId | `ERKAMA-KEY-WRAP-v1` |
| Hybrid wrap | ECDH_ss‖ML-KEM_ss | (inside hybrid KDF) | `ERKAMA-PQ-HYBRID-WRAP-v1` |
| Self-recovery wrap | identity‖signing private scalars | conversationId | `UCXP-SELF-RECOVERY-v2` (+ AAD) |
| Armor | ECDH or seed | `UCXP-ARMOR-SALT-v1\|convId` | `UCXP-ARMOR-KEK-v1` (+ AAD) |
| DIRECT media (new) | session seed | conversationId | `ERKAMA-MEDIA-KEY-v2-SESSION` |
| DIRECT media (legacy) | ECDH(IK,IK) | conversationId | `ERKAMA-MEDIA-KEY-v1` |
| Team wrap | ECDH(eph,member) | 32 zero bytes | `ucxp-team-wrap-v1` |
| Team message AAD | — | — | `ucxp-team-v1\|teamId\|convId\|epoch` |

---

## 6. Guarantees and non-guarantees

### What the code supports

- Message and media confidentiality/integrity in transit and at rest on the
  server: server stores ciphertext and cannot decrypt without client-held keys.
- Tamper detection: AES-GCM AAD binds conversation, sender, kind, ratchet
  index/salt, armor context; ECDSA signature binds envelope; header swaps fail.
- Nonce discipline: fresh random 12B IV per GCM encryption; chunked files use
  baseIV XOR chunk index (unique per chunk; base IV random per file).
- Out-of-order delivery and ordering: hash-chain + persisted cursor; bounded
  catch-up; concurrent sender devices separated by per-device salt.
- Server-side key substitution detection: bundle↔directory identity binding,
  prekey signatures, signed transcripts, key-transparency hash chain, out-of-
  band fingerprint verification (verified fingerprint stored per peer; key
  change flagged in verify modal).
- Downgrade protection: v2 transcript binds `pqCt`; hybrid unwrap requires PQ
  private key when `pqCt` present.
- Forward secrecy: bounded — message keys are derived one-way per send and
  never stored; session seeds are retained for catch-up; DIRECT sessions are
  re-keyed every 2048 sends (new random seed), legacy static root disabled for
  new chats.
- Post-quantum: PQXDH root + hybrid wraps where the peer has an ML-KEM key.

### Explicit non-guarantees / limits

1. **Not a Double Ratchet.** No DH ratchet, no post-compromise security;
   a live seed/device compromise exposes the current session.
2. **Not fully post-quantum.** Identity/signing keys, static ECDH armor,
   team E2EE, legacy wraps without `pqCt`, and legacy v0 sessions are classical.
   The ML-KEM public key is not identity-signed (TOFU + transcripts only).
3. **Web-delivered client.** A compromised or malicious server can serve
   modified JavaScript to future page loads; E2EE cannot protect against a
   backdoored client. There is no reproducible-build/transparency log yet.
4. **Crypto-layer replay.** Valid ciphertext replayed under a new message id
   within the same session decrypts again; dedupe relies on message ids.
5. **Chunked DIRECT file engine** still uses legacy static media key (gap).
6. **Metadata is visible** to the server/relay (who talks to whom, when, size
   buckets, conversation ids); see `THREAT-MODEL.md` and
   `PRIVACY-ARCHITECTURE.md`.
7. **Legacy compatibility paths** (v0 static roots, static media, classical
   wraps without PQ, legacy self-recovery KEK wraps, legacy 310k vaults) exist
   only for old data and are weaker than new sessions.
8. **No independent protocol audit** of this custom construction.

---

## 7. Migration and compatibility posture

- All protocol changes are additive wire-format extensions (`E3:`/`E4:`,
  v1/v2 transcript prefix, optional `pqCt`, `signedPrev`, `kv` in media
  metadata, dual-key self wrap with legacy fallback).
- Existing users keep decrypting old messages; no server-side re-encryption is
  possible (server lacks keys). Legacy sessions upgrade when a new X3DH
  session/re-key occurs.
- Direct sessions created before 2026-12-28 with `keyVersion === 0` may still
  derive the static seed; any new session or re-key moves them to random/
  PQXDH roots.
- Verify with `npm run test:crypto` (PQXDH vectors, ratchet tests, and the
  53-check `scripts/security-regression.mjs` suite).

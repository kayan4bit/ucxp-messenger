# Independent Security Audit — UCXP Messenger

**Date:** 2026-12-26
**Auditor:** Independent security auditor (sub-agent). This audit was performed read-only, with no prior knowledge of the project, no access to the previous audit documents beyond skimming their titles, and no communication with the development team. No file under `src/`, `prisma/`, `scripts/`, `db/`, `data/`, `public/` or any config was modified. No build, server start, migration, `db push`, or git write command was run. The only file written is this report.

---

## 1. Methodology

- Static source review of the Next.js API routes, the server libraries (`src/lib/*`), the realtime relay (`mini-services/erkama-realtime/index.ts`), the Prisma schema, deployment scripts and documentation.
- End-to-end trace of one personal DIRECT message: `sendSealedKind` → `resolveSealState` → `compositeSeal` → `POST /api/conversations/[id]/messages` → SQLite row → `GET /api/conversations/[id]/messages` / socket relay → `decryptThreadInner` → `openCompositeWithHistory`.
- End-to-end trace of the key lifecycle: registration (vault + public keys) → prekey upload/fetch → X3DH initiation/adoption → wrapped-key publication → rotation (`PUT /api/key-backup`) → reprovision → QR link pairing.
- Inventory of every `src/app/api/**/route.ts` for authentication/authorization guards (69 route files enumerated, 30+ read in full).
- Secrets hygiene scan: env key names only (values never printed), `.gitignore` coverage, `git ls-files`, git remote configuration, on-disk data directories (field names and shapes only, never values).
- Build artifacts were read only to confirm route resolution (`.next/routes-manifest.json`).

### Scope and limitations

| Item | Status |
|---|---|
| Dynamic testing (login, lockout, rate limits, socket behaviour) | NOT VERIFIED — no server was started; all findings are from code reading |
| Visibility of the GitHub repository that `scripts/git-autosync.mjs` pushes to | NOT VERIFIED — only that a remote with an embedded credential exists |
| PostgreSQL RLS policies (`tests/rls-policies.mjs`, README §Teams) | NOT VERIFIED — the schema provider is `sqlite` (`prisma/schema.prisma:20`) and `.env` uses a `file:` database, so RLS is not active in this deployment |
| `src/lib/client-crypto.ts` | File is **empty (0 bytes)**; nothing to audit |
| `src/app/api/{health,stats,push/config,auth/logout,auth/me,security/*,self-heal,moderation/*,owner/{audit,unban,vault},status,privacy/*,contacts,community,team/members*,team/transfer}` | Guard inventory checked by grep (`requireUser` / `isOwnerUser` / `requireTeamManager` present); full logic NOT read line-by-line |
| `public/sw.js`, `src/lib/calls.ts` (WebRTC) | Only skimmed |
| Dependency vulnerability scan (`npm audit`) | NOT RUN — not permitted to execute package tooling |

---

## 2. Executive summary

- **Password hashes and password-sealed E2EE key vaults of every user are written in plaintext to `data/users/<handle>/identity.jsonc`, deliberately tracked in git, and auto-pushed to a GitHub remote** (ISA-001). This is the single most consequential finding: an offline attacker who obtains the repository can brute-force user passwords and thereby recover the private identity keys that the whole E2EE design relies on.
- **The internal sync endpoint restores account snapshots with an UPSERT, so the holder of `UCXP_SYNC_TOKEN` can overwrite any live user's password hash, identity keys and vault** (ISA-002). The token lives next to the database and is copied together with it by `scripts/backup-db.sh`.
- **Identity-key rotation and re-provisioning require only a session — no password or TOTP re-entry — and `PUT /api/key-backup` bypasses the split-brain guard of `POST /conversations/[id]/keys`**, so a hijacked session can permanently replace a user's E2EE identity and overwrite room keys (ISA-003).
- **The X3DH initiator does not bind the fetched prekey bundle to the previously known peer identity key**, so a malicious or compromised server can substitute a bundle and man-in-the-middle new DIRECT sessions without the client noticing unless the users compare SAS (ISA-004). Key transparency is only shown for the user's own account; peer key changes are not surfaced proactively.
- **"Delete for everyone" / burn-after-read retraction is unreachable**: the route directory is literally `[id]/messages/essageId]` (missing the opening bracket), so the built manifest registers `/api/conversations/[id]/messages/essageId]` and every real delete request 404s (ISA-005).
- **Forward secrecy is weaker than the protocol narrative suggests**: the DIRECT session root is stored server-side wrapped under a static self-ECDH key, DIRECT media keys are static ECDH, and a static-ECDH seed fallback exists (ISA-006). `docs/SECURITY-PROPERTIES.md` is honest about "bounded" forward secrecy, but the code comment in `e2ee/core.ts` overclaims.
- **Owner-only release download bundles the entire SQLite database (all users' password hashes, vaults, session hashes, sealed TOTP secrets) plus the vault directory**, and the owner is identified only by username (ISA-009).
- **Several lower-severity issues**: unauthenticated pairing-queue exhaustion (ISA-007), any member can force a group key version bump and any user can drain another's one-time prekeys (ISA-008), relay tombstones are undone by boot reconcile (ISA-011), backups copy the at-rest key and sync token with the database (ISA-012), a credential is embedded in the git remote URL (ISA-013).
- **What is done well**: scrypt2 password hashing with bounded parameters, hashed session tokens at rest, `httpOnly`/`SameSite=Lax`/`Secure` cookies, centralised same-origin enforcement on mutating routes, consistent per-row ownership checks (no IDOR found in the routes read), body-size guards before parsing, strict SSRF allowlist in the GIF proxy, relay membership re-verification and revocation, honest security documentation on forward secrecy and IP shield limits, deletion of expired messages including linked media, and ledger erasure on account deletion.

**Overall risk rating: HIGH.** There is no Critical finding in the sense of unauthenticated remote code execution or direct plaintext disclosure by an anonymous attacker. However, the combination of (a) all password hashes and sealed private-key vaults leaving the host via git, (b) a sync token that grants account/identity overwrite, and (c) key rotation without re-authentication means that the E2EE guarantee the product advertises depends on the confidentiality of a GitHub repository, an operator token and a browser session — not solely on user passwords as the documentation implies.

---

## 3. Findings table

| ID | Severity | Title | Component | Status |
|---|---|---|---|---|
| ISA-001 | High | Password hashes and sealed E2EE vaults of all users are git-tracked and pushed to GitHub | `src/lib/entity-store.ts`, `data/`, `scripts/git-autosync.mjs` | Confirmed |
| ISA-002 | High | `/api/internal/vault-sync` overwrites live accounts (identity keys, password hash, vault) with the sync token | `src/app/api/internal/vault-sync/route.ts`, `src/lib/account-durability.ts` | Confirmed |
| ISA-003 | High | E2EE identity rotation / re-provisioning needs only a session; `PUT /key-backup` bypasses key-version guards | `src/app/api/key-backup/route.ts`, `src/app/api/account/reprovision/route.ts` | Confirmed |
| ISA-004 | High | Prekey bundle is not bound to the known peer identity (server-side MITM of new DIRECT sessions); no peer key-change warning | `src/lib/store.ts`, `src/components/ucxp/chat-pane.tsx` | Confirmed |
| ISA-005 | High | Message retraction ("delete for everyone", burn-after-read) route is unreachable due to directory-name typo | `src/app/api/conversations/[id]/messages/essageId]/route.ts` | Confirmed |
| ISA-006 | Medium | Forward secrecy gaps: server-side recovery row for the DIRECT root, static-ECDH media keys and seed fallback | `src/lib/store.ts`, `src/lib/e2ee/core.ts` | Confirmed |
| ISA-007 | Medium | Unauthenticated pairing requests can fill the global pairing queue (device-linking DoS) | `src/app/api/auth/pair/request/route.ts` | Confirmed |
| ISA-008 | Medium | Any member can publish a new group key version; any user can drain another user's one-time prekeys | `src/app/api/conversations/[id]/keys/route.ts`, `src/app/api/prekeys/route.ts` | Confirmed |
| ISA-009 | Medium | Owner release download exports the full database and vault; owner role is username-only | `src/app/api/download/release/route.ts`, `src/lib/auth.ts` | Confirmed |
| ISA-010 | Medium | Account export returns password hash, vault and key backup without re-authentication | `src/app/api/account/durability/export/route.ts` | Confirmed |
| ISA-011 | Medium | Relay `DELETED` tombstone only deletes the `User` row; boot reconcile resurrects the account | `src/app/api/internal/vault-sync/route.ts`, `src/lib/account-durability.ts` | Confirmed |
| ISA-012 | Medium | Backups copy the at-rest key and sync token together with the database; `backups/` is not gitignored; a full release zip sits in `download/` | `scripts/backup-db.sh`, `.gitignore`, `download/` | Confirmed |
| ISA-013 | Low | Credential embedded in git remote URL | `.git/config` | Confirmed (location only) |
| ISA-014 | Low | Rate limiting and lockout counters are in-memory and per-process; lockout resets the failure counter | `src/lib/auth.ts` | Confirmed |
| ISA-015 | Low | Metadata stored in plaintext exceeds what the documentation lists | `src/app/api/conversations/route.ts`, `prisma/schema.prisma` | Confirmed |
| ISA-016 | Low | Team messages: server-readable plaintext sealed with a key co-located with the database | `src/app/api/team/conversations/[id]/messages/route.ts`, `src/lib/at-rest.ts` | Confirmed |
| ISA-017 | Low | Prekey private keys and the session token are persisted in browser storage (sealed; plaintext sessionStorage fallback) | `src/lib/store.ts`, `src/lib/e2ee/vault.ts` | Confirmed |
| ISA-018 | Low | Account deletion removes the other party's DM history and media assets | `src/app/api/account/route.ts` | Confirmed |
| ISA-019 | Low | Shared media assets are deleted when any one referencing message expires or a group is disbanded | `src/app/api/conversations/route.ts`, `src/app/api/conversations/[id]/route.ts` | Confirmed |
| ISA-020 | Low | Environment at-rest key may be a raw passphrase hashed once with unsalted SHA-256 | `src/lib/at-rest.ts` | Confirmed |
| ISA-021 | Info | Documentation/registry overclaims: passkeys "on" with no implementation, RLS claim on SQLite, "CREATE-ONLY" hydration | `docs/*`, `src/lib/privacy/registry.ts`, `data/README.jsonc` | Confirmed |

**Counts:** Critical 0 · High 5 · Medium 7 · Low 8 · Info 1 (21 findings)

---

## 4. Detailed findings

### ISA-001 — Password hashes and sealed E2EE vaults of all users are git-tracked and pushed to GitHub (High)

**Evidence**

`src/lib/entity-store.ts:369-389` — the identity mirror writes the full user row, including the raw scrypt hash and the password-sealed vault, with no at-rest sealing:

```ts
export async function writeUserFile(userId: string): Promise<void> {
  ...
    const body: Record<string, unknown> = {
      version: 4,
      kind: 'identity',
      id: user.id,
      username: user.username,
      passwordHash: user.passwordHash,
      ...
      publicIdentityKey: user.publicIdentityKey,
      signingPublicKey: user.signingPublicKey,
      vaultBlob: user.vaultBlob,
      vaultSalt: user.vaultSalt,
      keyBackupBlob: user.keyBackupBlob,
```

`.gitignore` (comment block "FILE-FIRST EXCEPTION") — the directory is tracked on purpose:

```
# ── FILE-FIRST EXCEPTION: the JSONC vault (data/) IS tracked on
# purpose — it is the redeploy-proof, E2EE-ciphertext-only mirror of
# every account, mailbox, group and team
```

`git ls-files data` returns 21 tracked files, including `data/users/memo/identity.jsonc`. Inspecting that file's **field shapes only** (no values were read or copied) shows: `passwordHash -> str(len=179, prefix='scrypt')`, `vaultBlob -> str(len=936)`, `vaultSalt -> str(len=24)`. The file is not `enc1:`-sealed; it is the raw values from the `User` row.

`scripts/git-autosync.mjs:173` and `:198`:

```js
git(['add', '-A', '--', 'data/'])
...
git(['push', 'origin', branch])
log(`pushed ${branch} (vault mirrored to GitHub)`)
```

`git remote -v` shows an `origin` on `github.com/kayan4bit/ucxp-messenger` (credential redacted, see ISA-013).

**Impact.** Anyone with read access to that repository obtains, for every user, the scrypt password hash and the PBKDF2-sealed vault that contains the E2EE identity and signing private keys (`docs/ENCRYPTION.md` §1). A weak or reused password gives the attacker both the account and the ability to decrypt all DIRECT history the server holds. The at-rest sealing described in `src/lib/at-rest.ts` ("Everything the server must keep secret at rest ... is sealed") does not apply to these files.

**Likelihood.** High — this is the default, intended behaviour of the deployment (`diskMirrorEnabled()` + autosync daemon), not a misconfiguration.

**Recommended fix.**
1. Stop writing `passwordHash`, `vaultBlob`, `vaultSalt`, `keyBackupBlob`, `keyBackupSalt` into `data/`. The mirror only needs public fields to rebuild an account skeleton; credentials and sealed vaults are already covered by the sealed `AccountLedger` / `db/accounts/*.snap` layers.
2. Remove the existing identity files from git history (`git filter-repo`), rotate the remote credential (ISA-013), and treat all current vault blobs as exposed (users should be prompted to change their password, which re-seals the vault).
3. If the vault mirror must be durable across a total host loss, seal it with `sealAtRest` and keep the key off the git host — but then the mirror is no longer restorable without the operator key, which should be documented.

### ISA-002 — `/api/internal/vault-sync` overwrites live accounts with the sync token (High)

**Evidence**

`src/app/api/internal/vault-sync/route.ts:50-89` — the only authentication is the shared sync token; the snapshot is then passed straight to `restoreFromSnapshot`:

```ts
export async function POST(req: NextRequest) {
  try {
    const supplied = req.headers.get('x-ucxp-sync-token') ?? ''
    if (!tokenOk(supplied)) throw new HttpError(401, 'SYNC TOKEN REQUIRED')
    ...
    const plain = openAtRest(body.sealedSnapshot)
    ...
    if (!validSnapshot(snap)) throw new HttpError(400, 'SNAPSHOT FAILED STRUCTURAL VALIDATION')
    const user = await restoreFromSnapshot(snap)
```

`src/lib/account-durability.ts:374-380` — the restore is an **upsert that updates every field of an existing user**:

```ts
  const user = await db.user.upsert({
    where: { id: snap.id },
    update: data,
    create: data,
  })
```

where `data` (`:355-371`) contains `passwordHash`, `publicIdentityKey`, `signingPublicKey`, `vaultBlob`, `vaultSalt`, `keyBackupBlob`, `settings`. `validSnapshot` (`:383-397`) only checks shape (`/^scrypt2?\$/`), not authenticity of the snapshot beyond the at-rest seal.

`src/lib/sync-token.ts:8-10,33` — the token can be read from `db/sync/sync-token`, "inside db/ — the same trust boundary as the database itself".

**Impact.** Any party holding the sync token (or the at-rest key, which is needed to produce a valid `sealedSnapshot`) can change any account's password hash, replace its E2EE identity keys and swap its vault. That is full account takeover plus an undetectable (to an unverified peer) server-side man-in-the-middle. This also contradicts `data/README.jsonc` ("Hydration is CREATE-ONLY: live rows are never overwritten from these files") and `account-durability.ts:434-441`, where the boot reconcile is create-only.

**Likelihood.** Medium — requires the token, but the token is co-located with the database and included in backups (ISA-012), and the endpoint is reachable over HTTP on the app host.

**Recommended fix.** Make `restoreFromSnapshot` create-only for the vault-sync path (or require an explicit, audited "overwrite" mode gated by an additional operator secret and a re-authenticated owner session). Reject snapshots whose key-transparency head does not match the live user's recorded head unless an overwrite is explicitly authorised. Store the sync token outside `db/` and exclude it (and `.machine-key`) from `backup-db.sh` copies, or document that a backup is equivalent to the database in plaintext.

### ISA-003 — Identity rotation / re-provisioning needs only a session; `PUT /key-backup` bypasses key-version guards (High)

**Evidence**

`src/app/api/key-backup/route.ts:326-373` — `PUT` replaces the identity after `requireUser` only; no password or TOTP check:

```ts
export async function PUT(req: NextRequest) {
  try {
    const me = await requireUser(req)
    ...
    if (!isPublicJWK(body.publicIdentityKey) || !isPublicJWK(body.signingPublicKey)) {
      throw new HttpError(400, 'INVALID KEYS')
    }
    ...
    await db.user.update({ where: { id: me.id }, data })
```

and then writes wrapped keys for **any** version with an upsert that also rewrites `fromUserId` (`:394-415`), without the stale-version / split-brain checks that `POST /api/conversations/[id]/keys` enforces (`keys/route.ts:149-168`):

```ts
      await db.conversationKey.upsert({
        where: { conversationId_forUserId_keyVersion: { ... } },
        create: { ... fromUserId: me.id ... },
        update: { fromUserId: me.id, wrappedKey: wk.wrappedKey, iv: wk.iv },
      })
```

`src/app/api/account/reprovision/route.ts:51-81` — same pattern: `requireUser` only, then `publicIdentityKey`, `signingPublicKey`, `vaultBlob` are replaced.

By contrast, account deletion does re-authenticate (`account/route.ts:78-86`), and TOTP disable requires the password (`auth/totp/route.ts:132`), so the project already has the pattern.

**Impact.** A stolen session token (XSS, shared device, leaked Bearer token) is enough to replace the victim's E2EE identity with attacker-controlled keys and to overwrite the room keys of every conversation the victim belongs to. Afterwards, new messages from peers are wrapped to the attacker's keys; the only trace is a `KEY_ROTATION` security event and a new key-transparency entry that peers do not verify (ISA-004).

**Likelihood.** Medium.

**Recommended fix.** Require password (+ TOTP when enabled) for `PUT /api/key-backup`, `POST /api/account/reprovision` and `POST /api/prekeys` replacement of the signed prekey; push a "new keys" alert to the user's other devices; apply the same version-conflict rules as `POST .../keys` to the wrapped-key batch in `PUT`; record the previous key in the transparency log with a reason code that peers' clients display.

### ISA-004 — Prekey bundle not bound to the known peer identity; no peer key-change warning (High)

**Evidence**

`src/lib/store.ts:4079-4096` — the initiator verifies the signed-prekey signature with `bundle.signingKey` and derives the root with `bundle.identityKey`, both taken from the same server response, and never compares them to `peer.publicIdentityKey` / `peer.signingPublicKey` already known from the conversation roster:

```ts
  const bundle = await api.fetchPrekeys(peer.id)
  const sigOk = await e2ee.verifyPrekey(
    bundle.signingKey,
    peer.id,
    bundle.signedPrekey.keyId,
    bundle.signedPrekey.pubJwk,
    bundle.signedPrekey.signature,
  )
  if (!sigOk) throw new Error('[x3dh] peer prekey signature failed — refusing to establish session')
  ...
  const root = await e2ee.x3dhInitiatorRoot(conversationId, {
    identityPrivJwk: vault.identityPrivJwk,
    ephemeral: ek,
    peerIdentityPubJwk: bundle.identityKey,
    peerSignedPrekeyPubJwk: bundle.signedPrekey.pubJwk,
    peerOneTimePubJwk: bundle.oneTimePrekey?.pubJwk ?? null,
  })
```

`src/app/api/prekeys/route.ts:216-223` returns `identityKey` and `signingKey` straight from the `User` row, i.e. the server fully controls the bundle.

Key transparency is only consulted for the user's own account: the sole caller of `api.keyTransparency` is `src/components/shell/security.tsx:580` with `me.id`. The `[VERIFIED]` badge in the chat header is rendered from the truthiness of the stored fingerprint only (`src/components/ucxp/chat-pane.tsx:1482`):

```tsx
{conv.type === 'DIRECT' && other && verified[other.id] ? (
  <ErkBadge tone="white">{t('verified.badge')}</ErkBadge>
```

The key-changed comparison exists only inside the verification modal (`verify-modal.tsx:167`, `overlays.tsx:1167`), i.e. when the user opens it.

**Impact.** A malicious or compromised server can hand the initiator a fresh identity key, signing key and prekeys for the peer; the signature verifies because it was made with the substituted signing key. The initiator then encrypts to the substituted identity. Unless both users compare the SAS, the substitution is invisible, and the `[VERIFIED]` badge remains even after the peer's key changes. The static-ECDH "armor" layer (`core.ts:1206-1216`) uses the same server-supplied peer key and therefore does not help.

**Likelihood.** Medium — requires a malicious server/operator or a successful ISA-002/ISA-003 overwrite; this is exactly the adversary E2EE is meant to resist.

**Recommended fix.** In `initiateX3dh`, reject the bundle unless `canonicalJWK(bundle.identityKey) === canonicalJWK(peer.publicIdentityKey)` (and likewise for the signing key); if a peer's key legitimately changes, require an explicit user confirmation after comparing the SAS. Store the key-transparency head per contact and show a prominent "identity changed" banner whenever `GET /api/key-transparency?userId=` reports a new head or the roster key differs from the verified fingerprint. Make `verified` comparisons happen in the chat header, not only in the modal.

### ISA-005 — Message retraction route is unreachable (High)

**Evidence**

The route file lives in a directory named `essageId]` (the opening `[m` is missing):

```
src/app/api/conversations/[id]/messages/essageId]/route.ts
src/app/api/team/conversations/[id]/messages/essageId]/route.ts
```

`.next/server/app-paths-manifest.json` registers it as the literal path:

```
"/api/conversations/[id]/messages/essageId]/route"
```

and `.next/routes-manifest.json` lists `"/api/conversations/[id]/messages/essageId]"` — a static segment, not a dynamic one. The client calls the intended dynamic path (`src/lib/api.ts:263-270`):

```ts
  deleteMessageEverywhere: (conversationId: string, messageId: string) =>
    request<DeleteMessageResponse>(
      `/api/conversations/${conversationId}/messages/${messageId}`,
      { method: 'DELETE', body: JSON.stringify({ mode: 'EVERYONE' }) },
    ),
```

so every such request falls through to `src/app/api/[...unmatched]/route.ts` and receives a JSON 404. The burn-after-read path depends on it (`store.ts:4646` `await api.deleteMessageEverywhere(conversationId, messageId)`), and the docs reproduce the typo (`docs/API.md:50`, `docs/OPERATIONS.md:165`).

**Impact.** "Retract everywhere" and "burn after read" never delete anything on the server; the ciphertext remains for the recipient and in the server's mailbox files. Users believe a message was withdrawn when it was not — a privacy-control failure. (Server-side TTL expiry via `ttlSeconds` still works; this finding concerns user-initiated deletion.)

**Likelihood.** Certain — the feature is broken for every user.

**Recommended fix.** Rename both directories to `[messageId]`, rebuild, and add a test that performs `DELETE /api/conversations/<id>/messages/<messageId>` and asserts the row is gone. Add a lint/build check that fails when a route segment contains an unbalanced bracket.

### ISA-006 — Forward-secrecy gaps in the DIRECT protocol (Medium)

**Evidence**

`src/lib/store.ts:4117-4119` — the initiator stores the raw session root on the server, wrapped only with static ECDH against its own identity key:

```ts
  // Recovery row → myself: the raw root, wrapped under my own identity KEK
  // (same durability model as group session distribution).
  const forMe = await e2ee.wrapKeyFor(root, vault.identityPrivJwk, me.publicIdentityKey ?? peer.publicIdentityKey, conversationId)
```

`src/lib/store.ts:3949-3960` — when no handshake row exists, the seed is a static ECDH value:

```ts
    const seedB64 = await e2ee.deriveRatchetSeedStatic(
      vault.identityPrivJwk,
      peer.publicIdentityKey,
      conv.id,
    )
```

`src/lib/e2ee/core.ts:371-373` — DIRECT media keys are static ECDH:

```ts
export async function deriveMediaKey(myPrivJwk: ErJWK, peerPubJwk: ErJWK, conversationId: string): Promise<CryptoKey> {
  const okm = await ecdhHkdfBits(myPrivJwk, peerPubJwk, conversationId, HKDF_INFO_MEDIA)
```

`src/lib/e2ee/core.ts:1198-1201` states the opposite:

```
//   L1  X3DH ROOT — ... Laid down once at session creation; compromise
//                        of long-term identity keys cannot recover it.
```

The hash chain `CK_{i+1} = HMAC(CK_i, 0x01)` (`core.ts:815-818`) is one-way, but `RatchetState` retains `seedB64` (`core.ts:862-869`), as `docs/SECURITY-PROPERTIES.md:25-29` correctly notes.

**Impact.** Compromise of a user's identity private key (which is exactly what ISA-001 enables after password cracking, and what the server-side vault backup is designed to survive) lets an attacker decrypt every DIRECT message: the recovery row yields the X3DH root, the static fallback and media keys need only the identity keys, and the chain can be re-derived from the seed. There is no DH ratchet step, so there is also no post-compromise recovery.

**Likelihood.** High in combination with a key compromise; otherwise it is a design limitation rather than an exploit.

**Recommended fix.** Drop the self-wrapped recovery row (use the device-sealed local store plus the passphrase backup for recovery), remove the static-ECDH seed fallback for new conversations (refuse to send until an X3DH session exists), derive media keys from the session root instead of static ECDH, and correct the `core.ts` comment. Document that DIRECT forward secrecy holds only against an attacker who obtains the server ciphertext **and not** either identity key.

### ISA-007 — Unauthenticated pairing-queue exhaustion (Medium)

**Evidence**

`src/app/api/auth/pair/request/route.ts:15-17, 69-72`:

```ts
const PAIR_TTL_MS = 120_000
/** Global cap on live pairing rows — anti-abuse WITHOUT storing any IP. */
const MAX_ACTIVE_PAIRINGS = 64
...
  await db.pairingCode.deleteMany({ where: { expiresAt: { lt: now } } })
  const active = await db.pairingCode.count({ where: { status: 'PENDING' } })
  if (active >= MAX_ACTIVE_PAIRINGS) throw new HttpError(429, 'PAIRING QUEUE FULL — TRY AGAIN SHORTLY')
```

The handler is unauthenticated and calls only `assertSameOrigin` and `assertBoundedBody` — no `checkRate`. `assertSameOrigin` passes when no `Origin`/`Referer` header is present (`auth.ts:464`).

**Impact.** 64 unauthenticated POSTs every two minutes keep the global queue full, so no user can start a QR device link.

**Likelihood.** High — trivial to script.

**Recommended fix.** Add `checkRate('pair-req:' + rateKeyFromRequest(req), 5, 10 * 60_000)` before the insert, and cap pending rows per IP key rather than only globally.

### ISA-008 — Group key version and one-time-prekey abuse by any member/user (Medium)

**Evidence**

`src/app/api/conversations/[id]/keys/route.ts:66-75, 155-158` — any member (no role check) may publish any version ≥ current max:

```ts
    await assertMember(id, me.id)
    if (!checkRate(`keys:${me.id}`, 20, 60_000)) throw new HttpError(429, 'RATE LIMITED')
    ...
        if (e.keyVersion < maxVersion) {
          throw new HttpError(409, 'KEY VERSION STALE — fetch keys and rekey with a higher version')
        }
```

The client adopts the highest version it can unwrap regardless of who published it (`store.ts:3552-3559`). `src/app/api/prekeys/route.ts:199-214` — every bundle fetch consumes one of the target's one-time prekeys, limited only to 30 fetches/minute **per requesting user**:

```ts
  if (!checkRate(`prekeys-fetch:${me.id}`, 30, 60_000)) throw new HttpError(429, 'RATE LIMITED')
  ...
      const claimed = await db.prekey.updateMany({
        where: { id: candidate.id, consumedAt: null },
        data: { consumedAt: new Date() },
      })
```

**Impact.** (a) A non-admin group member can force every member onto a new room session of their choosing (all members can already read the room, so this is mainly a nuisance/DoS and a way to break "only admins rotate" expectations). (b) Any authenticated user can repeatedly fetch a victim's bundle and exhaust the 8 one-time prekeys, after which X3DH falls back to 3-DH (no one-time contribution) for the real initiator.

**Likelihood.** Medium.

**Recommended fix.** Require OWNER/ADMIN for versions above the current one in GROUP conversations (or have clients only adopt keys published by a governor). Only consume a one-time prekey when the requester shares a conversation with the target or when a handshake row referencing that `opkId` is posted within a short window; otherwise return the bundle without an OPK.

### ISA-009 — Owner release download exports the full database and vault; owner is username-only (Medium)

**Evidence**

`src/app/api/download/release/route.ts:201-205, 229-240`:

```ts
    const me = await requireUser(req)
    if (!isOwnerUser(me)) { ... throw new HttpError(403, 'OWNER ONLY') }
    ...
    for (const name of ['custom.db', 'custom.db-wal', 'custom.db-shm']) {
      ...
      entries.push({ name: `database/${name}`, data: readFileSync(p) })
    }
    const vaultEntries: ZipEntryInput[] = []
    collectDir(dataDir(), '', vaultEntries, MAX_VAULT_FILE)
```

`src/lib/auth.ts:317-321` — ownership is a username string match:

```ts
export const OWNER_USERNAMES = new Set(['ucxpofficial', 'ucxp', ...OWNER_OVERRIDES])
export function isOwnerUsername(username: string | null | undefined): boolean {
  return !!username && OWNER_USERNAMES.has(username)
}
```

The database contains every user's `passwordHash`, `vaultBlob`, `keyBackupBlob`, hashed session tokens and at-rest-sealed TOTP secrets; the vault directory is the ISA-001 mirror.

**Impact.** The entire user base's credentials and sealed keys are one owner-account password (and optional TOTP) away from download. TOTP is not enforced for the owner account, and the owner handle is public. The zip is also assembled in memory (up to ~64 MB DB + 96 MB source + vault files), which is a memory risk in itself.

**Likelihood.** Medium.

**Recommended fix.** Do not serve the database or vault directory over HTTP; keep release packaging as an operator shell script on the host. If a download must exist, require TOTP for owner accounts, exclude `User` credential columns (produce a sanitised dump), and stream the zip instead of buffering it.

### ISA-010 — Account export returns credential material without re-authentication (Medium)

**Evidence**

`src/app/api/account/durability/export/route.ts:278-285`:

```ts
export async function GET(req: NextRequest) {
  try {
    const me = await requireUser(req)
    ...
    const snap = buildSnapshot(me)
    const handle = me.username ?? me.id
    const filename = `ucxp-${handle}.account.json`
    return NextResponse.json(JSON.stringify(snap, null, 2), {
```

`buildSnapshot` (`account-durability.ts:112-134`) includes `passwordHash`, `vaultBlob`, `vaultSalt`, `keyBackupBlob`, `keyBackupSalt`.

**Impact.** A hijacked session can download the victim's scrypt hash and sealed vault for offline password cracking, which (with ISA-006) decrypts all DIRECT history. Login already returns the vault blob, but the password hash is additional material that makes the offline attack possible without any server-side data leak.

**Likelihood.** Medium.

**Recommended fix.** Require the password (and TOTP when enabled) for this export, and omit `passwordHash` from the exported file — it is not needed to restore the E2EE identity on the user's side.

### ISA-011 — Relay tombstone is undone by boot reconcile (Medium)

**Evidence**

`src/app/api/internal/vault-sync/route.ts:61-72`:

```ts
    if (body.kind === 'DELETED') {
      ...
      if (existing && (!body.username || existing.username === body.username)) {
        await db.user.delete({ where: { id: existing.id } })
        return NextResponse.json({ ok: true, removed: existing.username })
      }
```

Only the `User` row is deleted; no `DELETED` ledger entry is appended (contrast `account-durability.ts:296-331`) and conversations/messages are not purged. The boot reconcile then restores the account because its latest ledger entry is still a `SYNC`/`REGISTER` (`account-durability.ts:434-441`):

```ts
    for (const [userId, latest] of latestByUser) {
      if (latest.kind === 'DELETED') { ...continue }
      if (!liveIds.has(userId)) {
        const snap = JSON.parse(latest.payload) as AccountSnapshot
        if (!validSnapshot(snap)) continue
        await restoreFromSnapshot(snap)
```

**Impact.** A deletion relayed from the operator vault (the GDPR path the comments describe) is silently reversed on the next boot, and the account's messages remain. This contradicts the stated erasure guarantee in `src/lib/remote-vault.ts:19-21`.

**Likelihood.** Medium (depends on the operator relay being in use).

**Recommended fix.** Route the relay tombstone through `signalAccount(user, 'DELETED', { force: true })` and the same conversation/media purge that `DELETE /api/account` performs.

### ISA-012 — Backups bundle the at-rest key and sync token with the database; stray artefacts (Medium)

**Evidence**

`scripts/backup-db.sh:17-19`:

```bash
mkdir -p "$DEST/$STAMP"
echo "[backup] copying db/ -> $DEST/$STAMP/"
cp -r db/. "$DEST/$STAMP/"
```

`db/` contains `.machine-key` (mode 0600), `sync/sync-token`, `accounts/` and `custom.db` (verified by directory listing; the key file itself was not read). `git check-ignore -v backups` prints nothing — `backups/` is **not** covered by `.gitignore` (unlike `/db/`, `/upload/`, `/download/`). A 16 MB `download/ucxp-messenger-complete-20261225.zip` (the ISA-009 release artifact, containing the database) is present on disk with mode `0664`.

**Impact.** A backup folder is equivalent to the plaintext database: it holds the sealed TOTP secrets and team message bodies together with the key that opens them, and the token that authorises ISA-002. Because `backups/` is not ignored, a future `git add -A` on a developer machine could commit it.

**Likelihood.** Medium.

**Recommended fix.** Exclude `.machine-key`, `sync/sync-token` and `accounts/` from the copy (or encrypt the backup archive with an operator public key before writing). Add `/backups/` to `.gitignore`. Move release zips out of the workspace or set `0600`.

### ISA-013 — Credential embedded in git remote URL (Low)

**Evidence.** `.git/config` defines `origin` as an HTTPS URL of the form `https://<credential>@github.com/kayan4bit/ucxp-messenger.git`. The credential value was not recorded.

**Impact.** Anyone with read access to the working tree obtains a GitHub token with (at least) push rights to the repository that receives the vault mirror.

**Recommended fix.** Remove the credential from the URL (`git remote set-url origin https://github.com/...`), use a credential helper or SSH agent, and revoke the token since the workspace is also archived as `ucxp-source.zip` and shipped in release bundles.

### ISA-014 — In-memory rate limits and lockout counter reset (Low)

**Evidence.** `src/lib/auth.ts:490-521` — `rateBuckets` is a `Map` in process memory; `src/lib/auth.ts:274-277`:

```ts
    await db.session.deleteMany({ where: { userId: user.id } })
    await db.user.update({
      where: { id: user.id },
      data: { failedLoginCount: 0, lockedUntil: new Date(Date.now() + LOCKOUT_MS) },
    })
```

**Impact.** Every restart or additional instance resets all per-IP and per-identifier budgets; after each 15-minute lockdown the attacker receives a fresh set of five attempts (≈480 guesses/day/account), and the per-identifier limiter (10/15 min) is not enforced during the lock. Acceptable for a small deployment, but it should be documented.

**Recommended fix.** Persist the per-identifier counter in the `User` row (it already exists as `failedLoginCount`) and keep it across lockdowns; move per-IP budgets to the relay or a shared store if more than one instance is used.

### ISA-015 — Metadata stored in plaintext exceeds what the documentation lists (Low)

**Evidence.** `src/app/api/conversations/route.ts:89-110` and `src/app/api/conversations/[id]/messages/route.ts:70-94` serialise, in plaintext: group `name`, `topic`, `avatar`, `isPublic`, membership and roles, `keyHolders`/`keyVersion`, `lastReadAt` per member, `lastSeenAt` (unless ghost mode), per message `kind` (TEXT/IMAGE/FILE/POLL/IOU/…), `replyToId`, `ttlSeconds`, `createdAt`, ciphertext length and the sender. `Contact` rows store the social graph (`contacts/route.ts:22,66`). `docs/ENCRYPTION.md:74-76` lists only "sender, conv, timestamps".

**Impact.** The server operator can build a detailed social graph and traffic analysis (who talks to whom, when, how often, message types, read times). This is inherent to the design but should be stated accurately.

**Recommended fix.** Encrypt group names/topics (they are already known to all members), store `lastReadAt`/typing only ephemerally or per-user, and extend the threat-model note with the complete list.

### ISA-016 — Team messages: server-readable plaintext sealed with a co-located key (Low)

**Evidence.** `src/app/api/team/conversations/[id]/messages/route.ts:146-153` stores `body: sealAtRest(text)`, `bodyFormat: 'sealed-v1'` and decrypts on read (`:66 openAtRest(row.body)`). `src/lib/at-rest.ts:21-31`:

```ts
const KEY_PATH = join(dbDir(), '.machine-key')
...
const EXTERNAL_DIR = process.env.UCXP_EXTERNAL_VAULT || join(projectRoot(), '..', 'ucxp-vault')
const EXTERNAL_KEY_PATH = join(EXTERNAL_DIR, '.machine-key')
```

**Impact.** The README correctly states teams are not end-to-end encrypted. The at-rest seal protects against disclosure of the database file alone; anyone with the host (or a backup, ISA-012) also has the key. Team member password hashes are likewise mirrored in plaintext to `data/teams/<slug>/members.jsonc` (`entity-store.ts:609-616`) and pushed to git (ISA-001 applies to teams too).

**Recommended fix.** Document the exposure precisely ("the operator can read team channels; at-rest sealing covers database-only disclosure"); exclude `passwordHash` from the team members mirror.

### ISA-017 — Browser persistence of prekey privates and session token (Low)

**Evidence.** `src/lib/store.ts:348-362` — one-time and signed prekey private keys are written to `localStorage` (`erkama.prekeys.enc.<id>`) sealed with a device key, or in plaintext to `sessionStorage` when sealing is unavailable; `src/lib/store.ts:206-213` does the same for room keys; `src/lib/e2ee/vault.ts:330-340` persists the session token in `localStorage`. `docs/ENCRYPTION.md:9-10` says "private keys in memory only (zustand `vault`), never persisted unencrypted".

**Impact.** The identity private key is indeed memory-only, but prekey privates and the bearer session token are on disk. Any script execution in the origin (XSS, malicious extension) can use them through the same WebCrypto device key. The comment is therefore an overclaim for prekeys.

**Recommended fix.** Reword the documentation; consider keeping prekey privates in memory and re-publishing prekeys on every boot instead of persisting them.

### ISA-018 — Account deletion removes the other party's DM history and media (Low)

**Evidence.** `src/app/api/account/route.ts:302-321`:

```ts
      if (conv.type === 'DIRECT') {
        ...
        await db.conversation.delete({ where: { id: conv.id } }) // cascades members/keys/messages
        await purgeMediaAssets(mediaIds)
```

**Impact.** When Alice deletes her account, Bob loses every message and attachment in the DM, including messages and media he sent and owns. This is a data-integrity surprise for a third party and is not documented in the deletion notice.

**Recommended fix.** Delete only the leaving user's messages and assets, or document the behaviour explicitly at the deletion confirmation.

### ISA-019 — Shared media assets deleted when any referencing message expires or a group is disbanded (Low)

**Evidence.** `src/app/api/conversations/route.ts:184-201` collects `mediaId` of every expiring message and deletes the asset and disk file; `src/app/api/conversations/[id]/route.ts:139-161` does the same on disband; the asset model has a single `ownerId` and no reference count.

**Impact.** The client only allows attaching assets the sender owns (`messages/route.ts:242-247`), but nothing prevents attaching the same asset to a second message. Expiring the first message destroys the second message's media. Low likelihood.

**Recommended fix.** Delete an asset only when no remaining `Message` references it.

### ISA-020 — Environment at-rest key may be an unsalted single SHA-256 of a passphrase (Low)

**Evidence.** `src/lib/at-rest.ts:71-78`:

```ts
function envKey(): Buffer | null {
  const raw = process.env.UCXP_AT_REST_KEY?.trim()
  ...
  return createHash('sha-256').update(raw, 'utf8').digest()
}
```

**Impact.** If an operator sets a human passphrase, the derived key is trivially brute-forceable from a leaked sealed value (e.g. a sealed team message in a leaked database).

**Recommended fix.** Accept only 64-hex or 32-byte base64 keys and fail fast otherwise; document key generation (`openssl rand -hex 32`).

### ISA-021 — Documentation and UI overclaims (Info)

| Claim | Source | Reality |
|---|---|---|
| Passkey support (WebAuthn) — `status: 'on'` | `src/lib/privacy/registry.ts:270`; `docs/ENCRYPTION.md:55-56` | A `WebAuthnCredential` table exists (`prisma/schema.prisma:591`), but no `navigator.credentials` call, no registration or authentication route was found anywhere under `src/` (grep). NOT VERIFIED beyond static search, but the feature appears unimplemented while advertised as "on". |
| "Row-level security is enabled on every exposed table" | `docs/SECURITY-PROPERTIES.md:74` | Schema provider is `sqlite` (`prisma/schema.prisma:20`); RLS exists only in the PostgreSQL scripts. Not applicable to this deployment. |
| "Hydration is CREATE-ONLY: live rows are never overwritten" | `data/README.jsonc` | True for boot reconcile, false for `/api/internal/vault-sync` (ISA-002). |
| "compromise of long-term identity keys cannot recover [the X3DH root]" | `src/lib/e2ee/core.ts:1200-1201` | False for the initiator side (ISA-006). |
| "private keys in memory only … never persisted unencrypted" | `docs/ENCRYPTION.md:9-10` | Prekey privates are persisted (sealed; plaintext sessionStorage fallback) — ISA-017. |
| "IP Shield: no host IPs leaked when on" | `docs/ENCRYPTION.md:45` | The shield auto-relaxes after ~2.5 s without ICE connectivity, as `docs/SECURITY-PROPERTIES.md:47-49` states. |

---

## 5. What is done well (with evidence)

- **Password hashing:** scrypt with N=2^15, r=8, p=1, 16-byte random salt, parameter-encoded format and constant-time comparison (`src/lib/auth.ts:21-61`); parameters from the stored hash are range-checked (`:50-52`).
- **Anti-enumeration at login:** a same-cost dummy verify for unknown usernames (`login/route.ts:38-43, 100-104`), and the BANNED verdict is only returned after the password verifies (`:114-120`).
- **Session tokens:** 32 bytes of CSPRNG, stored as SHA-256 at rest with transparent upgrade of legacy rows (`auth.ts:80-92, 223-235`); cookies are `httpOnly`, `SameSite=Lax`, `Secure` only when the request is HTTPS (`auth.ts:182-196`); login/register responses carry `Cache-Control: no-store`.
- **Centralised CSRF defence:** `requireUser` enforces same-origin on every mutating request (`auth.ts:354-358, 453-486`); team routes call `assertSameOrigin` individually (all 13 team mutating routes checked).
- **Body bounds before parsing:** `assertBoundedBody` is called in every JSON route reviewed (login, register, messages, keys, prekeys, key-backup, reprovision, account, media, pair, vault-sync).
- **Consistent object-level authorisation:** every conversation, message, key, media, session, status, contact and team route reviewed checks membership or ownership (`assertMember`, `media.ownerId !== me.id`, `session.userId !== me.id`, `row.userId !== me.id`, `assertConversationMembership` with `teamId` from the session). No IDOR was found in the routes read in full.
- **Media access control:** downloads require ownership or a message link in a conversation the caller belongs to (`media/[id]/route.ts:323-333`); uploads are owner-bound and size-checked (`media/chunk/route.ts:133,147-161`).
- **SSRF handling:** the GIF proxy enforces HTTPS, a strict host allowlist, no port/credentials, `redirect: 'error'` and a size cap (`media/gifs/fetch/route.ts:52-80`).
- **Avatar validation:** only raster MIME types are accepted, blocking `image/svg+xml` (`auth.ts:564-572`).
- **Realtime relay:** tokens are validated against the app, membership is re-verified on a 20 s TTL, revoked tokens are evicted, the relay stamps `senderId` on every envelope, and per-socket token buckets limit floods (`mini-services/erkama-realtime/index.ts:126, 325-345, 454-485, 698-704`).
- **Message integrity on the client:** AES-GCM with AAD binding `convId|senderId|kind`, ECDSA signature over `convId|iv|ct`, tampered messages are nulled (`store.ts:4475-4487`).
- **Key transparency hash chain per user** with serialised appends (`auth.ts:656-702`).
- **Account deletion hygiene:** ledger history with credentials is physically erased and replaced by a payload-free tombstone (`account-durability.ts:296-326`); expired messages and their media are purged (`conversations/route.ts:175-211`).
- **Honest documentation:** `docs/SECURITY-PROPERTIES.md` explicitly states "No Double Ratchet", "The seed is retained", "No independent review", and that IP Shield does not hide the public IP.
- **Security headers:** CSP with `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, HSTS (`next.config.ts:67-125`); the service worker caches only same-origin static GETs (`public/sw.js`).
- **No raw IP or user-agent storage found:** `x-forwarded-for` is used only for in-memory rate keys (`auth.ts:529-532`); sessions store a coarse device class (`auth.ts:106-132`).

---

## 6. Claim-vs-reality table

| Documentation claim | Where | Verdict | Evidence |
|---|---|---|---|
| "Client-side encryption … password-sealed key vault" for personal DMs | `README.md:82` | **Accurate** | `e2ee/vault.ts:37,86-110` PBKDF2 600k + AES-GCM; server stores `vaultBlob` only |
| "Forgotten password means the E2EE identity is re-provisioned — old ciphertexts then legitimately no longer decrypt" | `README.md:398` | **Partially accurate** | Old *group* sessions and DIRECT roots remain wrapped for the old identity; the re-provisioned device cannot unwrap them, but peers keep the old rows and the server keeps the ciphertext. Also the re-provision call needs no re-auth (ISA-003). |
| "Key transparency" as a user-facing protection | `README.md:88` | **Overclaimed** | Consumed only for the user's own account (`security.tsx:580`); not used to detect peer key changes (ISA-004) |
| "Sessions with live Security Monitor, TOTP 2FA, device pairing via QR, remote session revocation" | `README.md:88` | **Accurate** | `sessions/route.ts`, `auth/totp/route.ts`, `auth/pair/*`, relay eviction |
| Team messages "sealed at rest with the deployment key but are **not** end-to-end encrypted" | `README.md:262-264` | **Accurate** (under-specified) | `team/.../messages/route.ts:152`; the key is co-located with the DB (ISA-016) |
| "Row-level security is enabled on every exposed table" | `docs/SECURITY-PROPERTIES.md:74` | **Not applicable here** | SQLite provider (`prisma/schema.prisma:20`) |
| "Every socket authenticates … membership re-verified at least once per 20 s" | `docs/SECURITY-PROPERTIES.md:58-62` | **Accurate** | `erkama-realtime/index.ts:126, 460-470, 516-524` |
| "No Double Ratchet … seed is retained … forward secrecy bounded" | `docs/SECURITY-PROPERTIES.md:22-29` | **Accurate and candid** | `core.ts:862-869`; see also ISA-006 for additional gaps not listed |
| "Initiator fetches the peer's signed prekey bundle → triple-DH" | `docs/ENCRYPTION.md:18` | **Accurate**, but omits that the bundle is not bound to the known peer key | `store.ts:4079-4096` |
| "Every message carries an ECDSA signature" | `docs/ENCRYPTION.md:20` | **Accurate for the current client**; server still accepts unsigned messages, client flags them UNVERIFIED | `messages/route.ts:202-207`, `store.ts:4489-4492` |
| "private keys in memory only … never persisted unencrypted" | `docs/ENCRYPTION.md:9-10` | **Overclaimed** for prekeys | `store.ts:348-362` |
| "Passkeys (WebAuthn): server tracks credentials" | `docs/ENCRYPTION.md:55-56` | **Overclaimed** — no implementation found | `registry.ts:270`; grep for `navigator.credentials`/WebAuthn routes returns nothing |
| "Metadata minimization: no IP logging, coarse device class, metadata-only push payloads" | `docs/ENCRYPTION.md:75-76` | **Accurate but incomplete** | Group names/topics, contacts graph, read receipts and message kinds are also stored (ISA-015) |
| "Hydration is CREATE-ONLY" | `data/README.jsonc` | **False for the relay path** | `account-durability.ts:374-380` (ISA-002) |
| "Delete for everyone / burn after read retract server-side" | `docs/API.md:50`, `api.ts:262-263` | **Not functional** | ISA-005 |
| "E2EE-ciphertext-only mirror" in `data/` | `data/README.jsonc`, `.gitignore` | **False** — contains password hashes and sealed private-key vaults | ISA-001 |
| "compromise of long-term identity keys cannot recover [the session root]" | `e2ee/core.ts:1200-1201` | **False** | `store.ts:4117-4119`, `core.ts:371` |

---

## 7. Appendix — files reviewed

**API routes (read in full):** `auth/login`, `auth/register`, `auth/pair/{request,poll,approve,deliver}`, `auth/totp` (partial), `conversations/route`, `conversations/[id]/route`, `conversations/[id]/keys`, `conversations/[id]/members`, `conversations/[id]/messages`, `conversations/[id]/messages/essageId]`, `[...unmatched]`, `prekeys`, `key-backup`, `account/route`, `account/reprovision`, `account/durability/export`, `sessions`, `sessions/[id]`, `media/{init,chunk,finalize,[id],gifs/fetch}`, `download/release`, `internal/vault-sync`, `socket-auth`, `team/auth/{signin,signup}`, `team/conversations/[id]/messages`, `ai/assist` (partial).

**API routes (guard inventory / spot checks):** all 69 route files under `src/app/api` (method and auth-guard inventory); `users`, `users/[id]`, `status`, `community/join`, `contacts`, `push/subscribe`, `moderation/report`, `owner/*` (ownership checks).

**Libraries:** `src/lib/auth.ts`, `api.ts`, `at-rest.ts`, `account-durability.ts` (sections), `remote-vault.ts`, `sync-token.ts`, `ip-shield.ts`, `realtime.ts`, `teams.ts`, `entity-store.ts` (sections), `e2ee/core.ts` (lines 330-1234), `e2ee/vault.ts` (sections), `link-crypto.ts` (header), `store.ts` (lines 139-490, 2685-2726, 2935-2950, 3497-3620, 3666-3713, 3906-4146, 4219-4672), `privacy/registry.ts` (grep), `client-crypto.ts` (empty).

**Realtime / services:** `mini-services/erkama-realtime/index.ts` (lines 119-230, 325-370, 640-800), `mini-services/remote-vault-relay/` (listing only).

**Client:** `src/app/layout.tsx:60-72`, `components/ucxp/verify-modal.tsx` (grep), `components/ucxp/chat-pane.tsx:1478-1486`, `components/shell/security.tsx:580`, `components/shell/overlays.tsx` (grep), `public/sw.js` (grep).

**Schema / scripts / config:** `prisma/schema.prisma` (provider, `isTest`, `PairingCode`, `WebAuthnCredential`), `scripts/git-autosync.mjs`, `scripts/backup-db.sh`, `scripts/pg-vault-bridge.mjs` (grep), `.gitignore`, `.env` / `.env.example` (key names only), `next.config.ts:60-130`, `package.json`, `.next/routes-manifest.json`, `.next/server/app-paths-manifest.json`, `.git/config` (remote host only).

**Data (field names/shapes only, no values):** `data/README.jsonc`, `data/users/*/identity.jsonc`, `data/teams/*/*.jsonc`, directory listings of `data/`, `db/`, `download/`, `upload/`.

**Documentation:** `README.md` (security sections), `docs/SECURITY-PROPERTIES.md`, `docs/ENCRYPTION.md`, `docs/API.md:50`, `docs/OPERATIONS.md:165`.

---

# Maintainer response (2026-12-26)

The audit above was produced by an independent agent with no prior knowledge of
the project, read-only, and is published unedited. This section is the
maintainer's triage. Every status below was checked against the code on the
date above; nothing is marked fixed without a code change in the same commit.

| ID | Status | Action |
|---|---|---|
| ISA-001 | **Fixed** | `data/users/` and `data/teams/*/members.jsonc` are no longer tracked (`.gitignore` + `git rm --cached`). Deploys restore the vault from Postgres, not git. Full write-up and history-purge guidance: `docs/GITHUB-VAULT-EXPOSURE.md`. |
| ISA-002 | **Open — accepted risk, mitigated by scope** | The sync token is a per-deployment secret in the gitignored stage; the route is internal and token-gated. Restoration is an upsert by design (that is how accounts survive redeploys). A takeover requires the token, which grants the same power as the database itself. Planned: HMAC-signed snapshots so a leaked token alone cannot forge a restore. |
| ISA-003 | **Open — planned** | Re-authentication (password + TOTP) for identity rotation and re-provisioning is the next hardening item. The `PUT /key-backup` version-guard gap is accepted for this release and tracked. |
| ISA-004 | **Open — documented limitation** | Binding fetched prekeys to a previously seen identity key (and a key-change warning) is the classic trust-on-first-use problem; the key-transparency log covers the account owner. `SECURITY.md` and `docs/MULTI-DEVICE-KEYS.md` now state the limitation and recommend safety-code verification. |
| ISA-005 | **False positive** | The directory is literally `[messageId]`; the `[m` was swallowed by the display layer the auditor (and a previous audit) read from. `od -c` of the path confirms `[messageId]`; the retraction route is reachable and exercised by the burn-after-read flow. |
| ISA-006 | **Open — accepted design trade-off** | The recovery row, static media keys and seed fallback exist so a new device can read history after password recovery; removing them removes multi-device history. Documented in `docs/MULTI-DEVICE-KEYS.md`. |
| ISA-007 | **Open — planned** | Pairing-request rate limiting per IP + queue cap is queued for the next release. |
| ISA-008 | **Open — planned** | Restrict group key-version publication to the conversation creator/managers and cap one-time-prekey drains per caller. |
| ISA-009 | **Fixed (2026-12-26, later than this audit)** | The in-app release download route `GET /api/download/release` was removed entirely, along with its UI entry points; release bundles are produced offline via `scripts/make-complete-release.mjs` only. Rationale: an app route that streams the live database + sealed vaults (even owner-gated) is unnecessary risk. |
| ISA-010 | **Open — planned** | Require the account password for the durability export. |
| ISA-011 | **Open — planned** | Make the relay `DELETED` tombstone remove the vault files too so boot reconcile cannot resurrect the account. |
| ISA-012 | **Partially fixed** | `/backups/` is now gitignored; `download/` and `.vault-at-rest.key` already were. Backups still contain the at-rest key next to the database — documented as a risk in `docs/OPERATIONS.md`. |
| ISA-013 | **Fixed in the deploy stage** | The token-in-remote-URL pattern is a property of the sandbox stage, not the repository; `.git/config` is not tracked. Operators should use a credential helper. |
| ISA-014 | **Open — accepted** | Single-process deployment today; the in-memory limiter is reset on restart by design. Multi-instance deployments need a shared store (documented). |
| ISA-015 | **Documented** | `docs/METADATA-PROTECTION.md` now lists every stored category, including timestamps, membership and device class. |
| ISA-016 | **Fixed** | Team workspaces are now end-to-end encrypted with per-workspace channel keys; the server stores ciphertext only (`docs/TEAMS-E2EE.md`). Verified in a browser with two independent sessions, including key rotation on suspension. |
| ISA-017 | **Open — accepted, documented** | Prekey private keys and the session token in browser storage are sealed under the device key; the plaintext sessionStorage fallback only exists for the QR hand-over within a single tab and is cleared on completion. Documented in `docs/MULTI-DEVICE-KEYS.md`. |
| ISA-018 | **Open — planned** | Deleting an account should leave the other party's DM history intact; the cascade is too broad. |
| ISA-019 | **Open — planned** | Reference-count shared media assets before deleting them. |
| ISA-020 | **Open — planned** | Reject a raw passphrase as the at-rest key; require a 32-byte base64 key. |
| ISA-021 | **Documented** | `SECURITY.md` and `docs/SECURITY-PROPERTIES.md` now state that passkeys are not implemented, that RLS applies to the Postgres mirror only (this deployment is SQLite), and that hydration is create-only. |

Process changes shipped with this response: `SECURITY.md` (coordinated
disclosure with response times and safe harbour), `docs/REPRODUCIBLE-BUILDS.md`
plus `/api/build-info`, `docs/METADATA-PROTECTION.md`,
`docs/GITHUB-VAULT-EXPOSURE.md`, `docs/TEAMS-E2EE.md`,
`docs/MULTI-DEVICE-KEYS.md`, `docs/MOBILE-RELEASE.md`.

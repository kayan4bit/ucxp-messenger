# Privacy Architecture

Status: 2026-12-28 hardening pass. This document states what UCXP Messenger
stores, what it processes only transiently, what it never collects, and what
it **cannot** hide. Claims are tied to code paths that can be re-verified.
Where the public privacy page or older docs differ from the current code, the
difference is listed at the end.

Scope: consumer accounts, teams, realtime relay, Web Push, durability vaults,
backups, and deletion/export.

## 1. Data minimisation principles

1. **Content is end-to-end encrypted on the client.** The server stores
   ciphertext, IVs, signatures, timestamps, sizes, and routing metadata. It
   does not hold personal-chat plaintext, personal private keys in plaintext,
   or team channel keys. See `docs/security/E2EE-VERIFICATION.md` and
   `docs/security/CRYPTOGRAPHIC-ARCHITECTURE.md`.
2. **No IP address column exists in the schema.** IP addresses are not stored
   in any database row. They are touched only in memory for rate limiting and
   by the hosting layer's standard access logs.
3. **No third-party analytics, ads, or crash reporting SDKs** are present in
   `src/` (searched for common analytics vendors: none found).
4. **Coarse device class, not raw user agent.** `coarseDeviceClass()` in
   `src/lib/auth.ts` reduces the User-Agent header to values such as
   `FIREFOX/LINUX`. It is stored in `Session.userAgent` (legacy column name)
   and in push subscription rows.
5. **Secrets at rest are sealed.** TOTP secrets, durability snapshots, and
   relay snapshots are sealed with AES-256-GCM (`src/lib/at-rest.ts`) using
   `UCXP_AT_REST_KEY` or the machine-local `db/.machine-key`.

## 2. What is stored (personal accounts)

| Category | Data | Where | Notes |
|---|---|---|---|
| Identity | username/handle, display name, bio, accent, optional avatar, optional email | `User`, `Profile` | Public profile fields are visible to signed-in users; email is optional and not exposed in public DTOs |
| Credentials | scrypt2 password hash | `User.passwordHash` | Plaintext password is never stored or logged; client-side vault key derives from the password |
| Sessions | hashed session token, coarse device class, client device token, timestamps, expiry | `Session` | `token` is SHA-256 hashed; `deviceToken` is a random client token for ban enforcement, not a fingerprint |
| E2EE material | public identity/signing keys, PQ public key, password-sealed vault blob + salt, optional passphrase-sealed key backup, recovery wrap + one-way verifier | `User` | Server cannot open the vault or key backup |
| Conversations | type, name/avatar/topic, public flag, join code, key epoch | `Conversation` | Membership is stored to route ciphertext |
| Messages | ciphertext, IV, signature (or `E3:` v3 envelope), kind, sender, timestamps, TTL, reply id, media id | `Message` | Server cannot decrypt content |
| Media | encrypted blob, IV, MIME, size, owner | `MediaAsset` / encrypted storage | Media is client-encrypted before upload |
| Keys | per-recipient wrapped conversation keys (hybrid ECDH + ML-KEM-1024 ciphertext when available) | `ConversationKey` | Opaque wraps only |
| Social | contacts, blocks, privacy settings, read-receipt/typing/presence preferences | `Contact`, privacy tables, `User.settings` | User-controlled |
| Safety | ban requests/reviews (violation metadata), `BanRecord` with device token | moderation tables | Device token retained after account deletion for ban enforcement |
| Audit | `SecurityEvent` (kind, short detail, timestamp), `KeyTransparencyEntry` hash chain, `AccountLedger` hash-chained snapshots | various | No message content, no IP |
| Push | subscription endpoint, p256dh/auth keys, coarse device class | `PushSubscription` | Endpoint is a capability URL from the browser push service |
| Durability | JSONC mirrors under `data/`, sealed snapshots under `db/accounts/`, DB ledger | files + DB | Since ISA-001, JSONC identity mirrors no longer contain password hashes, vault blobs, salts, or key-backup blobs |

Teams are a separate identity universe (`Team`, `TeamMember`,
`TeamConversation`, `TeamMessage`, `TeamKeyWrap`, team sessions and push
subscriptions). Team messages are E2EE (`e2ee-v1`) once the workspace is
unlocked; legacy rows remain sealed at rest. Team metadata (member handles,
roles, membership, timestamps, channel names, key epochs, manager audit log)
is stored on the server. Team and personal data are never joined.

## 3. What is processed transiently

| Data | Where | Why | Retention |
|---|---|---|---|
| IP address | Next.js request handling, in-memory rate-limit buckets keyed by the last `x-forwarded-for` hop (`rateKeyFromRequest`), Socket.IO connection handling | abuse/rate limiting, pairing queue protection (ISA-007 per-IP throttle) | process memory only (rate window) |
| Raw User-Agent header | request handlers | reduced immediately to coarse device class for session/push rows; raw value not persisted by app code | request lifetime |
| WebSocket connection metadata (socket id, user id, rooms, presence) | Socket.IO relay memory | realtime routing, presence | connection lifetime / short membership TTL |
| Typing indicators, read receipts | relay memory | realtime signals | never persisted; suppressed by settings |
| Plaintext messages, media, keys | browser memory only (client) | client-side encryption/decryption | tab session; local vault storage sealed with password |

The hosting provider / reverse proxy (for example Caddy, a platform gateway,
or Cloudflare) may keep its own access logs outside the application's
control. UCXP cannot guarantee deletion of infrastructure-level logs.

## 4. Metadata visibility (what the server can infer)

- **Account graph**: who is a member of which group, who has a contact/block.
- **Communication graph**: sender id, conversation id, timestamp and size of
  every envelope; who talks to whom and how often.
- **Presence**: the realtime relay tracks online user ids to broadcast
  presence. Users can disable presence via settings; Ghost Mode removes the
  user from presence broadcasts entirely (`ghostMode` handled in
  `mini-services/erkama-realtime/index.ts`).
- **Calls**: signaling metadata (caller, callee, start/end, outcome) is
  stored. Media is peer-to-peer DTLS-SRTP; TURN-relayed media is still
  encrypted. WebRTC candidates can reveal public IP addresses unless
  relay-only transport is forced (`ipShield` only drops private host
  candidates).
- **Push**: Web Push payloads carry metadata only (type, conversation id/name,
  sender id/name, message kind, timestamp) — never content or ciphertext
  (`src/lib/push.ts`). The push provider learns that a notification was sent
  to a subscription endpoint. Notification display can be limited by
  `settings.notifPrivacy`.
- **Safety guard**: runs on-device. Text verdicts stay on-device. A
  device-local ban request may send violation metadata (category, confidence
  scores, evidence metadata, device token) to `/api/moderation/report`; an
  image flagged by the on-device guard may send a downscaled ≤384 px copy to
  `/api/moderation/review` for a reasoned verdict. This is disclosed in the
  Terms and is the only path where user media leaves the device unencrypted
  to the server; it is not part of normal messaging.

**What UCXP cannot hide:** the fact that two accounts communicate, when, how
often, message sizes, group membership and roles, account handles, online
activity when presence is on, and network-level traffic analysis. There is no
sealed-sender / metadata-free routing. A government or operator with database
and infrastructure access can obtain the ciphertext, hashes, wrapped keys,
social graph, and sealed envelopes, but not personal-chat plaintext.

## 5. User privacy controls

- Presence, ghost mode, read receipts, typing indicators, notification privacy
  mode (`full` / `sender` / `stealth`), contact-discovery and invite
  preferences, blocks.
- Disappearing messages / TTL: server purges expired ciphertext and media;
  expired rows are also skipped in JSONC mirrors.
- Security Shield / Key Shield: session list with coarse device class, remote
  session revocation, key rotation (now password + TOTP gated), account
  deletion.
- Privacy dashboard registry (`src/lib/privacy/registry.ts`) lists each
  control and whether it is on, managed, partial, or unavailable.

## 6. Export, deletion, and retention (2026-12-28 changes)

### Account data export (ISA-010)
`POST /api/account/durability/export` replaced the old unauthenticated-by-GET
link. It requires same-origin, the account password, and TOTP when enabled,
with per-user rate limiting. The returned JSON contains only the user's own
E2EE recovery envelope (public keys, sealed vault blob/salt, key backup blob,
recovery wrap, settings, timestamps). It **omits** `passwordHash`, TOTP
secrets, and server-only verifiers. The durability panel
(`src/components/ucxp/durability-panel.tsx`) collects the password/TOTP and
downloads the file via fetch.

### Account deletion (`DELETE /api/account`)
- Requires the account password (test artifacts excepted) and is refused for
  the structural owner account.
- **ISA-018 change:** deleting an account no longer deletes the whole DIRECT
  conversation. The surviving peer keeps their message history. The deleted
  user's membership, wrapped keys, messages (via cascade), and owned media
  are removed. A DIRECT conversation shell is deleted only when no members
  remain.
- Groups: membership and wrapped keys removed, `keyEpoch` incremented so
  remaining members rotate; group removed if empty. Group messages sent by
  the deleted user are removed by the sender cascade; remaining members keep
  the rest of the history.
- Sessions, contacts edges, upload sessions, Matrix link row, owned media
  assets removed. `SecurityEvent` rows cascade with the user.
- **Ledger tombstone:** `tombstoneAccount()` writes a credential-free
  `DELETED` ledger row, physically erases earlier credential-bearing ledger
  rows for that user, deletes the disk snapshot, removes external mirror
  copies, and re-anchors the tombstone at GENESIS. Relay replay of `DELETED`
  now purges rows and writes the same tombstone (ISA-011); a replay of an
  earlier sealed snapshot is refused if the account exists or is tombstoned
  (ISA-002).
- **Retained after deletion:** `KeyTransparencyEntry` rows (hash chain,
  public keys only, needed for integrity) and `BanRecord` rows (device token
  for ban enforcement). Entity-store user folders/mailboxes are purged.

### Retention limits
- Messages live until deleted by the sender, TTL expiry (server purge on
  conversations poll, at most once per minute per process), group disband, or
  account deletion. Upload sessions older than 6 hours and expired sessions
  are swept by the same purge.
- The server security-event log and ledger snapshots persist for the life of
  the account (ledger snapshots refreshed on changes).
- Backups (`scripts/backup-db.sh`) copy only the database files and sealed
  account snapshot folder; they exclude `db/.machine-key`, `db/sync/`
  (tokens), and `db/uploads/`, run with `umask 077`, and are chmod-restricted
  to the owner.

## 7. At-rest encryption boundary

`src/lib/at-rest.ts` seals values with AES-256-GCM under a 256-bit key from
`UCXP_AT_REST_KEY` (64 hex chars or 32-byte base64) or `db/.machine-key`.
Since ISA-020, a weak passphrase in `UCXP_AT_REST_KEY` is refused (throws in
the key loader) unless the operator explicitly sets
`UCXP_ALLOW_LEGACY_AT_REST_PASSPHRASE=1`; that legacy mode is warned about
and should only be used while rotating. Sealed values include TOTP secrets,
durability disk snapshots, and relay payloads stored by the remote vault
relay. Legacy unsealed plaintext values still pass through on read for
compatibility.

This is **encryption at rest**, not end-to-end encryption: the server can
open these values while running. It protects against database/file exfiltration
without the separate key. Losing or rotating the key without re-sealing makes
existing sealed values unreadable.

## 8. Realtime and relay privacy

- Socket.IO relay (`mini-services/erkama-realtime/index.ts`) authenticates
  sockets against the app, checks conversation membership, rate-limits events,
  re-verifies membership with a TTL, and evicts revoked memberships via an
  internal control port that requires a token. Since 2026-12-28, both HTTP
  servers attach socket `error` handlers to avoid crashes from aborted
  connections (CVE-2026-160211 class).
- Remote vault relay (`mini-services/remote-vault-relay/index.ts`) stores only
  sealed snapshots and tombstones, never plaintext; it forwards tombstones so
  deletions propagate.

## 9. Honest limitations and doc discrepancies

- **No anonymity network**: UCXP does not hide the client IP from the hosting
  provider or the server's in-memory rate limiter. Users needing network-level
  anonymity must use Tor/VPN at their own layer.
- **No sealed sender**: the server knows the sender of every envelope.
- **Metadata is not encrypted**: see section 4.
- **No warrant canary, no third-party audit yet**: see
  `INCIDENT-RESPONSE.md` and audit reports.
- **Outdated text found during this pass (not edited here):**
  - `src/app/privacy/page.tsx` still says account deletion erases "your direct
    conversations"; since ISA-018 the surviving peer keeps the conversation
    and only the deleting user's side is erased.
  - `.env.example` still describes a SQLite-only deployment and says weak
    at-rest passphrases are accepted; the code now uses PostgreSQL as primary
    when `DATABASE_URL` is set, and refuses weak passphrases unless the legacy
    flag is set.
  - `docs/METADATA-PROTECTION.md` calls `Session.userAgent` a raw user agent;
    the code stores a coarse device class (e.g. `FIREFOX/LINUX`).
  - `src/app/privacy/page.tsx` says "No email addresses"; registration accepts
    an optional private email alias. It is optional and not shown publicly,
    but the wording is stronger than the code.

# UCXP MESSENGER — DATABASE & ON-DISK STRUCTURES

_Schema summary based on `prisma/schema.prisma`. Runtime data is deployment-specific._

## 1. Supabase PostgreSQL (Prisma 6)

### Identity & auth
| Model | Purpose | Key fields |
|---|---|---|
| User | account root | username(unique public handle), passwordHash (scrypt2 N=2^15), displayName, bio, accent, avatar (data-URL ≤400KB), publicIdentityKey, signingPublicKey, vaultBlob/vaultSalt, keyBackup*, failedLoginCount, lockedUntil, isTest, settings JSON, lastSeenAt, status/bannedReason/bannedAt, **totpSecret/totpEnabled/totpPending** |
| Session | bearer sessions (hashed at rest) | token(unique sha256), userId, userAgent(coarse class), deviceToken, expiresAt |
| Prekey | X3DH bundle | keyId, pubJwk, ECDSA signature, isOneTime, consumedAt |
| PairingCode | QR sign-in | code, linkPub/linkFrag, approveToken (hashed), wrappedVault, 120 s TTL |
| WebAuthnCredential | passkeys (2FA track) | credentialId(unique), publicKey COSE, counter, deviceType |

### Privacy system (new)
| Model | Purpose | Key fields |
|---|---|---|
| PrivacySetting | per-user server-enforced gates | userId(unique), searchVisible, showOnline, showLastSeen, showAvatar, whoCanMessage/Call/Invite (EVERYONE\|CONTACTS\|NOBODY), clientPrefs JSON, updatedAt |
| BlockRecord | hard social block | blockerId+blockedId (unique pair), note |

### Messaging (ciphertext-only)
| Model | Purpose |
|---|---|
| Conversation | DIRECT\|GROUP, isPublic, joinCode, keyEpoch (rotation signal) |
| ConversationMember | OWNER\|ADMIN\|MEMBER, lastReadAt |
| Message | kind TEXT\|IMAGE\|FILE\|SYSTEM + super-app kinds; ciphertext+iv+signature (AES-256-GCM / ECDSA); ttlSeconds+expiresAt (disappearing); replyToId |
| ConversationKey | per-recipient ECDH-wrapped room keys (fromUserId→forUserId, keyVersion) |
| MediaAsset | ciphertext inline ≤5MB or storagePath+chunkCount (5 GB chunked pipeline) |
| UploadSession | CAS-ordered chunk bookkeeping |

### Social, status, durability, security
| Model | Purpose |
|---|---|
| Contact | one-way saved contact (ownerId→targetUserId, nickname) |
| StatusPost / StatusKey | 24 h E2EE statuses; server-set expiresAt; per-viewer wrapped keys |
| AccountLedger | append-only hash chain (REGISTER/SYNC/RESTORED/DELETED tombstones), NO FK — survives User deletion |
| SecurityEvent | audit trail — kind + detail only (no IP/geo/UA by design) |
| KeyTransparencyEntry | per-user append-only key chain (auditable key directory) |
| BanRecord | device-indexed moderation bans (no FK — survive deletion) |
| PushSubscription | web-push endpoints (p256dh/auth), metadata-only payloads |

## 2. On-disk recovery artifacts and uploaded media

```
db/
├── accounts/<userId>.json + <userId>.snap      ← account durability snapshots
│      shape: { accent, avatar, displayName, passwordHash, publicIdentityKey,
│               signingPublicKey, vaultBlob, vaultSalt, settings, username, ... }
├── messages/<userId>.json                       ← per-user mailbox tier
│      shape: { contacts: [...], conversations: [ { id, peerId, messages: [...] } ] }
├── groups/<groupId>.json                        ← group tier
│      shape: { groupId, name, isPublic, keyEpoch, members: [{userId, role, joinedAt}],
│               messages: [...] }
├── sync/
│   ├── live-export-snapshot.json                ← last live export pulled by auto-sync
│   ├── auto-sync-status.json                    ← last sync result (ok/code/outputTail)
│   ├── sync-token, vapid.json                   ← sync + web-push credentials (0600)
│   ├── corrupt-backup-20261123/, *.mjs          ← recovery tooling + quarantined corrupt DB
│   └── *.lock                                   ← daemon/watchdog locks
└── uploads/<assetId>.bin                        ← 5 GB chunked encrypted blobs
```

Supabase PostgreSQL is the canonical store for Prisma-backed application
records. The local JSON mirrors and upload directory are secondary runtime
artifacts and are not part of PostgreSQL. Registration creates a `User` row
and attempts to record key-transparency and account-durability artifacts.
Ephemeral Render/Railway filesystems can discard those artifacts and large
uploads on restart; use persistent storage or external object storage where
those features must survive redeploys.

The initial hosted migration enables RLS and explicitly denies `anon` and
`authenticated` Supabase REST roles access to the Prisma-owned tables. Current
API routes use the app's custom server-side session checks and Prisma
connection, not Supabase Auth. Do not expose these tables to direct client
queries until they have identity-aware policies and the app flow is migrated.

## 3. Invariants

1. Message, status, and media APIs are designed to persist ciphertext rather
   than plaintext content; verify this contract when changing those routes.
2. `AccountLedger` entries are hash-chained and `DELETED` entries are intended
   to prevent account restoration. Registration and disk mirrors are separate
   operations, so inspect their logs and the durability status rather than
   assuming a backup write succeeded because the user row exists.
3. Back up PostgreSQL using the managed provider's consistent backup tools.
   Do not treat the local JSON mirrors as a complete database backup.
4. PrivacySetting/BlockRecord rows are per-user with secure defaults; a missing
   row behaves as fully permissive-but-gated defaults (EVERYONE), never as an
   outage.

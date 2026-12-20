# UCXP MESSENGER — DATABASE & ON-DISK STRUCTURES

_All shapes verified against `prisma/schema.prisma` and the live files under `db/`._

## 1. SQLite (`db/custom.db`, WAL mode, Prisma 6)

### Identity & auth
| Model | Purpose | Key fields |
|---|---|---|
| User | account root | email(unique), username(unique public handle), passwordHash (scrypt2 N=2^15), displayName, bio, accent, avatar (data-URL ≤400KB), publicIdentityKey, signingPublicKey, vaultBlob/vaultSalt, keyBackup* , failedLoginCount, lockedUntil, isTest, settings JSON, lastSeenAt, status/bannedReason/bannedAt, **totpSecret/totpEnabled/totpPending** |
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

## 2. On-disk JSON artifacts (the visible "database files")

```
db/
├── custom.db / custom.db-wal / custom.db-shm   ← SQLite + WAL (wal/shm NOT tracked in git;
│                                                  WAL is checkpointed before every commit)
├── accounts/<userId>.json + <userId>.snap      ← account durability snapshots
│      shape: { accent, avatar, displayName, email, passwordHash, publicIdentityKey,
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

Current contents (2026-12-03, owner order "REMOVE ALL TEST ACCOUNTS"): **ZERO
accounts — pristine empty state**. Every table holds 0 rows (verified
row-by-row), the file was VACUUMed so no deleted-row residue survives, and the
ledger/disk tiers (`accounts/`, `groups/`, `messages/`) are empty. The
sandbox restore had wiped the untracked `db/` directory, which also removed
every previously registered account — that is why old handles reported
"INVALID CREDENTIALS". Registration is proven healthy end-to-end
(register → login → wrong-password 401) and the probe artifact was purged
immediately per the permanent owner policy: no test/QA/probe accounts, ever.

## 3. Invariants

1. The server never stores plaintext message/status/media content — only
   AES-256-GCM ciphertext (verified structurally + cryptographically by
   `scripts/real-accounts-test.mjs` Phase A).
2. Every `User` has a ledger trail; `DELETED` tombstones are chain-anchored at
   GENESIS so the live→workspace sync and boot reconcile can never resurrect
   the account (verified 2026-11-24/25 with QA + probe purges).
3. WAL must be checkpointed (`PRAGMA wal_checkpoint(TRUNCATE)`) before any
   commit that ships `db/custom.db` — a stale WAL in a fresh deploy is the
   documented corruption vector behind `db/sync/corrupt-backup-20261123`.
4. PrivacySetting/BlockRecord rows are per-user with secure defaults; a missing
   row behaves as fully permissive-but-gated defaults (EVERYONE), never as an
   outage.

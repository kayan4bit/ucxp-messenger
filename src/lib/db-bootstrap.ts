// ─────────────────────────────────────────────────────────────
// DATABASE SCHEMA BOOTSTRAP — embedded DDL (deploy resilience).
//
// A fresh deployment host that starts with a missing/empty SQLite file
// gets NO tables (prisma db push never ran there) — every API call 500s
// and the durability boot reconcile cannot restore accounts. This file
// carries the EXACT 'from-empty' DDL that 'prisma db push' would apply.
// instrumentation.ts executes it once when the User table is missing.
// REGENERATE after every schema change: node scripts/gen-db-bootstrap.mjs
// ─────────────────────────────────────────────────────────────

export const BOOTSTRAP_STATEMENTS: string[] = [
  `CREATE TABLE "User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "username" TEXT,
    "passwordHash" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "bio" TEXT,
    "accent" TEXT NOT NULL DEFAULT '#D71921',
    "avatar" TEXT,
    "publicIdentityKey" TEXT NOT NULL,
    "signingPublicKey" TEXT NOT NULL,
    "vaultBlob" TEXT,
    "vaultSalt" TEXT,
    "keyBackupBlob" TEXT,
    "keyBackupSalt" TEXT,
    "keyBackupHint" TEXT,
    "keyBackupAt" DATETIME,
    "failedLoginCount" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" DATETIME,
    "isTest" BOOLEAN NOT NULL DEFAULT false,
    "settings" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" DATETIME,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "bannedReason" TEXT,
    "bannedAt" DATETIME,
    "totpSecret" TEXT,
    "totpEnabled" BOOLEAN NOT NULL DEFAULT false,
    "totpPending" TEXT
)`,
  `CREATE TABLE "Prekey" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "keyId" INTEGER NOT NULL,
    "pubJwk" TEXT NOT NULL,
    "signature" TEXT NOT NULL,
    "isOneTime" BOOLEAN NOT NULL DEFAULT false,
    "consumedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Prekey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`,
  `CREATE TABLE "PushSubscription" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "userAgent" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PushSubscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`,
  `CREATE TABLE "Contact" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "targetUserId" TEXT NOT NULL,
    "nickname" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Contact_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Contact_targetUserId_fkey" FOREIGN KEY ("targetUserId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`,
  `CREATE TABLE "AccountLedger" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "username" TEXT,
    "kind" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "prevHash" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
)`,
  `CREATE TABLE "SecurityEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "detail" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SecurityEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`,
  `CREATE TABLE "KeyTransparencyEntry" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "identityKey" TEXT NOT NULL,
    "signingKey" TEXT NOT NULL,
    "prevHash" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
)`,
  `CREATE TABLE "Session" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "token" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "userAgent" TEXT,
    "deviceToken" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" DATETIME NOT NULL,
    CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`,
  `CREATE TABLE "Conversation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "type" TEXT NOT NULL,
    "name" TEXT,
    "isPublic" BOOLEAN NOT NULL DEFAULT false,
    "topic" TEXT,
    "joinCode" TEXT,
    "avatar" TEXT,
    "keyEpoch" INTEGER NOT NULL DEFAULT 1,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
)`,
  `CREATE TABLE "ConversationMember" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "conversationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'MEMBER',
    "joinedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastReadAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ConversationMember_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ConversationMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`,
  `CREATE TABLE "Message" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "conversationId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'TEXT',
    "replyToId" TEXT,
    "ciphertext" TEXT NOT NULL,
    "iv" TEXT NOT NULL,
    "signature" TEXT,
    "mediaId" TEXT,
    "ttlSeconds" INTEGER,
    "expiresAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "editedAt" DATETIME,
    CONSTRAINT "Message_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Message_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Message_replyToId_fkey" FOREIGN KEY ("replyToId") REFERENCES "Message" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Message_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "MediaAsset" ("id") ON DELETE SET NULL ON UPDATE CASCADE
)`,
  `CREATE TABLE "MediaAsset" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "ciphertext" TEXT NOT NULL,
    "iv" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL DEFAULT 'application/octet-stream',
    "size" INTEGER NOT NULL,
    "storagePath" TEXT,
    "chunkCount" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MediaAsset_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
)`,
  `CREATE TABLE "UploadSession" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "expectedChunks" INTEGER NOT NULL,
    "receivedBytes" INTEGER NOT NULL DEFAULT 0,
    "receivedChunks" INTEGER NOT NULL DEFAULT 0,
    "size" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UploadSession_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`,
  `CREATE TABLE "ConversationKey" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "conversationId" TEXT NOT NULL,
    "fromUserId" TEXT NOT NULL,
    "forUserId" TEXT NOT NULL,
    "wrappedKey" TEXT NOT NULL,
    "iv" TEXT NOT NULL,
    "keyVersion" INTEGER NOT NULL DEFAULT 1,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ConversationKey_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ConversationKey_fromUserId_fkey" FOREIGN KEY ("fromUserId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ConversationKey_forUserId_fkey" FOREIGN KEY ("forUserId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
)`,
  `CREATE TABLE "BanRecord" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT,
    "username" TEXT,
    "deviceToken" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "confidence" REAL NOT NULL,
    "evidenceMeta" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "active" BOOLEAN NOT NULL DEFAULT true
)`,
  `CREATE TABLE "MatrixLink" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "homeserverUrl" TEXT NOT NULL,
    "matrixUserId" TEXT NOT NULL,
    "accessToken" TEXT NOT NULL,
    "deviceId" TEXT,
    "bridgeToken" TEXT NOT NULL,
    "syncState" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSyncAt" DATETIME,
    CONSTRAINT "MatrixLink_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`,
  `CREATE TABLE "StatusPost" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "ciphertext" TEXT NOT NULL,
    "iv" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" DATETIME NOT NULL,
    CONSTRAINT "StatusPost_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`,
  `CREATE TABLE "StatusKey" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "statusId" TEXT NOT NULL,
    "forUserId" TEXT NOT NULL,
    "wrappedKey" TEXT NOT NULL,
    "iv" TEXT NOT NULL,
    "keyVersion" INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT "StatusKey_statusId_fkey" FOREIGN KEY ("statusId") REFERENCES "StatusPost" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "StatusKey_forUserId_fkey" FOREIGN KEY ("forUserId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`,
  `CREATE TABLE "PairingCode" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "linkPub" TEXT NOT NULL,
    "linkFrag" TEXT NOT NULL,
    "deviceToken" TEXT,
    "userId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "approveToken" TEXT,
    "sessionToken" TEXT,
    "wrappedVault" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" DATETIME NOT NULL,
    "consumedAt" DATETIME
)`,
  `CREATE TABLE "PrivacySetting" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "searchVisible" BOOLEAN NOT NULL DEFAULT true,
    "showOnline" BOOLEAN NOT NULL DEFAULT true,
    "showLastSeen" BOOLEAN NOT NULL DEFAULT true,
    "showAvatar" BOOLEAN NOT NULL DEFAULT true,
    "whoCanMessage" TEXT NOT NULL DEFAULT 'EVERYONE',
    "whoCanCall" TEXT NOT NULL DEFAULT 'EVERYONE',
    "whoCanInvite" TEXT NOT NULL DEFAULT 'EVERYONE',
    "clientPrefs" TEXT NOT NULL DEFAULT '{}',
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "PrivacySetting_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`,
  `CREATE TABLE "BlockRecord" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "blockerId" TEXT NOT NULL,
    "blockedId" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BlockRecord_blockerId_fkey" FOREIGN KEY ("blockerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "BlockRecord_blockedId_fkey" FOREIGN KEY ("blockedId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`,
  `CREATE TABLE "WebAuthnCredential" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "credentialId" TEXT NOT NULL,
    "publicKey" TEXT NOT NULL,
    "counter" INTEGER NOT NULL DEFAULT 0,
    "deviceType" TEXT,
    "backedUp" BOOLEAN NOT NULL DEFAULT false,
    "transports" TEXT,
    "name" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" DATETIME,
    CONSTRAINT "WebAuthnCredential_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`,
  `CREATE TABLE "Profile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "authUid" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Profile_id_fkey" FOREIGN KEY ("id") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`,
  `CREATE TABLE "Team" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "messageRetentionDays" INTEGER NOT NULL DEFAULT 0,
    "requireMemberApproval" BOOLEAN NOT NULL DEFAULT true,
    "allowMemberChannelCreate" BOOLEAN NOT NULL DEFAULT false,
    "maxMembers" INTEGER NOT NULL DEFAULT 50,
    "defaultMessageTtlSeconds" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
)`,
  `CREATE TABLE "TeamMember" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "teamId" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'MEMBER',
    "status" TEXT NOT NULL DEFAULT 'INVITED',
    "mustChangePassword" BOOLEAN NOT NULL DEFAULT true,
    "authUid" TEXT,
    "createdBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "lastLoginAt" DATETIME,
    "failedLoginCount" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" DATETIME,
    CONSTRAINT "TeamMember_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`,
  `CREATE TABLE "TeamSession" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "token" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "deviceClass" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" DATETIME NOT NULL,
    "revokedAt" DATETIME,
    CONSTRAINT "TeamSession_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "TeamMember" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`,
  `CREATE TABLE "TeamConversation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "teamId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "topic" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'CHANNEL',
    "createdBy" TEXT NOT NULL,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "TeamConversation_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`,
  `CREATE TABLE "TeamConversationMember" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "conversationId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "joinedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastReadAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TeamConversationMember_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "TeamConversation" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TeamConversationMember_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "TeamMember" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`,
  `CREATE TABLE "TeamMessage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "teamId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'TEXT',
    "body" TEXT NOT NULL,
    "bodyFormat" TEXT NOT NULL DEFAULT 'sealed-v1',
    "replyToId" TEXT,
    "ttlSeconds" INTEGER,
    "expiresAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TeamMessage_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TeamMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "TeamConversation" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TeamMessage_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "TeamMember" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TeamMessage_replyToId_fkey" FOREIGN KEY ("replyToId") REFERENCES "TeamMessage" ("id") ON DELETE SET NULL ON UPDATE CASCADE
)`,
  `CREATE TABLE "TeamAudit" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "teamId" TEXT NOT NULL,
    "actorId" TEXT,
    "action" TEXT NOT NULL,
    "detail" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TeamAudit_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`,
  `CREATE UNIQUE INDEX "User_username_key" ON "User"("username")`,
  `CREATE INDEX "Prekey_userId_isOneTime_consumedAt_idx" ON "Prekey"("userId", "isOneTime", "consumedAt")`,
  `CREATE UNIQUE INDEX "Prekey_userId_keyId_key" ON "Prekey"("userId", "keyId")`,
  `CREATE UNIQUE INDEX "PushSubscription_endpoint_key" ON "PushSubscription"("endpoint")`,
  `CREATE INDEX "PushSubscription_userId_idx" ON "PushSubscription"("userId")`,
  `CREATE INDEX "Contact_ownerId_idx" ON "Contact"("ownerId")`,
  `CREATE UNIQUE INDEX "Contact_ownerId_targetUserId_key" ON "Contact"("ownerId", "targetUserId")`,
  `CREATE INDEX "AccountLedger_userId_createdAt_idx" ON "AccountLedger"("userId", "createdAt")`,
  `CREATE INDEX "AccountLedger_username_idx" ON "AccountLedger"("username")`,
  `CREATE INDEX "AccountLedger_createdAt_idx" ON "AccountLedger"("createdAt")`,
  `CREATE INDEX "SecurityEvent_userId_createdAt_idx" ON "SecurityEvent"("userId", "createdAt")`,
  `CREATE INDEX "SecurityEvent_createdAt_idx" ON "SecurityEvent"("createdAt")`,
  `CREATE INDEX "KeyTransparencyEntry_userId_idx" ON "KeyTransparencyEntry"("userId")`,
  `CREATE UNIQUE INDEX "KeyTransparencyEntry_userId_seq_key" ON "KeyTransparencyEntry"("userId", "seq")`,
  `CREATE UNIQUE INDEX "Session_token_key" ON "Session"("token")`,
  `CREATE INDEX "Session_userId_idx" ON "Session"("userId")`,
  `CREATE INDEX "Session_expiresAt_idx" ON "Session"("expiresAt")`,
  `CREATE UNIQUE INDEX "Conversation_joinCode_key" ON "Conversation"("joinCode")`,
  `CREATE INDEX "Conversation_isPublic_updatedAt_idx" ON "Conversation"("isPublic", "updatedAt")`,
  `CREATE INDEX "ConversationMember_userId_idx" ON "ConversationMember"("userId")`,
  `CREATE UNIQUE INDEX "ConversationMember_conversationId_userId_key" ON "ConversationMember"("conversationId", "userId")`,
  `CREATE UNIQUE INDEX "Message_mediaId_key" ON "Message"("mediaId")`,
  `CREATE INDEX "Message_conversationId_createdAt_idx" ON "Message"("conversationId", "createdAt")`,
  `CREATE INDEX "Message_expiresAt_idx" ON "Message"("expiresAt")`,
  `CREATE INDEX "MediaAsset_ownerId_idx" ON "MediaAsset"("ownerId")`,
  `CREATE INDEX "UploadSession_ownerId_idx" ON "UploadSession"("ownerId")`,
  `CREATE INDEX "ConversationKey_forUserId_idx" ON "ConversationKey"("forUserId")`,
  `CREATE UNIQUE INDEX "ConversationKey_conversationId_forUserId_keyVersion_key" ON "ConversationKey"("conversationId", "forUserId", "keyVersion")`,
  `CREATE INDEX "BanRecord_deviceToken_idx" ON "BanRecord"("deviceToken")`,
  `CREATE UNIQUE INDEX "MatrixLink_userId_key" ON "MatrixLink"("userId")`,
  `CREATE UNIQUE INDEX "MatrixLink_bridgeToken_key" ON "MatrixLink"("bridgeToken")`,
  `CREATE INDEX "StatusPost_expiresAt_idx" ON "StatusPost"("expiresAt")`,
  `CREATE INDEX "StatusPost_userId_createdAt_idx" ON "StatusPost"("userId", "createdAt")`,
  `CREATE INDEX "StatusKey_forUserId_idx" ON "StatusKey"("forUserId")`,
  `CREATE UNIQUE INDEX "StatusKey_statusId_forUserId_key" ON "StatusKey"("statusId", "forUserId")`,
  `CREATE UNIQUE INDEX "PairingCode_code_key" ON "PairingCode"("code")`,
  `CREATE INDEX "PairingCode_status_expiresAt_idx" ON "PairingCode"("status", "expiresAt")`,
  `CREATE UNIQUE INDEX "PrivacySetting_userId_key" ON "PrivacySetting"("userId")`,
  `CREATE INDEX "BlockRecord_blockedId_idx" ON "BlockRecord"("blockedId")`,
  `CREATE UNIQUE INDEX "BlockRecord_blockerId_blockedId_key" ON "BlockRecord"("blockerId", "blockedId")`,
  `CREATE UNIQUE INDEX "WebAuthnCredential_credentialId_key" ON "WebAuthnCredential"("credentialId")`,
  `CREATE INDEX "WebAuthnCredential_userId_idx" ON "WebAuthnCredential"("userId")`,
  `CREATE UNIQUE INDEX "Profile_authUid_key" ON "Profile"("authUid")`,
  `CREATE INDEX "Profile_authUid_idx" ON "Profile"("authUid")`,
  `CREATE UNIQUE INDEX "Team_slug_key" ON "Team"("slug")`,
  `CREATE UNIQUE INDEX "TeamMember_authUid_key" ON "TeamMember"("authUid")`,
  `CREATE INDEX "TeamMember_teamId_status_idx" ON "TeamMember"("teamId", "status")`,
  `CREATE UNIQUE INDEX "TeamMember_teamId_username_key" ON "TeamMember"("teamId", "username")`,
  `CREATE UNIQUE INDEX "TeamSession_token_key" ON "TeamSession"("token")`,
  `CREATE INDEX "TeamSession_memberId_idx" ON "TeamSession"("memberId")`,
  `CREATE INDEX "TeamSession_teamId_idx" ON "TeamSession"("teamId")`,
  `CREATE INDEX "TeamSession_expiresAt_idx" ON "TeamSession"("expiresAt")`,
  `CREATE INDEX "TeamConversation_teamId_updatedAt_idx" ON "TeamConversation"("teamId", "updatedAt")`,
  `CREATE INDEX "TeamConversationMember_memberId_idx" ON "TeamConversationMember"("memberId")`,
  `CREATE UNIQUE INDEX "TeamConversationMember_conversationId_memberId_key" ON "TeamConversationMember"("conversationId", "memberId")`,
  `CREATE INDEX "TeamMessage_conversationId_createdAt_idx" ON "TeamMessage"("conversationId", "createdAt")`,
  `CREATE INDEX "TeamMessage_teamId_createdAt_idx" ON "TeamMessage"("teamId", "createdAt")`,
  `CREATE INDEX "TeamMessage_expiresAt_idx" ON "TeamMessage"("expiresAt")`,
  `CREATE INDEX "TeamAudit_teamId_createdAt_idx" ON "TeamAudit"("teamId", "createdAt")`,
]

// ─────────────────────────────────────────────────────────────
// COLUMN UPGRADES — for databases that already exist.
//
// The embedded DDL above only runs when the User table is missing, so a
// deployment that has been live for weeks never sees a NEW column and the
// Prisma client (which selects every scalar) fails on it. Each entry is
// applied only when PRAGMA table_info says the column is absent, so it is
// safe to run on every boot.
// ─────────────────────────────────────────────────────────────

export const COLUMN_UPGRADES: Array<{ table: string; column: string; ddl: string }> = [
  {
    table: 'Message',
    column: 'editedAt',
    ddl: 'ALTER TABLE "Message" ADD COLUMN "editedAt" DATETIME',
  },
]

/** Idempotent: returns the columns it actually added (for the boot log). */
export async function ensureColumnUpgrades(
  db: { $queryRawUnsafe: (q: string) => Promise<unknown>; $executeRawUnsafe: (q: string) => Promise<unknown> },
): Promise<string[]> {
  const added: string[] = []
  for (const upgrade of COLUMN_UPGRADES) {
    try {
      const rows = (await db.$queryRawUnsafe(
        `PRAGMA table_info("${upgrade.table}")`,
      )) as Array<{ name?: string }>
      if (!Array.isArray(rows)) continue
      if (rows.some((r) => r?.name === upgrade.column)) continue
      await db.$executeRawUnsafe(upgrade.ddl)
      added.push(`${upgrade.table}.${upgrade.column}`)
    } catch {
      /* a non-SQLite engine (or a missing table) is handled elsewhere */
    }
  }
  return added
}

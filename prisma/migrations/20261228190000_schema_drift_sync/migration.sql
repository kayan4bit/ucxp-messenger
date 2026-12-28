-- ── Schema drift sync ────────────────────────────────────────────────────────
-- The 8 earlier migrations were missing columns and tables that prisma/schema.prisma
-- already used. A fresh `prisma migrate deploy` therefore produced a database
-- the app could not run against (for example Team.currentKeyEpoch did not exist).
-- This migration adds the missing columns/tables/indexes/foreign keys, then
-- locks the new tables down with RLS and no client grants.
-- It does NOT drop any index: the six FK indexes from 20261222100000 remain.

-- AlterTable
ALTER TABLE "ConversationKey" ADD COLUMN     "pqCt" TEXT;

-- AlterTable
ALTER TABLE "KeyTransparencyEntry" ADD COLUMN     "pqKey" TEXT NOT NULL DEFAULT 'none';

-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "editedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Team" ADD COLUMN     "currentKeyEpoch" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "rotationRequired" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "TeamMember" ADD COLUMN     "e2eePrivSalt" TEXT,
ADD COLUMN     "e2eePrivWrapped" TEXT,
ADD COLUMN     "e2eePubKey" TEXT;

-- AlterTable
ALTER TABLE "TeamMessage" ADD COLUMN     "keyEpoch" INTEGER;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "duressSalt" TEXT,
ADD COLUMN     "duressVerifier" TEXT,
ADD COLUMN     "pqPubKey" TEXT,
ADD COLUMN     "recoveryVerifier" TEXT,
ADD COLUMN     "recoveryVerifierSalt" TEXT,
ADD COLUMN     "recoveryWrapAt" TIMESTAMP(3),
ADD COLUMN     "recoveryWrapBlob" TEXT,
ADD COLUMN     "recoveryWrapSalt" TEXT,
ADD COLUMN     "resetFailedCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "resetLockedUntil" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "PasswordResetToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PasswordResetToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TeamKeyWrap" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "epoch" INTEGER NOT NULL,
    "memberId" TEXT NOT NULL,
    "ephPub" TEXT NOT NULL,
    "iv" TEXT NOT NULL,
    "ct" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeamKeyWrap_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TeamPushSubscription" (
    "id" TEXT NOT NULL,
    "teamMemberId" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeamPushSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PasswordResetToken_tokenHash_key" ON "PasswordResetToken"("tokenHash");

-- CreateIndex
CREATE INDEX "PasswordResetToken_userId_idx" ON "PasswordResetToken"("userId");

-- CreateIndex
CREATE INDEX "PasswordResetToken_expiresAt_idx" ON "PasswordResetToken"("expiresAt");

-- CreateIndex
CREATE INDEX "TeamKeyWrap_teamId_epoch_idx" ON "TeamKeyWrap"("teamId", "epoch");

-- CreateIndex
CREATE UNIQUE INDEX "TeamKeyWrap_teamId_epoch_memberId_key" ON "TeamKeyWrap"("teamId", "epoch", "memberId");

-- CreateIndex
CREATE UNIQUE INDEX "TeamPushSubscription_endpoint_key" ON "TeamPushSubscription"("endpoint");

-- CreateIndex
CREATE INDEX "TeamPushSubscription_teamMemberId_idx" ON "TeamPushSubscription"("teamMemberId");

-- AddForeignKey
ALTER TABLE "PasswordResetToken" ADD CONSTRAINT "PasswordResetToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeamKeyWrap" ADD CONSTRAINT "TeamKeyWrap_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeamKeyWrap" ADD CONSTRAINT "TeamKeyWrap_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "TeamMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeamPushSubscription" ADD CONSTRAINT "TeamPushSubscription_teamMemberId_fkey" FOREIGN KEY ("teamMemberId") REFERENCES "TeamMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── RLS lockdown for the three new tables ────────────────────────────────────
-- Server-only tables: RLS on, no policies, no client grants. Future tables
-- already start with no anon/authenticated privileges (20261222090000).
ALTER TABLE public."PasswordResetToken" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."TeamKeyWrap" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."TeamPushSubscription" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE
  public."PasswordResetToken",
  public."TeamKeyWrap",
  public."TeamPushSubscription"
FROM PUBLIC, anon, authenticated;

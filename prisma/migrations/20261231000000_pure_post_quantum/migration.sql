-- Pure post-quantum upgrade (2026-12-31)
-- ML-DSA-65 account signing key, PQ message signatures, PQ prekeys and
-- explicit key-wrap mode (pure ML-KEM vs legacy hybrid).
ALTER TABLE "User" ADD COLUMN "pqSigningPubKey" TEXT;
ALTER TABLE "Message" ADD COLUMN "signaturePq" TEXT;
ALTER TABLE "Prekey" ADD COLUMN "pqPubJwk" TEXT;
ALTER TABLE "Prekey" ADD COLUMN "pqSignature" TEXT;
ALTER TABLE "ConversationKey" ADD COLUMN "wrapMode" TEXT;

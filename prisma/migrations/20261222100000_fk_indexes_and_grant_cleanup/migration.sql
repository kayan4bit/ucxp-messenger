-- ── Foreign keys that had no supporting index ────────────────────────────────
-- Postgres indexes the referenced side of a foreign key automatically but never
-- the referencing side. These six are filtered on every read path (a sender's
-- messages, a reply's parent, a contact target, a conversation's key donors), so
-- without an index each lookup is a sequential scan that grows with the table.
CREATE INDEX IF NOT EXISTS "Message_senderId_idx" ON public."Message" ("senderId");
CREATE INDEX IF NOT EXISTS "Message_replyToId_idx" ON public."Message" ("replyToId");
CREATE INDEX IF NOT EXISTS "Contact_targetUserId_idx" ON public."Contact" ("targetUserId");
CREATE INDEX IF NOT EXISTS "ConversationKey_fromUserId_idx" ON public."ConversationKey" ("fromUserId");
CREATE INDEX IF NOT EXISTS "TeamMessage_senderId_idx" ON public."TeamMessage" ("senderId");
CREATE INDEX IF NOT EXISTS "TeamMessage_replyToId_idx" ON public."TeamMessage" ("replyToId");

-- ── Grants on tables whose only policy is `false` ────────────────────────────
-- Every one of these tables carries a single ALL policy evaluating to false for
-- client roles: they are server-only by design. The Supabase-style grants that
-- reach them are dead weight and become an exposure the moment a policy is
-- relaxed, so the privilege goes too. Profile and the Team tables keep their
-- grants — those policies are real (authUid = ucxp_auth_uid(), manager checks).
REVOKE ALL ON TABLE
  public."BanRecord",
  public."BlockRecord",
  public."Contact",
  public."ConversationKey",
  public."KeyTransparencyEntry",
  public."MatrixLink",
  public."PairingCode",
  public."Prekey",
  public."PushSubscription",
  public."StatusKey",
  public."StatusPost",
  public."UploadSession",
  public."WebAuthnCredential"
FROM anon, authenticated;

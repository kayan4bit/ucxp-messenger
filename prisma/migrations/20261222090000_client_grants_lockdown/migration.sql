-- Personal data is served by the application server only. Every policy on these
-- tables already evaluates to false for client roles, so the table grants were
-- dead weight — but a dead grant becomes an exposure the moment somebody adds a
-- permissive policy. Remove the privilege as well as the rows.
REVOKE ALL ON TABLE
  public."User",
  public."Session",
  public."Conversation",
  public."ConversationMember",
  public."Message",
  public."AccountLedger",
  public."SecurityEvent",
  public."MediaAsset",
  public."PrivacySetting"
FROM anon, authenticated;

-- Prisma's bookkeeping table lives in `public`, so Supabase's default grants
-- reached it too. Nothing outside the migration tool may read or write it.
ALTER TABLE public."_prisma_migrations" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."_prisma_migrations" FROM anon, authenticated;

-- Future tables start with no client access at all.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;

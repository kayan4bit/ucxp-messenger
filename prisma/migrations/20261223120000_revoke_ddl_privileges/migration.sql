-- Supabase grants `authenticated` the full table privilege set by default,
-- including TRUNCATE, TRIGGER and REFERENCES. Row Level Security does NOT
-- apply to TRUNCATE, and PostgREST cannot issue it — so the grant is dead
-- weight today, and a live escape hatch the day any SQL surface appears
-- (an RPC that takes a table name, a SQL console, a mis-scoped function).
-- The application never touches these tables as `authenticated`: it connects
-- as the database owner through Prisma. Revoke down to nothing; the RLS
-- policies on the exposed tables keep granting row-level work to members.
REVOKE TRUNCATE, TRIGGER, REFERENCES ON ALL TABLES IN SCHEMA public FROM authenticated;
REVOKE TRUNCATE, TRIGGER, REFERENCES ON ALL TABLES IN SCHEMA public FROM anon;
-- Sequences are owner-only here; belt and braces if any are added later.
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
-- Future tables created by the owner must not silently inherit the defaults.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLES FROM authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;

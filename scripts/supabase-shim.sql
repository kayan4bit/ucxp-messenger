-- ─────────────────────────────────────────────────────────────
-- LOCAL POSTGRES SHIM — run this BEFORE `prisma migrate deploy`
-- when the database is NOT Supabase.
--
-- The RLS migration calls auth.uid() and the roles `anon` /
-- `authenticated`. Supabase provides all three natively. A plain
-- PostgreSQL instance (a docker-compose dev database, CI, a
-- self-hosted box) does not, so this file recreates just enough of
-- the Supabase surface for migrations and tests/rls-policies.mjs to
-- run against a real engine.
--
-- It is a TEST/DEV convenience ONLY. On Supabase, never run it: it
-- would shadow the real GoTrue function. `auth.uid()` here trusts
-- the JWT `sub` claim, exactly like Supabase does once a request has
-- been authenticated by PostgREST.
--
-- Usage:
--   psql "$DIRECT_URL" -f scripts/supabase-shim.sql
-- ─────────────────────────────────────────────────────────────

-- ── 1. The two PostgREST roles ────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN NOINHERIT;
  END IF;
END
$$;

-- ── 2. auth schema + auth.uid() ───────────────────────────────
CREATE SCHEMA IF NOT EXISTS auth;

CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;

CREATE OR REPLACE FUNCTION auth.role() RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'),
    'anon'
  )
$$;

GRANT USAGE ON SCHEMA auth TO anon, authenticated;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION auth.role() TO anon, authenticated;

-- ── 4. auth.users stand-in ────────────────────────────────────
-- Supabase Auth owns this table and the profile trigger hangs off
-- it. Locally only `id` + `email` are needed for the tests; real
-- accounts are created by GoTrue in production.
CREATE TABLE IF NOT EXISTS auth.users (
  id uuid PRIMARY KEY,
  email text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON auth.users TO anon, authenticated;

-- ── 5. Supabase-ish default privileges ────────────────────────
-- On Supabase the API roles can touch the public schema; RLS is
-- what stops them. Mirror that so a missing policy fails here the
-- same way it would in production (deny by default, no policy).
GRANT USAGE ON SCHEMA public TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated;

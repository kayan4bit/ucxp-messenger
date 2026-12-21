/*
# Public API lockdown — deny-all RLS on every application table

1. Summary
   - Enables Row Level Security on EVERY table in the public schema.
   - Creates a deny-all policy for `anon` and `authenticated` (USING false / WITH CHECK false).
2. Reason
   - The application authenticates through its own scrypt + session layer via Prisma
     (server-side, RLS-bypassing). The browser never talks to the Data API directly.
   - An absent policy must never expose rows by default; deny-all makes accidental
     exposure impossible.
3. Security
   - RLS enabled on all public tables; anon/authenticated can read or write nothing
     through the Supabase REST API.
*/

DO $$
DECLARE
    table_name text;
BEGIN
    FOR table_name IN
        SELECT tablename
        FROM pg_tables
        WHERE schemaname = 'public'
          AND tablename <> '_prisma_migrations'
    LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
        EXECUTE format(
            'CREATE POLICY "backend_only_deny_client" ON public.%I FOR ALL TO anon, authenticated USING (false) WITH CHECK (false)',
            table_name
        );
    END LOOP;
END
$$;

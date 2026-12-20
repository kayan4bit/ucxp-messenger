-- Prisma owns these application tables through the server-side database URL.
-- Deny direct Supabase REST access until the app uses Supabase Auth and has
-- identity-aware policies; an absent policy must not expose rows by default.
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

-- The application never connects as `anon`: every read and write goes through
-- the server role. RLS already returned zero rows for `anon` on every table,
-- so these grants were defence-in-depth debt — one careless future policy and
-- they would have become data exposure. Revoke them, and stop new tables from
-- inheriting them.
DO $$
DECLARE rel record;
BEGIN
  FOR rel IN
    SELECT c.oid::regclass AS name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> '_prisma_migrations'
  LOOP
    EXECUTE format('REVOKE ALL ON TABLE %s FROM anon', rel.name);
  END LOOP;
END $$;

ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;

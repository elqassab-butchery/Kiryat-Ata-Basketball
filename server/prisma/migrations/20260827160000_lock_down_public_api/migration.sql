-- Supabase publishes every table in the `public` schema through PostgREST,
-- reachable with the anon key — which is designed to be public. Prisma creates
-- tables with RLS off, so without this migration anyone holding that key could
-- read parents, children, phone numbers and payments directly, bypassing the
-- API entirely.
--
-- Enabling RLS with no policies denies anon and authenticated outright. Our
-- server is unaffected: it connects as the table owner over the pooler, and a
-- table owner bypasses RLS unless FORCE ROW LEVEL SECURITY is set.

-- Only where those roles exist (Supabase). A plain Postgres such as Neon has
-- no anon role, and the REVOKE would otherwise abort the whole deploy.
DO $$
DECLARE
  r RECORD;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    RETURN;
  END IF;
  FOR r IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.tablename);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', r.tablename);
  END LOOP;
END
$$;

-- Tables added by future migrations must not silently become public either.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
  END IF;
END
$$;

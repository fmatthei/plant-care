-- Live updates: the app listens for changes to these tables (Supabase Realtime,
-- postgres_changes) and refreshes the open screen within a couple of seconds,
-- whoever made the change — another member's phone, Claude through the MCP
-- server, or the admin site.
--
-- Realtime applies each subscriber's RLS before sending a change, so a member
-- only hears about rows they are allowed to read (see 20261202090000_rls_lockdown).
-- Safe to run twice: tables already in the publication are skipped.

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['plants', 'tasks', 'care_log', 'notes'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
END
$$;

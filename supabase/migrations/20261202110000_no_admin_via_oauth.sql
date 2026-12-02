-- Admin rights never apply to tokens issued to connected apps (OAuth).
--
-- With the OAuth 2.1 server on, an app such as Claude that a user approves
-- gets a normal sign-in token for that user, including app_metadata.is_admin.
-- So an admin's connected Claude could list every household and its members
-- through the "App admins can …" policies, and pass the member-update guard.
-- A connected app acting for someone has no need for that: admin work happens
-- in the app and the admin site, which use ordinary sessions.
--
-- OAuth-issued tokens carry a client_id claim; ordinary sessions don't. All
-- admin policies and guard_household_member_update() go through is_app_admin(),
-- so changing it here covers them all. Edge Functions that check admin status
-- (set-admin-status, reset-*) are not reachable through the MCP connector.

CREATE OR REPLACE FUNCTION "public"."is_app_admin"() RETURNS boolean
    LANGUAGE "sql" STABLE
    SET search_path = ''
    AS $$
  select coalesce((auth.jwt() -> 'app_metadata' ->> 'is_admin')::boolean, false)
     and auth.jwt() ->> 'client_id' is null;
$$;

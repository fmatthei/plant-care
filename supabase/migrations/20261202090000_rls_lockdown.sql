-- Security review 2026-12-01: close the access-rule (RLS) gaps.
--
-- 1. notes, push_subscriptions and activity_log had RLS switched off, so anyone
--    with the public anon key could read (and write) every household's rows.
-- 2. The "App admins can …" policies trusted user_metadata.is_admin, which any
--    signed-in user can set on themselves (supabase.auth.updateUser). They now
--    trust app_metadata.is_admin, which only the service role can write (the
--    set-admin-status Edge Function) — the same flag the app, the admin site
--    and the admin Edge Functions already check.
-- 3. plant_photos allowed every signed-in user to read/insert/delete every
--    household's photo rows. Now limited to members of the plant's household.
-- 4. "Members can update their own row" let a member move their row into any
--    household (household_id), un-delete themselves after removal (deleted_at),
--    or change user_id/role. A trigger now blocks those columns for non-admins.
--
-- Access model kept as-is: any active member of a household can manage that
-- household's plants, tasks, care log and notes. The service role (Edge
-- Functions) bypasses RLS and is unaffected.

-- ---------------------------------------------------------------- helpers ---

CREATE OR REPLACE FUNCTION "public"."is_app_admin"() RETURNS boolean
    LANGUAGE "sql" STABLE
    SET search_path = ''
    AS $$
  select coalesce((auth.jwt() -> 'app_metadata' ->> 'is_admin')::boolean, false);
$$;

-- ------------------------------------------ 2. admin policies → app_metadata ---

DROP POLICY IF EXISTS "App admins can insert household_members" ON "public"."household_members";
DROP POLICY IF EXISTS "App admins can select all household_members" ON "public"."household_members";
DROP POLICY IF EXISTS "App admins can update household_members" ON "public"."household_members";
DROP POLICY IF EXISTS "App admins can insert households" ON "public"."households";
DROP POLICY IF EXISTS "App admins can select all households" ON "public"."households";
DROP POLICY IF EXISTS "App admins can update households" ON "public"."households";

CREATE POLICY "App admins can insert household_members" ON "public"."household_members"
  FOR INSERT TO "authenticated" WITH CHECK ("public"."is_app_admin"());
CREATE POLICY "App admins can select all household_members" ON "public"."household_members"
  FOR SELECT TO "authenticated" USING ("public"."is_app_admin"());
CREATE POLICY "App admins can update household_members" ON "public"."household_members"
  FOR UPDATE TO "authenticated" USING ("public"."is_app_admin"()) WITH CHECK ("public"."is_app_admin"());
CREATE POLICY "App admins can insert households" ON "public"."households"
  FOR INSERT TO "authenticated" WITH CHECK ("public"."is_app_admin"());
CREATE POLICY "App admins can select all households" ON "public"."households"
  FOR SELECT TO "authenticated" USING ("public"."is_app_admin"());
CREATE POLICY "App admins can update households" ON "public"."households"
  FOR UPDATE TO "authenticated" USING ("public"."is_app_admin"()) WITH CHECK ("public"."is_app_admin"());

-- ------------------------------------------------------------ 1. notes ---

ALTER TABLE "public"."notes" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Members can manage notes in their households" ON "public"."notes"
  TO "authenticated"
  USING ("plant_id" IN (
    SELECT "id" FROM "public"."plants"
    WHERE "household_id" IN (SELECT "public"."get_my_household_ids"())
  ))
  WITH CHECK ("plant_id" IN (
    SELECT "id" FROM "public"."plants"
    WHERE "household_id" IN (SELECT "public"."get_my_household_ids"())
  ));

-- ----------------------------------------------- 1. push_subscriptions ---
-- A user manages only the subscriptions of their own member rows (any of
-- their households). notify-care-log reads them with the service role.

ALTER TABLE "public"."push_subscriptions" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can manage their own push subscriptions" ON "public"."push_subscriptions"
  TO "authenticated"
  USING ("household_member_id" IN (
    SELECT "id" FROM "public"."household_members" WHERE "user_id" = "auth"."uid"()
  ))
  WITH CHECK ("household_member_id" IN (
    SELECT "id" FROM "public"."household_members" WHERE "user_id" = "auth"."uid"()
  ));

-- ----------------------------------------------------- 1. activity_log ---
-- Not used by the app. RLS on with no policies = no access except the
-- service role.

ALTER TABLE "public"."activity_log" ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------- 3. plant_photos ---

DROP POLICY IF EXISTS "Authenticated users can delete plant_photos" ON "public"."plant_photos";
DROP POLICY IF EXISTS "Authenticated users can insert plant_photos" ON "public"."plant_photos";
DROP POLICY IF EXISTS "Authenticated users can read plant_photos" ON "public"."plant_photos";

CREATE POLICY "Members can manage plant_photos in their households" ON "public"."plant_photos"
  TO "authenticated"
  USING ("plant_id" IN (
    SELECT "id" FROM "public"."plants"
    WHERE "household_id" IN (SELECT "public"."get_my_household_ids"())
  ))
  WITH CHECK ("plant_id" IN (
    SELECT "id" FROM "public"."plants"
    WHERE "household_id" IN (SELECT "public"."get_my_household_ids"())
  ));

-- ------------------------------- 4. members can't move/undelete themselves ---
-- Applies to signed-in non-admin users only. Admins (app_metadata) and calls
-- with no user (service role, SQL editor) pass through.

CREATE OR REPLACE FUNCTION "public"."guard_household_member_update"() RETURNS trigger
    LANGUAGE "plpgsql"
    SET search_path = ''
    AS $$
begin
  if auth.uid() is null or public.is_app_admin() then
    return new;
  end if;
  if new.id           is distinct from old.id
  or new.household_id is distinct from old.household_id
  or new.user_id      is distinct from old.user_id
  or new.role         is distinct from old.role
  or new.deleted_at   is distinct from old.deleted_at then
    raise exception 'Not allowed to change household, user, role or removal of a member'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

DROP TRIGGER IF EXISTS "guard_household_member_update" ON "public"."household_members";
CREATE TRIGGER "guard_household_member_update"
  BEFORE UPDATE ON "public"."household_members"
  FOR EACH ROW EXECUTE FUNCTION "public"."guard_household_member_update"();

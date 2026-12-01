-- One push subscription per device (audit B9) — step 2 of 2.
--
-- Apply only after the app version that upserts with
-- onConflict: 'household_member_id,endpoint' is live. The previous version
-- upserts with onConflict: 'household_member_id' and needs this constraint.
-- Dropping it is what lets one member have a row per device.
ALTER TABLE "public"."push_subscriptions"
  DROP CONSTRAINT "push_subscriptions_member_unique";

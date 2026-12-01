-- One push subscription per device, not one per household member (audit B9).
-- Step 1 of 2 — safe to apply while the previous app version is live.
--
-- push_subscriptions_member_unique allowed a single row per household_member_id,
-- so enabling notifications on a second device (or after reinstalling the PWA on
-- iPhone, which issues a new endpoint) overwrote the first device's subscription.
--
-- A device is identified by its push endpoint (subscription->>'endpoint'). It is
-- exposed as a generated column so the client can upsert with
-- onConflict: 'household_member_id,endpoint' and delete "this device's" row.
-- Existing rows are kept as they are; each already has an endpoint.
--
-- The old one-per-member constraint is kept here, because the previous app
-- version upserts with onConflict: 'household_member_id' and needs it. Step 2
-- (20261201120100) drops it once the new app version is live.
ALTER TABLE "public"."push_subscriptions"
  ADD COLUMN "endpoint" text GENERATED ALWAYS AS ("subscription" ->> 'endpoint') STORED;

ALTER TABLE "public"."push_subscriptions"
  ADD CONSTRAINT "push_subscriptions_member_endpoint_unique" UNIQUE ("household_member_id", "endpoint");

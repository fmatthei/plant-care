-- Snapshot of tasks.recurrence taken at mark-done time, so Undo can restore it.
--
-- markTaskDone already captures pre_completion_last_done and
-- pre_completion_next_due_override (#411). The off-schedule reschedule prompt's
-- "Accept Modified Schedule" choice can also rewrite the recurrence itself
-- (shifted weekdays for weekday tasks, a moved month/day anchor for yearly
-- tasks). Without this column, Undo restored the dates but left the task on the
-- shifted recurrence.
--
-- Nullable with no default. NULL means "no completion is pending undo, or the
-- completion predates this column" — Undo then leaves recurrence untouched,
-- which is the prior behavior. Set by markTaskDone, cleared by undoMarkTaskDone.
ALTER TABLE "public"."tasks"
  ADD COLUMN "pre_completion_recurrence" jsonb NULL;

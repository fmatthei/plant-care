// Shared next-due cases, written in the database row shape the calendar feed
// uses (recurrence jsonb, last_done, next_due_override). tests/dates.test.js
// converts each row to the app's task shape too, so both copies of
// computeNextDue() are checked against the same expectations.
//
// TODAY is a Tuesday. Weekday numbers: 0 = Sunday … 6 = Saturday.
export const TODAY = '2026-12-01';

export const NEXT_DUE_CASES = [
  // interval
  { name: 'interval: never done is due today',
    today: TODAY, row: { recurrence: { type: 'interval', every: 3 } }, expected: TODAY },
  { name: 'interval: done 3 days ago, every 3 → today',
    today: TODAY, row: { recurrence: { type: 'interval', every: 3 }, last_done: '2026-11-28' }, expected: '2026-12-01' },
  { name: 'interval: done yesterday, every 7',
    today: TODAY, row: { recurrence: { type: 'interval', every: 7 }, last_done: '2026-11-30' }, expected: '2026-12-07' },
  { name: 'interval: overdue stays on its date',
    today: TODAY, row: { recurrence: { type: 'interval', every: 2 }, last_done: '2026-11-20' }, expected: '2026-11-22' },
  { name: 'interval: crosses the year',
    today: TODAY, row: { recurrence: { type: 'interval', every: 5 }, last_done: '2026-12-29' }, expected: '2027-01-03' },
  { name: 'interval: manual date wins',
    today: TODAY, row: { recurrence: { type: 'interval', every: 3 }, last_done: '2026-11-30', next_due_override: '2026-12-10' }, expected: '2026-12-10' },
  { name: 'interval: no recurrence at all counts as interval',
    today: TODAY, row: { last_done: '2026-11-30' }, expected: '2026-12-07' },
  { name: 'interval: missing `every` counts as weekly (B17)',
    today: TODAY, row: { recurrence: { type: 'interval' }, last_done: '2026-11-30' }, expected: '2026-12-07' },
  { name: 'interval: `every` null counts as weekly (B17)',
    today: TODAY, row: { recurrence: { type: 'interval', every: null }, last_done: '2026-11-30' }, expected: '2026-12-07' },
  // Daylight-saving changes: Chile 2026-09-06, Spain 2026-03-29, US 2026-03-08,
  // New Zealand 2026-09-27.
  { name: 'interval: across Chile DST start',
    today: '2026-09-05', row: { recurrence: { type: 'interval', every: 1 }, last_done: '2026-09-05' }, expected: '2026-09-06' },
  { name: 'interval: across Spain DST start',
    today: '2026-03-28', row: { recurrence: { type: 'interval', every: 2 }, last_done: '2026-03-28' }, expected: '2026-03-30' },
  { name: 'interval: across US DST start',
    today: '2026-03-07', row: { recurrence: { type: 'interval', every: 1 }, last_done: '2026-03-07' }, expected: '2026-03-08' },
  { name: 'interval: across New Zealand DST start',
    today: '2026-09-26', row: { recurrence: { type: 'interval', every: 1 }, last_done: '2026-09-26' }, expected: '2026-09-27' },
  { name: 'interval: Chile DST end',
    today: '2026-04-04', row: { recurrence: { type: 'interval', every: 1 }, last_done: '2026-04-04' }, expected: '2026-04-05' },

  // one-off
  { name: 'one-off: pending is due today',
    today: TODAY, row: { recurrence: { type: 'one-off' } }, expected: TODAY },
  { name: 'one-off: done is never due',
    today: TODAY, row: { recurrence: { type: 'one-off' }, last_done: '2026-11-30' }, expected: null },
  { name: 'one-off: manual date wins',
    today: TODAY, row: { recurrence: { type: 'one-off' }, next_due_override: '2026-12-24' }, expected: '2026-12-24' },

  // weekdays
  { name: 'weekdays: Mon+Thu from a Tuesday → Thursday',
    today: TODAY, row: { recurrence: { type: 'weekdays', days: [1, 4] } }, expected: '2026-12-03' },
  { name: 'weekdays: today is selected → today',
    today: TODAY, row: { recurrence: { type: 'weekdays', days: [2] }, last_done: '2026-11-24' }, expected: TODAY },
  { name: 'weekdays: done today → next week',
    today: TODAY, row: { recurrence: { type: 'weekdays', days: [2] }, last_done: TODAY }, expected: '2026-12-08' },
  { name: 'weekdays: Sunday wraps',
    today: '2026-12-05', row: { recurrence: { type: 'weekdays', days: [0] } }, expected: '2026-12-06' },
  { name: 'weekdays: no days → today',
    today: TODAY, row: { recurrence: { type: 'weekdays', days: [] } }, expected: TODAY },
  { name: 'weekdays: manual date snaps to next selected day',
    today: TODAY, row: { recurrence: { type: 'weekdays', days: [1] }, next_due_override: '2026-12-05' }, expected: '2026-12-07' },
  { name: 'weekdays: manual date on a selected day is kept',
    today: TODAY, row: { recurrence: { type: 'weekdays', days: [1] }, next_due_override: '2026-12-07' }, expected: '2026-12-07' },
  { name: 'weekdays: across the year',
    today: '2026-12-31', row: { recurrence: { type: 'weekdays', days: [5] }, last_done: '2026-12-31' }, expected: '2027-01-01' },

  // yearly
  { name: 'yearly: later this year',
    today: TODAY, row: { recurrence: { type: 'yearly', month: 12, day: 25 } }, expected: '2026-12-25' },
  { name: 'yearly: today',
    today: TODAY, row: { recurrence: { type: 'yearly', month: 12, day: 1 } }, expected: TODAY },
  { name: 'yearly: already passed → next year',
    today: TODAY, row: { recurrence: { type: 'yearly', month: 3, day: 15 } }, expected: '2027-03-15' },
  { name: 'yearly: done → the year after last done',
    today: TODAY, row: { recurrence: { type: 'yearly', month: 12, day: 25 }, last_done: '2026-03-10' }, expected: '2027-12-25' },
  { name: 'yearly: Feb 29 in a non-leap year → Mar 1',
    today: TODAY, row: { recurrence: { type: 'yearly', month: 2, day: 29 } }, expected: '2027-03-01' },
  { name: 'yearly: Feb 29 done → next leap year keeps Feb 29',
    today: '2027-03-01', row: { recurrence: { type: 'yearly', month: 2, day: 29 }, last_done: '2027-03-01' }, expected: '2028-02-29' },
  { name: 'yearly: manual date wins',
    today: TODAY, row: { recurrence: { type: 'yearly', month: 3, day: 15 }, next_due_override: '2026-12-20' }, expected: '2026-12-20' },
];

// Converts a database row to the task object the app builds in
// loadFromSupabase() (see the tasks mapping in src/app.js).
export function rowToAppTask(row) {
  return {
    recurrenceType:  row.recurrence?.type,
    frequencyDays:   row.recurrence?.every,
    weekdays:        row.recurrence?.days ?? [],
    recurrenceMonth: row.recurrence?.month ?? null,
    recurrenceDay:   row.recurrence?.day ?? null,
    lastDone:        row.last_done ?? null,
    nextDueOverride: row.next_due_override ?? null,
  };
}

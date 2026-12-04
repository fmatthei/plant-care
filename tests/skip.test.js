// Where Skip moves a task (dueAfterSkip in src/dates.js; the Claude connector's
// copy in supabase/functions/mcp/index.ts follows the same rule). Due and
// overdue tasks move to their next date after today; a task that isn't due yet
// (the Caring tab's Upcoming list) skips that upcoming date.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { dueAfterSkip } from '../src/dates.js';

const TODAY = '2026-12-04'; // a Friday

afterEach(() => { vi.useRealTimers(); });

const CASES = [
  ['interval, overdue',                 { frequencyDays: 7, lastDone: '2026-11-20' }, '2026-12-11'],
  ['interval, due today',               { frequencyDays: 7, lastDone: '2026-11-27' }, '2026-12-11'],
  ['interval, upcoming',                { frequencyDays: 7, lastDone: '2026-12-01' }, '2026-12-15'],
  ['interval, upcoming manual date',    { frequencyDays: 7, nextDueOverride: '2026-12-06' }, '2026-12-13'],
  ['interval, manual date long past',   { frequencyDays: 7, nextDueOverride: '2026-11-01' }, '2026-12-06'],
  ['interval, never done',              { frequencyDays: 3 }, '2026-12-07'],
  ['interval with no every = 7 days',   { lastDone: '2026-12-01' }, '2026-12-15'],
  ['weekdays, upcoming (Mon/Wed)',      { recurrenceType: 'weekdays', weekdays: [1, 3] }, '2026-12-09'],
  ['weekdays, due today (Fri)',         { recurrenceType: 'weekdays', weekdays: [5] }, '2026-12-11'],
  ['weekdays, done today',              { recurrenceType: 'weekdays', weekdays: [5, 6], lastDone: TODAY }, '2026-12-11'],
  ['yearly, upcoming',                  { recurrenceType: 'yearly', recurrenceMonth: 3, recurrenceDay: 15 }, '2028-03-15'],
  ['yearly, overdue years ago',         { recurrenceType: 'yearly', recurrenceMonth: 3, recurrenceDay: 15, nextDueOverride: '2023-03-15' }, '2027-03-15'],
  ['one-off cannot be skipped',         { recurrenceType: 'one-off' }, null],
  ['weekdays with no days',             { recurrenceType: 'weekdays', weekdays: [] }, null],
];

describe.each(['America/Santiago', 'UTC', 'Pacific/Kiritimati'])('dueAfterSkip in %s', (tz) => {
  it.each(CASES)('%s', (_name, task, expected) => {
    process.env.TZ = tz;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${TODAY}T12:00:00`));
    expect(dueAfterSkip(task, TODAY)).toBe(expected);
  });
});

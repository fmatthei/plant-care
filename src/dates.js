// Date and recurrence logic. Pure functions with no app state, so the tests in
// tests/ can load them. ⚠️ A TypeScript copy lives in
// supabase/functions/get-calendar-feed/logic.ts and must stay in sync (the two
// use different task shapes: task.nextDueOverride here, task.next_due_override
// there). tests/dates.test.js runs the same cases against both.
//
// Rules: dates are 'YYYY-MM-DD' strings; date math anchors at local noon
// (new Date(dateStr + 'T12:00:00')) and formats back with the local date
// (dateKey), never toISOString(), which converts to UTC and returns the wrong
// day in UTC+13/+14.

// 'YYYY-MM-DD' for the local calendar date of d.
export function dateKey(d) {
  return d.toLocaleDateString('en-CA');
}

export function todayStr() {
  return dateKey(new Date());
}

// Returns b - a in whole days
export function daysBetween(a, b) {
  const msPerDay = 1000 * 60 * 60 * 24;
  return Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / msPerDay);
}

export function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return dateKey(d);
}

// Interval tasks with no `every` (only malformed or legacy rows) count as
// weekly, the same as the calendar feed.
export const DEFAULT_INTERVAL_DAYS = 7;

// Returns the nearest upcoming date (today or future) matching one of the given weekday numbers (0=Sun)
export function nextWeekdayOccurrence(days, skipToday = false, anchor = todayStr()) {
  if (!days || days.length === 0) return anchor;
  const anchorDow = new Date(anchor + 'T12:00:00').getDay();
  for (let d = skipToday ? 1 : 0; d <= 7; d++) {
    if (days.includes((anchorDow + d) % 7)) return addDays(anchor, d);
  }
  return anchor;
}

// Returns the first yearly occurrence of month/day (1-based month) on or after
// fromDate. Steps by calendar year via setFullYear (NOT addDays(·,365), which
// drifts a day per leap year), so the month/day is preserved exactly. JS Date
// normalizes an out-of-range day, so a Feb-29 anchor resolves to Mar 1 in
// non-leap years. Noon-anchored, matching addDays()'s DST/UTC-safe convention.
export function nextYearlyOccurrence(month, day, fromDate = todayStr()) {
  const fromYear = Number(fromDate.slice(0, 4));
  const occ = (y) => {
    const d = new Date(fromDate + 'T12:00:00');
    d.setFullYear(y, month - 1, day);
    return dateKey(d);
  };
  const thisYear = occ(fromYear);
  return thisYear >= fromDate ? thisYear : occ(fromYear + 1);
}

// Computes the next due date for a task (ignoring pause state)
export function computeNextDue(task) {
  if (task.nextDueOverride) {
    const recType = task.recurrenceType ?? 'interval';
    if (recType === 'weekdays') {
      const days = task.weekdays ?? [];
      if (days.includes(new Date(task.nextDueOverride + 'T12:00:00').getDay())) {
        return task.nextDueOverride;
      }
      return nextWeekdayOccurrence(days, false, task.nextDueOverride);
    }
    // yearly override is a literal date (like interval/one-off): return as-is.
    return task.nextDueOverride;
  }
  const recType = task.recurrenceType ?? 'interval';
  if (recType === 'one-off') {
    // null = complete (never show as due); todayStr() = pending (always due until done)
    return task.lastDone ? null : todayStr();
  }
  if (recType === 'weekdays') {
    const skipToday = task.lastDone === todayStr();
    return nextWeekdayOccurrence(task.weekdays ?? [], skipToday);
  }
  if (recType === 'yearly') {
    // Once completed (lastDone set), a yearly task always advances to the anchor
    // in the year AFTER lastDone's year — whether completion was before, on, or
    // after this year's anchor (#401-8). With no lastDone, use this year's anchor
    // if it hasn't passed relative to today, else next year's (Build 1 behavior).
    // Feb 29 → Mar 1 fallback comes from nextYearlyOccurrence in both paths.
    if (task.lastDone) {
      const nextYear = Number(task.lastDone.slice(0, 4)) + 1;
      return nextYearlyOccurrence(task.recurrenceMonth, task.recurrenceDay, `${nextYear}-01-01`);
    }
    return nextYearlyOccurrence(task.recurrenceMonth, task.recurrenceDay);
  }
  if (!task.lastDone) return todayStr();
  return addDays(task.lastDone, task.frequencyDays ?? DEFAULT_INTERVAL_DAYS);
}

// The date a skip moves a task to: past its current occurrence, on its usual
// rhythm. A task that is due or overdue moves to its next date after today; one
// that isn't due yet (Upcoming) skips that upcoming date and keeps the one after
// it. Null for tasks that can't be skipped (one-off, no schedule). Same rule as
// dueAfterSkip() in supabase/functions/mcp/index.ts — keep the two in step.
export function dueAfterSkip(task, today) {
  const recType = task.recurrenceType ?? task.recurrence?.type ?? 'interval';
  if (recType === 'one-off') return null;
  const current = computeNextDue(task);
  if (!current) return null;
  if (recType === 'weekdays') {
    const days = task.weekdays ?? [];
    if (!days.length) return null;
    return nextWeekdayOccurrence(days, true, current > today ? current : today);
  }
  if (recType === 'yearly') {
    if (task.recurrenceMonth == null || task.recurrenceDay == null) return null;
    // Step past today as well as past the current due date: a task several
    // years overdue would otherwise move only one year and stay overdue.
    // Feb 29 → Mar 1 fallback comes from nextYearlyOccurrence.
    const from = current > today ? current : today;
    return nextYearlyOccurrence(task.recurrenceMonth, task.recurrenceDay, addDays(from, 1));
  }
  const every = task.frequencyDays ?? DEFAULT_INTERVAL_DAYS;
  if (!every || every < 1) return null;
  if (current > today) return addDays(current, every);
  // Anchor = most recent due date ≤ today.
  let anchor;
  if (task.nextDueOverride) {
    anchor = task.nextDueOverride;
  } else if (!task.lastDone) {
    anchor = today;
  } else {
    anchor = task.lastDone;
    while (addDays(anchor, every) <= today) anchor = addDays(anchor, every);
  }
  // A manual due date far in the past would otherwise move forward only one
  // cycle and leave the task still overdue. Keep stepping on the same lattice
  // until the next date is after today.
  let next = addDays(anchor, every);
  while (next <= today) next = addDays(next, every);
  return next;
}

// True if task has a recurrence occurrence on dateStr, projecting forward from its next due date.
// Used by the Caring tab Upcoming section to render every occurrence within the 7-day window.
export function taskOccursOnDate(task, dateStr) {
  const recType = task.recurrenceType ?? 'interval';
  const first = computeNextDue(task);
  if (first === null) return false;
  if (recType === 'one-off') return first === dateStr;
  if (first === dateStr) return true;
  if (dateStr < first) return false;
  if (recType === 'weekdays') {
    const weekdays = task.weekdays ?? [];
    if (weekdays.length === 0) return false;
    const dow = new Date(dateStr + 'T12:00:00').getDay();
    return weekdays.includes(dow);
  }
  if (recType === 'yearly') {
    // Occurs on dateStr iff it is the anchor's occurrence for dateStr's own year
    // (leap-year fallback respected: Feb 29 → Mar 1 in non-leap years).
    const year = dateStr.slice(0, 4);
    const occ  = nextYearlyOccurrence(task.recurrenceMonth, task.recurrenceDay, `${year}-01-01`);
    return occ === dateStr;
  }
  const interval = task.frequencyDays ?? DEFAULT_INTERVAL_DAYS;
  if (interval <= 0) return false;
  return daysBetween(first, dateStr) % interval === 0;
}

// Returns the date string of the Monday of the week containing dateStr
export function getMondayOfWeek(dateStr) {
  const d = new Date(dateStr + 'T12:00:00');
  const dow = d.getDay(); // 0=Sun, 1=Mon...
  const diff = dow === 0 ? -6 : 1 - dow;
  d.setDate(d.getDate() + diff);
  return dateKey(d);
}

// Sunday of the week containing dateStr (Sun=0…Sat=6)
export function getSundayOfWeek(dateStr) {
  const d = new Date(dateStr + 'T12:00:00');
  d.setDate(d.getDate() - d.getDay());
  return dateKey(d);
}

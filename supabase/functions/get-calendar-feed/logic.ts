// Pure date, recurrence and ICS helpers for get-calendar-feed. No Deno or
// network use, so tests/dates.test.js can load this file.
//
// ⚠️ The date and recurrence functions mirror src/dates.js and must stay in sync.
// The task shapes differ: database rows here (task.next_due_override,
// task.recurrence?.days), app objects there (task.nextDueOverride,
// task.weekdays). The tests run the same cases against both copies.

// 'YYYY-MM-DD' for the local calendar date of d. Not toISOString(), which
// converts to UTC and returns the wrong day in UTC+13/+14.
export function dateKey(d: Date): string {
  return d.toLocaleDateString('en-CA');
}

export function todayStr(): string {
  // Anchor to America/Santiago, NOT the runtime TZ. Supabase Edge runs with
  // TZ=UTC, so a bare toLocaleDateString('en-CA') rolls the date at 00:00 UTC
  // (= 20:00 Santiago, UTC−4) and drops the current local day's events ~4h
  // early. The explicit timeZone makes the anchor independent of TZ=UTC. (The
  // identical helper in src/dates.js is intentionally left bare — it runs in
  // the device's local zone, which is already correct. Do not sync this back.)
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
}

export function addDays(dateStr: string, n: number): string {
  const d = new Date(dateStr + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return dateKey(d);
}

export function daysBetween(a: string, b: string): number {
  const msPerDay = 1000 * 60 * 60 * 24;
  return Math.round(
    (new Date(b + 'T12:00:00').getTime() - new Date(a + 'T12:00:00').getTime()) / msPerDay,
  );
}

// Interval tasks with no `every` (only malformed or legacy rows) count as
// weekly, the same as the app.
export const DEFAULT_INTERVAL_DAYS = 7;

export function nextWeekdayOccurrence(days: number[], skipToday = false, anchor = todayStr()): string {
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
export function nextYearlyOccurrence(month: number, day: number, fromDate = todayStr()): string {
  const fromYear = Number(fromDate.slice(0, 4));
  const occ = (y: number): string => {
    const d = new Date(fromDate + 'T12:00:00');
    d.setFullYear(y, month - 1, day);
    return dateKey(d);
  };
  const thisYear = occ(fromYear);
  return thisYear >= fromDate ? thisYear : occ(fromYear + 1);
}

// deno-lint-ignore no-explicit-any
export function computeNextDue(task: any): string | null {
  if (task.next_due_override) {
    const recType = task.recurrence?.type ?? 'interval';
    if (recType === 'weekdays') {
      const days = task.recurrence?.days ?? [];
      if (days.includes(new Date(task.next_due_override + 'T12:00:00').getDay())) {
        return task.next_due_override;
      }
      return nextWeekdayOccurrence(days, false, task.next_due_override);
    }
    // yearly override is a literal date (like interval/one-off): return as-is.
    return task.next_due_override;
  }
  const recType = task.recurrence?.type ?? 'interval';
  if (recType === 'one-off') {
    return task.last_done ? null : todayStr();
  }
  if (recType === 'weekdays') {
    const skipToday = task.last_done === todayStr();
    return nextWeekdayOccurrence(task.recurrence?.days ?? [], skipToday);
  }
  if (recType === 'yearly') {
    // Once completed (last_done set), a yearly task always advances to the anchor
    // in the year AFTER last_done's year — whether completion was before, on, or
    // after this year's anchor (#401-8). With no last_done, use this year's anchor
    // if it hasn't passed relative to today, else next year's (Build 1 behavior).
    // Feb 29 → Mar 1 fallback comes from nextYearlyOccurrence in both paths.
    if (task.last_done) {
      const nextYear = Number(task.last_done.slice(0, 4)) + 1;
      return nextYearlyOccurrence(task.recurrence?.month, task.recurrence?.day, `${nextYear}-01-01`);
    }
    return nextYearlyOccurrence(task.recurrence?.month, task.recurrence?.day);
  }
  if (!task.last_done) return todayStr();
  return addDays(task.last_done, task.recurrence?.every ?? DEFAULT_INTERVAL_DAYS);
}

// Enumerate every occurrence of a task within a window. Computes the first
// occurrence via computeNextDue() once, then steps forward by recurrence type —
// porting the validated steppers in src/app.js (Summary "Upcoming",
// intervalOccurrencesAfterToday, weekdayOccurrencesAfterToday) and
// taskOccursOnDate in src/dates.js.
// Returns YYYY-MM-DD strings in ascending order. Windowed mode (`until`) is the
// only mode implemented; `count` is reserved for later.
export function enumerateOccurrences(
  // deno-lint-ignore no-explicit-any
  task: any,
  opts: { until?: string; from?: string; count?: number },
): string[] {
  const first = computeNextDue(task);
  if (first === null) return [];

  const until = opts.until;
  if (!until) return [];                 // only windowed mode is implemented

  const recType = task.recurrence?.type ?? 'interval';

  // one-off: a single occurrence, emitted iff inside the window. Never step.
  if (recType === 'one-off') {
    return first <= until ? [first] : [];
  }

  // yearly: a single occurrence per year. `first` is already the next yearly
  // occurrence (computeNextDue → nextYearlyOccurrence). Emitted UNCONDITIONALLY,
  // ignoring the 14-day `until` bound (#446): yearly tasks are seasonal and
  // usually fall months out, so window-gating them made them invisible in the
  // synced calendar for most of the year. `first` is always on/after today, so
  // the caller's windowStart post-filter never drops it. Never step.
  if (recType === 'yearly') {
    return [first];
  }

  if (first > until) return [];

  // weekday: step day-by-day from first, collecting cursors whose weekday is
  // selected. `first` is already a valid selected weekday (the override
  // start-boundary snap was consumed by computeNextDue) — do not re-resolve the
  // override mid-loop.
  if (recType === 'weekdays') {
    const days = task.recurrence?.days ?? [];
    if (days.length === 0) return [];
    const out: string[] = [];
    // Backward pre-pass (#307): linger for the same 2-day trailing window the
    // interval/one-off paths get. Walk back from `first` to `opts.from`
    // (= windowStart), prepending past selected-weekday dates in ascending
    // order. Skipped entirely when next_due_override is set — there `first` is
    // the override-snapped start boundary, and emitting anything before it would
    // surface the task ahead of its start. Floored at last_done (exclusive) so a
    // weekday occurrence already completed inside the window is not resurfaced.
    if (opts.from && !task.next_due_override) {
      const back: string[] = [];
      let cursor = addDays(first, -1);
      while (cursor >= opts.from) {
        if (
          (!task.last_done || cursor > task.last_done) &&
          days.includes(new Date(cursor + 'T12:00:00').getDay())
        ) {
          back.push(cursor);
        }
        cursor = addDays(cursor, -1);
      }
      back.reverse();          // collected newest-first; restore ascending order
      out.push(...back);
    }
    let cursor = first;
    while (cursor <= until) {
      if (days.includes(new Date(cursor + 'T12:00:00').getDay())) out.push(cursor);
      cursor = addDays(cursor, 1);
    }
    return out;
  }

  // interval: step by `every` days from first. addDays anchors at noon
  // (T12:00:00), so the lattice never drifts across DST.
  const every = task.recurrence?.every ?? DEFAULT_INTERVAL_DAYS;
  if (every <= 0) return [first];
  const out: string[] = [];
  let cursor = first;
  while (cursor <= until) {
    out.push(cursor);
    cursor = addDays(cursor, every);
  }
  return out;
}

export function icsDate(dateStr: string): string {
  return dateStr.replaceAll('-', '');
}

// Normalize a Postgres `time` value ("20:00:00") or HH:MM to HH:MM, with fallback.
export function toHHMM(t: string | null | undefined, fallback: string): string {
  if (!t) return fallback;
  return String(t).slice(0, 5);
}

// Build a floating-datetime stamp (YYYYMMDDTHHmmss, no Z) for `dateStr` at `hhmm`
// plus `offsetMin` minutes, rolling the date forward/back across midnight as needed.
export function floatingDateTime(dateStr: string, hhmm: string, offsetMin = 0): string {
  const [h, m] = hhmm.split(':').map(Number);
  let total = h * 60 + m + offsetMin;
  let dayOffset = 0;
  while (total >= 1440) { total -= 1440; dayOffset++; }
  while (total < 0) { total += 1440; dayOffset--; }
  const date = dayOffset === 0 ? dateStr : addDays(dateStr, dayOffset);
  const hh = String(Math.floor(total / 60)).padStart(2, '0');
  const mm = String(total % 60).padStart(2, '0');
  return `${icsDate(date)}T${hh}${mm}00`;
}

// Current UTC instant as YYYYMMDDTHHmmssZ (RFC 5545 DTSTAMP format).
export function utcStamp(): string {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

export function escapeIcsText(str: string): string {
  return str.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

// RFC 5545 §3.1: content lines longer than 75 octets (UTF-8 bytes, not
// characters) are folded with CRLF + one space. The space counts toward the
// next line's 75. Never splits a character (an emoji is 4 bytes) and never
// splits an escape like "\," between its two characters.
export function foldIcsLine(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = '';
  let currentBytes = 0;
  let limit = 75;
  const chars = Array.from(line);
  for (let i = 0; i < chars.length; i++) {
    // keep a backslash escape together with the character it escapes
    const unit = chars[i] === '\\' && i + 1 < chars.length ? chars[i] + chars[++i] : chars[i];
    const bytes = enc.encode(unit).length;
    if (currentBytes + bytes > limit) {
      parts.push(current);
      current = '';
      currentBytes = 0;
      limit = 74; // continuation lines start with a space
    }
    current += unit;
    currentBytes += bytes;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

// Joins content lines into an ICS body, folding long ones.
export function buildIcs(lines: string[]): string {
  return lines.map(foldIcsLine).join('\r\n');
}

// Weak ETag for a feed body. DTSTAMP changes on every request, so it is left
// out; everything that a calendar app would show is included.
export async function feedEtag(lines: string[]): Promise<string> {
  const stable = lines.filter((l) => !l.startsWith('DTSTAMP:')).join('\n');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(stable));
  const hex = Array.from(new Uint8Array(digest).slice(0, 16))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `W/"${hex}"`;
}

// True if the request's If-None-Match header lists this ETag (or "*").
export function etagMatches(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const strip = (t: string) => t.trim().replace(/^W\//, '');
  const want = strip(etag);
  return ifNoneMatch.split(',').some((t) => strip(t) === want || t.trim() === '*');
}

// Pinned (an unpinned npm: import broke notify-care-log once). Same version as the app.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
// Date, recurrence and ICS helpers live in logic.ts so tests can load them.
import {
  todayStr, addDays, daysBetween, computeNextDue, enumerateOccurrences,
  icsDate, toHHMM, floatingDateTime, utcStamp, escapeIcsText, buildIcs, feedEtag, etagMatches,
} from './logic.ts';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// ⚠️ HARDCODED-SANTIAGO CAVEAT (#427/#428). Event times are wall-clock values
// (`calendar_time` = e.g. "20:00", no zone) and must be tagged with an explicit
// TZID so timezone-aware clients render them correctly. Without a TZID, floating
// DATE-TIMEs default to UTC in Google Calendar → a Santiago event at 20:00 shows
// at 16:00 (the −4h bug); Apple treats them as local and happened to be correct.
// The whole app already assumes America/Santiago (see todayStr() below), so we
// hardcode that single zone here. If per-household/per-member timezones are ever
// introduced, CALENDAR_TZID and VTIMEZONE_BLOCK must become dynamic together.
const CALENDAR_TZID = 'America/Santiago';

// Static RFC 5545 VTIMEZONE for America/Santiago. Chile keeps standard time
// (−04:00) from the first Sunday on/after Apr 2 to the first Sunday on/after
// Sep 2, and daylight time (−03:00) the rest of the year (tzdata "Chile"
// 2019→max rules; transitions occur at 24:00 local Saturday = 00:00 Sunday).
// BYMONTHDAY=2..8 + BYDAY=SU encodes "Sun>=2" exactly (a bare 1SU would be wrong
// in years where the 1st is a Sunday). July (the current window) is standard
// time, so a 20:00 event correctly resolves to 20:00 −04:00.
const VTIMEZONE_BLOCK: string[] = [
  'BEGIN:VTIMEZONE',
  `TZID:${CALENDAR_TZID}`,
  'BEGIN:DAYLIGHT',
  'TZOFFSETFROM:-0400',
  'TZOFFSETTO:-0300',
  'TZNAME:-03',
  'DTSTART:20250907T000000',
  'RRULE:FREQ=YEARLY;BYMONTH=9;BYDAY=SU;BYMONTHDAY=2,3,4,5,6,7,8',
  'END:DAYLIGHT',
  'BEGIN:STANDARD',
  'TZOFFSETFROM:-0300',
  'TZOFFSETTO:-0400',
  'TZNAME:-04',
  'DTSTART:20250406T000000',
  'RRULE:FREQ=YEARLY;BYMONTH=4;BYDAY=SU;BYMONTHDAY=2,3,4,5,6,7,8',
  'END:STANDARD',
  'END:VTIMEZONE',
];

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  if (req.method !== 'GET') {
    return new Response('method not allowed', { status: 405, headers: CORS_HEADERS });
  }

  const url = new URL(req.url);
  const memberId = url.searchParams.get('member_id');
  const householdIdParam = url.searchParams.get('household_id');

  if (!memberId && !householdIdParam) {
    return new Response('member_id or household_id required', {
      status: 400,
      headers: CORS_HEADERS,
    });
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  // Resolve household scope + the schedule times that govern event timing.
  let resolvedHouseholdId: string;
  let memberDisplayName = '';
  let calendarTime = '20:00';     // HH:MM, default
  let weekendTime: string | null = null;

  if (memberId) {
    const { data: member, error: memberError } = await supabase
      .from('household_members')
      .select('household_id, display_name, calendar_time, calendar_weekend_time')
      .eq('id', memberId)
      .single();

    if (memberError || !member) {
      console.error('get-calendar-feed: member lookup error:', memberError);
      return new Response('member not found', { status: 404, headers: CORS_HEADERS });
    }
    resolvedHouseholdId = member.household_id;
    memberDisplayName = member.display_name ?? '';
    calendarTime = toHHMM(member.calendar_time, '20:00');
    weekendTime = member.calendar_weekend_time ? toHHMM(member.calendar_weekend_time, '20:00') : null;
  } else {
    resolvedHouseholdId = householdIdParam!;
    // ALL HOUSEHOLD TASKS feed: fall back to the first member's schedule times.
    const { data: firstMembers } = await supabase
      .from('household_members')
      .select('calendar_time, calendar_weekend_time')
      .eq('household_id', resolvedHouseholdId)
      .is('deleted_at', null)
      .limit(1);
    const fm = firstMembers?.[0];
    calendarTime = toHHMM(fm?.calendar_time, '20:00');
    weekendTime = fm?.calendar_weekend_time ? toHHMM(fm.calendar_weekend_time, '20:00') : null;
  }

  // Household name (for the calendar title) and the tasks joined with plants
  // don't depend on each other, so they are fetched in parallel.
  const householdQuery = supabase
    .from('households')
    .select('name')
    .eq('id', resolvedHouseholdId)
    .single();

  let query = supabase
    .from('tasks')
    .select('*, plants!inner(name, emoji, household_id, deleted_at)')
    .eq('plants.household_id', resolvedHouseholdId)
    .is('deleted_at', null)
    .is('plants.deleted_at', null)
    .eq('paused', false);

  if (memberId) {
    query = query.eq('owner_id', memberId);
  }

  const [{ data: household }, { data: tasks, error: tasksError }] =
    await Promise.all([householdQuery, query]);
  const householdName = household?.name ?? 'Household';

  if (tasksError) {
    console.error('get-calendar-feed: tasks fetch error:', tasksError);
    return new Response('failed to fetch tasks', { status: 500, headers: CORS_HEADERS });
  }

  const today = todayStr();

  const calName = memberId
    ? `Plant Care — ${memberDisplayName} · ${householdName}`
    : `Plant Care — ${householdName} · All`;
  const calDesc = memberId
    ? `Plant care tasks assigned to ${memberDisplayName}`
    : `All plant care tasks for ${householdName}`;

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Plant Care//Calendar Feed//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(calName)}`,
    `X-WR-CALDESC:${escapeIcsText(calDesc)}`,
    // VTIMEZONE must precede any VEVENT that references its TZID (RFC 5545 §3.6.5).
    ...VTIMEZONE_BLOCK,
  ];

  // Group tasks by occurrence date. Each task contributes every occurrence
  // within the next 14 days, not just its next one.
  interface DayTask { taskName: string; plantName: string; plantEmoji: string }
  const byDate = new Map<string, DayTask[]>();
  const windowEnd = addDays(today, 14);
  // 2-day trailing past window: surface recently-missed interval + past-dated
  // one-off occurrences. Derived from the same Santiago-anchored `today` (no new
  // date minted). Weekday tasks seed forward-only and generate no past dates, so
  // they are unaffected by construction (#309).
  const windowStart = addDays(today, -2);

  for (const task of tasks ?? []) {
    // Done-today suppression: a task completed today whose next occurrence is
    // today must not emit a today event (mirrors src/app.js :2367 / :2937).
    if (task.last_done === today && computeNextDue(task) === today) continue;

    const plant = (task as any).plants;
    const entry: DayTask = {
      taskName: (task.custom_name && task.custom_name.length > 0) ? task.custom_name : task.name,
      plantName: plant?.name ?? '',
      plantEmoji: plant?.emoji ?? '',
    };

    for (const dateStr of enumerateOccurrences(task, { until: windowEnd, from: windowStart })) {
      if (daysBetween(windowStart, dateStr) < 0) continue;   // never before the 2-day trailing window
      const bucket = byDate.get(dateStr);
      if (bucket) bucket.push(entry);
      else byDate.set(dateStr, [entry]);
    }
  }

  const dtStamp = utcStamp();
  const scope = memberId ?? resolvedHouseholdId;

  for (const dateStr of [...byDate.keys()].sort()) {
    const dayTasks = byDate.get(dateStr)!;

    // Event time: weekend slots use weekendTime when set, otherwise the weekday time.
    const dow = new Date(dateStr + 'T12:00:00').getDay();
    const isWeekend = dow === 0 || dow === 6;
    const eventTime = (isWeekend && weekendTime) ? weekendTime : calendarTime;

    const dtStart = floatingDateTime(dateStr, eventTime, 0);
    const dtEnd = floatingDateTime(dateStr, eventTime, 30);

    let summary: string;
    let description: string | null = null;
    if (dayTasks.length === 1) {
      const t = dayTasks[0];
      summary = `${t.plantEmoji} ${t.plantName} — ${t.taskName}`;
    } else {
      summary = `🌿 Plant Care · ${dayTasks.length} tasks`;
      description = dayTasks.map(t => `${t.taskName} · ${t.plantName}`).join('\n');
    }

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${icsDate(dateStr)}-${scope}@plantcare`);
    lines.push(`DTSTAMP:${dtStamp}`);
    // TZID-qualified local time (no Z): dtStart/dtEnd are floating YYYYMMDDTHHmmss
    // stamps; the ;TZID param binds them to America/Santiago via VTIMEZONE (#428).
    lines.push(`DTSTART;TZID=${CALENDAR_TZID}:${dtStart}`);
    lines.push(`DTEND;TZID=${CALENDAR_TZID}:${dtEnd}`);
    lines.push(`SUMMARY:${escapeIcsText(summary)}`);
    if (description !== null) lines.push(`DESCRIPTION:${escapeIcsText(description)}`);
    lines.push('BEGIN:VALARM');
    lines.push('TRIGGER:PT0M');
    lines.push('ACTION:DISPLAY');
    lines.push('DESCRIPTION:Plant Care reminder');
    lines.push('END:VALARM');
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');

  // Conditional GET: the ETag is a hash of everything a calendar app shows
  // (all lines but DTSTAMP), so a client that already has this exact feed gets
  // an empty 304 instead of the full body. The feed is still computed fresh on
  // every request; only the download is saved.
  const etag = await feedEtag(lines);
  const cacheHeaders = {
    // no-cache forces caches to revalidate with the origin before serving, so
    // a fixed feed URL can never serve a stale body indefinitely (#429/#430).
    'Cache-Control': 'no-cache, must-revalidate',
    'ETag': etag,
  };
  if (etagMatches(req.headers.get('If-None-Match'), etag)) {
    return new Response(null, { status: 304, headers: { ...CORS_HEADERS, ...cacheHeaders } });
  }

  // Lines over 75 bytes are folded, as RFC 5545 requires.
  const icsString = buildIcs(lines);

  // Last-Modified (#430): best-effort freshness signal for downstream caches,
  // notably Google Calendar's server-side ICS cache (see #429). `tasks` has no
  // updated_at column, so derive it from the newest content-changing timestamp
  // we do have: tasks.created_at (a task was added) and care_log.created_at (a
  // task was marked done, which shifts its occurrence dates). Pure task edits
  // (rename / time change) aren't captured — acceptable, because Cache-Control
  // forces revalidation and the ETag above does reflect them.
  let lastModifiedMs = 0;
  for (const t of (tasks ?? []) as any[]) {
    if (t.created_at) lastModifiedMs = Math.max(lastModifiedMs, Date.parse(t.created_at));
  }
  const taskIds = ((tasks ?? []) as any[]).map((t) => t.id);
  if (taskIds.length > 0) {
    const { data: latestLog } = await supabase
      .from('care_log')
      .select('created_at')
      .in('task_id', taskIds)
      .order('created_at', { ascending: false })
      .limit(1);
    const logTs = latestLog?.[0]?.created_at;
    if (logTs) lastModifiedMs = Math.max(lastModifiedMs, Date.parse(logTs));
  }
  const lastModified = new Date(lastModifiedMs || Date.now()).toUTCString();

  return new Response(icsString, {
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="plant-care.ics"',
      ...cacheHeaders,
      'Last-Modified': lastModified,
    },
  });
});

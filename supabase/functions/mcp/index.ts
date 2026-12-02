// Plant Care MCP server — remote (Claude custom connector).
//
// Claude connects to https://<ref>.supabase.co/functions/v1/mcp. Sign-in is
// OAuth 2.1 through Supabase Auth's OAuth server: on the first call Claude gets
// a 401 pointing at the protected-resource metadata, registers itself, and
// sends the user to the app's consent screen (/oauth/consent). After "Allow",
// every request carries that user's token, and all queries run as that user
// (RLS) — exactly what the app can do, nothing more. Admin rights never apply
// to these tokens (is_app_admin() checks for OAuth's client_id claim).
//
// Same tools as the local server in mcp/server.js. Writes mirror the app:
// mark_task_done = saveTaskCompletion(), undo_task_done = undoMarkTaskDone(),
// add_note = addNote() (text only), each followed by the notify-care-log push.
//
// Dates: get-calendar-feed/logic.ts (the server-side port of src/dates.js,
// tested by npm test against the same cases). Its todayStr() is anchored to
// America/Santiago because Edge Functions run in UTC.
//
// Stateless: a fresh McpServer per request (Streamable HTTP, no sessions).
// verify_jwt = false in config.toml: the gateway must let the unauthenticated
// discovery request through; withSupabase({ auth: 'user' }) verifies tokens.

import { pipeline } from 'npm:@supabase/middleware@1.0.0';
import { withOAuthProtectedResource, withSupabase } from 'npm:@supabase/server@1.10.0';
import { createMcpHandler, McpServer } from 'npm:@modelcontextprotocol/server@2.4.0';
import { z } from 'npm:zod@4.6.7';
import {
  addDays, computeNextDue, daysBetween, DEFAULT_INTERVAL_DAYS, enumerateOccurrences, nextWeekdayOccurrence,
  nextYearlyOccurrence, todayStr,
} from '../get-calendar-feed/logic.ts';

// deno-lint-ignore no-explicit-any
type Db = any;

// ------------------------------------------------------------- helpers ---

const text = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] });
const fail = (message: string) => ({ content: [{ type: 'text' as const, text: message }], isError: true });

// Errors thrown inside a tool become a readable tool error for Claude.
function tool<A>(fn: (args: A) => Promise<unknown>) {
  return async (args: A) => {
    try {
      return text(await fn(args));
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }
  };
}

async function q<T = Db>(promise: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await promise;
  if (error) throw new Error(error.message);
  return data;
}

function describeRecurrence(r: Db): string {
  if (!r) return 'every 7 days';
  switch (r.type) {
    case 'one-off':  return 'one-off';
    case 'weekdays': {
      const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      return `weekly on ${(r.days ?? []).map((d: number) => names[d]).join(', ') || '(no days)'}`;
    }
    case 'yearly':   return `yearly on ${r.month}/${r.day}`;
    default:         return `every ${r.every ?? 7} days`;
  }
}

function dueLabel(nextDue: string, today: string): string {
  const d = daysBetween(today, nextDue);
  if (d < 0) return `overdue by ${-d} day${d === -1 ? '' : 's'}`;
  if (d === 0) return 'due today';
  if (d === 1) return 'due tomorrow';
  return `due in ${d} days`;
}

// The tasks.recurrence JSONB, normalised like the app's taskRecurrenceJson().
function recurrenceSnapshot(r: Db) {
  const type = r?.type ?? 'interval';
  if (type === 'one-off') return null;
  if (type === 'yearly') return { type, month: r.month, day: r.day };
  return { type, every: r?.every, unit: r?.unit ?? 'days', days: r?.days ?? [] };
}

// ------------------------------------------------- per-request data layer ---

function dataLayer(supabase: Db, userId: string) {
  async function myHouseholds() {
    const rows = await q(supabase
      .from('household_members')
      .select('id, display_name, deleted_at, households(id, name)')
      .eq('user_id', userId));
    return (rows as Db[])
      .filter((r) => !r.deleted_at && r.households)
      .map((r) => ({ id: r.households.id as string, name: r.households.name as string, myMemberId: r.id as string, myName: r.display_name as string }));
  }

  async function resolveHousehold(arg?: string) {
    const list = await myHouseholds();
    if (!list.length) throw new Error('This account is not a member of any household.');
    if (!arg) {
      if (list.length === 1) return list[0];
      throw new Error(`Which household? This account is in: ${list.map((h) => h.name).join(', ')}.`);
    }
    const needle = arg.trim().toLowerCase();
    const hit = list.find((h) => h.id === arg) ??
      list.find((h) => h.name.toLowerCase() === needle) ??
      list.find((h) => h.name.toLowerCase().includes(needle));
    if (!hit) throw new Error(`No household matching "${arg}". This account is in: ${list.map((h) => h.name).join(', ')}.`);
    return hit;
  }

  async function loadHousehold(hhId: string) {
    const [plants, members] = await Promise.all([
      q(supabase.from('plants').select('id, name, emoji, date_acquired, sort_order')
        .eq('household_id', hhId).is('deleted_at', null).order('sort_order')),
      q(supabase.from('household_members').select('id, display_name')
        .eq('household_id', hhId).is('deleted_at', null)),
    ]);
    const plantIds = (plants as Db[]).map((p) => p.id);
    const tasks: Db[] = plantIds.length
      ? await q(supabase.from('tasks')
        .select('id, plant_id, name, icon, type, recurrence, owner_id, last_done, next_due_override, paused, sort_order, pre_completion_last_done, pre_completion_next_due_override, pre_completion_recurrence')
        .in('plant_id', plantIds).is('deleted_at', null).order('sort_order'))
      : [];
    const memberName: Record<string, string> = Object.fromEntries((members as Db[]).map((m) => [m.id, m.display_name]));
    const plantById: Record<string, Db> = Object.fromEntries((plants as Db[]).map((p) => [p.id, p]));
    return { plants: plants as Db[], tasks, memberName, plantById };
  }

  function findPlant(plants: Db[], query: string, hhName: string) {
    const needle = query.trim().toLowerCase();
    const exact = plants.filter((p) => p.name.toLowerCase() === needle);
    const hits = exact.length ? exact : plants.filter((p) => p.name.toLowerCase().includes(needle));
    if (hits.length === 1) return hits[0];
    if (!hits.length) throw new Error(`No plant matching "${query}" in ${hhName}. Plants: ${plants.map((p) => p.name).join(', ')}.`);
    throw new Error(`"${query}" matches several plants: ${hits.map((p) => p.name).join(', ')}. Which one?`);
  }

  function findTask(tasks: Db[], plant: Db, query?: string) {
    const own = tasks.filter((t) => t.plant_id === plant.id);
    if (!own.length) throw new Error(`${plant.name} has no care tasks.`);
    if (!query) {
      const active = own.filter((t) => !t.paused);
      if (active.length === 1) return active[0];
      throw new Error(`${plant.name} has several tasks: ${own.map((t) => t.name).join(', ')}. Which one?`);
    }
    const needle = query.trim().toLowerCase();
    const hits = own.filter((t) =>
      t.id === query ||
      t.name.toLowerCase().includes(needle) ||
      (t.type ?? '').toLowerCase() === needle ||
      (t.type && needle.startsWith(t.type.toLowerCase())));
    if (hits.length === 1) return hits[0];
    if (!hits.length) throw new Error(`No task matching "${query}" on ${plant.name}. Tasks: ${own.map((t) => t.name).join(', ')}.`);
    throw new Error(`"${query}" matches several tasks on ${plant.name}: ${hits.map((t) => t.name).join(', ')}. Which one?`);
  }

  // Same push the app sends; the user's token goes along, so notify-care-log
  // works out the actor itself. Never fails the write.
  async function notifyHousehold(body: Record<string, unknown>) {
    const { error } = await supabase.functions.invoke('notify-care-log', { body });
    return error ? `notification not sent (${error.message})` : 'household notified';
  }

  // Resolves every plant/task before anything is written, so one unclear name
  // changes nothing. The same task named twice counts once.
  function resolveItems(plants: Db[], tasks: Db[], items: Item[], hhName: string) {
    const out: { p: Db; t: Db }[] = [];
    for (const it of items) {
      const p = findPlant(plants, it.plant, hhName);
      const t = findTask(tasks, p, it.task);
      if (!out.some((o) => o.t.id === t.id)) out.push({ p, t });
    }
    return out;
  }

  function findMember(memberName: Record<string, string>, query: string, myMemberId: string) {
    const needle = query.trim().toLowerCase();
    if (['me', 'myself', 'yo'].includes(needle)) return myMemberId;
    const entries = Object.entries(memberName);
    const exact = entries.filter(([, n]) => (n ?? '').toLowerCase() === needle);
    const hits = exact.length ? exact : entries.filter(([, n]) => (n ?? '').toLowerCase().includes(needle));
    if (hits.length === 1) return hits[0][0];
    const names = entries.map(([, n]) => n).join(', ');
    if (!hits.length) throw new Error(`No household member matching "${query}". Members: ${names}.`);
    throw new Error(`"${query}" matches several members: ${hits.map(([, n]) => n).join(', ')}. Which one?`);
  }

  return { myHouseholds, resolveHousehold, loadHousehold, findPlant, findTask, notifyHousehold, resolveItems, findMember };
}

// ---------------------------------------------------------------- tools ---

const householdArg = z.string().optional()
  .describe('Household name (or part of it) or id. Optional if the account is in only one household.');

// One plant + task, as several write tools take a list of them.
const itemsArg = z.array(z.object({
  plant: z.string().describe('Plant name (or part of it).'),
  task: z.string().optional().describe('Task name or type, e.g. "water" or "Fertilize". Optional if the plant has one task.'),
})).min(1).max(30);
type Item = { plant: string; task?: string };

// "A", "A and B", "A, B and C"
function joinNames(names: string[]): string {
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

// The due date a skip moves a task to. For a task that is due or overdue this
// is skipTask() in src/app.js (weekday: next selected weekday after today;
// yearly: next year's date after today; interval: the next date on the task's
// rhythm after today). The app only offers Skip on due tasks; for one that is
// not due yet, the upcoming date is skipped and the one after it kept.
function dueAfterSkip(t: Db, today: string): string | null {
  const recType = t.recurrence?.type ?? 'interval';
  if (recType === 'one-off') return null;
  const current = computeNextDue(t);
  if (!current) return null;
  if (recType === 'weekdays') {
    const days = t.recurrence?.days ?? [];
    if (!days.length) return null;
    return current > today ? nextWeekdayOccurrence(days, true, current) : nextWeekdayOccurrence(days, true, today);
  }
  if (recType === 'yearly') {
    if (t.recurrence?.month == null || t.recurrence?.day == null) return null;
    const from = current > today ? current : today;
    return nextYearlyOccurrence(t.recurrence.month, t.recurrence.day, addDays(from, 1));
  }
  const every = t.recurrence?.every ?? DEFAULT_INTERVAL_DAYS;
  if (!every || every < 1) return null;
  if (current > today) return addDays(current, every);
  let anchor: string;
  if (t.next_due_override) anchor = t.next_due_override;
  else if (!t.last_done) anchor = today;
  else {
    anchor = t.last_done;
    while (addDays(anchor, every) <= today) anchor = addDays(anchor, every);
  }
  let next = addDays(anchor, every);
  while (next <= today) next = addDays(next, every);
  return next;
}

function buildServer(supabase: Db, userId: string) {
  const d = dataLayer(supabase, userId);
  const server = new McpServer({ name: 'plant-care', version: '1.0.0' });

  server.registerTool('list_households', {
    title: 'List households',
    description: 'Lists the Plant Care households the signed-in user belongs to, and their name in each.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true },
  }, tool(async () => (await d.myHouseholds()).map(({ id, name, myName }) => ({ id, name, your_name: myName }))));

  server.registerTool('list_plants', {
    title: 'List plants',
    description: 'Lists the plants in a household with their care tasks, who owns each task, and when each is next due.',
    inputSchema: z.object({ household: householdArg }),
    annotations: { readOnlyHint: true },
  }, tool(async ({ household }: { household?: string }) => {
    const hh = await d.resolveHousehold(household);
    const { plants, tasks, memberName } = await d.loadHousehold(hh.id);
    const today = todayStr();
    return {
      household: hh.name,
      today,
      plants: plants.map((p) => ({
        id: p.id,
        name: p.name,
        emoji: p.emoji,
        date_acquired: p.date_acquired,
        tasks: tasks.filter((t) => t.plant_id === p.id).map((t) => {
          const next = computeNextDue(t);
          return {
            id: t.id,
            name: t.name,
            schedule: describeRecurrence(t.recurrence),
            owner: memberName[t.owner_id] ?? null,
            last_done: t.last_done,
            next_due: t.paused ? null : next,
            status: t.paused ? 'paused' : next ? dueLabel(next, today) : 'done (one-off)',
          };
        }),
      })),
    };
  }));

  server.registerTool('get_due_tasks', {
    title: 'Get due tasks',
    description: 'Care tasks that are overdue or due within the next N days (default 7), soonest first. Paused tasks are left out. '
      + 'Repeating tasks can come due several times in the window: `dates_in_window` lists every date each one is due '
      + '(as the app\'s Upcoming list shows them), so use it, not just `next_due`, when saying what is due on which day.',
    inputSchema: z.object({
      household: householdArg,
      days_ahead: z.number().int().min(0).max(60).optional().describe('How many days ahead to include (default 7; 0 = today and overdue only).'),
      owner: z.string().optional().describe('Only tasks owned by this person (display name, case-insensitive).'),
    }),
    annotations: { readOnlyHint: true },
  }, tool(async ({ household, days_ahead = 7, owner }: { household?: string; days_ahead?: number; owner?: string }) => {
    const hh = await d.resolveHousehold(household);
    const { tasks, memberName, plantById } = await d.loadHousehold(hh.id);
    const today = todayStr();
    const until = addDays(today, days_ahead);
    const due = tasks
      .filter((t) => !t.paused)
      .map((t) => ({ t, next: computeNextDue(t) }))
      .filter(({ next }) => next && next <= until)
      .filter(({ t }) => !owner || (memberName[t.owner_id] ?? '').toLowerCase() === owner.toLowerCase())
      .sort((a, b) => (a.next as string).localeCompare(b.next as string))
      .map(({ t, next }) => ({
        plant: plantById[t.plant_id]?.name,
        task: t.name,
        owner: memberName[t.owner_id] ?? null,
        next_due: next,
        status: dueLabel(next as string, today),
        repeats: describeRecurrence(t.recurrence),
        // Like the app: an overdue/today task appears once (Needs attention),
        // then its repeats from tomorrow on (Upcoming, taskOccursOnDate).
        dates_in_window: [
          ...((next as string) <= today ? [next] : []),
          ...enumerateOccurrences(t, { until }).filter((dt) => dt > today),
        ],
        last_done: t.last_done,
        task_id: t.id,
      }));
    return { household: hh.name, today, window_until: until, tasks: due };
  }));

  server.registerTool('get_care_history', {
    title: 'Get care history',
    description: 'What care was done (or skipped) recently, newest first, and by whom. Optionally for one plant.',
    inputSchema: z.object({
      household: householdArg,
      plant: z.string().optional().describe('Plant name (or part of it) to filter by.'),
      days: z.number().int().min(1).max(365).optional().describe('How far back to look (default 30).'),
    }),
    annotations: { readOnlyHint: true },
  }, tool(async ({ household, plant, days = 30 }: { household?: string; plant?: string; days?: number }) => {
    const hh = await d.resolveHousehold(household);
    const { plants, memberName, plantById } = await d.loadHousehold(hh.id);
    const wanted = plant ? plants.filter((p) => p.name.toLowerCase().includes(plant.toLowerCase())) : plants;
    if (plant && !wanted.length) throw new Error(`No plant matching "${plant}" in ${hh.name}.`);
    if (!wanted.length) return { household: hh.name, entries: [] };
    const since = addDays(todayStr(), -days);
    const rows: Db[] = await q(supabase.from('care_log')
      .select('date, task_name, task_type, plant_id, household_member_id, created_at')
      .in('plant_id', wanted.map((p) => p.id))
      .gte('date', since)
      .order('date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(200));
    return {
      household: hh.name,
      since,
      entries: rows.map((r) => ({
        date: r.date,
        plant: plantById[r.plant_id]?.name,
        task: r.task_name,
        skipped: r.task_type === 'skipped',
        by: memberName[r.household_member_id] ?? null,
      })),
    };
  }));

  server.registerTool('list_notes', {
    title: 'List notes',
    description: 'Recent notes people wrote about plants, newest first. Optionally for one plant.',
    inputSchema: z.object({
      household: householdArg,
      plant: z.string().optional().describe('Plant name (or part of it) to filter by.'),
      limit: z.number().int().min(1).max(100).optional().describe('Maximum notes to return (default 20).'),
    }),
    annotations: { readOnlyHint: true },
  }, tool(async ({ household, plant, limit = 20 }: { household?: string; plant?: string; limit?: number }) => {
    const hh = await d.resolveHousehold(household);
    const { plants, memberName, plantById } = await d.loadHousehold(hh.id);
    const wanted = plant ? plants.filter((p) => p.name.toLowerCase().includes(plant.toLowerCase())) : plants;
    if (plant && !wanted.length) throw new Error(`No plant matching "${plant}" in ${hh.name}.`);
    if (!wanted.length) return { household: hh.name, notes: [] };
    const rows: Db[] = await q(supabase.from('notes')
      .select('note, plant_id, household_member_id, photo_url, created_at')
      .in('plant_id', wanted.map((p) => p.id))
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(limit));
    return {
      household: hh.name,
      notes: rows.map((r) => ({
        when: r.created_at,
        plant: plantById[r.plant_id]?.name,
        by: memberName[r.household_member_id] ?? null,
        note: r.note,
        has_photo: !!r.photo_url,
      })),
    };
  }));

  // Marks one task done today, like saveTaskCompletion() in src/app.js.
  // Throws (with nothing left changed) if a write fails.
  async function completeTask(hh: Db, p: Db, t: Db, today: string) {
    const recType = t.recurrence?.type ?? 'interval';
    const preDueDate = recType !== 'one-off' ? computeNextDue(t) : null;
    const taskType = t.type ?? 'custom';

    const [taskRes, logRes] = await Promise.all([
      supabase.from('tasks').update({
        last_done: today,
        next_due_override: null,
        pre_completion_last_done: t.last_done ?? null,
        pre_completion_next_due_override: t.next_due_override ?? null,
        pre_completion_recurrence: recurrenceSnapshot(t.recurrence),
      }).eq('id', t.id).select('id'),
      supabase.from('care_log').insert({
        plant_id: p.id,
        task_id: t.id,
        household_member_id: hh.myMemberId,
        task_name: t.name,
        task_type: taskType,
        date: today,
      }).select('id').single(),
    ]);

    if (taskRes.error || logRes.error || !taskRes.data?.length) {
      // Put back whichever write landed, like the app does.
      if (!taskRes.error && taskRes.data?.length) {
        await supabase.from('tasks').update({
          last_done: t.last_done ?? null,
          next_due_override: t.next_due_override ?? null,
          pre_completion_last_done: t.pre_completion_last_done ?? null,
          pre_completion_next_due_override: t.pre_completion_next_due_override ?? null,
          pre_completion_recurrence: t.pre_completion_recurrence ?? null,
        }).eq('id', t.id);
      }
      if (!logRes.error && logRes.data?.id) await supabase.from('care_log').delete().eq('id', logRes.data.id);
      throw new Error(`could not save (${(taskRes.error ?? logRes.error)?.message ?? 'task not updated'})`);
    }

    const next = computeNextDue({ ...t, last_done: today, next_due_override: null });
    let schedule_note: string | null = null;
    if (preDueDate) {
      const displacement = daysBetween(preDueDate, today);
      const every = t.recurrence?.every;
      const exactMultiple = recType === 'interval' && every > 0 && displacement % every === 0;
      if (Math.abs(displacement) >= 1 && !exactMultiple) {
        schedule_note = `It was due ${preDueDate} (${displacement > 0 ? `${displacement} days late` : `${-displacement} days early`}). ` +
          'In the app you would be offered to shift the schedule; that is not available here, so the schedule is unchanged.';
      }
    }
    return { taskType, next, schedule_note };
  }

  server.registerTool('mark_task_done', {
    title: 'Mark tasks done',
    description:
      'Marks one or more care tasks done today as the signed-in person, exactly like the ✓ in the app: updates each task, ' +
      'adds a care log entry and notifies the rest of the household (one notification per kind of care, e.g. ' +
      '"Matu watered Mandarino and Limeqwat"). Pass every task the user says they did in one call. Use only when the user ' +
      'says they did it. All names are checked first: if one is unclear, nothing is marked. A task already done today is ' +
      'left as it is and reported (use undo_task_done to reverse a mistake).',
    inputSchema: z.object({
      household: householdArg,
      items: itemsArg.describe('The tasks that were done, e.g. [{"plant":"Mandarino"},{"plant":"Limeqwat","task":"water"}].'),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  }, tool(async ({ household, items }: { household?: string; items: Item[] }) => {
    const hh = await d.resolveHousehold(household);
    const { plants, tasks } = await d.loadHousehold(hh.id);
    const picked = d.resolveItems(plants, tasks, items, hh.name);
    const today = todayStr();

    const results: Db[] = [];
    const doneByType: Record<string, string[]> = {};
    for (const { p, t } of picked) {
      const label = `${t.name} on ${p.name}`;
      if (t.last_done === today) { results.push({ task: label, result: 'already done today — unchanged' }); continue; }
      try {
        const r = await completeTask(hh, p, t, today);
        (doneByType[r.taskType] ??= []).push(p.name);
        results.push({ task: label, result: 'done', next_due: r.next, ...(r.schedule_note ? { schedule_note: r.schedule_note } : {}) });
      } catch (e) {
        results.push({ task: label, result: `NOT done: ${(e as Error).message}` });
      }
    }

    const notifications: string[] = [];
    for (const [taskType, plantNames] of Object.entries(doneByType)) {
      const sameTask = picked.find(({ t }) => (t.type ?? 'custom') === taskType)!.t.name;
      notifications.push(await d.notifyHousehold({
        household_id: hh.id, event_type: 'task_done', plant_name: joinNames(plantNames), task_name: sameTask, task_type: taskType,
      }));
    }
    return { by: hh.myName, date: today, results, notification: notifications.length ? [...new Set(notifications)].join('; ') : 'none (nothing marked)' };
  }));

  server.registerTool('undo_task_done', {
    title: 'Undo marking tasks done',
    description:
      'Reverses one or more tasks marked done today, like the Undo in the app: restores the previous schedule and removes ' +
      "today's care log entry. Only works on the day they were marked done.",
    inputSchema: z.object({
      household: householdArg,
      items: itemsArg.describe('The tasks to undo.'),
    }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
  }, tool(async ({ household, items }: { household?: string; items: Item[] }) => {
    const hh = await d.resolveHousehold(household);
    const { plants, tasks } = await d.loadHousehold(hh.id);
    const picked = d.resolveItems(plants, tasks, items, hh.name);
    const today = todayStr();

    const results: Db[] = [];
    for (const { p, t } of picked) {
      const label = `${t.name} on ${p.name}`;
      if (t.last_done !== today) { results.push({ task: label, result: 'not marked done today — nothing to undo' }); continue; }
      try {
        const rows: Db[] = await q(supabase.from('care_log').select('id')
          .eq('task_id', t.id).eq('date', today).neq('task_type', 'skipped')
          .order('created_at', { ascending: false }).limit(1));
        // Same restore as undoMarkTaskDone() in src/app.js.
        const restore: Record<string, unknown> = {
          last_done: t.pre_completion_last_done ?? null,
          next_due_override: t.pre_completion_next_due_override ?? null,
          pre_completion_last_done: null,
          pre_completion_next_due_override: null,
          pre_completion_recurrence: null,
        };
        if (t.pre_completion_recurrence) restore.recurrence = t.pre_completion_recurrence;
        await q(supabase.from('tasks').update(restore).eq('id', t.id).select('id'));
        if (rows[0]) await q(supabase.from('care_log').delete().eq('id', rows[0].id).select('id'));
        results.push({ task: label, result: 'undone', next_due: computeNextDue({ ...t, ...restore }) });
      } catch (e) {
        results.push({ task: label, result: `NOT undone: ${(e as Error).message}` });
      }
    }
    return { results };
  }));

  server.registerTool('skip_task', {
    title: 'Skip tasks',
    description:
      'Skips the current occurrence of one or more repeating tasks, like Skip in the app (e.g. "it rained, skip watering"): ' +
      'logs a "skipped" entry in the care log and moves each task to its next date on its usual rhythm. ' +
      'No notification is sent. One-off tasks cannot be skipped. To move a task to a specific day instead, use postpone_task. ' +
      'To reverse a skip, use postpone_task with the `was_due` date it reports (the "skipped" log entry stays).',
    inputSchema: z.object({
      household: householdArg,
      items: itemsArg.describe('The tasks to skip.'),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  }, tool(async ({ household, items }: { household?: string; items: Item[] }) => {
    const hh = await d.resolveHousehold(household);
    const { plants, tasks } = await d.loadHousehold(hh.id);
    const picked = d.resolveItems(plants, tasks, items, hh.name);
    const today = todayStr();

    const results: Db[] = [];
    for (const { p, t } of picked) {
      const label = `${t.name} on ${p.name}`;
      const newDue = dueAfterSkip(t, today);
      if (!newDue) { results.push({ task: label, result: 'NOT skipped: one-off tasks (and tasks with no schedule) cannot be skipped' }); continue; }
      try {
        // Same writes as skipTask() in src/app.js: the new date, then the log entry.
        await q(supabase.from('tasks').update({ next_due_override: newDue }).eq('id', t.id).select('id'));
        await q(supabase.from('care_log').insert({
          plant_id: p.id, task_id: t.id, household_member_id: hh.myMemberId,
          task_name: t.name, task_type: 'skipped', date: today,
        }).select('id').single());
        results.push({ task: label, result: 'skipped', was_due: computeNextDue(t), next_due: newDue });
      } catch (e) {
        results.push({ task: label, result: `NOT skipped: ${(e as Error).message}` });
      }
    }
    return { by: hh.myName, results };
  }));

  server.registerTool('postpone_task', {
    title: 'Move tasks to another day',
    description:
      'Sets the next due date of one or more tasks, like changing the due date in Edit Task in the app ' +
      '(e.g. "I\'ll water the Mandarino tomorrow"). Give either `date` (YYYY-MM-DD) or `days_from_today`. ' +
      'The task\'s rhythm continues from when it is next marked done. Weekly tasks move to the first of their weekdays ' +
      'on or after the date. Yearly tasks keep their date: change it in the app. Nothing is logged and no notification is sent. ' +
      'Can also bring a task forward.',
    inputSchema: z.object({
      household: householdArg,
      items: itemsArg.describe('The tasks to move.'),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('New due date, YYYY-MM-DD.'),
      days_from_today: z.number().int().min(0).max(365).optional().describe('New due date as days from today (1 = tomorrow).'),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }, tool(async ({ household, items, date, days_from_today }: { household?: string; items: Item[]; date?: string; days_from_today?: number }) => {
    if ((date == null) === (days_from_today == null)) throw new Error('Give either date or days_from_today (one of them).');
    const today = todayStr();
    const target = date ?? addDays(today, days_from_today!);
    if (target < today) throw new Error(`${target} is in the past (today is ${today}). Choose today or a later date.`);
    const hh = await d.resolveHousehold(household);
    const { plants, tasks } = await d.loadHousehold(hh.id);
    const picked = d.resolveItems(plants, tasks, items, hh.name);

    const results: Db[] = [];
    for (const { p, t } of picked) {
      const label = `${t.name} on ${p.name}`;
      if ((t.recurrence?.type ?? 'interval') === 'yearly') { results.push({ task: label, result: 'NOT moved: yearly tasks keep their date; change it in the app' }); continue; }
      try {
        const was = computeNextDue(t);
        await q(supabase.from('tasks').update({ next_due_override: target }).eq('id', t.id).select('id'));
        results.push({ task: label, result: 'moved', was_due: was, next_due: computeNextDue({ ...t, next_due_override: target }) });
      } catch (e) {
        results.push({ task: label, result: `NOT moved: ${(e as Error).message}` });
      }
    }
    return { today, results };
  }));

  server.registerTool('reassign_tasks', {
    title: 'Hand tasks to someone else',
    description:
      'Changes who is responsible for tasks, like choosing the owner in Edit Task in the app (e.g. "I\'m away until Sunday, ' +
      'give my tasks to Vale"). Choose the tasks with `items`, or all tasks of one person with `from_owner`. The new owner ' +
      'gets one notification (not when giving tasks to yourself). The change stays until changed back: the result lists ' +
      'each task and its previous owner, so to hand them back later pass those same tasks as `items`, not from_owner ' +
      '(which would also move the other person\'s own tasks).',
    inputSchema: z.object({
      household: householdArg,
      to: z.string().describe('Who takes the tasks: a member\'s display name, or "me".'),
      items: itemsArg.optional().describe('The tasks to hand over.'),
      from_owner: z.string().optional().describe('Hand over every task this person owns (display name, or "me").'),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }, tool(async ({ household, to, items, from_owner }: { household?: string; to: string; items?: Item[]; from_owner?: string }) => {
    if ((items == null) === (from_owner == null)) throw new Error('Give either items or from_owner (one of them).');
    const hh = await d.resolveHousehold(household);
    const { plants, tasks, memberName, plantById } = await d.loadHousehold(hh.id);
    const toId = d.findMember(memberName, to, hh.myMemberId);
    let picked: { p: Db; t: Db }[];
    if (items) picked = d.resolveItems(plants, tasks, items, hh.name);
    else {
      const fromId = d.findMember(memberName, from_owner!, hh.myMemberId);
      picked = tasks.filter((t) => t.owner_id === fromId).map((t) => ({ p: plantById[t.plant_id], t }));
      if (!picked.length) return { to: memberName[toId], results: [], note: `${memberName[fromId]} has no tasks.` };
    }

    const results: Db[] = [];
    const moved: { p: Db; t: Db }[] = [];
    for (const { p, t } of picked) {
      const label = `${t.name} on ${p.name}`;
      const previous = memberName[t.owner_id] ?? null;
      if (t.owner_id === toId) { results.push({ task: label, result: `already ${memberName[toId]}'s — unchanged` }); continue; }
      try {
        await q(supabase.from('tasks').update({ owner_id: toId }).eq('id', t.id).select('id'));
        moved.push({ p, t });
        results.push({ task: label, result: 'reassigned', previous_owner: previous, now: memberName[toId] });
      } catch (e) {
        results.push({ task: label, result: `NOT reassigned: ${(e as Error).message}` });
      }
    }

    // The app sends the new owner one push per task; here one push covers them all.
    let notification = 'none';
    if (moved.length && toId !== hh.myMemberId) {
      const names = [...new Set(moved.map(({ t }) => t.name))];
      notification = await d.notifyHousehold({
        household_id: hh.id, event_type: 'task_reassigned', recipient_member_id: toId,
        task_name: names.length === 1 ? names[0] : `${moved.length} tasks`,
        plant_name: joinNames([...new Set(moved.map(({ p }) => p.name))]),
      });
      if (notification === 'household notified') notification = `${memberName[toId]} notified`;
    }
    return { by: hh.myName, to: memberName[toId], results, notification };
  }));

  server.registerTool('add_note', {
    title: 'Add a note',
    description:
      'Adds a text note to a plant as the signed-in person (no photo) and notifies the rest of the household, ' +
      "like Add Note in the app. Use the user's own words.",
    inputSchema: z.object({
      household: householdArg,
      plant: z.string().describe('Plant name (or part of it).'),
      note: z.string().min(1).max(2000).describe('The note text.'),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  }, tool(async ({ household, plant, note }: { household?: string; plant: string; note: string }) => {
    const hh = await d.resolveHousehold(household);
    const { plants } = await d.loadHousehold(hh.id);
    const p = d.findPlant(plants, plant, hh.name);
    const inserted: Db = await q(supabase.from('notes').insert({
      plant_id: p.id,
      household_member_id: hh.myMemberId,
      note: note.trim(),
      task_id: null,
      is_default_photo: false,
    }).select('id, created_at').single());
    const notification = await d.notifyHousehold({ household_id: hh.id, event_type: 'note_added', plant_name: p.name });
    return { added_to: p.name, by: hh.myName, note: note.trim(), note_id: inserted.id, notification };
  }));

  return server;
}

// ------------------------------------------------------------------ serve ---

export default {
  fetch: pipeline(
    [withOAuthProtectedResource(), withSupabase({ auth: 'user' })],
    async (req: Request, ctx: Db) => {
      const userId = ctx.userClaims?.id;
      const handler = createMcpHandler(
        () => buildServer(ctx.supabase, userId),
        { onerror: (error: unknown) => console.error('mcp: request failed', error) },
      );
      return handler.fetch(req);
    },
  ),
};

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
import { addDays, computeNextDue, daysBetween, enumerateOccurrences, todayStr } from '../get-calendar-feed/logic.ts';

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

  return { myHouseholds, resolveHousehold, loadHousehold, findPlant, findTask, notifyHousehold };
}

// ---------------------------------------------------------------- tools ---

const householdArg = z.string().optional()
  .describe('Household name (or part of it) or id. Optional if the account is in only one household.');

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

  server.registerTool('mark_task_done', {
    title: 'Mark a task done',
    description:
      'Marks a care task done today as the signed-in person, exactly like the ✓ in the app: updates the task, ' +
      'adds a care log entry and notifies the rest of the household. Use only when the user says they did it. ' +
      'Refuses if the task was already marked done today (use undo_task_done to reverse a mistake).',
    inputSchema: z.object({
      household: householdArg,
      plant: z.string().describe('Plant name (or part of it).'),
      task: z.string().optional().describe('Task name or type, e.g. "water" or "Fertilize". Optional if the plant has one task.'),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  }, tool(async ({ household, plant, task }: { household?: string; plant: string; task?: string }) => {
    const hh = await d.resolveHousehold(household);
    const { plants, tasks } = await d.loadHousehold(hh.id);
    const p = d.findPlant(plants, plant, hh.name);
    const t = d.findTask(tasks, p, task);
    const today = todayStr();
    if (t.last_done === today) throw new Error(`${t.name} on ${p.name} is already marked done today. Nothing changed.`);

    // Same capture as saveTaskCompletion() in src/app.js.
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
      throw new Error(`Could not save: ${(taskRes.error ?? logRes.error)?.message ?? 'task not updated'}. Nothing changed.`);
    }

    const notification = await d.notifyHousehold({
      household_id: hh.id, event_type: 'task_done', plant_name: p.name, task_name: t.name, task_type: taskType,
    });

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
    return { done: `${t.name} on ${p.name}`, by: hh.myName, date: today, next_due: next, notification, schedule_note };
  }));

  server.registerTool('undo_task_done', {
    title: 'Undo marking a task done',
    description:
      'Reverses a task marked done today, like the Undo in the app: restores the previous schedule and removes ' +
      "today's care log entry. Only works on the day it was marked done.",
    inputSchema: z.object({
      household: householdArg,
      plant: z.string().describe('Plant name (or part of it).'),
      task: z.string().optional().describe('Task name or type. Optional if the plant has one task.'),
    }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
  }, tool(async ({ household, plant, task }: { household?: string; plant: string; task?: string }) => {
    const hh = await d.resolveHousehold(household);
    const { plants, tasks } = await d.loadHousehold(hh.id);
    const p = d.findPlant(plants, plant, hh.name);
    const t = d.findTask(tasks, p, task);
    const today = todayStr();
    if (t.last_done !== today) throw new Error(`${t.name} on ${p.name} was not marked done today, so there is nothing to undo.`);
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

    return {
      undone: `${t.name} on ${p.name}`,
      last_done_now: restore.last_done,
      next_due: computeNextDue({ ...t, ...restore }),
      care_log_entry_removed: !!rows[0],
    };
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

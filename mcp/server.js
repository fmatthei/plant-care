// Plant Care MCP server — local prototype.
//
// Reads (plants, due tasks, history, notes) and three writes that mirror the
// app exactly: mark_task_done, undo_task_done, add_note. Writes are made as the
// signed-in member and notify the rest of the household like the app does.
//
// Claude (Desktop or Code) starts this over stdio. It signs in to Supabase as
// one Plant Care user (email + password from mcp/.env, which git ignores), so
// every query goes through the database's access rules exactly as in the app:
// it can only see that user's households.
//
// Due dates come from src/dates.js — the same computeNextDue() the app uses —
// so "what's due" here always matches the Caring tab.
//
// stdout is the MCP channel: log with console.error only.

import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { computeNextDue, todayStr, addDays, daysBetween } from '../src/dates.js';

// ------------------------------------------------------------------ config ---

const here = dirname(fileURLToPath(import.meta.url));

function readEnvFile(path) {
  if (!existsSync(path)) return {};
  return Object.fromEntries(
    readFileSync(path, 'utf8')
      .split(/\r?\n/)
      .filter((l) => /^\s*[A-Z_][A-Z0-9_]*\s*=/.test(l))
      .map((l) => {
        const i = l.indexOf('=');
        return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')];
      }),
  );
}

// Supabase URL + public key from the app's .env; the sign-in from mcp/.env.
// Real environment variables win over both.
const env = { ...readEnvFile(join(here, '..', '.env')), ...readEnvFile(join(here, '.env')), ...process.env };
const SUPABASE_URL = env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = env.VITE_SUPABASE_ANON_KEY;
const EMAIL = env.PLANTCARE_EMAIL;
const PASSWORD = env.PLANTCARE_PASSWORD;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.error('plant-care-mcp: VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY missing (expected in the repo .env).');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: true },
});

// --------------------------------------------------------------- sign-in ---

let userId = null;

async function ensureSignedIn() {
  if (userId) return userId;
  if (!EMAIL || !PASSWORD) {
    throw new Error('Not configured: set PLANTCARE_EMAIL and PLANTCARE_PASSWORD in mcp/.env.');
  }
  const { data, error } = await supabase.auth.signInWithPassword({ email: EMAIL, password: PASSWORD });
  if (error) {
    // "fetch failed" here has meant the antivirus (AVG) re-signing HTTPS: Node
    // only trusts its certificate when started with --use-system-ca.
    const hint = /fetch failed/i.test(error.message)
      ? ' (could not reach Supabase; if an antivirus scans HTTPS, start node with --use-system-ca)'
      : '';
    throw new Error(`Plant Care sign-in failed: ${error.message}${hint}`);
  }
  userId = data.user.id;
  return userId;
}

// ------------------------------------------------------------ data access ---

async function q(promise) {
  const { data, error } = await promise;
  if (error) throw new Error(error.message);
  return data;
}

async function myHouseholds() {
  const uid = await ensureSignedIn();
  const rows = await q(
    supabase
      .from('household_members')
      .select('id, display_name, household_id, deleted_at, households(id, name)')
      .eq('user_id', uid),
  );
  return rows
    .filter((r) => !r.deleted_at && r.households)
    .map((r) => ({ id: r.households.id, name: r.households.name, myMemberId: r.id, myName: r.display_name }));
}

// Accepts a household id or (part of) its name. With no argument, uses the
// only household if the user has just one.
async function resolveHousehold(arg) {
  const list = await myHouseholds();
  if (!list.length) throw new Error('This account is not a member of any household.');
  if (!arg) {
    if (list.length === 1) return list[0];
    throw new Error(`Which household? This account is in: ${list.map((h) => h.name).join(', ')}.`);
  }
  const needle = String(arg).trim().toLowerCase();
  const hit =
    list.find((h) => h.id === arg) ??
    list.find((h) => h.name.toLowerCase() === needle) ??
    list.find((h) => h.name.toLowerCase().includes(needle));
  if (!hit) throw new Error(`No household matching "${arg}". This account is in: ${list.map((h) => h.name).join(', ')}.`);
  return hit;
}

async function loadHousehold(hh) {
  const [plants, members] = await Promise.all([
    q(supabase.from('plants').select('id, name, emoji, date_acquired, sort_order')
      .eq('household_id', hh.id).is('deleted_at', null).order('sort_order')),
    q(supabase.from('household_members').select('id, display_name')
      .eq('household_id', hh.id).is('deleted_at', null)),
  ]);
  const plantIds = plants.map((p) => p.id);
  const tasks = plantIds.length
    ? await q(supabase.from('tasks')
        .select('id, plant_id, name, icon, type, recurrence, owner_id, last_done, next_due_override, paused, sort_order, pre_completion_last_done, pre_completion_next_due_override, pre_completion_recurrence')
        .in('plant_id', plantIds).is('deleted_at', null).order('sort_order'))
    : [];
  const memberName = Object.fromEntries(members.map((m) => [m.id, m.display_name]));
  const plantById = Object.fromEntries(plants.map((p) => [p.id, p]));
  return { plants, members, tasks, memberName, plantById };
}

// Same mapping as loadFromSupabase() in src/app.js, so computeNextDue() sees
// exactly what the app sees.
function toAppTask(t) {
  return {
    recurrenceType:  t.recurrence?.type,
    frequencyDays:   t.recurrence?.every,
    weekdays:        t.recurrence?.days ?? [],
    recurrenceMonth: t.recurrence?.month ?? null,
    recurrenceDay:   t.recurrence?.day ?? null,
    lastDone:        t.last_done ?? null,
    nextDueOverride: t.next_due_override ?? null,
  };
}

function describeRecurrence(r) {
  if (!r) return 'every 7 days';
  switch (r.type) {
    case 'one-off':  return 'one-off';
    case 'weekdays': {
      const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      return `weekly on ${(r.days ?? []).map((d) => names[d]).join(', ') || '(no days)'}`;
    }
    case 'yearly':   return `yearly on ${r.month}/${r.day}`;
    default:         return `every ${r.every ?? 7} days`;
  }
}

function dueLabel(nextDue, today) {
  const d = daysBetween(today, nextDue);
  if (d < 0) return `overdue by ${-d} day${d === -1 ? '' : 's'}`;
  if (d === 0) return 'due today';
  if (d === 1) return 'due tomorrow';
  return `due in ${d} days`;
}

const json = (value) => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] });

// ---------------------------------------------------------- write helpers ---

// Finds one plant by name (or part of it). Errors list the options so Claude
// can ask the user instead of guessing.
function findPlant(plants, query, hhName) {
  const needle = query.trim().toLowerCase();
  const exact = plants.filter((p) => p.name.toLowerCase() === needle);
  const hits = exact.length ? exact : plants.filter((p) => p.name.toLowerCase().includes(needle));
  if (hits.length === 1) return hits[0];
  if (!hits.length) throw new Error(`No plant matching "${query}" in ${hhName}. Plants: ${plants.map((p) => p.name).join(', ')}.`);
  throw new Error(`"${query}" matches several plants: ${hits.map((p) => p.name).join(', ')}. Which one?`);
}

// Finds one task on a plant by name or type (e.g. "water"). With no task given,
// the plant's only (unpaused) task.
function findTask(tasks, plant, query) {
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
    (needle.startsWith((t.type ?? '~').toLowerCase())));
  if (hits.length === 1) return hits[0];
  if (!hits.length) throw new Error(`No task matching "${query}" on ${plant.name}. Tasks: ${own.map((t) => t.name).join(', ')}.`);
  throw new Error(`"${query}" matches several tasks on ${plant.name}: ${hits.map((t) => t.name).join(', ')}. Which one?`);
}

// The tasks.recurrence JSONB, normalised the way the app's taskRecurrenceJson() does.
function recurrenceSnapshot(r) {
  const type = r?.type ?? 'interval';
  if (type === 'one-off') return null; // the app keeps no snapshot for one-offs
  if (type === 'yearly') return { type, month: r.month, day: r.day };
  return { type, every: r?.every, unit: r?.unit ?? 'days', days: r?.days ?? [] };
}

// Same push the app sends (supabase.functions.invoke carries the user's token;
// the function works out the actor from it). Never fails the write.
async function notifyHousehold(body) {
  const { error } = await supabase.functions.invoke('notify-care-log', { body });
  return error ? `notification not sent (${error.message})` : 'household notified';
}

// ------------------------------------------------------------------ tools ---

const server = new McpServer({ name: 'plant-care', version: '0.1.0' });

const householdArg = z.string().optional()
  .describe('Household name (or part of it) or id. Optional if the account is in only one household.');

server.registerTool('list_households', {
  title: 'List households',
  description: 'Lists the Plant Care households the signed-in user belongs to, and their name in each.',
  inputSchema: {},
  annotations: { readOnlyHint: true },
}, async () => json((await myHouseholds()).map(({ id, name, myName }) => ({ id, name, your_name: myName }))));

server.registerTool('list_plants', {
  title: 'List plants',
  description: 'Lists the plants in a household with their care tasks, who owns each task, and when each is next due.',
  inputSchema: { household: householdArg },
  annotations: { readOnlyHint: true },
}, async ({ household }) => {
  const hh = await resolveHousehold(household);
  const { plants, tasks, memberName } = await loadHousehold(hh);
  const today = todayStr();
  return json({
    household: hh.name,
    today,
    plants: plants.map((p) => ({
      id: p.id,
      name: p.name,
      emoji: p.emoji,
      date_acquired: p.date_acquired,
      tasks: tasks.filter((t) => t.plant_id === p.id).map((t) => {
        const next = computeNextDue(toAppTask(t));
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
  });
});

server.registerTool('get_due_tasks', {
  title: 'Get due tasks',
  description: 'Care tasks that are overdue or due within the next N days (default 7), soonest first. Paused tasks are left out.',
  inputSchema: {
    household: householdArg,
    days_ahead: z.number().int().min(0).max(60).optional().describe('How many days ahead to include (default 7; 0 = today and overdue only).'),
    owner: z.string().optional().describe('Only tasks owned by this person (display name, case-insensitive).'),
  },
  annotations: { readOnlyHint: true },
}, async ({ household, days_ahead = 7, owner }) => {
  const hh = await resolveHousehold(household);
  const { tasks, memberName, plantById } = await loadHousehold(hh);
  const today = todayStr();
  const until = addDays(today, days_ahead);
  const due = tasks
    .filter((t) => !t.paused)
    .map((t) => ({ t, next: computeNextDue(toAppTask(t)) }))
    .filter(({ next }) => next && next <= until)
    .filter(({ t }) => !owner || (memberName[t.owner_id] ?? '').toLowerCase() === owner.toLowerCase())
    .sort((a, b) => a.next.localeCompare(b.next))
    .map(({ t, next }) => ({
      plant: plantById[t.plant_id]?.name,
      task: t.name,
      owner: memberName[t.owner_id] ?? null,
      next_due: next,
      status: dueLabel(next, today),
      last_done: t.last_done,
      task_id: t.id,
    }));
  return json({ household: hh.name, today, window_until: until, tasks: due });
});

server.registerTool('get_care_history', {
  title: 'Get care history',
  description: 'What care was done (or skipped) recently, newest first, and by whom. Optionally for one plant.',
  inputSchema: {
    household: householdArg,
    plant: z.string().optional().describe('Plant name (or part of it) to filter by.'),
    days: z.number().int().min(1).max(365).optional().describe('How far back to look (default 30).'),
  },
  annotations: { readOnlyHint: true },
}, async ({ household, plant, days = 30 }) => {
  const hh = await resolveHousehold(household);
  const { plants, memberName, plantById } = await loadHousehold(hh);
  const wanted = plant
    ? plants.filter((p) => p.name.toLowerCase().includes(plant.toLowerCase()))
    : plants;
  if (plant && !wanted.length) throw new Error(`No plant matching "${plant}" in ${hh.name}.`);
  if (!wanted.length) return json({ household: hh.name, entries: [] });
  const since = addDays(todayStr(), -days);
  const rows = await q(supabase.from('care_log')
    .select('date, task_name, task_type, plant_id, household_member_id, created_at')
    .in('plant_id', wanted.map((p) => p.id))
    .gte('date', since)
    .order('date', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(200));
  return json({
    household: hh.name,
    since,
    entries: rows.map((r) => ({
      date: r.date,
      plant: plantById[r.plant_id]?.name,
      task: r.task_name,
      skipped: r.task_type === 'skipped',
      by: memberName[r.household_member_id] ?? null,
    })),
  });
});

server.registerTool('list_notes', {
  title: 'List notes',
  description: 'Recent notes people wrote about plants, newest first. Optionally for one plant.',
  inputSchema: {
    household: householdArg,
    plant: z.string().optional().describe('Plant name (or part of it) to filter by.'),
    limit: z.number().int().min(1).max(100).optional().describe('Maximum notes to return (default 20).'),
  },
  annotations: { readOnlyHint: true },
}, async ({ household, plant, limit = 20 }) => {
  const hh = await resolveHousehold(household);
  const { plants, memberName, plantById } = await loadHousehold(hh);
  const wanted = plant
    ? plants.filter((p) => p.name.toLowerCase().includes(plant.toLowerCase()))
    : plants;
  if (plant && !wanted.length) throw new Error(`No plant matching "${plant}" in ${hh.name}.`);
  if (!wanted.length) return json({ household: hh.name, notes: [] });
  const rows = await q(supabase.from('notes')
    .select('note, plant_id, household_member_id, photo_url, created_at')
    .in('plant_id', wanted.map((p) => p.id))
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(limit));
  return json({
    household: hh.name,
    notes: rows.map((r) => ({
      when: r.created_at,
      plant: plantById[r.plant_id]?.name,
      by: memberName[r.household_member_id] ?? null,
      note: r.note,
      has_photo: !!r.photo_url,
    })),
  });
});

// ------------------------------------------------------------ write tools ---

server.registerTool('mark_task_done', {
  title: 'Mark a task done',
  description:
    'Marks a care task done today as the signed-in person, exactly like the ✓ in the app: updates the task, ' +
    'adds a care log entry and notifies the rest of the household. Use only when the user says they did it. ' +
    'Refuses if the task was already marked done today (use undo_task_done to reverse a mistake).',
  inputSchema: {
    household: householdArg,
    plant: z.string().describe('Plant name (or part of it).'),
    task: z.string().optional().describe('Task name or type, e.g. "water" or "Fertilize". Optional if the plant has one task.'),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
}, async ({ household, plant, task }) => {
  const hh = await resolveHousehold(household);
  const { plants, tasks } = await loadHousehold(hh);
  const p = findPlant(plants, plant, hh.name);
  const t = findTask(tasks, p, task);
  const today = todayStr();
  if (t.last_done === today) {
    throw new Error(`${t.name} on ${p.name} is already marked done today. Nothing changed.`);
  }

  // Same capture as saveTaskCompletion() in src/app.js, so the app's Undo and
  // undo_task_done can restore the exact previous schedule.
  const appTask = toAppTask(t);
  const recType = appTask.recurrenceType ?? 'interval';
  const preDueDate = recType !== 'one-off' ? computeNextDue(appTask) : null;
  const taskName = t.name;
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
      task_name: taskName,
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

  const notification = await notifyHousehold({
    household_id: hh.id, event_type: 'task_done', plant_name: p.name, task_name: taskName, task_type: taskType,
  });

  const next = computeNextDue(toAppTask({ ...t, last_done: today, next_due_override: null }));
  let schedule_note = null;
  if (preDueDate) {
    const displacement = daysBetween(preDueDate, today);
    const every = appTask.frequencyDays;
    const exactMultiple = recType === 'interval' && every > 0 && displacement % every === 0;
    if (Math.abs(displacement) >= 1 && !exactMultiple) {
      schedule_note = `It was due ${preDueDate} (${displacement > 0 ? `${displacement} days late` : `${-displacement} days early`}). ` +
        'In the app you would be offered to shift the schedule; that is not available here, so the schedule is unchanged.';
    }
  }
  return json({
    done: `${taskName} on ${p.name}`,
    by: hh.myName,
    date: today,
    next_due: next,
    notification,
    schedule_note,
  });
});

server.registerTool('undo_task_done', {
  title: 'Undo marking a task done',
  description:
    'Reverses a task marked done today, like the Undo in the app: restores the previous schedule and removes ' +
    'today\'s care log entry. Only works on the day it was marked done.',
  inputSchema: {
    household: householdArg,
    plant: z.string().describe('Plant name (or part of it).'),
    task: z.string().optional().describe('Task name or type. Optional if the plant has one task.'),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
}, async ({ household, plant, task }) => {
  const hh = await resolveHousehold(household);
  const { plants, tasks } = await loadHousehold(hh);
  const p = findPlant(plants, plant, hh.name);
  const t = findTask(tasks, p, task);
  const today = todayStr();
  if (t.last_done !== today) {
    throw new Error(`${t.name} on ${p.name} was not marked done today, so there is nothing to undo.`);
  }
  // The newest completion (not a skip) of this task today — one row only.
  const rows = await q(supabase.from('care_log').select('id')
    .eq('task_id', t.id).eq('date', today).neq('task_type', 'skipped')
    .order('created_at', { ascending: false }).limit(1));

  // Same restore as undoMarkTaskDone() in src/app.js.
  const restore = {
    last_done: t.pre_completion_last_done ?? null,
    next_due_override: t.pre_completion_next_due_override ?? null,
    pre_completion_last_done: null,
    pre_completion_next_due_override: null,
    pre_completion_recurrence: null,
  };
  if (t.pre_completion_recurrence) restore.recurrence = t.pre_completion_recurrence;
  await q(supabase.from('tasks').update(restore).eq('id', t.id).select('id'));
  if (rows[0]) await q(supabase.from('care_log').delete().eq('id', rows[0].id).select('id'));

  return json({
    undone: `${t.name} on ${p.name}`,
    last_done_now: restore.last_done,
    next_due: computeNextDue(toAppTask({ ...t, ...restore })),
    care_log_entry_removed: !!rows[0],
  });
});

server.registerTool('add_note', {
  title: 'Add a note',
  description:
    'Adds a text note to a plant as the signed-in person (no photo) and notifies the rest of the household, ' +
    'like Add Note in the app. Use the user\'s own words.',
  inputSchema: {
    household: householdArg,
    plant: z.string().describe('Plant name (or part of it).'),
    note: z.string().min(1).max(2000).describe('The note text.'),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
}, async ({ household, plant, note }) => {
  const hh = await resolveHousehold(household);
  const { plants } = await loadHousehold(hh);
  const p = findPlant(plants, plant, hh.name);
  // Same row as addNote() in src/app.js for a text-only note.
  const inserted = await q(supabase.from('notes').insert({
    plant_id: p.id,
    household_member_id: hh.myMemberId,
    note: note.trim(),
    task_id: null,
    is_default_photo: false,
  }).select('id, created_at').single());
  const notification = await notifyHousehold({ household_id: hh.id, event_type: 'note_added', plant_name: p.name });
  return json({ added_to: p.name, by: hh.myName, note: note.trim(), note_id: inserted.id, notification });
});

// ------------------------------------------------------------------- start ---

await server.connect(new StdioServerTransport());
console.error('plant-care-mcp: ready');

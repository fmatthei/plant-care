// Plant Care MCP server — local, read-only prototype.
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
        .select('id, plant_id, name, icon, type, recurrence, owner_id, last_done, next_due_override, paused, sort_order')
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

// ------------------------------------------------------------------- start ---

await server.connect(new StdioServerTransport());
console.error('plant-care-mcp: ready (read-only)');

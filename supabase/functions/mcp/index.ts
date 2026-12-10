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
// Writes mirror the app: mark_task_done = saveTaskCompletion() (plus an
// optional earlier date, which the app doesn't have), undo_task_done =
// undoMarkTaskDone(), add_note = addNote() (text only), add_plant = Add Plant +
// Add Task, change_task_schedule = the schedule / pause fields of Edit Task.
// start_photo_upload + finish_photo_upload = Add Note with a photo (BL-018):
// Claude can't hand a chat photo to a tool, so it resizes the photo in its own
// code workspace and uploads it to a signed upload URL (the user allows this
// host under Claude's Allowed websites), then the second tool saves the note.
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

// The app's built-in task types (TASK_CONFIG in src/constants.js). Names are
// saved in English; the app translates them on screen.
const PRESETS: { type: string; name: string; icon: string; aliases: string[] }[] = [
  { type: 'water',     name: 'Watering',                 icon: '💧', aliases: ['water', 'watering', 'regar', 'riego'] },
  { type: 'refill',    name: 'Refill Self-Watering Pot', icon: '🫙', aliases: ['refill', 'refill pot', 'refill self-watering pot', 'rellenar'] },
  { type: 'fertilize', name: 'Fertilize',                icon: '🌱', aliases: ['fertilize', 'fertilise', 'feed', 'fertilizer', 'fertilizar', 'abonar'] },
  { type: 'check',     name: 'Check',                    icon: '🔍', aliases: ['check', 'revisar'] },
  { type: 'repot',     name: 'Repot',                    icon: '🪴', aliases: ['repot', 'trasplantar'] },
  { type: 'prune',     name: 'Prune',                    icon: '✂️', aliases: ['prune', 'trim', 'podar'] },
  { type: 'pest',      name: 'Check Pests',              icon: '🐛', aliases: ['pest', 'pests', 'check pests', 'revisar plagas'] },
  { type: 'rotate',    name: 'Rotate',                   icon: '🔄', aliases: ['rotate', 'turn', 'girar', 'rotar'] },
];
function findPreset(query: string) {
  const needle = query.trim().toLowerCase();
  return PRESETS.find((p) => p.type === needle || p.name.toLowerCase() === needle || p.aliases.includes(needle)) ?? null;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const WEEKDAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

// How often a task repeats: exactly one of the four.
const scheduleArg = z.object({
  every_days: z.number().int().min(1).max(365).optional().describe('Repeat every N days.'),
  weekdays: z.array(z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])).min(1).max(7).optional()
    .describe('Repeat every week on these days.'),
  yearly: z.object({ month: z.number().int().min(1).max(12), day: z.number().int().min(1).max(31) }).optional()
    .describe('Repeat every year on this month and day.'),
  once_on: z.string().regex(DATE_RE).optional().describe('Do it once, on this date (YYYY-MM-DD); no repeat.'),
});
type Schedule = z.infer<typeof scheduleArg>;

// The tasks.recurrence JSONB (and, for one-off, its date) for a schedule.
function toRecurrence(s: Schedule): { recurrence: Db; onceOn: string | null } {
  const given = [s.every_days != null, s.weekdays != null, s.yearly != null, s.once_on != null].filter(Boolean).length;
  if (given !== 1) throw new Error('Give exactly one of every_days, weekdays, yearly or once_on.');
  if (s.every_days != null) return { recurrence: { type: 'interval', every: s.every_days, unit: 'days', days: [] }, onceOn: null };
  if (s.weekdays) {
    const days = [...new Set(s.weekdays.map((w) => WEEKDAY_NAMES.indexOf(w)))].sort((a, b) => a - b);
    return { recurrence: { type: 'weekdays', every: 7, unit: 'days', days }, onceOn: null };
  }
  if (s.yearly) {
    const { month, day } = s.yearly;
    const maxDay = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
    if (day > maxDay) throw new Error(`Month ${month} has no day ${day}.`);
    return { recurrence: { type: 'yearly', month, day }, onceOn: null };
  }
  return { recurrence: { type: 'one-off' }, onceOn: s.once_on! };
}

// One comparable string per schedule, like scheduleKey() in src/app.js.
function scheduleKey(r: Db): string {
  const type = r?.type ?? 'interval';
  if (type === 'weekdays') return `weekdays:${[...(r.days ?? [])].sort((a: number, b: number) => a - b).join(',')}`;
  if (type === 'yearly') return `yearly:${r.month}-${r.day}`;
  if (type === 'one-off') return 'one-off';
  return `interval:${r?.every ?? 7}`;
}

// ------------------------------------------------------------- photos ---

// As in src/app.js: PLANT_PHOTOS_BUCKET, PHOTO_CAP_PER_PLANT, and the photo
// lives at <plant id>/<name>.jpg with its ~240 px copy at <name>.thumb.jpg.
const PHOTOS_BUCKET = 'plant-photos';
const PHOTO_CAP = 5;
// Uploads from Claude are named claude-<ms>-<random>.jpg, so leftovers of an
// unfinished upload can be told apart from the app's files and cleaned up.
const CLAUDE_PHOTO_RE = /^([0-9a-f-]{36})\/(claude-\d+-[a-z0-9]+)\.jpg$/;
const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
// Signed upload URLs last 2 hours; a leftover is removed once safely past that.
const LEFTOVER_AFTER_MS = 3 * 60 * 60 * 1000;

const thumbPath = (path: string) => path.replace(/\.jpg$/, '.thumb.jpg');

function storagePath(url: string | null): string | null {
  const m = url?.match(new RegExp(`/${PHOTOS_BUCKET}/(.+)$`));
  return m ? m[1] : null;
}

// What Claude runs in its code workspace: turn the photo upright (EXIF), make
// the 1200 px copy and the 240 px thumbnail the app makes (compressImage()),
// and upload both. Saving without EXIF also drops the phone's location data.
function uploadScript(photoUrl: string, thumbUrl: string): string {
  return [
    'SRC="/mnt/user-data/uploads/<the photo file>"',
    'python3 - "$SRC" <<\'PY\'',
    'import sys',
    'from PIL import Image, ImageOps',
    "im = ImageOps.exif_transpose(Image.open(sys.argv[1])).convert('RGB')",
    "for size, quality, out in ((1200, 80, '/tmp/plantcare_photo.jpg'), (240, 75, '/tmp/plantcare_thumb.jpg')):",
    '    copy = im.copy()',
    '    copy.thumbnail((size, size))',
    "    copy.save(out, 'JPEG', quality=quality)",
    'PY',
    `curl -sS --fail-with-body -X PUT -H 'Content-Type: image/jpeg' -H 'cache-control: max-age=31536000' --data-binary @/tmp/plantcare_photo.jpg '${photoUrl}'`,
    `curl -sS --fail-with-body -X PUT -H 'Content-Type: image/jpeg' -H 'cache-control: max-age=31536000' --data-binary @/tmp/plantcare_thumb.jpg '${thumbUrl}'`,
  ].join('\n');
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

  // Marks one task done on `date` (normally today), like saveTaskCompletion()
  // in src/app.js. Throws (with nothing left changed) if a write fails.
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
      'left as it is and reported (use undo_task_done to reverse a mistake). ' +
      'If the user did it on an earlier day ("I watered it yesterday"), pass `date`: the schedule continues from that day, ' +
      'and no notification is sent for an earlier day. If the task was done more recently than `date`, only the care log ' +
      'entry is added and the schedule is unchanged.',
    inputSchema: z.object({
      household: householdArg,
      items: itemsArg.describe('The tasks that were done, e.g. [{"plant":"Mandarino"},{"plant":"Limeqwat","task":"water"}].'),
      date: z.string().regex(DATE_RE).optional().describe('The day it was done, YYYY-MM-DD, if not today (up to 60 days back).'),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  }, tool(async ({ household, items, date }: { household?: string; items: Item[]; date?: string }) => {
    const today = todayStr();
    const day = date ?? today;
    if (day > today) throw new Error(`${day} is in the future (today is ${today}). Only care that was already done can be marked.`);
    if (day < addDays(today, -60)) throw new Error(`${day} is more than 60 days ago (today is ${today}).`);
    const hh = await d.resolveHousehold(household);
    const { plants, tasks } = await d.loadHousehold(hh.id);
    const picked = d.resolveItems(plants, tasks, items, hh.name);

    const results: Db[] = [];
    const doneByType: Record<string, string[]> = {};
    for (const { p, t } of picked) {
      const label = `${t.name} on ${p.name}`;
      if (t.last_done === day) { results.push({ task: label, result: `already done on ${day} — unchanged` }); continue; }
      try {
        if (t.last_done && t.last_done > day) {
          // Done again since then: record the earlier care, leave the schedule.
          await q(supabase.from('care_log').insert({
            plant_id: p.id, task_id: t.id, household_member_id: hh.myMemberId,
            task_name: t.name, task_type: t.type ?? 'custom', date: day,
          }).select('id').single());
          results.push({ task: label, result: `logged for ${day}; schedule unchanged (last done ${t.last_done})`, next_due: computeNextDue(t) });
          continue;
        }
        const r = await completeTask(hh, p, t, day);
        if (day === today) (doneByType[r.taskType] ??= []).push(p.name);
        results.push({ task: label, result: day === today ? 'done' : `done on ${day}`, next_due: r.next, ...(r.schedule_note ? { schedule_note: r.schedule_note } : {}) });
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
    return {
      by: hh.myName, date: day, results,
      notification: notifications.length ? [...new Set(notifications)].join('; ')
        : day === today ? 'none (nothing marked)' : 'none (earlier day)',
    };
  }));

  server.registerTool('undo_task_done', {
    title: 'Undo marking tasks done',
    description:
      'Reverses one or more tasks marked done, like the Undo in the app: restores the previous schedule and removes ' +
      "the care log entry. Works for today's completions, or for one marked on an earlier day with mark_task_done's " +
      '`date` (pass the same `date`). A schedule or due-date change made after marking done is kept.',
    inputSchema: z.object({
      household: householdArg,
      items: itemsArg.describe('The tasks to undo.'),
      date: z.string().regex(DATE_RE).optional().describe('The day it was marked done for, if not today (YYYY-MM-DD).'),
    }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
  }, tool(async ({ household, items, date }: { household?: string; items: Item[]; date?: string }) => {
    const hh = await d.resolveHousehold(household);
    const { plants, tasks } = await d.loadHousehold(hh.id);
    const picked = d.resolveItems(plants, tasks, items, hh.name);
    const day = date ?? todayStr();

    const results: Db[] = [];
    for (const { p, t } of picked) {
      const label = `${t.name} on ${p.name}`;
      try {
        const rows: Db[] = await q(supabase.from('care_log').select('id')
          .eq('task_id', t.id).eq('date', day).neq('task_type', 'skipped')
          .order('created_at', { ascending: false }).limit(1));
        if (t.last_done !== day) {
          // Only a log entry was added for that day (done again since): remove it.
          if (t.last_done && t.last_done > day && rows[0]) {
            await q(supabase.from('care_log').delete().eq('id', rows[0].id).select('id'));
            results.push({ task: label, result: `care log entry for ${day} removed; schedule unchanged`, next_due: computeNextDue(t) });
          } else {
            results.push({ task: label, result: `not marked done on ${day} — nothing to undo` });
          }
          continue;
        }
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
        // A due-date change after today's completion survives its undo (BL-002).
        const upd: Db = { next_due_override: target };
        if (t.last_done === today) upd.pre_completion_next_due_override = target;
        await q(supabase.from('tasks').update(upd).eq('id', t.id).select('id'));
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

  server.registerTool('add_plant', {
    title: 'Add a plant',
    description:
      'Adds a new plant to the household, optionally with its care tasks (a starter care plan), like Add Plant and Add Task ' +
      'in the app. When the user asks you to set a plant up, propose a sensible plan for that species and their conditions, ' +
      'confirm it with them, then call this once. Task names: use a built-in type where one fits (water, refill, fertilize, ' +
      'check, repot, prune, pest, rotate — the app shows these in the user\'s language); anything else becomes a custom task ' +
      'with the name you give. Each built-in type at most once per plant. Tasks belong to the signed-in person unless `owner` ' +
      'is given. A first due date is optional (otherwise a repeating task is due from today). No notification is sent.',
    inputSchema: z.object({
      household: householdArg,
      name: z.string().min(1).max(80).describe('The plant\'s name, e.g. "Monstera" or "Living-room fern".'),
      emoji: z.string().max(8).optional().describe('One emoji for the plant (default 🪴).'),
      date_acquired: z.string().regex(DATE_RE).optional().describe('When they got it, YYYY-MM-DD, if they said.'),
      tasks: z.array(z.object({
        task: z.string().min(1).max(60).describe('Built-in type (e.g. "water", "fertilize") or a custom task name.'),
        icon: z.string().max(8).optional().describe('Emoji for a custom task (default 🌿). Ignored for built-in types.'),
        schedule: scheduleArg,
        first_due: z.string().regex(DATE_RE).optional().describe('First due date, YYYY-MM-DD (not for yearly or once_on).'),
        owner: z.string().optional().describe('Who does it: a member\'s display name, or "me" (default).'),
      })).max(12).optional(),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  }, tool(async ({ household, name, emoji, date_acquired, tasks: newTasks = [] }: {
    household?: string; name: string; emoji?: string; date_acquired?: string;
    tasks?: { task: string; icon?: string; schedule: Schedule; first_due?: string; owner?: string }[];
  }) => {
    const hh = await d.resolveHousehold(household);
    const { plants, memberName } = await d.loadHousehold(hh.id);
    const plantName = name.trim();
    if (plants.some((p) => p.name.toLowerCase() === plantName.toLowerCase())) {
      throw new Error(`${hh.name} already has a plant called "${plantName}". Choose another name (e.g. "${plantName} 2").`);
    }
    const today = todayStr();

    // Check every task before writing anything.
    const usedTypes = new Set<string>();
    const rows = newTasks.map((nt, i) => {
      const preset = findPreset(nt.task);
      if (preset) {
        if (usedTypes.has(preset.type)) throw new Error(`"${preset.name}" is listed twice; each built-in task can be added once per plant.`);
        usedTypes.add(preset.type);
      }
      const { recurrence, onceOn } = toRecurrence(nt.schedule);
      if (nt.first_due && (recurrence.type === 'yearly' || recurrence.type === 'one-off')) {
        throw new Error(`"${nt.task}": first_due is not used with yearly or once_on schedules.`);
      }
      const firstDue = onceOn ?? nt.first_due ?? null;
      if (firstDue && firstDue < today) throw new Error(`"${nt.task}": ${firstDue} is in the past (today is ${today}).`);
      const ownerId = nt.owner ? d.findMember(memberName, nt.owner, hh.myMemberId) : hh.myMemberId;
      return {
        name: preset ? preset.name : nt.task.trim(),
        icon: preset ? preset.icon : (nt.icon || '🌿'),
        type: preset ? preset.type : 'custom',
        recurrence,
        owner_id: ownerId,
        paused: false,
        instructions: '',
        sort_order: i + 1,
        next_due_override: firstDue,
      };
    });

    const allPlants: Db[] = await q(supabase.from('plants').select('id').eq('household_id', hh.id).is('deleted_at', null));
    const plant: Db = await q(supabase.from('plants').insert({
      household_id: hh.id,
      name: plantName,
      emoji: emoji || '🪴',
      date_acquired: date_acquired ?? null,
      sort_order: allPlants.length + 1,
    }).select('id, name').single());

    let inserted: Db[] = [];
    if (rows.length) {
      const { data, error } = await supabase.from('tasks').insert(rows.map((r) => ({ ...r, plant_id: plant.id }))).select('id, name, recurrence, next_due_override, owner_id, last_done');
      if (error) {
        // Don't leave a half-made plant behind.
        await supabase.from('plants').update({ deleted_at: new Date().toISOString() }).eq('id', plant.id);
        throw new Error(`could not add the tasks, so the plant was not added either (${error.message})`);
      }
      inserted = data ?? [];
    }
    return {
      household: hh.name,
      added: plant.name,
      by: hh.myName,
      tasks: inserted.map((t) => ({
        task: t.name,
        schedule: describeRecurrence(t.recurrence),
        owner: memberName[t.owner_id] ?? hh.myName,
        next_due: computeNextDue(t),
      })),
    };
  }));

  server.registerTool('change_task_schedule', {
    title: 'Change how often tasks repeat, or pause them',
    description:
      'Changes how often one or more tasks repeat, and/or pauses or resumes them, like the schedule and Pause fields in ' +
      'Edit Task in the app (e.g. "water the fern every 5 days", "pause fertilizing until spring", "resume it"). ' +
      'A paused task is not due and not listed until resumed. The task\'s next due date stays as it is unless the new ' +
      'schedule is yearly (anchored to its month and day) or once_on (that date); to move the date use postpone_task. ' +
      'Nothing is logged and no notification is sent. If the task was marked done today, undoing that later keeps this change.',
    inputSchema: z.object({
      household: householdArg,
      items: itemsArg.describe('The tasks to change.'),
      schedule: scheduleArg.optional().describe('The new repeat. Leave out to only pause or resume.'),
      paused: z.boolean().optional().describe('true = pause, false = resume. Leave out to keep as is.'),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }, tool(async ({ household, items, schedule, paused }: { household?: string; items: Item[]; schedule?: Schedule; paused?: boolean }) => {
    if (!schedule && paused == null) throw new Error('Give a schedule, paused, or both.');
    const next = schedule ? toRecurrence(schedule) : null;
    const today = todayStr();
    if (next?.onceOn && next.onceOn < today) throw new Error(`${next.onceOn} is in the past (today is ${today}).`);
    const hh = await d.resolveHousehold(household);
    const { plants, tasks } = await d.loadHousehold(hh.id);
    const picked = d.resolveItems(plants, tasks, items, hh.name);

    const results: Db[] = [];
    for (const { p, t } of picked) {
      const label = `${t.name} on ${p.name}`;
      const upd: Db = {};
      if (paused != null && paused !== !!t.paused) upd.paused = paused;
      if (next && scheduleKey(next.recurrence) !== scheduleKey(t.recurrence)) {
        upd.recurrence = next.recurrence;
        // Like Edit Task: yearly drops any manual date; one-off takes its date.
        if (next.recurrence.type === 'yearly') upd.next_due_override = null;
        if (next.onceOn) upd.next_due_override = next.onceOn;
        // BL-002: undoing today's completion leaves this change alone.
        if (t.last_done === today) {
          upd.pre_completion_recurrence = null;
          if ('next_due_override' in upd) upd.pre_completion_next_due_override = upd.next_due_override;
        }
      }
      if (!Object.keys(upd).length) { results.push({ task: label, result: 'already like that — unchanged' }); continue; }
      try {
        await q(supabase.from('tasks').update(upd).eq('id', t.id).select('id'));
        const after = { ...t, ...upd };
        results.push({
          task: label,
          result: 'changed',
          schedule: describeRecurrence(after.recurrence),
          status: after.paused ? 'paused' : 'active',
          next_due: after.paused ? null : computeNextDue(after),
        });
      } catch (e) {
        results.push({ task: label, result: `NOT changed: ${(e as Error).message}` });
      }
    }
    return { results };
  }));

  server.registerTool('add_note', {
    title: 'Add a note',
    description:
      'Adds a text note to a plant as the signed-in person (no photo) and notifies the rest of the household, ' +
      "like Add Note in the app. Use the user's own words. To save a photo from the chat, use start_photo_upload instead.",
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

  // ----------------------------------------------------------- photo notes ---

  const bucket = () => supabase.storage.from(PHOTOS_BUCKET);

  // Photos counted toward the cap, like countPlantPhotos() in src/app.js.
  async function countPhotos(plantId: string): Promise<number> {
    const { count, error } = await supabase.from('notes').select('id', { count: 'exact', head: true })
      .eq('plant_id', plantId).not('photo_url', 'is', null).is('deleted_at', null);
    if (error) throw new Error(error.message);
    return count ?? 0;
  }

  async function oldestPhoto(plantId: string): Promise<Db | null> {
    const rows: Db[] = await q(supabase.from('plant_photos').select('id, note_id, storage_url, created_at')
      .eq('plant_id', plantId).order('created_at', { ascending: true }).limit(1));
    return rows[0] ?? null;
  }

  // deletePlantPhoto() in src/app.js: the file and its thumbnail, the
  // plant_photos row, and the note's photo_url (the note and its text stay).
  // Files outside the plant's own folder (shared test-assets/) are left alone.
  async function deletePhoto(row: Db, plantId: string) {
    const path = storagePath(row.storage_url);
    if (path?.startsWith(`${plantId}/`)) await bucket().remove([path, thumbPath(path)]);
    await q(supabase.from('plant_photos').delete().eq('id', row.id).select('id'));
    if (row.note_id) await q(supabase.from('notes').update({ photo_url: null }).eq('id', row.note_id).select('id'));
  }

  // Removes uploads from Claude that were never finished (no note points at
  // them) once their upload URL has long expired. Best effort.
  async function removeLeftovers(plantId: string) {
    try {
      const { data: files } = await bucket().list(plantId, { limit: 1000, search: 'claude-' });
      const cutoff = Date.now() - LEFTOVER_AFTER_MS;
      const stale = (files ?? [])
        .filter((f: Db) => /^claude-\d+-[a-z0-9]+\.jpg$/.test(f.name) && Number(f.name.split('-')[1]) < cutoff)
        .map((f: Db) => `${plantId}/${f.name}`);
      if (!stale.length) return;
      const urls = stale.map((p: string) => bucket().getPublicUrl(p).data.publicUrl);
      const [inNotes, inPhotos]: Db[][] = await Promise.all([
        q(supabase.from('notes').select('photo_url').in('photo_url', urls)),
        q(supabase.from('plant_photos').select('storage_url').in('storage_url', urls)),
      ]);
      const used = new Set([...inNotes.map((r) => r.photo_url), ...inPhotos.map((r) => r.storage_url)]);
      const unused = stale.filter((_p: string, i: number) => !used.has(urls[i]));
      if (unused.length) await bucket().remove(unused.flatMap((p: string) => [p, thumbPath(p)]));
    } catch (err) {
      console.error('mcp: leftover photo cleanup failed', err);
    }
  }

  function capMessage(plantName: string, oldest: Db | null) {
    return `${plantName} already has ${PHOTO_CAP} photos, the most a plant can have. Ask the user whether to replace the ` +
      `oldest one${oldest ? ` (added ${String(oldest.created_at).slice(0, 10)})` : ''}; only if they say yes, call again ` +
      'with replace_oldest: true. Replacing removes that photo; its note text stays.';
  }

  server.registerTool('start_photo_upload', {
    title: 'Start saving a photo to a plant',
    description:
      'Step 1 of 2 for saving a photo the user attached in this chat to a plant, as a photo note (like Add Note with a ' +
      'photo in the app). Returns two one-time upload URLs and a script. Then: (1) run the script with your code execution ' +
      'tool, putting the photo\'s path in /mnt/user-data/uploads into SRC; it turns the photo upright, makes the two sizes ' +
      'Plant Care uses and uploads them; (2) call finish_photo_upload with the upload_id and the user\'s note text, if any. ' +
      'One photo per call. If the plant already has 5 photos this fails and says so: ask the user whether to replace the ' +
      'oldest, and only on a yes call again with replace_oldest: true. If an upload is refused by your workspace\'s network ' +
      'proxy (HTTP 403, or curl exit code 56), tell the user the upload was blocked and that this site must be added under ' +
      'Settings → Capabilities → Allowed websites in Claude: ' + new URL(Deno.env.get('SUPABASE_URL') ?? 'https://invalid').host + '.',
    inputSchema: z.object({
      household: householdArg,
      plant: z.string().describe('Plant name (or part of it).'),
      replace_oldest: z.boolean().optional().describe('true only after the user agreed to replace the oldest photo.'),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  }, tool(async ({ household, plant, replace_oldest }: { household?: string; plant: string; replace_oldest?: boolean }) => {
    const hh = await d.resolveHousehold(household);
    const { plants } = await d.loadHousehold(hh.id);
    const p = d.findPlant(plants, plant, hh.name);
    await removeLeftovers(p.id);
    if (!replace_oldest && await countPhotos(p.id) >= PHOTO_CAP) throw new Error(capMessage(p.name, await oldestPhoto(p.id)));

    const path = `${p.id}/claude-${Date.now()}-${Math.random().toString(36).slice(2, 10)}.jpg`;
    const [photo, thumb] = await Promise.all([
      q(bucket().createSignedUploadUrl(path)),
      q(bucket().createSignedUploadUrl(thumbPath(path))),
    ]);
    return {
      plant: p.name,
      household: hh.name,
      upload_id: path,
      expires: 'in 2 hours',
      script: uploadScript(photo.signedUrl, thumb.signedUrl),
      next: 'Run the script (set SRC to the photo), then call finish_photo_upload with this upload_id.',
    };
  }));

  server.registerTool('finish_photo_upload', {
    title: 'Finish saving a photo to a plant',
    description:
      'Step 2 of 2 (after start_photo_upload and its script ran): saves the uploaded photo as a note on the plant as the ' +
      'signed-in person and notifies the rest of the household, like Add Note with a photo in the app. The note text is ' +
      'optional (use the user\'s own words; without text the app shows "No note added."). With replace_oldest: true (only ' +
      'after the user agreed) the plant\'s oldest photo is removed first if it is at the 5-photo limit. Calling it again ' +
      'for the same upload_id does not add a second note.',
    inputSchema: z.object({
      household: householdArg,
      upload_id: z.string().describe('The upload_id start_photo_upload returned.'),
      note: z.string().max(2000).optional().describe('The note text, if the user gave any.'),
      replace_oldest: z.boolean().optional().describe('true only if the user agreed to replace the oldest photo.'),
    }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
  }, tool(async ({ household, upload_id, note, replace_oldest }: { household?: string; upload_id: string; note?: string; replace_oldest?: boolean }) => {
    const m = upload_id.match(CLAUDE_PHOTO_RE);
    if (!m) throw new Error('That is not an upload_id from start_photo_upload.');
    const hh = await d.resolveHousehold(household);
    const { plantById } = await d.loadHousehold(hh.id);
    const p = plantById[m[1]];
    if (!p) throw new Error(`That upload is not for a plant in ${hh.name}.`);
    const photoUrl: string = bucket().getPublicUrl(upload_id).data.publicUrl;

    const done: Db[] = await q(supabase.from('plant_photos').select('note_id').eq('storage_url', photoUrl).limit(1));
    if (done.length) return { added_to: p.name, result: 'already saved — nothing changed', note_id: done[0].note_id };

    // The photo must be there and be a JPEG of a sensible size.
    const { data: blob, error: dlErr } = await bucket().download(upload_id);
    if (dlErr || !blob) throw new Error('The photo is not uploaded yet. Run the script from start_photo_upload first (and check its output for errors).');
    const head = new Uint8Array(await blob.slice(0, 3).arrayBuffer());
    if (blob.size > MAX_PHOTO_BYTES || head[0] !== 0xff || head[1] !== 0xd8 || head[2] !== 0xff) {
      await bucket().remove([upload_id, thumbPath(upload_id)]);
      throw new Error('The uploaded file is not a JPEG photo under 3 MB, so it was removed. Run the script as given (it makes the JPEG), then try again with a new start_photo_upload.');
    }
    const { data: thumbFiles } = await bucket().list(p.id, { search: thumbPath(upload_id).split('/')[1] });
    const hasThumb = (thumbFiles ?? []).length > 0;

    let replaced: string | null = null;
    if (await countPhotos(p.id) >= PHOTO_CAP) {
      const oldest = await oldestPhoto(p.id);
      if (!replace_oldest) throw new Error(capMessage(p.name, oldest));
      if (oldest) {
        await deletePhoto(oldest, p.id);
        replaced = String(oldest.created_at).slice(0, 10);
      }
    }

    // Same rows as runSaveNoteFlowInner() / addNote() in src/app.js.
    const text = (note ?? '').trim();
    const inserted: Db = await q(supabase.from('notes').insert({
      plant_id: p.id,
      household_member_id: hh.myMemberId,
      note: text,
      task_id: null,
      is_default_photo: false,
      photo_url: photoUrl,
      photo_added_at: 'now',
    }).select('id').single());
    const { error: ppErr } = await supabase.from('plant_photos').insert({ plant_id: p.id, note_id: inserted.id, storage_url: photoUrl });
    if (ppErr) {
      // Like the app: no note whose photo can't be managed. The upload stays, so
      // a retry of finish_photo_upload can still save it.
      await supabase.from('notes').update({ deleted_at: new Date().toISOString() }).eq('id', inserted.id);
      throw new Error(`could not save the photo (${ppErr.message})`);
    }
    const notification = await d.notifyHousehold({ household_id: hh.id, event_type: 'note_added', plant_name: p.name });
    return {
      added_to: p.name,
      by: hh.myName,
      note: text || '(no text; shows "No note added.")',
      note_id: inserted.id,
      ...(replaced ? { replaced_oldest_photo_from: replaced } : {}),
      ...(hasThumb ? {} : { thumbnail: 'missing; the app shows the full photo in lists instead' }),
      photos_now: await countPhotos(p.id),
      notification,
    };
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

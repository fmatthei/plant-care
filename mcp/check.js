// Starts server.js the way Claude does (stdio) as the QA test account and
// calls every tool once. Usage: npm run check (from mcp/). Read-only.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const here = dirname(fileURLToPath(import.meta.url));
const rootEnv = Object.fromEntries(
  readFileSync(join(here, '..', '.env'), 'utf8').split(/\r?\n/)
    .filter((l) => /^QA_(EMAIL|PASSWORD)=/.test(l))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]),
);

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [join(here, 'server.js')],
  env: { ...process.env, PLANTCARE_EMAIL: rootEnv.QA_EMAIL, PLANTCARE_PASSWORD: rootEnv.QA_PASSWORD },
  stderr: 'inherit',
});
const client = new Client({ name: 'plant-care-check', version: '0.0.0' });
await client.connect(transport);

const { tools } = await client.listTools();
console.log('tools:', tools.map((t) => t.name).join(', '));

for (const [name, args] of [
  ['list_households', {}],
  ['list_plants', {}],
  ['get_due_tasks', { days_ahead: 14 }],
  ['get_care_history', { days: 365 }],
  ['list_notes', { limit: 3 }],
  ['list_notes', { plant: 'no such plant' }],
]) {
  const res = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? '';
  console.log(`\n=== ${name} ${JSON.stringify(args)}${res.isError ? ' (error)' : ''}\n${text.slice(0, 900)}`);
}
// --write: exercise the write tools on the QA plant, then put everything back.
if (process.argv.includes('--write')) {
  const { createClient } = await import('@supabase/supabase-js');
  const appEnv = Object.fromEntries(
    readFileSync(join(here, '..', '.env'), 'utf8').split(/\r?\n/)
      .filter((l) => /^VITE_SUPABASE_/.test(l))
      .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]),
  );
  const sb = createClient(appEnv.VITE_SUPABASE_URL, appEnv.VITE_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  await sb.auth.signInWithPassword({ email: rootEnv.QA_EMAIL, password: rootEnv.QA_PASSWORD });
  const TASK_ID = '0b0b6473-98a6-45ad-a068-c0da16e9e182';
  const cols = 'last_done, next_due_override, recurrence, pre_completion_last_done, pre_completion_next_due_override, pre_completion_recurrence';
  const before = (await sb.from('tasks').select(cols).eq('id', TASK_ID).single()).data;
  const logCount = async () => (await sb.from('care_log').select('id', { count: 'exact', head: true }).eq('task_id', TASK_ID)).count;
  const logsBefore = await logCount();

  const call = async (name, args) => {
    const r = await client.callTool({ name, arguments: args });
    console.log(`\n=== ${name} ${JSON.stringify(args)}${r.isError ? ' (error)' : ''}\n${r.content?.[0]?.text}`);
    return r;
  };
  await call('mark_task_done', { plant: 'fern', task: 'water' });
  await call('mark_task_done', { plant: 'fern' });            // must refuse: already done today
  await call('undo_task_done', { plant: 'fern' });
  const noteRes = await call('add_note', { plant: 'QA Fern 6', note: 'MCP write test (temporary)' });
  const noteId = !noteRes.isError && JSON.parse(noteRes.content[0].text).note_id;
  if (noteId) await sb.from('notes').delete().eq('id', noteId);  // cleanup
  await call('mark_task_done', { plant: 'no such plant' });  // must error clearly

  const after = (await sb.from('tasks').select(cols).eq('id', TASK_ID).single()).data;
  const logsAfter = await logCount();
  const same = JSON.stringify(before) === JSON.stringify(after) && logsBefore === logsAfter;
  console.log(`\nQA restored: ${same ? 'YES' : 'NO'} (task ${JSON.stringify(before) === JSON.stringify(after) ? 'same' : 'DIFFERENT'}, care_log ${logsBefore} → ${logsAfter})`);
  if (!same) console.log('before', before, '\nafter ', after);
}
await client.close();

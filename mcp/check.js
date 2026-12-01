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
await client.close();

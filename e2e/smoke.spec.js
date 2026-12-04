// Smoke test: mark done → Undo → Skip on the Caring tab, in the shared QA
// household (see CLAUDE.md: QA / live verification). The QA task's row is saved
// before the test and written back afterwards, and the care-log rows the test
// made are deleted, so the QA data is left as it was found.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const QA_TASK_ID = '0b0b6473-98a6-45ad-a068-c0da16e9e182';   // "Watering (Example)" on QA Fern 6, overdue

const env = Object.fromEntries(
  readFileSync(join(__dirname, '..', '.env'), 'utf8')
    .split(/\r?\n/)
    .filter((l) => /^\s*(VITE_SUPABASE_|QA_)/.test(l))
    .map((l) => l.split('=').map((s) => s.trim()))
    .map(([k, ...v]) => [k, v.join('=').replace(/^["']|["']$/g, '')]),
);
// The QA sign-in lives only in the git-ignored .env (QA_EMAIL / QA_PASSWORD).
const QA_EMAIL = env.QA_EMAIL;
const QA_PASSWORD = env.QA_PASSWORD;
if (!QA_EMAIL || !QA_PASSWORD) throw new Error('Set QA_EMAIL and QA_PASSWORD in .env');
const SUPABASE_URL = env.VITE_SUPABASE_URL;
const ANON_KEY = env.VITE_SUPABASE_ANON_KEY;

// Supabase REST calls as the signed-in QA user (row-level security applies).
async function rest(token, path, init = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: ANON_KEY,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...init.headers,
    },
  });
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

const RESTORED_FIELDS = ['last_done', 'next_due_override', 'pre_completion_last_done', 'pre_completion_next_due_override'];

test('Caring: mark done, Undo, then Skip', async ({ page }) => {
  // Sign in
  await page.goto('/');
  await page.locator('#login-email').fill(QA_EMAIL);
  await page.locator('#login-password').fill(QA_PASSWORD);
  await page.locator('[data-action="login"]').click();
  await page.locator('[data-action="switch-tab"][data-tab="schedule"]').click();

  const token = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith('sb-') && k.endsWith('-auth-token'));
    return JSON.parse(localStorage.getItem(key)).access_token;
  });
  const startedAt = new Date(Date.now() - 5_000).toISOString();
  const [before] = await rest(token, `tasks?id=eq.${QA_TASK_ID}&select=${RESTORED_FIELDS.join(',')}`);
  expect(before, 'QA task exists').toBeTruthy();
  console.log('QA task before the test:', JSON.stringify(before));

  const careLogSinceStart = () =>
    rest(token, `care_log?task_id=eq.${QA_TASK_ID}&created_at=gte.${encodeURIComponent(startedAt)}&select=id,task_type`);

  try {
    const overdueRow = page.locator(`[data-action="caring-overdue-row-tap"][data-task="${QA_TASK_ID}"]`).first();
    await expect(overdueRow, 'the QA task starts out overdue').toBeVisible();

    // 1. Mark done → the task leaves the overdue list. Off its cycle, the
    //    "Marked done — keep or change the schedule?" prompt opens first and
    //    the done message waits for the choice; on its cycle (every 3rd day
    //    for the QA task) the done message with Undo appears at once.
    await overdueRow.click();
    await page.locator('[data-action="caring-action-mark-done"]').click();
    const undo = page.locator('#toast');
    const promptUndo = page.locator('#reschedule-overlay [data-action="reschedule-undo"]');
    await expect(undo.filter({ hasText: 'Watering' }).or(promptUndo)).toBeVisible();
    await expect(overdueRow).toBeHidden();

    // 2. Undo (from the prompt or the done message) → the task is overdue
    //    again and its care-log row is gone
    if (await promptUndo.isVisible()) await promptUndo.click();
    else await undo.click();
    await expect(overdueRow).toBeVisible();
    await expect.poll(async () => (await careLogSinceStart()).filter((r) => r.task_type !== 'skipped').length,
      { message: 'Undo deleted the done entry', timeout: 10_000 }).toBe(0);
    const [afterUndo] = await rest(token, `tasks?id=eq.${QA_TASK_ID}&select=last_done,next_due_override`);
    expect(afterUndo.last_done).toBe(before.last_done);

    // 3. Skip → the task moves to a future date and a "skipped" entry is logged
    await overdueRow.click();
    await page.locator('[data-action="caring-skip-task"]').click();
    await expect(overdueRow).toBeHidden();
    const today = new Date().toLocaleDateString('en-CA');
    await expect.poll(async () => {
      const [row] = await rest(token, `tasks?id=eq.${QA_TASK_ID}&select=next_due_override`);
      return row.next_due_override > today;   // 'YYYY-MM-DD' strings compare as dates
    }, { message: 'Skip set a future due date', timeout: 10_000 }).toBe(true);
    await expect.poll(async () => (await careLogSinceStart()).filter((r) => r.task_type === 'skipped').length,
      { message: 'Skip logged one entry', timeout: 10_000 }).toBe(1);
  } finally {
    // Put the QA data back
    const extra = await careLogSinceStart();
    for (const r of extra) await rest(token, `care_log?id=eq.${r.id}`, { method: 'DELETE' });
    await rest(token, `tasks?id=eq.${QA_TASK_ID}`, { method: 'PATCH', body: JSON.stringify(before) });
  }

  const [restored] = await rest(token, `tasks?id=eq.${QA_TASK_ID}&select=${RESTORED_FIELDS.join(',')}`);
  expect(restored).toEqual(before);
  expect(await careLogSinceStart()).toEqual([]);
});

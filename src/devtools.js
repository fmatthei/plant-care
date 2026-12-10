// Admin-only dev tools (seed data, onboarding reset, debug info), opened by a long-press on the build time at the bottom of the home screen.
// Moved unchanged from app.js. Kept in production for now (decision 2026-12-01).

import {
  supabaseClient, state, plants, notes, activeUser, membersCache,
  currentMemberId, householdId, isAdmin, loadFromSupabase, escapeHtml,
  showToast, setOnboardingStep, openSheet, closeSheet, navigateTo,
  setNotificationsEnabled,
} from './app.js';

// ============================================================
// DEV TOOLS — admin-only, kept in production (decision 2026-12-01)
// ============================================================

export function attachDevToolsTrigger() {
  if (!isAdmin) return; // dev tools are admin-only — never wire the listener otherwise
  const el = document.getElementById('dev-build-ts');
  if (!el) return;
  let _lpTimer = null;
  el.addEventListener('pointerdown', () => {
    _lpTimer = setTimeout(() => openDevToolsPanel(), 500);
  });
  el.addEventListener('pointerup',   () => clearTimeout(_lpTimer));
  el.addEventListener('pointerleave', () => clearTimeout(_lpTimer));
}

export function openDevToolsPanel() {
  openSheet(`
    <div style="width:36px;height:4px;background:#ddd;border-radius:2px;margin:0 auto 16px;"></div>
    <div style="font-size:13px;font-weight:500;color:#222;margin-bottom:4px;">Dev Tools</div>
    <div style="font-size:11px;color:#888;margin-bottom:16px;">Seed scenarios replace household data · Onboarding reset affects only you</div>
    <div id="dev-tools-body">
      <button class="dev-tools-btn" data-action="dev-seed-empty">🌱 Empty state</button>
      <button class="dev-tools-btn" data-action="dev-seed-heavy-v4">🌲 Heavy v4</button>
      <button class="dev-tools-btn" data-action="dev-seed-reminders-test">🔔 Reminders Test</button>
      <div style="height:1px;background:#eee;margin:10px 0;"></div>
      <button class="dev-tools-btn" data-action="dev-full-onboarding-reset">♻️ Full Onboarding Reset (this member)</button>
    </div>
    <button class="dev-tools-btn" data-action="dev-copy-debug-info" style="margin-top:8px;">📋 Copy Debug Info</button>
    <button class="add-plant-back-link" data-action="close-sheet" style="margin-top:12px;">Cancel</button>
  `);
}

export function showDevToolsConfirm(scenario, label) {
  document.getElementById('dev-tools-body').innerHTML = `
    <p style="font-size:13px;color:#333;margin-bottom:16px;">
      Replace all data with <strong>${escapeHtml(label)}</strong> state? This cannot be undone.
    </p>
    <div style="display:flex;gap:8px;">
      <button class="dev-tools-btn" style="flex:1;" data-action="dev-tools-cancel">Cancel</button>
      <button class="dev-tools-btn" style="flex:1;background:#c0392b;color:#fff;border-color:#c0392b;"
              data-action="dev-tools-confirm" data-scenario="${escapeHtml(scenario)}">Yes, replace data</button>
    </div>`;
}

// Seeds are destructive — only ever run against known throwaway test households.
export const SEED_ALLOWED_HOUSEHOLDS = [
  'b3b5aeb6-ddcc-47c2-bb5e-b2e67d59f635', // Test Household 2
  'e296ba61-2fd7-4bfb-a8c2-d273abd234af', // Sweet Home Paderewsky
];

export async function runDevSeed(scenario) {
  if (!SEED_ALLOWED_HOUSEHOLDS.includes(householdId)) {
    showToast('Seeds disabled for this household');
    return false;
  }
  const labels = {
    empty:      'Empty state',
    'heavy-v4': 'Heavy v4',
    'reminders-test': 'Reminders Test',
  };
  try {
    if (scenario === 'empty')    await seedEmpty({ resetOnboarding: true });
    if (scenario === 'heavy-v4') await seedHeavyV4();
    if (scenario === 'reminders-test') await seedRemindersTest();
    closeSheet();
    await loadFromSupabase();
    navigateTo('home');
    showToast(`✅ ${labels[scenario]} data loaded`);
    return true;
  } catch (err) {
    console.error('[DevTools] seed error:', err);
    showToast('❌ Seed failed — check console');
    return false;
  }
}

// #405a: confirm screen for the onboarding-only reset. Distinct from the seed
// confirm (showDevToolsConfirm) — this touches no household data, only the current
// member's onboarding flags/completion column/notification state.
export function showOnboardingResetConfirm() {
  document.getElementById('dev-tools-body').innerHTML = `
    <p style="font-size:13px;color:#333;margin-bottom:16px;">
      Reset <strong>onboarding</strong> for <strong>${escapeHtml(activeUser || 'this member')}</strong>?
      Clears local onboarding flags, sets <code>onboarding_completed_at</code> → null, and (if on)
      disables notifications. Plants and tasks are left untouched.
    </p>
    <div style="display:flex;gap:8px;">
      <button class="dev-tools-btn" style="flex:1;" data-action="dev-tools-cancel">Cancel</button>
      <button class="dev-tools-btn" style="flex:1;background:#c0392b;color:#fff;border-color:#c0392b;"
              data-action="dev-onboarding-reset-confirm">Yes, reset onboarding</button>
    </div>`;
}

// #405a: onboarding-state-only reset for the CURRENT member. Clears the local
// onboarding-adjacent keys (same prefix list as seedEmpty, but scoped to this
// member), nulls the server completion column, and — only if notifications were
// enabled — disables them and drops the push subscription. Does NOT touch
// plants/tasks/care_log/notes/plant_photos.
export async function runOnboardingReset() {
  if (!currentMemberId) { showToast('No current member'); return false; }
  try {
    // 1. Local: clear onboarding-adjacent keys for THIS member only.
    const resetPrefixes = ['onboarding_', 'push_accepted_', 'reminders_card_dismissed_', 'calendar_card_dismissed_', 'calendar_card_triggered_', 'calendar_subscribed_', 'calendar_confirmed_', 'calendar_app_'];
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key && key.includes(currentMemberId) && resetPrefixes.some(p => key.startsWith(p))) {
        localStorage.removeItem(key);
      }
    }

    // 2. Server: null the completion column so reconcileOnboardingFromServer()
    //    early-returns and the local flags drive a fresh tour. #448: also clear
    //    the reminders-card resolution so a reset member can re-resolve the card.
    const { error: obErr } = await supabaseClient
      .from('household_members')
      .update({ onboarding_completed_at: null, reminders_card_resolved_at: null, reminders_card_resolution: null })
      .eq('id', currentMemberId);
    if (obErr) throw obErr;
    const m = membersCache.find(mm => mm.id === currentMemberId);
    if (m) { m.onboarding_completed_at = null; m.reminders_card_resolved_at = null; m.reminders_card_resolution = null; }

    // 3. Server: if notifications were on, turn them off and remove the push sub.
    //    Skip entirely (no-op) when already off.
    if (m?.notifications_enabled) {
      const { error: nErr } = await supabaseClient
        .from('household_members')
        .update({ notifications_enabled: false })
        .eq('id', currentMemberId);
      if (nErr) throw nErr;
      m.notifications_enabled = false;

      const { error: pErr } = await supabaseClient
        .from('push_subscriptions')
        .delete()
        .eq('household_member_id', currentMemberId);
      if (pErr) throw pErr;
    }

    closeSheet();
    await loadFromSupabase();
    navigateTo('home');
    showToast('✅ Onboarding reset');
    return true;
  } catch (err) {
    console.error('[DevTools] onboarding reset error:', err);
    showToast('❌ Reset failed — check console');
    return false;
  }
}

// Wipe all plants in household (tasks/care_log/notes are plant-scoped)
export async function seedEmpty({ resetOnboarding = false } = {}) {
  const now = new Date().toISOString();
  const { data: rows } = await supabaseClient
    .from('plants').select('id').eq('household_id', householdId).is('deleted_at', null);
  if (rows?.length) {
    await supabaseClient.from('plants').update({ deleted_at: now })
      .in('id', rows.map(r => r.id));
  }
  if (resetOnboarding) {
    // Wipe onboarding + push-accepted state for ALL members on this browser, not
    // just the current one — clears every key starting with these prefixes so a
    // fresh Empty State produces a clean onboarding for whoever logs in next.
    const resetPrefixes = ['onboarding_', 'push_accepted_', 'reminders_card_dismissed_', 'calendar_card_dismissed_', 'calendar_card_triggered_', 'calendar_subscribed_', 'calendar_confirmed_', 'calendar_app_'];
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key && resetPrefixes.some(p => key.startsWith(p))) localStorage.removeItem(key);
    }
    if (currentMemberId) {
      await supabaseClient
        .from('household_members')
        .update({ calendar_time: '20:00', calendar_weekend_time: null })
        .eq('id', currentMemberId);
      const m = membersCache.find(m => m.id === currentMemberId);
      if (m) { m.calendar_time = '20:00'; m.calendar_weekend_time = null; }
    }
  }
}

export async function seedHeavyV4() {

  // Teardown — children before parent.
  if (householdId) {
    const { data: allPlants } = await supabaseClient
      .from('plants').select('id').eq('household_id', householdId);
    const plantIds = (allPlants ?? []).map(r => r.id);
    if (plantIds.length) {
      await supabaseClient.from('plant_photos').delete().in('plant_id', plantIds);
      await supabaseClient.from('care_log').delete().in('plant_id', plantIds);
      await supabaseClient.from('notes').delete().in('plant_id', plantIds);
      await supabaseClient.from('tasks').delete().in('plant_id', plantIds);
      await supabaseClient.from('plants').delete().in('id', plantIds);
    }
  }

  const today = todayStr();
  const memberA = membersCache[0]?.id ?? null;
  const memberB = (membersCache[1] ?? membersCache[0])?.id ?? null;

  const PHOTO_BASE = 'https://kmkfywdzoitgdtbttxaa.supabase.co/storage/v1/object/public/plant-photos/test-assets';

  const insertPlant = async (name, emoji, sortOrder, daysAgo, photoUrl = null) => {
    const payload = {
      household_id:  householdId,
      name,
      emoji,
      date_acquired: addDays(today, -daysAgo),
      sort_order:    sortOrder,
    };
    if (photoUrl) payload.photo_url = photoUrl;
    const { data } = await supabaseClient.from('plants').insert(payload).select().single();
    return data;
  };

  const insertTask = async (plantId, idx, def) => {
    const { data } = await supabaseClient.from('tasks').insert({
      plant_id:          plantId,
      name:              def.name,
      icon:              def.icon,
      type:              def.type,
      recurrence:        def.rec,
      owner_id:          def.owner,
      paused:            def.paused ?? false,
      instructions:      '',
      sort_order:        idx + 1,
      last_done:         def.ld ?? null,
      next_due_override: def.ndo ?? null,
    }).select().single();
    return data;
  };

  const logCare = async (plantId, taskId, memberId, taskName, taskType, daysAgo, hourOfDay = 10) => {
    const ts = new Date();
    ts.setDate(ts.getDate() - daysAgo);
    ts.setHours(hourOfDay, 0, 0, 0);
    await supabaseClient.from('care_log').insert({
      plant_id:            plantId,
      task_id:             taskId,
      household_member_id: memberId,
      task_name:           taskName,
      task_type:           taskType,
      date:                addDays(today, -daysAgo),
      created_at:          ts.toISOString(),
    });
  };

  const insertNote = async (plantId, memberId, noteText, photoUrl, daysAgo, hourOfDay = 11) => {
    const ts = new Date();
    ts.setDate(ts.getDate() - daysAgo);
    ts.setHours(hourOfDay, 0, 0, 0);
    await supabaseClient.from('notes').insert({
      plant_id:            plantId,
      household_member_id: memberId,
      note:                noteText,
      photo_url:           photoUrl ?? null,
      created_at:          ts.toISOString(),
    });
  };

  const todayDow = new Date().getDay();
  const tomorrowDow = todayDow === 6 ? 1 : todayDow + 1;
  const safeDays = [1, 2, 3, 4, 5].filter(d => d !== todayDow && d !== tomorrowDow);

  // 1. MANDARIN TREE — attention plant
  const mandarin = await insertPlant('Mandarin Tree', '🍊', 1, 180);
  // 5 overdue
  const manWater = await insertTask(mandarin.id, 0, {
    name: 'Watering', icon: '💧', type: 'water',
    rec: { type: 'interval', every: 7, unit: 'days', days: [] },
    owner: memberA, ld: addDays(today, -10),
  });
  const manFert = await insertTask(mandarin.id, 1, {
    name: 'Fertilizing', icon: '🌿', type: 'fertilize',
    rec: { type: 'interval', every: 14, unit: 'days', days: [] },
    owner: memberB, ld: addDays(today, -16),
  });
  const manPruning = await insertTask(mandarin.id, 2, {
    name: 'Pruning', icon: '✂️', type: 'prune',
    rec: { type: 'interval', every: 30, unit: 'days', days: [] },
    owner: memberA, ld: addDays(today, -32),
  });
  const manCheck = await insertTask(mandarin.id, 3, {
    name: 'Check leaves', icon: '🔍', type: 'check',
    rec: { type: 'weekdays', days: safeDays },
    owner: memberB, ld: addDays(today, -8),
  });
  const manMisting = await insertTask(mandarin.id, 4, {
    name: 'Misting', icon: '💦', type: 'water',
    rec: { type: 'interval', every: 3, unit: 'days', days: [] },
    owner: memberA, ld: addDays(today, -5),
  });

  // 5 due today
  const manRotation = await insertTask(mandarin.id, 5, {
    name: 'Rotation', icon: '🔄', type: 'rotate',
    rec: { type: 'interval', every: 5, unit: 'days', days: [] },
    owner: memberB, ld: addDays(today, -5),
  });
  const manRepot = await insertTask(mandarin.id, 6, {
    name: 'Repot', icon: '🪴', type: 'repot',
    rec: { type: 'one-off' },
    owner: memberA, ld: null, ndo: today,
  });
  const manSoilCheck = await insertTask(mandarin.id, 7, {
    name: 'Soil check', icon: '🔍', type: 'check',
    rec: { type: 'weekdays', days: safeDays },
    owner: memberB, ld: addDays(today, -7),
  });
  const manDeepWater = await insertTask(mandarin.id, 8, {
    name: 'Deep watering', icon: '💧', type: 'water',
    rec: { type: 'interval', every: 10, unit: 'days', days: [] },
    owner: memberA, ld: addDays(today, -10),
  });
  const manHumidity = await insertTask(mandarin.id, 9, {
    name: 'Humidity check', icon: '🌡️', type: 'check',
    rec: { type: 'interval', every: 2, unit: 'days', days: [] },
    owner: memberB, ld: addDays(today, -2),
  });

  await logCare(mandarin.id, manWater.id,     memberA, 'Watering',       'water',     10);
  await logCare(mandarin.id, manFert.id,      memberB, 'Fertilizing',    'fertilize', 16);
  await logCare(mandarin.id, manPruning.id,   memberA, 'Pruning',        'prune',     32);
  await logCare(mandarin.id, manCheck.id,     memberB, 'Check leaves',   'check',      8);
  await logCare(mandarin.id, manMisting.id,   memberA, 'Misting',        'water',      5);
  await logCare(mandarin.id, manRotation.id,  memberB, 'Rotation',       'rotate',     5);
  await logCare(mandarin.id, manSoilCheck.id, memberB, 'Soil check',     'check',      7);
  await logCare(mandarin.id, manDeepWater.id, memberA, 'Deep watering',  'water',     10);
  await logCare(mandarin.id, manHumidity.id,  memberB, 'Humidity check', 'check',      2);
  await insertNote(mandarin.id, memberA, 'First fruits forming on the lower branches 🍊', `${PHOTO_BASE}/bugam-photo.jpeg`, 78);
  await insertNote(mandarin.id, memberB, 'Some yellowing on older leaves — might be overwatering', null, 65);
  await insertNote(mandarin.id, memberA, 'Yellowing resolved, new growth looking healthy', `${PHOTO_BASE}/Fiddle01.jpeg`, 52);
  await insertNote(mandarin.id, memberB, 'Moved closer to the window for more light', null, 38);
  await insertNote(mandarin.id, memberA, 'Tiny new fruits visible on two branches!', `${PHOTO_BASE}/Fiddle02.jpeg`, 24);
  await insertNote(mandarin.id, memberB, 'Noticed some scale insects on the stem — treated with neem oil', null, 12);
  await insertNote(mandarin.id, memberA, 'Recovery looking good after neem treatment', `${PHOTO_BASE}/bugam-photo.jpeg`, 3);

  // 2. POTHOS — attention plant
  const pothos = await insertPlant('Pothos', '🪴', 2, 150);
  const potWater = await insertTask(pothos.id, 0, {
    name: 'Watering', icon: '💧', type: 'water',
    rec: { type: 'interval', every: 7, unit: 'days', days: [] },
    owner: memberA, ld: addDays(today, -14),
  });
  const potRotation = await insertTask(pothos.id, 1, {
    name: 'Rotation', icon: '🔄', type: 'rotate',
    rec: { type: 'interval', every: 3, unit: 'days', days: [] },
    owner: memberB, ld: addDays(today, -3),
  });
  const potCheck = await insertTask(pothos.id, 2, {
    name: 'Check soil', icon: '🔍', type: 'check',
    rec: { type: 'weekdays', days: [safeDays[0], safeDays[2]] },
    owner: memberA, ld: addDays(today, -4),
  });
  await insertTask(pothos.id, 3, {
    name: 'Fertilizing', icon: '🌿', type: 'fertilize',
    rec: { type: 'interval', every: 21, unit: 'days', days: [] },
    owner: memberB, ld: addDays(today, -10), paused: true,
  });
  const potRepot = await insertTask(pothos.id, 4, {
    name: 'Repot', icon: '🪴', type: 'repot',
    rec: { type: 'one-off' },
    owner: memberA, ld: addDays(today, -60),
  });
  await logCare(pothos.id, potRotation.id, memberB, 'Rotation', 'rotate', 0, 10);
  await logCare(pothos.id, potWater.id,    memberA, 'Watering', 'water', 14);
  await logCare(pothos.id, potWater.id,    memberA, 'Watering', 'water', 21);
  await logCare(pothos.id, potWater.id,    memberB, 'Watering', 'water', 28);
  await logCare(pothos.id, potWater.id,    memberA, 'Watering', 'water', 35);
  await logCare(pothos.id, potWater.id,    memberA, 'Watering', 'water', 42);
  await logCare(pothos.id, potWater.id,    memberA, 'Watering', 'water', 49);
  await logCare(pothos.id, potWater.id,    memberB, 'Watering', 'water', 56);
  await logCare(pothos.id, potWater.id,    memberA, 'Watering', 'water', 63);
  await logCare(pothos.id, potWater.id,    memberA, 'Watering', 'water', 70);
  await logCare(pothos.id, potWater.id,    memberB, 'Watering', 'water', 77);
  await logCare(pothos.id, potRotation.id, memberB, 'Rotation', 'rotate', 3);
  await logCare(pothos.id, potRotation.id, memberA, 'Rotation', 'rotate', 6);
  await logCare(pothos.id, potRotation.id, memberB, 'Rotation', 'rotate', 9);
  await logCare(pothos.id, potRotation.id, memberB, 'Rotation', 'rotate', 12);
  await logCare(pothos.id, potCheck.id,    memberA, 'Check soil', 'check', 4);
  await logCare(pothos.id, potCheck.id,    memberA, 'Check soil', 'check', 11);
  await logCare(pothos.id, potCheck.id,    memberB, 'Check soil', 'check', 18);
  await logCare(pothos.id, potRepot.id,    memberA, 'Repot', 'repot', 60);
  await insertNote(pothos.id, memberB, 'Repotted into a bigger pot — roots were totally bound 🪴', `${PHOTO_BASE}/bugam-photo.jpeg`, 60);
  await insertNote(pothos.id, memberA, 'New growth after repot, three new leaves in a week', null, 50);
  await insertNote(pothos.id, memberB, 'Trailing vines getting long — might need a trim soon', `${PHOTO_BASE}/Fiddle01.jpeg`, 35);
  await insertNote(pothos.id, memberA, 'Soil still moist, skipping watering today', null, 20);
  await insertNote(pothos.id, memberB, 'Two leaves yellowing at the base — normal aging', null, 8);
  await insertNote(pothos.id, memberA, 'Looking lush after move to brighter spot', `${PHOTO_BASE}/Fiddle02.jpeg`, 2);

  // 3. FERN — attention plant
  const fern = await insertPlant('Fern', '🌿', 3, 120);
  const fernMisting = await insertTask(fern.id, 0, {
    name: 'Misting', icon: '💦', type: 'water',
    rec: { type: 'interval', every: 2, unit: 'days', days: [] },
    owner: memberA, ld: addDays(today, -5),
  });
  const fernWater = await insertTask(fern.id, 1, {
    name: 'Watering', icon: '💧', type: 'water',
    rec: { type: 'interval', every: 7, unit: 'days', days: [] },
    owner: memberB, ld: addDays(today, -7),
  });
  const fernCheck = await insertTask(fern.id, 2, {
    name: 'Check humidity', icon: '🔍', type: 'check',
    rec: { type: 'weekdays', days: [safeDays[0], safeDays[2]] },
    owner: memberA, ld: addDays(today, -3),
  });
  await insertTask(fern.id, 3, {
    name: 'Fertilizing', icon: '🌿', type: 'fertilize',
    rec: { type: 'interval', every: 30, unit: 'days', days: [] },
    owner: memberB, ld: addDays(today, -15), paused: true,
  });
  const fernHumidity = await insertTask(fern.id, 4, {
    name: 'Humidity check', icon: '🌡️', type: 'check',
    rec: { type: 'one-off' },
    owner: memberA, ld: addDays(today, -30),
  });
  // Overdue weekday task — ndo = most recent past Mon or Wed strictly before today
  let fernWdDue = addDays(today, -1);
  while (![1, 3].includes(new Date(fernWdDue + 'T12:00:00').getDay())) {
    fernWdDue = addDays(fernWdDue, -1);
  }
  await insertTask(fern.id, 5, {
    name: 'Weekday Watering', icon: '💧', type: 'water',
    rec: { type: 'weekdays', days: [1, 3] },
    owner: memberA, ld: addDays(today, -5), ndo: fernWdDue,
  });
  await logCare(fern.id, fernMisting.id,  memberA, 'Misting', 'water', 5);
  await logCare(fern.id, fernMisting.id,  memberA, 'Misting', 'water', 7);
  await logCare(fern.id, fernMisting.id,  memberA, 'Misting', 'water', 9);
  await logCare(fern.id, fernMisting.id,  memberB, 'Misting', 'water', 11);
  await logCare(fern.id, fernMisting.id,  memberA, 'Misting', 'water', 15);
  await logCare(fern.id, fernMisting.id,  memberA, 'Misting', 'water', 20);
  await logCare(fern.id, fernMisting.id,  memberB, 'Misting', 'water', 25);
  await logCare(fern.id, fernMisting.id,  memberA, 'Misting', 'water', 30);
  await logCare(fern.id, fernMisting.id,  memberA, 'Misting', 'water', 40);
  await logCare(fern.id, fernMisting.id,  memberB, 'Misting', 'water', 50);
  await logCare(fern.id, fernMisting.id,  memberA, 'Misting', 'water', 60);
  await logCare(fern.id, fernWater.id,    memberB, 'Watering', 'water', 7);
  await logCare(fern.id, fernWater.id,    memberB, 'Watering', 'water', 14);
  await logCare(fern.id, fernWater.id,    memberA, 'Watering', 'water', 21);
  await logCare(fern.id, fernWater.id,    memberB, 'Watering', 'water', 28);
  await logCare(fern.id, fernWater.id,    memberA, 'Watering', 'water', 42);
  await logCare(fern.id, fernWater.id,    memberB, 'Watering', 'water', 56);
  await logCare(fern.id, fernCheck.id,    memberA, 'Check humidity', 'check', 3);
  await logCare(fern.id, fernCheck.id,    memberA, 'Check humidity', 'check', 10);
  await logCare(fern.id, fernCheck.id,    memberB, 'Check humidity', 'check', 17);
  await logCare(fern.id, fernHumidity.id, memberA, 'Humidity check', 'check', 30);
  await insertNote(fern.id, memberA, 'Moved to the bathroom — humidity is perfect in there', `${PHOTO_BASE}/bugam-photo.jpeg`, 85);
  await insertNote(fern.id, memberB, 'Tips going brown — air is too dry. Moving it back', null, 70);
  await insertNote(fern.id, memberA, 'Misting daily for a week seems to have helped a lot', null, 55);
  await insertNote(fern.id, memberB, 'New leaves uncurling beautifully 🌿', `${PHOTO_BASE}/Fiddle01.jpeg`, 40);
  await insertNote(fern.id, memberA, 'Still growing steadily — one new frond this week', null, 25);
  await insertNote(fern.id, memberB, 'Looking really full now compared to when we got it', `${PHOTO_BASE}/Fiddle02.jpeg`, 10);
  await insertNote(fern.id, memberA, 'Brown tips back — might need to increase misting again', null, 2);

  // 4. BOUGAINVILLEA — healthy plant
  const { data: bougainvillea } = await supabaseClient.from('plants').insert({
    household_id:  householdId,
    name:          'Bougainvillea',
    emoji:         '🌸',
    date_acquired: addDays(today, -200),
    sort_order:    4,
    photo_url:     `${PHOTO_BASE}/bugam-photo.jpeg`,
  }).select().single();
  const bouWater = await insertTask(bougainvillea.id, 0, {
    name: 'Watering', icon: '💧', type: 'water',
    rec: { type: 'interval', every: 7, unit: 'days', days: [] },
    owner: memberA, ld: addDays(today, -3),
  });
  const bouFert = await insertTask(bougainvillea.id, 1, {
    name: 'Fertilizing', icon: '🌿', type: 'fertilize',
    rec: { type: 'interval', every: 21, unit: 'days', days: [] },
    owner: memberB, ld: addDays(today, -5),
  });
  const bouCheck = await insertTask(bougainvillea.id, 2, {
    name: 'Check flowers', icon: '🔍', type: 'check',
    rec: { type: 'weekdays', days: [safeDays[0], safeDays[2]] },
    owner: memberA, ld: addDays(today, -2),
  });
  await insertTask(bougainvillea.id, 3, {
    name: 'Repot', icon: '🪴', type: 'repot',
    rec: { type: 'one-off' },
    owner: memberB, ld: null, ndo: addDays(today, 5),
  });
  // Upcoming weekday task — ndo = nearest future Wed or Fri strictly after today
  let bouWdDue = addDays(today, 1);
  while (![3, 5].includes(new Date(bouWdDue + 'T12:00:00').getDay())) {
    bouWdDue = addDays(bouWdDue, 1);
  }
  await insertTask(bougainvillea.id, 4, {
    name: 'Weekday Misting', icon: '💧', type: 'water',
    rec: { type: 'weekdays', days: [3, 5] },
    owner: memberB, ld: addDays(today, -2), ndo: bouWdDue,
  });
  await logCare(bougainvillea.id, bouWater.id,  memberA, 'Watering', 'water', 3);
  await logCare(bougainvillea.id, bouWater.id,  memberA, 'Watering', 'water', 10);
  await logCare(bougainvillea.id, bouWater.id,  memberB, 'Watering', 'water', 17);
  await logCare(bougainvillea.id, bouWater.id,  memberA, 'Watering', 'water', 24);
  await logCare(bougainvillea.id, bouWater.id,  memberA, 'Watering', 'water', 31);
  await logCare(bougainvillea.id, bouWater.id,  memberB, 'Watering', 'water', 38);
  await logCare(bougainvillea.id, bouWater.id,  memberA, 'Watering', 'water', 45);
  await logCare(bougainvillea.id, bouWater.id,  memberA, 'Watering', 'water', 52);
  await logCare(bougainvillea.id, bouWater.id,  memberB, 'Watering', 'water', 59);
  await logCare(bougainvillea.id, bouWater.id,  memberA, 'Watering', 'water', 66);
  await logCare(bougainvillea.id, bouWater.id,  memberA, 'Watering', 'water', 73);
  await logCare(bougainvillea.id, bouWater.id,  memberB, 'Watering', 'water', 80);
  await logCare(bougainvillea.id, bouFert.id,   memberB, 'Fertilizing', 'fertilize', 5);
  await logCare(bougainvillea.id, bouFert.id,   memberB, 'Fertilizing', 'fertilize', 26);
  await logCare(bougainvillea.id, bouFert.id,   memberA, 'Fertilizing', 'fertilize', 47);
  await logCare(bougainvillea.id, bouFert.id,   memberB, 'Fertilizing', 'fertilize', 68);
  await logCare(bougainvillea.id, bouCheck.id,  memberA, 'Check flowers', 'check', 2);
  await logCare(bougainvillea.id, bouCheck.id,  memberB, 'Check flowers', 'check', 9);
  await logCare(bougainvillea.id, bouCheck.id,  memberA, 'Check flowers', 'check', 16);
  await logCare(bougainvillea.id, bouCheck.id,  memberB, 'Check flowers', 'check', 30);
  await insertNote(bougainvillea.id, memberA, 'Blooming heavily this season — absolutely stunning 🌸', `${PHOTO_BASE}/bugam-photo.jpeg`, 75);
  await insertNote(bougainvillea.id, memberB, 'Pruned back the longest stems after flowering', null, 60);
  await insertNote(bougainvillea.id, memberA, 'New pink bracts forming on all the pruned stems', `${PHOTO_BASE}/Fiddle01.jpeg`, 45);
  await insertNote(bougainvillea.id, memberB, 'Moving to a sunnier spot for the summer', null, 28);
  await insertNote(bougainvillea.id, memberA, 'Second bloom cycle starting — three new clusters', `${PHOTO_BASE}/Fiddle02.jpeg`, 12);
  await insertNote(bougainvillea.id, memberB, 'Root-bound in current pot — scheduled repot for next week', null, 3);

  // 5. CACTUS — healthy plant
  const cactus = await insertPlant('Cactus', '🌵', 5, 240);
  const cactusWeekdays = [safeDays[0], safeDays[1]];
  const cacWater = await insertTask(cactus.id, 0, {
    name: 'Watering', icon: '💧', type: 'water',
    rec: { type: 'weekdays', days: cactusWeekdays },
    owner: memberA, ld: addDays(today, -2),
  });
  const cacFert = await insertTask(cactus.id, 1, {
    name: 'Fertilizing', icon: '🌿', type: 'fertilize',
    rec: { type: 'interval', every: 30, unit: 'days', days: [] },
    owner: memberB, ld: addDays(today, -5),
  });
  const cacHealth = await insertTask(cactus.id, 2, {
    name: 'Health check', icon: '🔍', type: 'check',
    rec: { type: 'one-off' },
    owner: memberA, ld: addDays(today, -30),
  });

  // --- #440 test-matrix coverage (3 tasks) ---

  // State (a): never done, future first-due, INTERVAL → green "starts …"
  await insertTask(cactus.id, 3, {
    name: 'New Feeding', icon: '🌿', type: 'fertilize',
    rec: { type: 'interval', every: 14, unit: 'days', days: [] },
    owner: memberB, ld: null, ndo: addDays(today, 7),
  });

  // State (b): never done, OVERDUE, INTERVAL → primary #439 re-anchor + #440 amber.
  // 5 days late; a re-anchor bug would collapse "first due was late" to on-time.
  await insertTask(cactus.id, 4, {
    name: 'Initial Inspection', icon: '🔍', type: 'check',
    rec: { type: 'interval', every: 10, unit: 'days', days: [] },
    owner: memberA, ld: null, ndo: addDays(today, -5),
  });

  // Yearly + both-null (never done): fills the yearly cell AND the both-null
  // (c) legacy-fallback branch at once. ld null + yearly override null → schedState 'c'
  // via computeNextDue(anchor); renders green "starts {anchor}".
  await insertTask(cactus.id, 5, {
    name: 'Annual Repot Review', icon: '🪴', type: 'repot',
    rec: { type: 'yearly', month: 3, day: 15 },
    owner: memberB, ld: null,
  });

  await logCare(cactus.id, cacWater.id,  memberA, 'Watering', 'water', 2);
  await logCare(cactus.id, cacWater.id,  memberA, 'Watering', 'water', 9);
  await logCare(cactus.id, cacWater.id,  memberB, 'Watering', 'water', 16);
  await logCare(cactus.id, cacWater.id,  memberA, 'Watering', 'water', 23);
  await logCare(cactus.id, cacWater.id,  memberA, 'Watering', 'water', 30);
  await logCare(cactus.id, cacWater.id,  memberA, 'Watering', 'water', 44);
  await logCare(cactus.id, cacWater.id,  memberB, 'Watering', 'water', 58);
  await logCare(cactus.id, cacWater.id,  memberA, 'Watering', 'water', 72);
  await logCare(cactus.id, cacFert.id,   memberB, 'Fertilizing', 'fertilize', 5);
  await logCare(cactus.id, cacFert.id,   memberB, 'Fertilizing', 'fertilize', 35);
  await logCare(cactus.id, cacFert.id,   memberA, 'Fertilizing', 'fertilize', 65);
  await logCare(cactus.id, cacHealth.id, memberA, 'Health check', 'check', 30);
  await insertNote(cactus.id, memberA, 'Tiny new growth on the top — first sign of life in months 🌵', null, 80);
  await insertNote(cactus.id, memberB, 'Spine color looks slightly off — keeping an eye on it', null, 65);
  await insertNote(cactus.id, memberA, 'All good — spine color normal, just a lighting issue', `${PHOTO_BASE}/bugam-photo.jpeg`, 50);
  await insertNote(cactus.id, memberB, 'Growing visibly taller, maybe 2cm since we got it', null, 30);
  await insertNote(cactus.id, memberA, 'Still going strong with minimal care 💪', `${PHOTO_BASE}/Fiddle01.jpeg`, 15);
  await insertNote(cactus.id, memberB, 'Considering moving it to the windowsill for more sun', null, 4);
  setOnboardingStep(4);
} // end seedHeavyV4

// #342: "Reminders Test" — lands on a clean home with the #339 reminders card
// visible, onboarding read as complete (FAB unlocked, no Getting Started flow),
// notifications OFF, and one plant with two feed-valid tasks so the calendar
// feed emits VEVENTs. Mirrors seedHeavyV4's teardown order and seedEmpty's
// all-members flag wipe.
export async function seedRemindersTest() {
  // Teardown — children before parent (same order as Heavy v4).
  if (householdId) {
    const { data: allPlants } = await supabaseClient
      .from('plants').select('id').eq('household_id', householdId);
    const plantIds = (allPlants ?? []).map(r => r.id);
    if (plantIds.length) {
      await supabaseClient.from('plant_photos').delete().in('plant_id', plantIds);
      await supabaseClient.from('care_log').delete().in('plant_id', plantIds);
      await supabaseClient.from('notes').delete().in('plant_id', plantIds);
      await supabaseClient.from('tasks').delete().in('plant_id', plantIds);
      await supabaseClient.from('plants').delete().in('id', plantIds);
    }
  }

  // Clear onboarding + reminder state for ALL members on this browser (#314),
  // including calendar-subscribed flags, so both dialog sections read action-state.
  const resetPrefixes = ['onboarding_', 'push_accepted_', 'reminders_card_dismissed_', 'calendar_subscribed_', 'calendar_confirmed_', 'calendar_app_'];
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const key = localStorage.key(i);
    if (key && resetPrefixes.some(p => key.startsWith(p))) localStorage.removeItem(key);
  }

  // Tour complete → reminders card renders + FAB unlocked, and onboarding step
  // past the banner (step 4) so no Getting Started flow appears. Set AFTER the
  // wipe above (which clears the onboarding_ prefix, resetting step to 1).
  if (currentMemberId) {
    localStorage.setItem(`onboarding_session6_done_${currentMemberId}`, 'true');
  }
  setOnboardingStep(4);

  // Notifications OFF so the Push section renders in its action-state.
  await setNotificationsEnabled(false);

  const today = todayStr();
  const { data: plant } = await supabaseClient.from('plants').insert({
    household_id:  householdId,
    name:          'Reminder Test Plant',
    emoji:         '🪴',
    date_acquired: addDays(today, -30),
    sort_order:    1,
  }).select().single();

  // Two feed-valid tasks owned by the current member:
  //   - interval water, every 3 days, first due today (no last_done → computeNextDue = today)
  //   - weekday fertilize, Mon+Thu, no override (→ next Mon/Thu)
  await supabaseClient.from('tasks').insert([
    {
      plant_id:   plant.id,
      name:       'Watering', icon: '💧', type: 'water',
      recurrence: { type: 'interval', every: 3, unit: 'days', days: [] },
      owner_id:   currentMemberId,
      sort_order: 1,
    },
    {
      plant_id:   plant.id,
      name:       'Fertilizing', icon: '🌿', type: 'fertilize',
      recurrence: { type: 'weekdays', days: [1, 4] },
      owner_id:   currentMemberId,
      sort_order: 2,
    },
  ]);
}

// The panel's buttons are dispatched by handleEvent in app.js (the dev-* cases),
// which calls the exported functions above.


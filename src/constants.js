// Fixed values shared across the app: preset task types, care icons, timings and the push key.
// Moved unchanged from app.js.

// ============================================================
// CONSTANTS
// ============================================================

export const TASK_CONFIG = {
  'normal-water': { name: 'Watering',           icon: '💧', type: 'water' },
  'refill-pot':   { name: 'Refill Self-Watering Pot',  icon: '🫙', type: 'refill' },
  'fertilize':    { name: 'Fertilize',                 icon: '🌱', type: 'fertilize' },
  'check':        { name: 'Check',                     icon: '🔍', type: 'check' },
  'repot':        { name: 'Repot',                     icon: '🪴', type: 'repot' },
  'prune':        { name: 'Prune',                     icon: '✂️',  type: 'prune' },
  'check-pests':  { name: 'Check Pests',               icon: '🐛', type: 'pest' },
  'rotate':       { name: 'Rotate',                    icon: '🔄', type: 'rotate' },
};

// #438: preset vs. custom is determined by a task's TYPE, never its id. DB task
// ids are UUIDs, so the old `TASK_CONFIG[task.id]` lookup never matched a preset
// and every task was wrongly treated as custom (editable name/icon). A task is a
// preset iff its type is one of the 8 built-ins; anything else (type 'custom') is
// user-created. Derived from TASK_CONFIG so it stays in sync with the presets.
export const PRESET_TASK_TYPES = new Set(Object.values(TASK_CONFIG).map(c => c.type));
export function isCustomTaskType(type) { return !PRESET_TASK_TYPES.has(type); }


// Canonical display order is Monday-first, Sunday last (matches the weekday
// selector's [1,2,3,4,5,6,0]). JS getDay() uses 0=Sun, so Sunday sorts to 7.
// Display-only; never mutate/persist task.weekdays with this.
export const compareWeekdaysMonFirst = (a, b) => (a === 0 ? 7 : a) - (b === 0 ? 7 : b);

export const VAPID_PUBLIC_KEY = 'BLVM0ZnxinWDENKHaZ5QslyAmUJNjf-9w4q3Sxc0mFuVKS19lVLePh39yuaZIc_a_PX5PPnIECGUFeQl2XkOpWQ';

// When the PWA returns to the foreground after this long, force a data reload.
export const FOREGROUND_RELOAD_THRESHOLD_MS = 5 * 60 * 1000; // 5 minutes

// #418: cadence of the visibility-gated ambient activity-feed poll.
export const POLL_INTERVAL_MS = 45 * 1000; // 45 seconds

export const CARE_ICON = {
  water:     '💧',
  refill:    '🪣',
  fertilize: '🌱',
  check:     '🔍',
  repot:     '🪴',
  prune:     '✂️',
  pest:      '🐛',
  rotate:    '🔄',
  skipped:   '⏭',
};

export const CUSTOM_ICONS = ['🌿', '💦', '🧴', '🌊', '✂️', '🔍', '🪴', '🐛', '🔄', '🌞', '🧪', '🌸', '🍃', '🌼', '🌡️', '🪥'];

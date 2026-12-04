# plant-care

Mobile-first PWA for shared household plant care. Single-page vanilla-JS app
backed by Supabase (Postgres + Storage + Auth + Edge Functions).

## Stack & commands

- Build: `vite` (`npm run dev` → http://localhost:5173, `npm run build`)
- Frontend: vanilla JS, mainly `src/app.js` (~9,300 lines) plus a few modules
  it imports (see File layout), `src/style.css`
- Backend: Supabase. Edge Functions written in TypeScript on Deno.
- Always run `npm run build` after non-trivial JS edits — fastest parse check.
- Tests: `npm test` (vitest, `tests/`) — date/recurrence logic of the app and
  the calendar feed, run in several time zones; under a second. Run it after
  any date change. `npm run test:smoke` (Playwright, `e2e/`) — mark done → Undo
  → Skip in the QA household via the dev server and installed Chrome; it
  restores the QA data itself.

## QA / live verification

For briefs that require observing real behavior in the running app (not just a
build/type-check), drive the browser against a seeded QA household:

1. Start the dev server if it isn't up: `npm run dev` (serves
   http://localhost:5173). Check with `curl -s -o /dev/null -w "%{http_code}"
   http://localhost:5173`.
2. Drive it with the Playwright MCP tools (`browser_navigate`, `browser_snapshot`,
   `browser_click`, `browser_type`, …). `browser_snapshot`'s accessibility tree is
   more reliable than screenshots for locating elements by `ref`.
3. Sign in at the login screen with the QA test account. Its email and password
   are `QA_EMAIL` / `QA_PASSWORD` in the git-ignored `.env` (never commit them;
   this repo is public and the account signs in to the production database).
   - This lands in the **QA Bot** household (plant "QA Fern 6", an overdue interval
     "Watering (Example)" task). Top-level nav is **🌿 My Plants** / **✅ Caring**;
     the Upcoming list lives on the Caring tab.

Leave QA data as you found it. Prefer reversible actions and undo them: mark-done
→ **Undo** toast (deletes the care_log row), created task → **Delete task** in the
Edit Task sheet. After cleanup, reload the page to confirm the in-memory
`activityFeed` (which does not always refresh on undo) matches the restored DB
state.

> The QA account is a throwaway shared test account. Do not reuse its password
> elsewhere or point it at real data. Its old password was public in this repo
> and was changed on 2026-12-01.

## File layout — what's live, what's dead

```
src/app.js          # ACTIVE app — loaded by index.html. Edit this.
src/dates.js        # date & recurrence logic, imported by app.js (pure, tested)
src/i18n.js         # English/Spanish text (TRANSLATIONS), t(), tn(), displayLocale(),
                    #   weekday/month names; the language changes only via setLocale()
src/constants.js    # TASK_CONFIG, care icons, timings, VAPID key
src/devtools.js     # admin-only dev tools; imports what it needs from app.js
                    #   (app.js exports those names — keep them exported)
src/photoZoom.js    # touch gestures for photos (pinch/pan/double-tap/swipe),
                    #   used by the photo page and fullscreen photo; pure DOM
src/swipeRows.js    # swipe a Caring task row: right = Done, left = Skip this time
                    #   (+ the one-time hint); pure DOM, wired up in app.js
src/style.css       # ACTIVE styles
supabase/functions/<name>/index.ts   # Edge Functions (no _shared/)
supabase/functions/get-calendar-feed/logic.ts   # the feed's date/ICS helpers (tested)
tests/  e2e/        # vitest unit tests / Playwright smoke test
.env                # VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, QA_EMAIL, QA_PASSWORD

/app.js             # LEGACY (~2,200 lines) — NOT loaded. Do not edit.
/config.js          # LEGACY — NOT imported anywhere. Do not edit.
```

`index.html` loads `/src/app.js` only. The root-level `app.js` and `config.js`
are pre-Vite remnants. If a brief says "edit `app.js`", confirm it means
`src/app.js`.

## Module-level state (in src/app.js, the STATE section near the top)

- `currentUserId` — `auth.users.id`
- `currentMemberId` — `household_members.id` (NOT the auth user id; this is the
  member record that owns tasks/notes/care_log entries)
- `householdId` — current household
- `membersCache` — list of `{id, display_name, color}` for the household
- `userHouseholds` — list of `{id, name}` for all households the current user belongs to; populated at the top of `loadFromSupabase()`
- `plants`, `notes`, `activityFeed` — denormalized in-memory copies

All set by `loadFromSupabase()` (`:293`). Edge Functions and external clients
should query Supabase directly, not assume any of this state.

## Date & recurrence invariants — DO NOT BREAK

- Storage / computation locale: **`en-CA`** (produces `YYYY-MM-DD`). See
  `todayStr()` and `dateKey()` in `src/dates.js`. Format a computed `Date` back
  with `dateKey(d)`, never `d.toISOString().split('T')[0]` (UTC; a day early in
  UTC+13/+14).
- Display locale: `en-US` for human-readable dates only.
- All date math anchors strings at noon: `new Date(dateStr + 'T12:00:00')`.
  This is DST/UTC-safe — do not rewrite it to use `Date.UTC()` or naked
  `new Date(dateStr)` (which parses as UTC midnight and shifts the day west of
  the prime meridian).
- Single source of truth for next-due: `computeNextDue(task)` in `src/dates.js`.
  Branches on `recurrenceType`: `'interval'` | `'weekdays'` | `'one-off'` | `'yearly'`.
  An interval task with no `every` counts as 7 days (both copies).
  `task.next_due_override` wins for interval and one-off tasks (returned directly).
  For weekday tasks, the override is treated as a start boundary — `computeNextDue()`
  snaps it to the first selected weekday on or after that date. The override date
  itself is only returned if it is one of the selected weekdays.
- A TypeScript port of this function lives in
  `supabase/functions/get-calendar-feed/logic.ts` and must stay in sync.
  ⚠️ Any brief that touches `computeNextDue()` or `nextWeekdayOccurrence()` in
  `src/dates.js` must explicitly instruct Claude Code to apply the identical change
  to the Edge Function. The two files use different property shapes
  (`task.nextDueOverride` vs `task.next_due_override`, `task.weekdays` vs
  `task.recurrence?.days`) but the logic must mirror exactly. `tests/date-cases.js`
  holds one set of cases that `npm test` runs against both — add a case there
  for any behavior change.

## Supabase

- Client init: `src/app.js` imports `createClient` from `@supabase/supabase-js`
  (bundled, pinned to an exact version in `package.json`; it's split into its
  own `supabase-*.js` chunk by `vite.config.js`) and reads
  `import.meta.env.VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`. Use the same
  env vars when constructing Edge Function URLs from the frontend.
- Updating supabase-js is deliberate: bump the exact version, `npm run build`,
  and exercise the app. Pin `npm:` versions in Edge Functions too — an unpinned
  `npm:web-push` broke `notify-care-log` when 4.0.0 shipped.
- Schema (relevant subset):
  - `households(id, name)`
  - `household_members(id, household_id, user_id, display_name, color, deleted_at)`
  - `plants(id, household_id, name, emoji, date_acquired, deleted_at)`
  - `tasks(id, plant_id, name, type, recurrence jsonb, last_done, next_due_override, paused, owner_id, deleted_at, ...)` — `recurrence` JSONB is `{type, every, unit, days}`
  - `care_log(id, plant_id, task_id, household_member_id, date, created_at, ...)`
  - `notes(id, plant_id, household_member_id, note, photo_url, deleted_at, created_at)`
  - `plant_photos(id, plant_id, note_id, storage_url, created_at)` — joins to `notes` via `note_id`
- Soft deletes everywhere: queries always `.is('deleted_at', null)`. **Exception:** the `household_members` query at the top of `loadFromSupabase()` intentionally omits this filter — RLS already scopes it to the current user's rows and the filter caused a 500. Do not add it back.
- Tasks inherit household scoping via `plant_id` (no direct `household_id`
  column on tasks).

## Edge Functions

- Path: `supabase/functions/<name>/index.ts`. No `_shared/` folder; each function is self-contained with `npm:` specifiers.
- Pattern (mirror `notify-care-log/index.ts`):
  - `import { createClient } from 'npm:@supabase/supabase-js@2'`
  - Module-level `CORS_HEADERS` const
  - `Deno.serve` handler with `OPTIONS` short-circuit
  - Service-role client: `Deno.env.get('SUPABASE_URL')!`, `Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!`

## Offline-first reopen (service worker + saved data)

- `public/sw.js` caches the app shell: navigations serve the cached page
  immediately and refresh it in the background (stale-while-revalidate), so a
  deploy reaches a phone on its **second** launch after the deploy. The new
  page is only cached once all its `/assets/*` are cached, so the saved copy
  can always start offline. `/assets/*` (hashed) are cache-first. Cross-origin
  requests (Supabase, PostHog) pass through. Bump `CACHE` only if the caching
  scheme itself changes.
- Network-first navigation (waiting up to 1.5 s) was tried first and showed a
  blank screen on iPhone while the connection woke up — don't go back to it.
- `src/app.js` saves the loaded household data to localStorage
  (`data_snapshot_v1`) after each load and when the app goes to the
  background. `routeAfterAuth()` draws it immediately (`showSavedDataIfAny`)
  while the real load runs, with an "Updating…" pill. While
  `showingSavedData` is true, `handleEvent` only allows actions in
  `SAVED_DATA_SAFE_ACTIONS` (navigation/viewing). **A new action that only
  looks at things must be added there; anything that writes must not.**
- The saved copy is ignored if it's over 12 h old or for another user, and is
  deleted on sign-out and on the login/auth-error screens.

## UI patterns

- **Event delegation:** every interactive element carries `data-action="..."`
  (and `data-plant`, `data-task`, etc.). Dispatch happens in `handleEvent()`
  at `:4208` via `e.target.closest('[data-action]')`. A child with its own
  `data-action` "shadows" any clickable parent — useful for thumbnails inside
  clickable rows.
- **Sheets:** `openSheet(html)` / `closeSheet()` at `:3238`. Esc auto-dismisses
  via global handler. Outside-click closes via `#overlay`. Cancel button uses
  `data-action="sheet-cancel"` (Esc prefers it over plain close).
- **Hamburger menu** is separate from sheets: `#menu-panel` + `#menu-overlay`,
  rendered by `renderMenuPanel()` at `:3268`. Opened by `openMenu()`.
- Inline styles for one-off layouts are idiomatic here. Don't add a new CSS
  class for a single-surface tweak.

## Photo system

- Storage bucket: `plant-photos` (constant `PLANT_PHOTOS_BUCKET` at `:961`).
- Cap: `PHOTO_CAP_PER_PLANT = 5`.
- Canonical delete: `deletePlantPhoto({id, storage_url, note_id})` — handles
  storage removal + `plant_photos` row delete + `notes.photo_url` null + in-memory
  `note.photoUrl` mutation.
- Upload: `uploadPlantPhoto(blob, plantId)` returns `{publicUrl, path}`.
- Compression: `compressImage(file, 1200, 0.8)` before upload.
- Thumbnails: `uploadPlantPhoto` also uploads a ~240 px copy at the same path
  with `.thumb.jpg` (made on the phone; no Supabase image transforms). Small
  `<img>`s use `thumbSrcAttrs(url)`, which falls back to the original when no
  thumbnail exists (photos from before Dec 2026, `test-assets/`). Full-screen
  views use the original. `removeStorageFiles()` deletes a photo's thumbnail
  with it — use it for any storage removal. Uploads are cached for a year.

## Unified thumbnail style

All photo thumbnails use a `1.5px solid #c8c8c8` border. Three size tiers:

- **Compact inline** (28 × 28, r6) — class `.activity-thumb-inline` in
  `src/style.css`. Used by: My Plants Recent Activity, Summary Recent Activity.
- **Standard inline** (36 × 36, r7) — inline `style="..."` on each `<img>`.
  Used by: Notes tab, Care Log.
- **Featured** (56 × 56, r8) — inline `style="..."` on each `<img>`. Used by:
  Edit Note photo row, Manage Photos rows, Add Note coach tip, Edit Note
  coach tip.

The two Recent Activity surfaces migrated to a shared CSS class in Brief #172;
every other surface still uses inline `style="..."` on the `<img>`, which
overrides the underlying CSS classes (`notes-tab-thumb`, `carelog-note-thumb`,
`manage-photos-thumb`, `add-note-coach-last-thumb`). Those class declarations
in `style.css` carry stale dimensions/colors and are dead on the surfaces that
override them — left in place, not relied on. To change a non-Recent-Activity
thumbnail, edit the inline `style` on the `<img>`, not the class.

## Conventions

- Briefs that say "do not touch X" mean it. Keep diffs minimal and ask if a
  change to a "do not touch" surface seems unavoidable.
- For UI changes, run `npm run dev` and exercise the flow before reporting
  done — type-check / build is necessary but not sufficient.
- Don't create planning or summary `.md` files unless asked. Conversation
  context + commit messages are the persistence layer.

## PostHog analytics

- Project token: `phc_krWWP8MENsyRqoG8QNe6xorFJRfwUiqG2GCsWgJNRVDH`
- API host: `https://us.i.posthog.com`
- Snippet is in `index.html` `<head>`. It is edited so `init()` only sets up
  the queueing stubs; the library loads when the app calls
  `window.__startPostHog()` after its first screen (in the
  `onAuthStateChange` handler), with an 8 s fallback. Calls made before that
  are queued and sent once it loads. Skipped entirely on localhost.
- `posthog.identify()` is called at the end of `loadFromSupabase()` and inside
  the empty-household early-return branch. Uses `currentUserId` as distinct ID.
  Properties: `display_name`, `household_id`, `household_name`.
- To fire a custom event anywhere in `src/app.js`:
  `posthog.capture('event_name', { property: value })`
- Do not call `posthog.identify()` anywhere else.

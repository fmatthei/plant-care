# Plant Care

A mobile-first PWA that a household shares to keep its plants alive: what needs
watering today, who already did it, and what's coming this week.

It's a single-page vanilla-JavaScript app (no framework) built with Vite, backed
by Supabase for the database, auth, photo storage and a handful of Edge
Functions. You install it to your phone's home screen and it behaves like an
app — including opening instantly with the last data it loaded while it
refreshes in the background.

## What it does

**Plants.** Each plant has a name, an emoji or a photo, and an optional arrival
date that drives a "days of care" counter.

**Tasks with real schedules.** Eight presets — watering, refill self-watering
pot, fertilize, check, repot, prune, check pests, rotate — plus custom tasks
with your own icon. Each task repeats in one of four ways:

| Schedule | Example |
| --- | --- |
| `interval` | every X days — 7 if unspecified. Counted from the last time it was done |
| `weekdays` | every Monday and Thursday |
| `yearly` | one date each year, e.g. repot in March |
| `one-off` | a single date, then it's done |

Tasks can be paused, assigned to a specific household member, and carry
free-text instructions.

**Caring tab.** Overdue and due-today tasks, what's already been done today, and
the next seven days. Swipe a row right to mark it done, left to skip just that
occurrence; a toast offers Undo either way. Marking something done well before
or after its due date asks whether the schedule itself should move.

**Notes and photos.** Free-text notes per plant, each able to carry a photo —
up to five photos per plant, compressed on the phone before upload, with
thumbnails generated alongside them. A plant's photos also play as a timeline
slideshow with pinch-zoom and swipe.

**Shared history.** A care log per plant and a household activity feed, both
filterable by member. Everyone sees who did what and when.

**Multiple households.** A member can belong to several and switch between
them. Each member has a display name, an avatar initial and a colour.

**Reminders, two ways.** Web push notifications (enabled per device), and a
calendar subscription — an ICS feed of your own tasks or the whole household's
that any calendar app can follow.

**Bilingual.** Full English and Spanish, switched from the menu.

## Running it locally

You need **Node 22** (what the production build uses) and access to a Supabase
project with this schema.

```bash
npm install
```

Create a `.env` in the repo root — it's git-ignored and must stay that way, this
repository is public:

```
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<the project's anon key>

# Only needed for the browser smoke test and mcp/check.js
QA_EMAIL=
QA_PASSWORD=
```

Then:

```bash
npm run dev     # http://localhost:5173
npm run build   # production bundle into dist/
```

Sign in with an email and password. **There is no self-serve signup into a
household:** an auth user also needs a row in `household_members`, or the app
stops at "Your account isn't associated with a household." Create that row in
Supabase Studio or via the admin tool (below).

Analytics (PostHog) is skipped entirely on `localhost`, so local use sends
nothing.

The Supabase CLI config in `supabase/config.toml` and the migrations in
`supabase/migrations/` describe the full stack if you want to run Postgres
locally; day-to-day development points `.env` at the hosted project instead.

### Tests

```bash
npm test          # vitest — date & recurrence logic, in six time zones. Under a second.
npm run test:smoke # Playwright — mark done → Undo → Skip in the browser
```

`npm test` is the one to run after touching anything date-related. The smoke
test drives the dev server with your installed Chrome against a shared QA
household in the **production** database, and restores the data it touched
afterwards.

## How it's structured

### Front end

No framework and no build-time templating. Screens are rendered by building HTML
strings and assigning `innerHTML`; every interactive element carries a
`data-action="..."` attribute and a single delegated listener (`handleEvent` in
`src/app.js`) dispatches on it.

```
index.html           # the only page — loads /src/app.js, the PostHog snippet, a boot spinner
src/app.js           # the app (~9,700 lines): state, data loading, every screen and sheet
src/dates.js         # date & recurrence maths — pure, tested, the source of truth
src/i18n.js          # English + Spanish strings, t() / tn() / displayLocale()
src/constants.js     # preset tasks, care icons, poll timings, VAPID public key
src/devtools.js      # admin-only seed/debug panel (long-press the build stamp in the menu)
src/photoZoom.js     # pinch / pan / double-tap / swipe gestures for photos
src/swipeRows.js     # swipe a Caring row: right = Done, left = Skip this time
src/style.css        # all styles
public/sw.js         # service worker — app-shell cache
public/manifest.json # PWA manifest and icons
```

There are three top-level views (`state.view`: `home`, `plant`,
`manage-households`). Home has two tabs, **My Plants** and **Caring** — note
that Caring is `activeTab === 'schedule'` internally and is drawn by
`renderSchedule()`. Plant detail has Summary / Tasks / Notes / Care Log.
Everything transient lives in one bottom sheet (`openSheet()` / `closeSheet()`),
with the hamburger menu as a separate panel.

### Backend

Supabase: Postgres with row-level security, Auth (email + password), Storage
(the `plant-photos` bucket) and Deno Edge Functions. The browser talks to
Postgres directly through `@supabase/supabase-js`; RLS is what scopes every
query to the signed-in user's households.

Main tables — `households`, `household_members`, `plants`, `tasks` (its
`recurrence` column is JSONB: `{type, every, unit, days}`), `care_log`, `notes`,
`plant_photos`, `push_subscriptions`. Deletes are soft everywhere: rows get a
`deleted_at` and queries filter on it.

Edge Functions, each self-contained in `supabase/functions/<name>/index.ts`:

| Function | What it's for |
| --- | --- |
| `get-calendar-feed` | the public ICS feed (per member or per household); no JWT. Its date/ICS helpers live in `logic.ts` |
| `notify-care-log` | sends web push to the rest of the household when someone logs care |
| `mcp` | remote MCP server, so Claude can read and update plant care as the signed-in user over OAuth 2.1 |
| `reset-household`, `reset-user`, `set-admin-status` | admin-tool endpoints — service role, gated on an admin claim |

### The date logic, and why it has two copies

`computeNextDue()` in `src/dates.js` decides when anything is next due, and
`supabase/functions/get-calendar-feed/logic.ts` is a TypeScript port of it that
the calendar feed and the MCP function use. **The two must stay in sync** —
`tests/date-cases.js` holds one set of cases that `npm test` runs against both.

Two conventions keep time zones from breaking it: dates are stored and computed
as `YYYY-MM-DD` via the `en-CA` locale, and every date string is anchored at
noon (`new Date(str + 'T12:00:00')`) rather than parsed as UTC midnight. The
tests re-run in zones from UTC+14 to UTC−8 because that's where the off-by-a-day
bugs used to live.

### Opening instantly, and offline

Two separate mechanisms:

- `public/sw.js` caches the app shell and serves the saved page immediately
  while fetching a fresh copy for next time (stale-while-revalidate). A new
  deploy therefore reaches a phone on its *second* launch. Hashed `/assets/*`
  are cache-first; Supabase and PostHog requests pass straight through.
- `src/app.js` writes a snapshot of the loaded household data to localStorage
  and paints it right away on reopen, with an "Updating…" pill, while the real
  load runs. Only navigation and viewing actions are allowed in that state —
  nothing that writes.

### Also in the repo

- `admin/` — a standalone backoffice (its own Vite project on port 5174,
  reusing the root `.env`): households, members, admin status, data resets.
- `mcp/` — a local stdio MCP server prototype that signs in as one user, so
  Claude Desktop/Code can query plant care over the same RLS rules.
- `docs/` — translation worksheets and a design note or two.
- `app.js`, `config.js` and `style.css` **at the repo root** are pre-Vite
  leftovers. They are not loaded by anything — don't edit them. The live files
  are the ones under `src/`.
- `design-system-audit.txt`, `extract-design-tokens.py` — one-off analysis.

## Deploying

The front end deploys to Netlify: `npm run build`, publish `dist/`.
`netlify.toml` skips the build entirely unless something the site is built from
changed, serves `/assets/*` as immutable for a year while keeping `index.html`
`no-cache`, and rewrites `/oauth/consent` to the single page.

Edge Functions deploy separately with `supabase functions deploy <name>`.
`notify-care-log` needs `VAPID_SUBJECT`, `VAPID_PUBLIC_KEY` and
`VAPID_PRIVATE_KEY` set as function secrets, and `npm:` imports in functions are
pinned deliberately — an unpinned `web-push` once broke the function when a new
major shipped.

## Working on it

`CLAUDE.md` is the detailed working guide: the date invariants above in full,
the QA account and how to verify changes in a real browser, the UI patterns
(event delegation, sheets, thumbnail tiers), the photo system, and the
conventions this codebase actually follows. Read it before changing date logic,
photos or the service worker.

## License

Copyright (c) 2026 Fernando Matthei. All rights reserved.

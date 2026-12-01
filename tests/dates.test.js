// Date logic tests. The same cases run against the app's copy (src/dates.js)
// and the calendar feed's copy (supabase/functions/get-calendar-feed/logic.ts),
// in several time zones, including UTC+13/+14 where toISOString() dates used to
// come out a day early (B16).
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import * as app from '../src/dates.js';
import * as feed from '../supabase/functions/get-calendar-feed/logic.ts';
import { NEXT_DUE_CASES, TODAY, rowToAppTask } from './date-cases.js';

const ZONES = [
  'America/Santiago',   // where the household is (UTC−3/−4)
  'Europe/Madrid',      // UTC+1/+2
  'UTC',                // what Supabase Edge Functions run in
  'America/Los_Angeles',// UTC−7/−8
  'Pacific/Auckland',   // UTC+12/+13
  'Pacific/Kiritimati', // UTC+14
];

// The app's "today" is the device's local date; the feed's is Santiago's.
const atLocalNoon = (date) => new Date(`${date}T12:00:00`);
const atSantiagoNoon = (date) => new Date(`${date}T16:00:00Z`); // 12:00 or 13:00 in Santiago

const originalTz = process.env.TZ;
afterAll(() => { process.env.TZ = originalTz; });
afterEach(() => { vi.useRealTimers(); });

function setToday(date, which) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(which === 'feed' ? atSantiagoNoon(date) : atLocalNoon(date));
}

for (const zone of ZONES) {
  describe(`in ${zone}`, () => {
    beforeAll(() => { process.env.TZ = zone; });

    describe('computeNextDue', () => {
      for (const c of NEXT_DUE_CASES) {
        it(`app: ${c.name}`, () => {
          setToday(c.today, 'app');
          expect(app.todayStr()).toBe(c.today);
          expect(app.computeNextDue(rowToAppTask(c.row))).toBe(c.expected);
        });
        it(`feed: ${c.name}`, () => {
          setToday(c.today, 'feed');
          expect(feed.todayStr()).toBe(c.today);
          expect(feed.computeNextDue(c.row)).toBe(c.expected);
        });
      }
    });

    describe('addDays', () => {
      const cases = [
        ['2026-12-01', 1, '2026-12-02'],
        ['2026-12-01', -1, '2026-11-30'],
        ['2026-12-31', 1, '2027-01-01'],
        ['2028-02-28', 1, '2028-02-29'],
        ['2027-02-28', 1, '2027-03-01'],
        ['2026-09-05', 1, '2026-09-06'],   // Chile DST start
        ['2026-04-04', 1, '2026-04-05'],   // Chile DST end
        ['2026-03-28', 1, '2026-03-29'],   // Spain DST start
        ['2026-09-26', 1, '2026-09-27'],   // New Zealand DST start
        ['2026-01-01', 365, '2027-01-01'],
        ['2026-12-01', 0, '2026-12-01'],
      ];
      for (const [from, n, expected] of cases) {
        it(`${from} + ${n} = ${expected}`, () => {
          expect(app.addDays(from, n)).toBe(expected);
          expect(feed.addDays(from, n)).toBe(expected);
        });
      }
    });

    it('daysBetween counts calendar days across DST changes', () => {
      for (const impl of [app, feed]) {
        expect(impl.daysBetween('2026-09-05', '2026-09-07')).toBe(2);
        expect(impl.daysBetween('2026-04-03', '2026-04-06')).toBe(3);
        expect(impl.daysBetween('2026-12-01', '2026-11-28')).toBe(-3);
        expect(impl.daysBetween('2026-01-01', '2027-01-01')).toBe(365);
      }
    });

    it('nextYearlyOccurrence keeps the month and day', () => {
      for (const impl of [app, feed]) {
        expect(impl.nextYearlyOccurrence(12, 25, '2026-12-01')).toBe('2026-12-25');
        expect(impl.nextYearlyOccurrence(1, 1, '2026-12-01')).toBe('2027-01-01');
        expect(impl.nextYearlyOccurrence(2, 29, '2028-01-01')).toBe('2028-02-29');
        expect(impl.nextYearlyOccurrence(2, 29, '2026-01-01')).toBe('2026-03-01');
      }
    });

    it('getMondayOfWeek and getSundayOfWeek', () => {
      expect(app.getMondayOfWeek('2026-12-01')).toBe('2026-11-30');   // Tue → Mon
      expect(app.getMondayOfWeek('2026-12-06')).toBe('2026-11-30');   // Sun → previous Mon
      expect(app.getMondayOfWeek('2026-11-30')).toBe('2026-11-30');
      expect(app.getMondayOfWeek('2027-01-01')).toBe('2026-12-28');   // across the year
      expect(app.getSundayOfWeek('2026-12-01')).toBe('2026-11-29');
      expect(app.getSundayOfWeek('2026-12-06')).toBe('2026-12-06');
      expect(app.getSundayOfWeek('2027-01-02')).toBe('2026-12-27');
    });

    // The app's Upcoming list (taskOccursOnDate) and the calendar feed
    // (enumerateOccurrences) must show a task on the same days.
    describe('app Upcoming and calendar feed agree on which days a task occurs', () => {
      const rows = [
        { recurrence: { type: 'interval', every: 3 }, last_done: '2026-11-30' },
        { recurrence: { type: 'interval', every: 1 }, last_done: '2026-11-30' },
        { recurrence: { type: 'interval', every: 4 }, last_done: '2026-11-20' },   // overdue
        { recurrence: { type: 'interval' }, last_done: '2026-11-30' },             // B17
        { recurrence: { type: 'interval', every: 5 }, next_due_override: '2026-12-04' },
        { recurrence: { type: 'weekdays', days: [1, 3, 5] } },
        { recurrence: { type: 'weekdays', days: [2] }, last_done: TODAY },
        { recurrence: { type: 'weekdays', days: [6] }, next_due_override: '2026-12-09' },
        { recurrence: { type: 'one-off' } },
        { recurrence: { type: 'one-off' }, next_due_override: '2026-12-09' },
        { recurrence: { type: 'one-off' }, last_done: '2026-11-30' },
      ];
      for (const row of rows) {
        it(JSON.stringify(row), () => {
          const until = '2026-12-15';
          setToday(TODAY, 'feed');
          const fromFeed = feed.enumerateOccurrences(row, { until });
          setToday(TODAY, 'app');
          const task = rowToAppTask(row);
          const fromApp = [];
          for (let i = 0; i <= 30; i++) {           // 2026-11-15 … 2026-12-15
            const d = app.addDays('2026-11-15', i);
            if (app.taskOccursOnDate(task, d)) fromApp.push(d);
          }
          expect(fromApp).toEqual(fromFeed);
        });
      }
    });
  });
}

describe('calendar feed: windowed occurrences', () => {
  beforeAll(() => { process.env.TZ = 'UTC'; });

  it('weekday tasks linger for the 2 days before today, but not before last done', () => {
    setToday(TODAY, 'feed');
    const row = { recurrence: { type: 'weekdays', days: [0, 1] }, last_done: '2026-11-29' };
    // Sun 29 was done, Mon 30 was missed, next is Sun 6
    expect(feed.enumerateOccurrences(row, { from: '2026-11-29', until: '2026-12-07' }))
      .toEqual(['2026-11-30', '2026-12-06', '2026-12-07']);
  });

  it('yearly tasks are listed even when months away', () => {
    setToday(TODAY, 'feed');
    const row = { recurrence: { type: 'yearly', month: 6, day: 1 } };
    expect(feed.enumerateOccurrences(row, { until: '2026-12-15' })).toEqual(['2027-06-01']);
  });

  it('a done one-off task is not listed', () => {
    setToday(TODAY, 'feed');
    expect(feed.enumerateOccurrences({ recurrence: { type: 'one-off' }, last_done: TODAY }, { until: '2026-12-15' }))
      .toEqual([]);
  });

  it('floatingDateTime rolls across midnight', () => {
    expect(feed.floatingDateTime('2026-12-31', '23:45', 30)).toBe('20270101T001500');
    expect(feed.floatingDateTime('2026-12-01', '20:00', 0)).toBe('20261201T200000');
  });
});

describe('calendar feed: line folding (RFC 5545)', () => {
  const bytes = (s) => new TextEncoder().encode(s).length;
  const unfold = (s) => s.replace(/\r\n /g, '');

  it('leaves short lines alone', () => {
    expect(feed.foldIcsLine('SUMMARY:Water')).toBe('SUMMARY:Water');
    const exactly75 = 'X'.repeat(75);
    expect(feed.foldIcsLine(exactly75)).toBe(exactly75);
  });

  it('folds long lines to at most 75 bytes each, and unfolds back to the original', () => {
    const line = 'DESCRIPTION:' + 'Watering · Monstera deliciosa\\n'.repeat(12);
    const folded = feed.foldIcsLine(line);
    for (const physical of folded.split('\r\n')) expect(bytes(physical)).toBeLessThanOrEqual(75);
    expect(folded.split('\r\n').slice(1).every((l) => l.startsWith(' '))).toBe(true);
    expect(unfold(folded)).toBe(line);
  });

  it('never splits an emoji or an escape', () => {
    const line = 'SUMMARY:' + '🌿\\,'.repeat(40);
    const folded = feed.foldIcsLine(line);
    expect(unfold(folded)).toBe(line);
    for (const physical of folded.split('\r\n')) {
      expect(bytes(physical)).toBeLessThanOrEqual(75);
      expect(physical).not.toMatch(/�/);
      expect(physical.trimStart().startsWith(',')).toBe(false); // "\," kept together
    }
  });

  it('buildIcs joins with CRLF', () => {
    expect(feed.buildIcs(['BEGIN:VCALENDAR', 'END:VCALENDAR'])).toBe('BEGIN:VCALENDAR\r\nEND:VCALENDAR');
  });
});

describe('calendar feed: ETag', () => {
  const base = ['BEGIN:VEVENT', 'DTSTAMP:20261201T120000Z', 'SUMMARY:🪴 Fern — Water', 'END:VEVENT'];

  it('ignores DTSTAMP but changes with content', async () => {
    const a = await feed.feedEtag(base);
    const b = await feed.feedEtag(base.map((l) => l.startsWith('DTSTAMP') ? 'DTSTAMP:20261202T080000Z' : l));
    const c = await feed.feedEtag(base.map((l) => l.startsWith('SUMMARY') ? 'SUMMARY:🪴 Fern — Mist' : l));
    expect(a).toMatch(/^W\/"[0-9a-f]{32}"$/);
    expect(b).toBe(a);
    expect(c).not.toBe(a);
  });

  it('matches If-None-Match with or without W/, in a list, or *', () => {
    const tag = 'W/"abc"';
    expect(feed.etagMatches(null, tag)).toBe(false);
    expect(feed.etagMatches('W/"abc"', tag)).toBe(true);
    expect(feed.etagMatches('"abc"', tag)).toBe(true);
    expect(feed.etagMatches('"x", W/"abc"', tag)).toBe(true);
    expect(feed.etagMatches('*', tag)).toBe(true);
    expect(feed.etagMatches('W/"abd"', tag)).toBe(false);
  });
});

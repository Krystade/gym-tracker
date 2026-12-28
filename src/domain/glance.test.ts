import { describe, expect, it } from 'vitest';
import { addDays } from './analytics';
import {
  badgeCount, behindMuscles, calendarEvents, DEFAULT_MINUTES, gymDueToday, gymTitle, PHOTO_MARGIN, PHOTO_TITLE, photoDueDates, photoStart, plannedToday, usualLength, usualStart,
  type CalIn, type PlanIn,
} from './glance';
import { parseEvents, CAL_DAYS } from './ics';
import { MUSCLES, type Muscle } from './muscles';
import { photoDayDue, type PhotoMeta } from './photos';
import { localSun } from './sun';
import { defaultProfile, type Profile, type Tier } from './profile';
import type { Program, Slot } from './program';
import type { SetEntry } from './types';

// The icon badge's count and the calendar feed's events (domain/glance). Synthetic logs only; no personal data.

const TODAY = '2026-12-09'; // a Wednesday
/** `n` sets of a lift on `date` from `hh`:00 UTC, three minutes apart. */
const sets = (date: string, exercise: string, n = 3, hh = 17, extra: Partial<SetEntry> = {}): SetEntry[] =>
  Array.from({ length: n }, (_, k) => ({
    id: `t|${date}|${exercise}|${k + 1}`, date, seq: k, loggedAt: new Date(Date.parse(`${date}T${String(hh).padStart(2, '0')}:00:00Z`) + k * 180e3).toISOString(),
    exercise, setNo: k + 1, weight: 50, reps: 10, flags: [], source: 'test', rir: 2, ...extra,
  }));
const slot = (exercise: string, n = 3): Slot => ({ exercise, sets: n, repMin: 8, repMax: 12 });
const program: Program = {
  key: 'program', perSession: 12, createdAt: '',
  days: [{ name: 'Arms', slots: [slot('Barbell Curl'), slot('Triceps Pushdown')] }, { name: 'Shoulders', slots: [slot('Lateral Raise'), slot('Rear Delt Fly')] }],
};
const profile = (goal = 3): Profile => {
  const p = defaultProfile();
  const tiers = { ...p.tiers } as Record<Muscle, Tier>;
  for (const m of MUSCLES) tiers[m] = 4;
  tiers.Biceps = 1; tiers.Triceps = 1; tiers['Side Delts'] = 2; tiers['Rear Delts'] = 2; tiers.Chest = 3;
  return { ...p, weeklyGoal: goal, tiers };
};
const planIn = (entries: SetEntry[], extra: Partial<PlanIn> = {}): PlanIn => ({
  entries, body: [], program, plans: [], profile: profile(), quick: null, today: TODAY, tz: 'UTC', tapped: null, ...extra,
});
const photo = (date: string): PhotoMeta => ({ id: `p-${date}`, date, pose: 'front', variant: 'relaxed', width: 3, height: 4, addedAt: `${date}T08:00:00Z` });

describe('the icon badge', () => {
  it('counts one for a gym day due and one for photos due', () => {
    expect(badgeCount({ gym: false, photo: false })).toBe(0);
    expect(badgeCount({ gym: true, photo: false })).toBe(1);
    expect(badgeCount({ gym: false, photo: true })).toBe(1);
    expect(badgeCount({ gym: true, photo: true })).toBe(2);
  });
  it('reads the plan as the READY tile does: a training day, not a met goal or a rest day', () => {
    const go = { kind: 'go', why: 'plan' };
    expect(plannedToday({ verdict: go, plan: { days: [{ train: true }] } })).toBe(true);
    expect(plannedToday({ verdict: { kind: 'rest', why: 'plan-rest' }, plan: { days: [{ train: false }] } })).toBe(false);
    expect(plannedToday({ verdict: { kind: 'go', why: 'goal-met' }, plan: { days: [{ train: true }] } })).toBe(false);
    // No plan (the planner failed): the verdict alone.
    expect(plannedToday({ verdict: go, plan: null })).toBe(true);
    expect(plannedToday({ verdict: { kind: 'rest', why: 'plan-rest' }, plan: null })).toBe(false);
  });
  it('a gym day is due until a lift set is logged today; cardio or a warm-up alone leaves it due', () => {
    // Nothing logged yet: a layoff, always a go, so today trains.
    expect(gymDueToday(planIn([]))).toBe(true);
    expect(gymDueToday(planIn(sets(TODAY, 'Barbell Curl', 1)))).toBe(false);
    expect(gymDueToday(planIn(sets(TODAY, 'Barbell Curl', 1, 17, { flags: ['warmup'] })))).toBe(true);
    expect(gymDueToday(planIn(sets(TODAY, 'Treadmill', 1, 17, { flags: ['cardio'], weight: 0, reps: null, minutes: 20 } as Partial<SetEntry>)))).toBe(false);
  });
  it('is not due once the week’s goal is met before today', () => {
    // Goal 2, met Monday and Tuesday: today's verdict is goal-met.
    const log = [...sets('2026-12-07', 'Barbell Curl'), ...sets('2026-12-08', 'Lateral Raise'), ...sets('2026-12-01', 'Barbell Curl'), ...sets('2026-12-03', 'Lateral Raise')];
    expect(gymDueToday(planIn(log, { profile: profile(2) }))).toBe(false);
  });
  it('photos are due as the photo-day line says (photoDayDue)', () => {
    const metas = [photo('2026-11-25')];
    expect(photoDayDue(metas, TODAY, 14) != null).toBe(true);
    expect(photoDueDates(metas, TODAY, 14)[0]).toBe(TODAY);
    expect(photoDayDue(metas, TODAY, 28)).toBeNull();
    expect(photoDueDates(metas, TODAY, 28)[0]).not.toBe(TODAY);
  });
});

describe('photo days in the feed', () => {
  it('the first due day from the photo-day rule, then every `every` days, within 14 days', () => {
    expect(photoDueDates([photo('2026-11-30')], TODAY, 14)).toEqual(['2026-12-14']);
    expect(photoDueDates([photo('2026-11-30')], TODAY, 7)).toEqual(['2026-12-09', '2026-12-16']);
    // Overdue: today.
    expect(photoDueDates([photo('2026-10-01')], TODAY, 14)).toEqual(['2026-12-09']);
    // "Not now" puts it off; taken today, the next is `every` on.
    expect(photoDueDates([photo('2026-11-30')], TODAY, 7, '2026-12-12')).toEqual(['2026-12-12', '2026-12-19']);
    expect(photoDueDates([photo(TODAY)], TODAY, 7)).toEqual(['2026-12-16']);
    // Off, or no photos yet (no habit to keep): none.
    expect(photoDueDates([photo('2026-11-30')], TODAY, 0)).toEqual([]);
    expect(photoDueDates([], TODAY, 14)).toEqual([]);
    for (const d of photoDueDates([photo('2026-11-30')], TODAY, 7)) expect(d < addDays(TODAY, CAL_DAYS)).toBe(true);
  });
});

describe('when and how long', () => {
  const at = (date: string, min: number | null) => ({ date, min });
  it('his usual start that weekday (3 or more in 12 weeks), else any day’s (8 weeks), to the quarter hour; else none', () => {
    const weds = ['2026-11-18', '2026-11-25', '2026-12-02'].map((d) => at(d, 18 * 60 + 5));
    const others = ['2026-11-30', '2026-12-01', '2026-12-04', '2026-12-07'].map((d) => at(d, 7 * 60 + 50));
    expect(usualStart([...weds, ...others], '2026-12-16', TODAY)).toBe(18 * 60); // a Wednesday: Wednesdays' 18:05 → 18:00
    expect(usualStart([...weds, ...others], '2026-12-10', TODAY)).toBe(7 * 60 + 45); // a Thursday: every day's median 07:50 → 07:45
    expect(usualStart([at('2026-12-01', 600), at('2026-12-02', null)], '2026-12-10', TODAY)).toBeNull();
    expect(usualStart([...weds.map((s) => ({ ...s, min: 23 * 60 + 59 }))], '2026-12-16', TODAY)).toBe(23 * 60 + 45);
  });
  it('his usual session length with three timed sessions, else 60 minutes', () => {
    expect(usualLength([], TODAY)).toBe(DEFAULT_MINUTES);
    const log = ['2026-12-01', '2026-12-03', '2026-12-05'].flatMap((d) => sets(d, 'Barbell Curl', 16));
    const n = usualLength(log, TODAY);
    expect(n).not.toBe(DEFAULT_MINUTES);
    expect(n).toBeGreaterThanOrEqual(45);
    expect(n).toBeLessThanOrEqual(50);
  });
});

describe('a gym day’s title', () => {
  it('names up to 3 muscles furthest under their range, only those the day trains, never priority 4', () => {
    const p = profile();
    // Ranges' low ends: P1 12, P2 10, P3 4.
    expect(behindMuscles({ Biceps: 11, Triceps: 0, 'Side Delts': 0, 'Rear Delts': 9, Chest: 0 }, p, null)).toEqual(['Triceps', 'Side Delts', 'Chest']);
    expect(behindMuscles({ Biceps: 11, Triceps: 0 }, p, { Biceps: 3, Triceps: 3, Quads: 3 })).toEqual(['Triceps', 'Biceps']);
    expect(behindMuscles({ Biceps: 12, Triceps: 12 }, p, { Biceps: 3, Triceps: 3 })).toEqual([]);
    expect(behindMuscles({}, p, { Quads: 6 })).toEqual([]);
    expect(gymTitle(['Triceps', 'Biceps'])).toBe('Gym · triceps, biceps behind');
    expect(gymTitle(['Side Delts'])).toBe('Gym · side delts behind');
    expect(gymTitle([])).toBe('Gym');
  });
});

describe('photoStart', () => {
  const sun = { rise: 6 * 60 + 49, set: 16 * 60 + 44 };
  it('keeps his usual start inside the light, else the nearer edge to the quarter hour inside it', () => {
    expect(photoStart(9 * 60, sun)).toBe(9 * 60);
    expect(photoStart(15 * 60 + 45, sun)).toBe(15 * 60 + 45); // ends 16:00, 44 min before sunset
    expect(photoStart(18 * 60, sun)).toBe(15 * 60 + 45); // last start: 16:44 − 30 − 15 = 15:59 → 15:45
    expect(photoStart(5 * 60, sun)).toBe(7 * 60 + 30); // first start: 06:49 + 30 = 07:19 → 07:30
    expect(photoStart(18 * 60, null)).toBe(18 * 60); // no place for the zone: his usual start
    expect(photoStart(12 * 60, { rise: 11 * 60 + 50, set: 12 * 60 + 40 })).toBe(12 * 60 + 15); // too short a day: midday
  });
});

describe('calendarEvents', () => {
  // Three weeks of Monday/Wednesday/Friday at 17:00 UTC.
  const days = ['2026-11-16', '2026-11-18', '2026-11-20', '2026-11-23', '2026-11-25', '2026-11-27', '2026-11-30', '2026-12-02', '2026-12-04', '2026-12-07'];
  const log = days.flatMap((d, i) => (i % 2 ? [...sets(d, 'Lateral Raise'), ...sets(d, 'Rear Delt Fly')] : [...sets(d, 'Barbell Curl'), ...sets(d, 'Triceps Pushdown')]));
  const input = (extra: Partial<CalIn> = {}): CalIn => ({ ...planIn(log), photos: [photo('2026-11-30')], photoEvery: 7, ...extra });

  it('times every event, inside the next 14 days, with titles only', () => {
    const ev = calendarEvents(input());
    const end = addDays(TODAY, CAL_DAYS);
    expect(ev.length).toBeGreaterThan(0);
    for (const e of ev) {
      expect(e.date >= TODAY && e.date < end).toBe(true);
      expect(e.at).toMatch(/^\d{2}:\d{2}$/);
      expect(e.kind === 'photo' ? e.title === PHOTO_TITLE : /^Gym( · [a-z ,]+ behind)?$/.test(e.title)).toBe(true);
    }
    // Only these keys leave the phone.
    for (const e of ev) expect(Object.keys(e).every((k) => ['kind', 'date', 'at', 'mins', 'title', 'alarm'].includes(k))).toBe(true);
    // What the Worker reads back is what was sent.
    expect(parseEvents(JSON.stringify(ev))).toEqual(ev);
  });
  it('photo days: 15 minutes with an alert, at his usual start', () => {
    const ph = calendarEvents(input()).filter((e) => e.kind === 'photo');
    expect(ph.map((e) => e.date)).toEqual(['2026-12-09', '2026-12-16']);
    for (const e of ph) expect(e).toMatchObject({ mins: 15, alarm: true, at: '17:00' });
  });
  it('photo days at 9:00 with no times in the log; gym days an hour', () => {
    const untimed = log.map(({ loggedAt: _, ...e }) => e);
    const ev = calendarEvents(input({ entries: untimed }));
    expect(ev.filter((e) => e.kind === 'photo').every((e) => e.at === '09:00')).toBe(true);
    expect(ev.filter((e) => e.kind === 'gym').every((e) => e.at === '09:00' && e.mins === 60)).toBe(true);
  });
  it('gym days from the week plan: about his goal each week, at his usual start, none on a day already past', () => {
    const gym = calendarEvents(input()).filter((e) => e.kind === 'gym');
    expect(gym.length).toBeGreaterThanOrEqual(4);
    expect(gym.every((e) => e.at === '17:00')).toBe(true);
    const thisWeek = gym.filter((e) => e.date < '2026-12-14').length;
    expect(thisWeek).toBeLessThanOrEqual(2); // goal 3, Monday done
    expect(new Set(gym.map((e) => e.date)).size).toBe(gym.length);
  });
  it('photo days move into daylight (owner): an evening habit comes forward to end 30 minutes before sunset', () => {
    // 01:00 UTC the next day is 17:00 that evening in Los Angeles, after a December sunset (about 16:45).
    const evening = days.flatMap((d) => sets(d, 'Barbell Curl', 3, 1).map((e) => ({ ...e, loggedAt: new Date(Date.parse(e.loggedAt!) + 864e5).toISOString() })));
    const ph = calendarEvents(input({ entries: evening, tz: 'America/Los_Angeles' })).filter((e) => e.kind === 'photo');
    expect(ph.length).toBeGreaterThan(0);
    for (const e of ph) {
      const sun = localSun(e.date, 'America/Los_Angeles')!;
      const [h, mm] = e.at.split(':').map(Number);
      expect(h * 60 + mm + 15).toBeLessThanOrEqual(sun.set - PHOTO_MARGIN);
      expect(h * 60 + mm + 15).toBeGreaterThan(sun.set - PHOTO_MARGIN - 15);
    }
    // A morning habit in daylight stays as it is: 17:00 UTC is 09:00 there.
    const morning = calendarEvents(input({ tz: 'America/Los_Angeles' })).filter((e) => e.kind === 'photo');
    expect(morning.every((e) => e.at === '09:00')).toBe(true);
  });
  it('opened after today’s photo slot: today’s photos go to tomorrow, the rest every `every` days from there', () => {
    const due = (nowMin?: number) => calendarEvents(input({ photos: [photo('2026-11-25')], nowMin })).filter((e) => e.kind === 'photo');
    expect(due().map((e) => e.date)).toEqual(['2026-12-09', '2026-12-16']); // 17:00 slot, no clock: as before
    expect(due(16 * 60).map((e) => e.date)).toEqual(['2026-12-09', '2026-12-16']); // before the slot
    expect(due(17 * 60 + 14).map((e) => e.date)).toEqual(['2026-12-09', '2026-12-16']); // during it
    expect(due(17 * 60 + 15).map((e) => e.date)).toEqual(['2026-12-10', '2026-12-17']); // over
    // Not due today: the clock changes nothing.
    expect(calendarEvents(input({ photos: [photo('2026-12-05')], nowMin: 23 * 60 })).filter((e) => e.kind === 'photo').map((e) => e.date)).toEqual(['2026-12-12', '2026-12-19']);
  });
  it('off photos and an empty log still plan, never throw', () => {
    expect(() => calendarEvents({ ...planIn([]), photos: [], photoEvery: 0 })).not.toThrow();
    expect(calendarEvents({ ...planIn([]), photos: [], photoEvery: 0 }).every((e) => e.kind === 'gym')).toBe(true);
  });
});

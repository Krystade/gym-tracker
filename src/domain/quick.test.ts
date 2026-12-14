import { describe, expect, it } from 'vitest';
import type { SetEntry } from './types';
import { MUSCLES, muscleVector, type Muscle } from './muscles';
import { defaultProfile, type Profile } from './profile';
import { DEFAULT_PICK, fillScore, nextDay, quickDay, rotationOf, type DayPlan, type Program } from './program';

let seq = 0;
const s = (date: string, exercise: string): SetEntry => ({
  id: `q|${date}|${exercise}|${seq}`, date, seq: seq++, exercise, setNo: 1, weight: 50, reps: 10, flags: [], source: 't',
});
const TODAY = '2026-10-05';
const days = (n: number) => new Date(Date.UTC(2026, 9, 5 - n)).toISOString().slice(0, 10);
const trains = (ex: string, m: Muscle) => muscleVector(ex)?.[m] === 1;
const upTo = (n: number) => (slots: { sets: number }[]) => slots.reduce((a, x) => a + x.sets, 0) <= n;
// Every muscle trained ten days ago (outside the week), so recency decides only what the test changes.
const allTrained = (ago = 10) => MUSCLES.map((m) => s(days(ago), DEFAULT_PICK[m]));

describe('quickDay', () => {
  it('skips what this week already trained', () => {
    // Monday to Wednesday of the week of Thursday 2026-10-08.
    const week = ['2026-10-05', '2026-10-06', '2026-10-07'].flatMap((d) => Array.from({ length: 6 }, () => s(d, 'Machine Chest Press')));
    const day = quickDay(defaultProfile(), [...allTrained(), ...week], '2026-10-08', upTo(8));
    expect(day.length).toBeGreaterThan(0);
    expect(day.some((x) => trains(x.exercise, 'Chest'))).toBe(false);
  });

  it('weighs priorities: a priority-1 muscle comes before a priority-4 one', () => {
    const p: Profile = { ...defaultProfile(), tiers: { ...defaultProfile().tiers, Quads: 1, Biceps: 4 } };
    const [first] = quickDay(p, allTrained(), TODAY, upTo(2));
    expect(trains(first.exercise, 'Quads')).toBe(true);
  });

  it('breaks a tie with whatever was trained longest ago', () => {
    const log = [...allTrained(10).filter((e) => !trains(e.exercise, 'Calves')), s(days(30), DEFAULT_PICK.Calves)];
    const [first] = quickDay(defaultProfile(), log, TODAY, upTo(2));
    expect(trains(first.exercise, 'Calves')).toBe(true);
  });

  it('fills the time it is given, in pairs of sets', () => {
    const day = quickDay(defaultProfile(), allTrained(), TODAY, upTo(9));
    expect(day.reduce((a, x) => a + x.sets, 0)).toBe(8);
    expect(day.every((x) => x.sets % 2 === 0 && x.repMin > 0)).toBe(true);
  });

  it('ignores the day’s own sets, so the plan holds while you work through it', () => {
    const base = quickDay(defaultProfile(), allTrained(), TODAY, upTo(8));
    const after = quickDay(defaultProfile(), [...allTrained(), s(TODAY, base[0].exercise), s(TODAY, base[0].exercise)], TODAY, upTo(8));
    expect(after).toEqual(base);
  });
  it('keepDone: sets done today stay in the day, count for the week, and the size asked is what is left (owner, 2026-12-13)', () => {
    const base = quickDay(defaultProfile(), allTrained(), TODAY, upTo(8));
    // Two sets of a lift the plan wouldn't pick now: it stays, first, with at least those 2.
    const other = 'Hip Thrust';
    expect(base.some((x) => x.exercise === other)).toBe(false);
    const log = [...allTrained(), s(TODAY, other), s(TODAY, other)];
    const kept = quickDay(defaultProfile(), log, TODAY, upTo(8), { keepDone: true });
    expect(kept[0]).toMatchObject({ exercise: other });
    expect(kept[0].sets).toBeGreaterThanOrEqual(2);
    // The 8 asked for are on top of the 2 done.
    expect(kept.reduce((a, x) => a + x.sets, 0) - 2).toBeLessThanOrEqual(8);
    expect(kept.reduce((a, x) => a + x.sets, 0)).toBeGreaterThan(8);
    // Without it, today's sets are left out, as before.
    expect(quickDay(defaultProfile(), log, TODAY, upTo(8))).toEqual(base);
  });
});

describe('a quick day and the rotation', () => {
  const program: Program = { key: 'program', perSession: 4, createdAt: '', days: [{ name: 'Day A', slots: [] }, { name: 'Day B', slots: [] }] };
  it('leaves the next program day where it was', () => {
    const plans: DayPlan[] = [
      { key: 'day:a', date: days(3), day: 0, skips: [], swaps: {} },
      { key: 'day:q', date: days(1), day: 1, skips: [], swaps: {}, quick: 20, slots: [] },
    ];
    expect(nextDay(program, plans, [s(days(3), 'Leg Press'), s(days(1), 'Cable Curl')], TODAY)).toBe(1);
  });
});

// Owner, 2026-11-21: minimums first, the cheapest to finish by priority first (a muscle 2 sets from its minimum beats one 6 sets
// from it at 50 %), a minimum of 0 done at once; once every minimum is met, toward the maximums the same way. The calendar week.
describe('quickDay fills the cheapest minimum first (owner, 2026-11-21)', () => {
  const THU = '2026-10-08', MON = '2026-10-05', SUN = '2026-10-04';
  const only = (t: Partial<Record<Muscle, 1 | 2 | 3 | 4>>, targets: Partial<Profile['targets']> = {}): Profile => {
    const p = defaultProfile();
    return { ...p, tiers: Object.fromEntries(MUSCLES.map((m) => [m, t[m] ?? 4])) as Profile['tiers'], targets: { ...p.targets, 1: [12, 20], 2: [10, 14], ...targets } };
  };
  const sets = (date: string, ex: string, n: number) => Array.from({ length: n }, () => s(date, ex));
  it('2 sets from its minimum beats 6 sets from it at 50 % (the owner’s example)', () => {
    // Biceps 10 of 12 this week (2 to go), Triceps 6 of 12 (50 %, 6 to go): room for one pair.
    const log = [...sets('2026-10-05', 'Cable Curl', 5), ...sets('2026-10-06', 'Cable Curl', 5), ...sets('2026-10-06', 'Cable Pushdown', 6)];
    const day = quickDay(only({ Biceps: 1, Triceps: 1 }), log, THU, upTo(2));
    expect(day).toHaveLength(1);
    expect(trains(day[0].exercise, 'Biceps')).toBe(true);
    // Room for four: Biceps' pair finishes it, then Triceps.
    const four = quickDay(only({ Biceps: 1, Triceps: 1 }), log, THU, upTo(4));
    expect(four.some((x) => trains(x.exercise, 'Triceps'))).toBe(true);
  });
  it('a minimum of 0 is already met: nothing goes to it while another minimum is short', () => {
    const p = only({ Biceps: 1, Quads: 2 }, { 2: [0, 6] });
    const day = quickDay(p, [], THU, upTo(4));
    expect(day.every((x) => trains(x.exercise, 'Biceps'))).toBe(true);
  });
  it('once every minimum is met, toward the maximums, the cheapest to finish first', () => {
    // Both past 12: Triceps 18 of 20 (2 to go) before Biceps 12 of 20 (8 to go).
    const log = [...sets('2026-10-06', 'Cable Curl', 12), ...sets('2026-10-06', 'Cable Pushdown', 18)];
    const [first] = quickDay(only({ Biceps: 1, Triceps: 1 }), log, THU, upTo(2));
    expect(trains(first.exercise, 'Triceps')).toBe(true);
  });
  it('reads the calendar week: last Sunday’s sets are last week’s', () => {
    // Chest, priority 1, did its minimum on Sunday; on Monday its week starts again at 0.
    const log = [...allTrained(), ...sets(SUN, 'Machine Chest Press', 12)];
    const [first] = quickDay(only({ Chest: 1, Quads: 2 }), log, MON, upTo(2));
    expect(trains(first.exercise, 'Chest')).toBe(true);
  });
  it('priority 3 waits until priority 1 is half done, then gets its pair (the old low-share cap is gone)', () => {
    // Three priority 3s at 4 (cheaper per set than Chest's 12): Chest to 6 of 12 first, then a priority 3 muscle's pair.
    const day = quickDay(only({ Chest: 1, Calves: 3, Abs: 3, Forearms: 3 }, { 3: [4, 6] }), allTrained(), THU, upTo(8));
    expect(day.reduce((a, x) => a + (trains(x.exercise, 'Chest') ? x.sets : 0), 0)).toBe(6);
    expect(day.reduce((a, x) => a + (['Calves', 'Abs', 'Forearms'].some((m) => trains(x.exercise, m as Muscle)) ? x.sets : 0), 0)).toBe(2);
  });
});

describe('fillScore', () => {
  it('per set of what is left: 2 sets to a minimum of 4 beats 6 to a minimum of 12, at the same 50 %', () => {
    expect(fillScore(1, 4, 2)).toBeGreaterThan(fillScore(1, 12, 6));
    expect(fillScore(3, 4, 2)).toBeGreaterThan(fillScore(3, 12, 6));
  });
  it('a goal of 0, or one met, scores 0; priority weighs the same distance', () => {
    expect(fillScore(1, 0, 0)).toBe(0);
    expect(fillScore(2, 10, 10)).toBe(0);
    expect(fillScore(2, 10, 11)).toBe(0);
    expect(fillScore(1, 12, 6)).toBeGreaterThan(fillScore(2, 12, 6));
    // Half a set short still costs a pair.
    expect(fillScore(1, 12, 11.5)).toBe(fillScore(1, 12, 10));
  });
});

// Round 69 (owner): priority 1 until each is at half its weekly minimum, then priority 2, 3, 4; then the fill as before.
describe('quickDay: the tier cascade (round 69)', () => {
  const THU = '2026-10-08';
  const only = (t: Partial<Record<Muscle, 1 | 2 | 3 | 4>>, targets: Partial<Profile['targets']> = {}): Profile => {
    const p = defaultProfile();
    return { ...p, tiers: Object.fromEntries(MUSCLES.map((m) => [m, t[m] ?? 4])) as Profile['tiers'], targets: { ...p.targets, 1: [12, 20], 2: [10, 14], 3: [4, 6], ...targets } };
  };
  const sets = (date: string, ex: string, n: number) => Array.from({ length: n }, () => s(date, ex));
  const setsFor = (day: { exercise: string; sets: number }[], m: Muscle) => day.reduce((a, x) => a + (trains(x.exercise, m) ? x.sets : 0), 0);
  it('a priority 2 muscle at 0 waits while a priority 1 muscle is under half', () => {
    // Before: the floor gave Side Delts (at 0) the second pair.
    const day = quickDay(only({ Biceps: 1, 'Side Delts': 2 }), [], THU, upTo(4));
    expect(setsFor(day, 'Biceps')).toBe(4);
    expect(setsFor(day, 'Side Delts')).toBe(0);
  });
  it('once priority 1 is at half, priority 2 below half goes before priority 1 goes on', () => {
    // Biceps 6 of 12 (half; 6 to go, cheaper per set), Side Delts 1 of 10: before, cheapest-first gave Biceps the pair.
    const log = [...sets('2026-10-06', 'Cable Curl', 6), ...sets('2026-10-06', 'DB Lateral Raise', 1)];
    const [first] = quickDay(only({ Biceps: 1, 'Side Delts': 2 }), log, THU, upTo(2));
    expect(trains(first.exercise, 'Side Delts')).toBe(true);
  });
  it('every priority 1 muscle reaches half before any goes past it', () => {
    // Biceps 4 of 12 (2 short of half), Triceps 0: Triceps to 6, Biceps to 6, and only then more of either.
    const log = sets('2026-10-06', 'Cable Curl', 4);
    const day = quickDay(only({ Biceps: 1, Triceps: 1 }), log, THU, upTo(8));
    expect(setsFor(day, 'Triceps')).toBe(6);
    expect(setsFor(day, 'Biceps')).toBe(2);
  });
  it('a priority 1 muscle the gym can’t train is passed over, not waited on', () => {
    const available = new Set(['DB Lateral Raise', 'Cable Lateral Raise']);
    const day = quickDay(only({ Biceps: 1, 'Side Delts': 2 }), [], THU, upTo(4), { available });
    expect(setsFor(day, 'Side Delts')).toBe(4);
  });
  it('with every tier at half, the fill goes on as before: cheapest to finish first, any priority', () => {
    // Biceps 6 of 12 (6 to go), Calves 2 of 4 (2 to go): both at half, so Calves' cheaper pair comes first.
    const log = [...sets('2026-10-06', 'Cable Curl', 6), ...sets('2026-10-06', 'Seated Calf Raise', 2)];
    const [first] = quickDay(only({ Biceps: 1, Calves: 3 }), log, THU, upTo(2));
    expect(trains(first.exercise, 'Calves')).toBe(true);
  });
});

// Round 69 (owner): each muscle rotates through the lifts he has done for it lately, least recently done first.
describe('quickDay: lift variety (rotationOf)', () => {
  const THU = '2026-10-08';
  const biceps = (): Profile => ({ ...defaultProfile(), tiers: Object.fromEntries(MUSCLES.map((m) => [m, m === 'Biceps' ? 1 : 4])) as Profile['tiers'] });
  const sets = (date: string, ex: string, n: number, over: Partial<SetEntry> = {}) => Array.from({ length: n }, () => ({ ...s(date, ex), ...over }));
  // Cable Curl is the most logged; Incline DB Curl was done less recently; Hammer Curl only tried (3 sets).
  const log = () => [...sets('2026-09-30', 'Cable Curl', 12), ...sets('2026-08-20', 'Incline DB Curl', 4), ...sets('2026-07-01', 'Hammer Curl', 3)];
  it('the least recently done of his lifts first, not the most logged', () => {
    expect(rotationOf('Biceps', log(), THU)).toEqual(['Incline DB Curl', 'Cable Curl']);
    expect(quickDay(biceps(), log(), THU, upTo(2))[0].exercise).toBe('Incline DB Curl');
  });
  it('rotates: once it was done, the other one is next', () => {
    const after = [...log(), ...sets('2026-10-07', 'Incline DB Curl', 4)];
    expect(quickDay(biceps(), after, '2026-10-09', upTo(2))[0].exercise).toBe('Cable Curl');
  });
  it('leaves out a lift that hurt lately, one the gym can’t do, and one older than 180 days', () => {
    const pain = [...log(), { ...s('2026-09-01', 'Incline DB Curl'), flags: ['pain' as const] }];
    expect(rotationOf('Biceps', pain, THU)).toEqual(['Cable Curl']);
    expect(rotationOf('Biceps', log(), THU, { available: new Set(['Cable Curl']) })).toEqual(['Cable Curl']);
    const old = [...sets('2026-09-30', 'Cable Curl', 12), ...sets('2026-03-01', 'Incline DB Curl', 8)];
    expect(rotationOf('Biceps', old, THU)).toEqual(['Cable Curl']);
  });
  it('warm-ups and today’s sets don’t count; the same answer every time', () => {
    const warm = [...sets('2026-09-30', 'Cable Curl', 12), ...sets('2026-09-01', 'Incline DB Curl', 6, { flags: ['warmup'] }), ...sets(THU, 'Hammer Curl', 6)];
    expect(rotationOf('Biceps', warm, THU)).toEqual(['Cable Curl']);
    expect(quickDay(biceps(), log(), THU, upTo(4))).toEqual(quickDay(biceps(), log(), THU, upTo(4)));
  });
});

// Owner, 2026-12-07: one variation of an exercise in the day (domain/variation). Generic names only.
describe('quickDay and rotationOf: one variation of an exercise', () => {
  const THU = '2026-10-08';
  const abs = (): Profile => ({ ...defaultProfile(), tiers: Object.fromEntries(MUSCLES.map((m) => [m, m === 'Abs' ? 1 : 4])) as Profile['tiers'] });
  const sets = (date: string, ex: string, n: number) => Array.from({ length: n }, () => s(date, ex));
  // Least recently done first: Cable Crunch, then Seated Cable Crunch (the same exercise), then Decline Crunch (another one).
  const log = () => [...sets('2026-09-01', 'Cable Crunch', 10), ...sets('2026-09-15', 'Seated Cable Crunch', 6), ...sets('2026-10-01', 'Decline Crunch', 6)];
  it('the rotation counts variations as one lift, under the one done last, from the day it was last done', () => {
    expect(rotationOf('Abs', log(), THU)).toEqual(['Seated Cable Crunch', 'Decline Crunch']);
  });
  it('their sets count together toward a lift of his', () => {
    const few = [...sets('2026-09-01', 'Cable Crunch', 2), ...sets('2026-09-15', 'Standing Cable Crunch', 2), ...sets('2026-09-20', 'Decline Crunch', 2)];
    expect(rotationOf('Abs', few, THU)).toEqual(['Standing Cable Crunch']);
  });
  it('a Flex day: the variation done last and a similar-sounding other lift, never a second variation', () => {
    const day = quickDay(abs(), log(), THU, upTo(8));
    expect(Object.fromEntries(day.map((x) => [x.exercise, x.sets]))).toEqual({ 'Seated Cable Crunch': 4, 'Decline Crunch': 4 });
  });
  it('a catalog variation of a lift he does doesn’t come in after it', () => {
    // Only Kneeling Cable Crunch is his; Cable Crunch (the catalog's first for abs) is the same exercise.
    const mine = [...sets('2026-09-15', 'Kneeling Cable Crunch', 6), ...sets('2026-09-20', 'Hanging Leg Raise', 6)];
    const day = quickDay(abs(), mine, THU, upTo(12)).map((x) => x.exercise);
    expect(day).toContain('Kneeling Cable Crunch');
    expect(day).not.toContain('Cable Crunch');
    expect(day).toContain('Hanging Leg Raise');
  });
  it('past his own lifts too: of two tried, the one done last; a close grip is another exercise', () => {
    // Three sets in all: not yet one of his (rotationOf). Lat Pulldown has more of them, so it ranks first; the one-arm one was
    // done last, so it's the one the day keeps.
    const lats = (): Profile => ({ ...defaultProfile(), tiers: Object.fromEntries(MUSCLES.map((m) => [m, m === 'Lats' ? 1 : 4])) as Profile['tiers'] });
    const available = new Set(['Single-Arm Lat Pulldown', 'Lat Pulldown', 'Close-Grip Lat Pulldown']);
    const tried = [...sets('2026-08-01', 'Lat Pulldown', 2), ...sets('2026-09-20', 'Single-Arm Lat Pulldown', 1)];
    expect(rotationOf('Lats', tried, THU)).toEqual([]);
    const day = quickDay(lats(), tried, THU, upTo(8), { available });
    expect(Object.fromEntries(day.map((x) => [x.exercise, x.sets]))).toEqual({ 'Single-Arm Lat Pulldown': 4, 'Close-Grip Lat Pulldown': 4 });
  });
});

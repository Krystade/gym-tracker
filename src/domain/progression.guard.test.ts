import { describe, expect, it } from 'vitest';
import type { Flag, SetEntry } from './types';
import { nextTarget, TARGET_RULES, workingTop, type TargetRules } from './progression';
import { ladderOf, nextRung } from './learn/ladder';

// The guard (owner, 2026-12-07): last time's heaviest weight under the range's bottom, with lighter sets that reached it, doesn't
// set the weight trained at. Synthetic logs only: the shape of the bug, not his numbers.
let seq = 0;
const DAY = '2026-03-02', NEXT = '2026-03-05';
const set = (exercise: string, weight: number, reps: number, over: Partial<SetEntry> = {}, date = DAY): SetEntry =>
  ({ id: `g${seq}`, date, seq: seq++, exercise, setNo: seq, weight, reps, flags: [], source: 't', ...over });
/** One session, in the order done: [weight, reps, over?] each. */
const sess = (exercise: string, xs: [number, number, Partial<SetEntry>?][], date = DAY) => xs.map(([w, r, o]) => set(exercise, w, r, o, date));
const RAISE = 'Cable Crunch';
const R814 = { key: 'cable crunch', repMin: 8, repMax: 14, increment: 5, ownRange: true as const };
const R812 = { key: 'curl', repMin: 8, repMax: 12, increment: 5 };
const fl = (...f: Flag[]) => ({ flags: f });

describe('the guard: a heaviest weight under the range is strength, not the working weight', () => {
  it('the bug’s shape: one heavy set under the range, then lighter sets in it → the lighter weight, its sets’ reps, a line saying so', () => {
    const e = sess(RAISE, [[40, 5], [25, 12], [25, 10]]);
    const t = nextTarget(e, RAISE, R814, NEXT, 4)!;
    expect(t).toMatchObject({ kind: 'reps', weight: 25, perSet: [12, 10, 10, 10], text: '25 lb × 12 · 10 · 10 · 10', below: { from: 40, reps: 5, by: 'sets' } });
    expect(t.parts.find((p) => p.key === 'below')).toMatchObject({ what: '40 lb × 5 was below your 8–14', value: 'so 25 lb: the heaviest weight you did in range', date: DAY, evidence: { ev: 'c' } });
    expect(t.why).toContain('40 lb × 5 was under the range: from 25 lb');
    // The "Last time" line still shows every set, the heavy one included.
    expect(t.parts[0]).toMatchObject({ key: 'last', value: '40 lb × 5 · 25 lb × 12 · 25 lb × 10' });
    // As if it had been tagged a test: the same weight and reps.
    const tagged = nextTarget(sess(RAISE, [[40, 5, fl('test')], [25, 12], [25, 10]]), RAISE, R814, NEXT, 4)!;
    expect([tagged.weight, tagged.perSet]).toEqual([t.weight, t.perSet]);
  });

  it('the same with 2+ in reserve logged: +1 on those sets, at the lighter weight', () => {
    const e = sess(RAISE, [[40, 5, { rir: 0 }], [25, 12, { rir: 2 }], [25, 10, { rir: 3 }]]);
    const t = nextTarget(e, RAISE, R814, NEXT, 2)!;
    expect(t).toMatchObject({ weight: 25, perSet: [13, 11] });
    expect(t.parts.find((p) => p.key === 'rir')?.value).toContain('at 25 lb');
  });

  it('more sets planned than last time: the extra ones aim at the last one’s number; none planned, last time’s count', () => {
    const e = sess(RAISE, [[40, 5], [25, 12], [25, 10]]);
    expect(nextTarget(e, RAISE, R814, NEXT, 5)!.perSet).toEqual([12, 10, 10, 10, 10]);
    expect(nextTarget(e, RAISE, R814, NEXT)!.perSet).toEqual([12, 10]);
  });

  it('a deliberate top set that is in range is unchanged: the heaviest weight, as before', () => {
    const e = sess('Curl', [[40, 8], [25, 12], [25, 12]]);
    const t = nextTarget(e, 'Curl', R812, NEXT)!;
    expect(t).toMatchObject({ kind: 'reps', weight: 40, perSet: [8] });
    expect(t.below).toBeUndefined();
    expect(t.parts.some((p) => p.key === 'below')).toBe(false);
  });

  it('lighter sets only past the range’s top: the heaviest of them, said as “8 or more”', () => {
    const t = nextTarget(sess('Curl', [[40, 4], [30, 14], [25, 15]]), 'Curl', R812, NEXT)!;
    expect(t).toMatchObject({ weight: 30 });
    expect(t.parts.find((p) => p.key === 'below')?.value).toBe('so 30 lb: the heaviest weight you did 8 or more at');
  });

  it('several sets at the heavy weight, all under: still the guard', () => {
    expect(nextTarget(sess('Curl', [[40, 6], [40, 5], [30, 10], [30, 9]]), 'Curl', R812, NEXT)).toMatchObject({ weight: 30, perSet: [10, 9] });
  });

  it('reads the session before the same way: topped twice at the lighter weight goes up from it', () => {
    const shape: [number, number][] = [[40, 5], [25, 12], [25, 12]];
    const e = [...sess('Curl', shape, '2026-02-26'), ...sess('Curl', shape)];
    expect(nextTarget(e, 'Curl', R812, NEXT)).toMatchObject({ kind: 'increase', weight: 30, below: { from: 40 } });
  });

  it('pain holds at the guarded weight, not the heavy set', () => {
    const e = sess('Curl', [[40, 5], [25, 11], [25, 10, { flags: ['pain'], painSeverity: 2 }]]);
    const t = nextTarget(e, 'Curl', R812, NEXT)!;
    expect(t).toMatchObject({ kind: 'hold', weight: 25, perSet: [11, 10] });
  });

  it('a hold: a weighted hold under the range’s seconds, then bodyweight holds in it → bodyweight, +5 s', () => {
    const e = sess('Plank', [[25, 15], [0, 40], [0, 35]]);
    const t = nextTarget(e, 'Plank', { key: 'plank', repMin: 30, repMax: 60, increment: 5 }, NEXT)!;
    expect(t).toMatchObject({ weight: 0, perSet: [45, 40], below: { from: 25, reps: 15 } });
    expect(t.parts.find((p) => p.key === 'below')).toMatchObject({ what: '25 lb × 15 s was below your 30–60 s', value: 'so BW: the heaviest weight you did in range' });
  });

  it('an assisted bodyweight lift: less help under the range, more help in it → the more-help weight', () => {
    const DIPS = 'Forward-Lean Dips';
    const bw = (w: number, r: number): [number, number, Partial<SetEntry>] => [w, r, { flags: ['bodyweight'] }];
    const e = sess(DIPS, [bw(-10, 4), bw(-40, 11), bw(-40, 9)]);
    const t = nextTarget(e, DIPS, { key: 'forward-lean dips', repMin: 8, repMax: 12, increment: 5 }, NEXT)!;
    expect(t).toMatchObject({ kind: 'reps', weight: -40, perSet: [11, 9], text: 'BW − 40 lb × 11 · 9' });
    expect(t.parts.find((p) => p.key === 'below')?.what).toBe('BW − 10 lb × 4 was below your 8–12');
    // Weighted, then bodyweight in range: bodyweight, its reps not capped.
    const w = nextTarget(sess(DIPS, [[25, 3], bw(0, 12), bw(0, 10)]), DIPS, { key: 'forward-lean dips', repMin: 8, repMax: 12, increment: 5 }, NEXT)!;
    expect(w).toMatchObject({ weight: 0, perSet: [12, 10] });
  });

  it('a Full stack set under the range: the lighter weight, and its stack no longer holds the weight there', () => {
    const e = sess('Curl', [[100, 4, fl('full_stack')], [90, 12], [90, 12]]);
    const t = nextTarget(e, 'Curl', { ...R812, key: 'curl' }, NEXT)!;
    expect(t).toMatchObject({ kind: 'reps', weight: 90, perSet: [12, 12] });
    expect(t.parts.some((p) => p.key === 'stack')).toBe(false);
    // Topped twice at 90: up, but never past the stack's top.
    const twice = [...sess('Curl', [[100, 4, fl('full_stack')], [90, 12], [90, 12]], '2026-02-26'), ...e];
    expect(nextTarget(twice, 'Curl', { ...R812, increment: 15 }, NEXT)).toMatchObject({ kind: 'increase', weight: 100 });
    // The Full stack set itself in range: held at the stack, as before.
    expect(nextTarget(sess('Curl', [[100, 9, fl('full_stack')], [90, 12]]), 'Curl', R812, NEXT)).toMatchObject({ weight: 100 });
  });
});

describe('nothing in range at any weight', () => {
  it('more than one weight, every set under the bottom: the weight the session’s strength gives at the bottom, every set there', () => {
    // 40 × 5 → e1RM 46.7; 35 × 6 → 42, the lower: 42 / (1 + 8/30) = 33.2, down to 30 on 5 lb steps.
    const t = nextTarget(sess('Curl', [[40, 5], [35, 6], [35, 6]]), 'Curl', R812, NEXT)!;
    expect(t).toMatchObject({ kind: 'reps', weight: 30, perSet: [8, 8, 8], text: '30 lb × 8 · 8 · 8', below: { from: 40, reps: 5, by: 'strength' } });
    expect(t.parts.find((p) => p.key === 'below')?.value).toContain('e1RM about 42 lb');
    expect(t.parts.find((p) => p.key === 'step')?.value).toBe('40 lb → 30 lb');
    expect(nextTarget(sess('Curl', [[40, 5], [35, 6], [35, 6]]), 'Curl', R812, NEXT, 4)!.perSet).toEqual([8, 8, 8, 8]);
    // Reps in reserve count: 35 × 6 at 3 in reserve reads as 9 → e1RM 45.5 → 35.9, down to 35.
    expect(nextTarget(sess('Curl', [[40, 5, { rir: 3 }], [35, 6, { rir: 3 }]]), 'Curl', R812, NEXT)).toMatchObject({ weight: 35 });
  });

  it('one weight, every set under the bottom: kept, as a step up lands (double progression grinds the reps up)', () => {
    const t = nextTarget(sess('Curl', [[40, 6], [40, 5]]), 'Curl', R812, NEXT)!;
    expect(t).toMatchObject({ kind: 'reps', weight: 40, perSet: [6, 5] });
    expect(t.below).toBeUndefined();
  });
});

describe('workingTop', () => {
  const w = (x: SetEntry) => x.weight;
  it('is the heaviest weight unless every set there is under the bottom and a lighter weight reached it', () => {
    expect(workingTop(sess('Curl', [[40, 5], [25, 12]]), w, 8, 12)).toEqual({ top: 25, below: { from: 40, reps: 5, inRange: true } });
    expect(workingTop(sess('Curl', [[40, 8], [25, 12]]), w, 8, 12)).toEqual({ top: 40, below: null });
    expect(workingTop(sess('Curl', [[40, 5], [25, 7]]), w, 8, 12)).toEqual({ top: 40, below: null });
    // Warm-ups and tests aren't training sets: they neither trigger it nor are picked.
    expect(workingTop(sess('Curl', [[40, 5, fl('test')], [30, 4, fl('warmup')], [25, 12]]), w, 8, 12)).toEqual({ top: 25, below: null });
  });
  it('is off with `guard: false` (the rule before it, for the backtest)', () => {
    expect(nextTarget(sess(RAISE, [[40, 5], [25, 12], [25, 10]]), RAISE, R814, NEXT, 4, false, { ...TARGET_RULES, guard: false })).toMatchObject({ weight: 40, perSet: [5, 5, 5, 5] });
  });
});

describe('the weight from his strength over recent sessions (TargetRules.strengthWeight): off in the shipped rules', () => {
  const R = 'Seated Cable Row';
  const row = (date: string, k: number, weight: number, reps: number, rir?: number): SetEntry =>
    ({ id: `sw|${date}|${k}|${weight}`, date, seq: seq++, exercise: R, setNo: k, weight, reps, rir, flags: [], source: 't' });
  const days = ['2026-10-01', '2026-10-04', '2026-10-07', '2026-10-10', '2026-10-13', '2026-10-16'];
  const base = days.flatMap((d) => [1, 2, 3].map((k) => row(d, k, 100, 10, 2)));
  const last = (w: number, reps: number[], from = base) => [...from, ...reps.map((r, i) => row('2026-10-19', i + 1, w, r))];
  const st = { key: 'seated cable row', repMin: 8, repMax: 12, increment: 5 };
  const on = (sw: TargetRules['strengthWeight']) => ({ ...TARGET_RULES, strengthWeight: sw });

  it('is off as shipped: one heavy session under the range keeps its weight (double progression)', () => {
    expect(TARGET_RULES.strengthWeight).toBeUndefined();
    expect(nextTarget(last(130, [5, 4, 4]), R, st, '2026-10-22')).toMatchObject({ weight: 130, perSet: [5, 4, 4] });
  });
  it('switched on, a weight his recent sessions say is too heavy comes down into the range, each set moved by the slope', () => {
    for (const sw of ['down', true] as const) {
      const t = nextTarget(last(130, [5, 4, 4]), R, st, '2026-10-22', null, false, on(sw))!;
      expect(t.weight).toBeLessThan(130);
      expect(t.perSet!.every((r) => r >= 8 && r <= 12)).toBe(true);
      expect(t.parts.find((p) => p.key === 'dial')?.value).toMatch(/^e1RM about \d+ lb puts 8–12 reps at/);
      expect(t.parts.find((p) => p.key === 'step')?.value).toBe(`130 lb → ${t.weight} lb`);
    }
  });
  it('“down” never raises; either way never past the last weight done in range plus one step', () => {
    const light = last(70, [11, 10, 10]);
    expect(nextTarget(light, R, st, '2026-10-22', null, false, on('down'))!.weight).toBe(70);
    const up = nextTarget(light, R, st, '2026-10-22', null, false, on(true))!;
    expect(up.weight).toBeGreaterThan(70);
    expect(up.weight).toBeLessThanOrEqual(nextRung(ladderOf(light, R)!, 70));
  });
  it('needs a few sessions of the lift', () => {
    expect(nextTarget(last(130, [5, 4, 4], base.slice(0, 3)), R, st, '2026-10-22', null, false, on(true))!.weight).toBe(130);
  });
});

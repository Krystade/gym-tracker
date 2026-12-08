import { describe, expect, it } from 'vitest';
import { alike, ALIKE_MIN, startEstimate } from './start';
import { defaultSettings } from './progression';
import { liftSimilarity } from './learn/tags';
import type { SetEntry } from './types';

// A first weight for a lift never done, from one he does that it compares with (owner, 2026-12-07). Synthetic numbers only.
let seq = 0;
const set = (date: string, exercise: string, weight: number, reps: number): SetEntry =>
  ({ id: `${date}|${exercise}|${seq}`, date, seq: seq++, exercise, setNo: 1, weight, reps, flags: [], source: 'app' });
const sess = (exercise: string, w: number, days: [string, number[]][]) => days.flatMap(([d, reps]) => reps.map((r) => set(d, exercise, w, r)));
const D = '2026-12-07';
const DAYS: [string, number[]][] = [['2026-11-23', [10, 10, 9]], ['2026-11-27', [10, 10, 10]], ['2026-12-01', [11, 10, 10]]];
const curls = sess('DB Curl', 30, DAYS);
const bench = sess('Bench Press', 135, DAYS);
const st = (n: string) => defaultSettings(n);

describe('alike', () => {
  it('the same movement on the same gear, close enough', () => {
    expect(alike('DB Curl', 'Incline DB Curl')).toBeCloseTo(0.85, 2);
    expect(alike('Cable Pushdown', 'Rope Pushdown')).toBe(1);
    expect(alike('DB Curl', 'DB Curl')).toBe(0); // itself is not another lift
  });
  it('not across gear, nor machines (their levers), nor one arm against two, nor under ALIKE_MIN', () => {
    expect(alike('DB Curl', 'Cable Curl')).toBe(0);
    expect(alike('Machine Chest Press', 'Machine Incline Chest Press')).toBe(0);
    expect(liftSimilarity('Machine Chest Press', 'Machine Incline Chest Press')).toBeGreaterThan(ALIKE_MIN);
    expect(alike('Seated Cable Row', 'Single-Arm Cable Row')).toBe(0);
    expect(liftSimilarity('Hammer Curl', 'Incline DB Curl')).toBeLessThan(ALIKE_MIN);
    expect(alike('Hammer Curl', 'Incline DB Curl')).toBe(0);
  });
});

describe('startEstimate', () => {
  it('from an alike lift: its level at the low end, at the range’s bottom with reps in reserve, on loadable weights', () => {
    const s = startEstimate(curls, 'Incline DB Curl', st('Incline DB Curl'), D)!;
    expect(s).toMatchObject({ from: 'DB Curl', basis: 'alike', reps: 8, weight: 25 });
    // The low end: under the level of 30 lb × 10–11 (about 42 lb by Epley with ~2 in reserve).
    expect(s.e1rm).toBeLessThan(40);
    expect(s.e1rm).toBeGreaterThan(25);
  });
  it('by the catalog’s ratio where it has one (bench to incline bench, 0.8)', () => {
    const s = startEstimate(bench, 'Incline Bench Press', st('Incline Bench Press'), D)!;
    expect(s).toMatchObject({ from: 'Bench Press', basis: 'catalog', reps: 8 });
    const flat = startEstimate(bench, 'Smith Flat Press', st('Smith Flat Press'), D)!;
    expect(s.weight).toBeLessThan(flat.weight); // 0.8 against 1
  });
  it('the lift it was swapped in for first, though another is more alike', () => {
    const log = [...bench, ...sess('Smith Incline Press', 95, DAYS)];
    expect(startEstimate(log, 'Incline Bench Press', st('Incline Bench Press'), D)!.from).toBe('Bench Press');
    expect(startEstimate(log, 'Incline Bench Press', st('Incline Bench Press'), D, { from: 'Smith Incline Press' })).toMatchObject({ from: 'Smith Incline Press', basis: 'catalog' });
  });
  it('never makes a weight up: null where nothing compares, and for a bodyweight lift, a hold or cardio', () => {
    expect(startEstimate(bench, 'Flat DB Press', st('Flat DB Press'), D)).toBeNull(); // dumbbells against a bar: no ratio
    expect(startEstimate(curls, 'Cable Curl', st('Cable Curl'), D)).toBeNull();
    expect(startEstimate(curls, 'Hammer Curl', st('Hammer Curl'), D, { from: 'Cable Curl' })!.from).toBe('DB Curl');
    expect(startEstimate([], 'Incline DB Curl', st('Incline DB Curl'), D)).toBeNull();
    expect(startEstimate(sess('Chin-up', 0, DAYS), 'Pull-up', st('Pull-up'), D)).toBeNull();
    expect(startEstimate(curls, 'Plank', defaultSettings('Plank'), D)).toBeNull();
    expect(startEstimate(curls, 'Treadmill', st('Treadmill'), D)).toBeNull();
  });
  it('reads only the log before the day: a set today doesn’t move it', () => {
    const before = startEstimate(curls, 'Incline DB Curl', st('Incline DB Curl'), D)!;
    expect(startEstimate([...curls, ...sess('DB Curl', 50, [[D, [12, 12]]])], 'Incline DB Curl', st('Incline DB Curl'), D)).toEqual(before);
  });
  it('a typed increment rounds it', () => {
    expect(startEstimate(curls, 'Incline DB Curl', { ...st('Incline DB Curl'), increment: 2.5 }, D)!.weight).toBe(25);
    expect(startEstimate(curls, 'Incline DB Curl', { ...st('Incline DB Curl'), increment: 10 }, D)!.weight).toBe(20);
  });
  it('his own alike pairs set the spread: lifts like each other that sit far apart make the estimate more careful', () => {
    const alone = startEstimate(curls, 'Incline DB Curl', st('Incline DB Curl'), D)!;
    // Rope and bar pushdowns, alike, trained the same days, 50 % apart.
    const pairs = [...curls, ...sess('Cable Pushdown', 40, DAYS), ...sess('Rope Pushdown', 60, DAYS)];
    const wide = startEstimate(pairs, 'Incline DB Curl', st('Incline DB Curl'), D)!;
    expect(wide.from).toBe('DB Curl');
    expect(wide.e1rm).toBeLessThan(alone.e1rm * 0.97);
  });
});

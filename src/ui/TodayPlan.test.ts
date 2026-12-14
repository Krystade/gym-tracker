import { describe, expect, it } from 'vitest';
import type { SetEntry } from '../domain/types';
import type { DayPlan, Program } from '../domain/program';
import { leftToDo, offPlan } from './TodayPlan';
import { foldCount } from './ExerciseCard';

// Follow-up to the test-set fix (owner, 2026-10-23): a one-rep max test is strength, not one of the plan's sets.
const D = '2026-10-23';
let seq = 0;
const set = (weight: number, reps: number, flags: SetEntry['flags'] = []): SetEntry => ({
  id: `t|${seq}`, date: D, seq: seq++, exercise: 'DB Curl', setNo: 1, weight, reps, flags, source: 't',
});
const program: Program = { key: 'program', perSession: 3, createdAt: '2026-10-01T00:00:00Z', days: [{ name: 'A', slots: [{ exercise: 'DB Curl', sets: 3, repMin: 8, repMax: 12 }] }] };
const plan: DayPlan = { key: `day:${D}`, date: D, day: 0, skips: [], swaps: {} };
const testPlusTwo = [set(45, 1, ['test']), set(35, 9), set(35, 7)];

describe('a test set is not one of the plan’s sets', () => {
  it('a test and 2 working sets leave the 3-set lift still to do', () => {
    expect(leftToDo(program, plan, testPlusTwo)).toEqual(['DB Curl']);
    expect(leftToDo(program, plan, [...testPlusTwo, set(35, 7)])).toEqual([]);
  });

  it('the folded card counts 2/3, not 3/3', () => {
    expect(foldCount(testPlusTwo, 3)).toEqual({ complete: false, count: '2/3 sets' });
    expect(foldCount([...testPlusTwo, set(35, 7)], 3)).toEqual({ complete: true, count: '3/3 sets ✓' });
  });
});

describe('a test of 5+ reps is one of the plan’s sets (owner, 2026-11-30)', () => {
  const testOf = (reps: number) => [set(40, reps, ['test']), set(35, 9), set(35, 7)];
  it('a test of 5 and 2 working sets finish the 3-set lift; a test of 4 doesn’t', () => {
    expect(leftToDo(program, plan, testOf(5))).toEqual([]);
    expect(leftToDo(program, plan, testOf(4))).toEqual(['DB Curl']);
  });
  it('the folded card counts it: 3/3 with a test of 5, 2/3 with a test of 4', () => {
    expect(foldCount(testOf(5), 3)).toEqual({ complete: true, count: '3/3 sets ✓' });
    expect(foldCount(testOf(4), 3)).toEqual({ complete: false, count: '2/3 sets' });
  });
});

describe('a lift worked today that the plan lacks joins it, done (owner, 2026-12-13)', () => {
  const at = (exercise: string, flags: SetEntry['flags'] = []): SetEntry => ({ ...set(60, 15, flags), exercise });
  it('its working sets count; plan lifts, swaps, warm-ups and other days don’t add a row', () => {
    const swapped: DayPlan = { ...plan, swaps: { 'DB Curl': 'Cable Curl' } };
    const log = [at('Overhead Cable Extension'), at('Overhead Cable Extension'), at('Overhead Cable Extension', ['warmup']),
      at('DB Curl'), at('Cable Curl'), { ...at('Leg Press'), date: '2026-10-22' }];
    expect(offPlan(program.days[0].slots, plan, log).map((x) => [x.exercise, x.sets])).toEqual([['Overhead Cable Extension', 2], ['Cable Curl', 1]]);
    expect(offPlan(program.days[0].slots, swapped, log).map((x) => x.exercise)).toEqual(['Overhead Cable Extension']);
  });
});

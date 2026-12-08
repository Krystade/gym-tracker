import { describe, expect, it } from 'vitest';
import { cardPrefill, targetLine } from './ExerciseCard';
import { fmtLoad } from './SuggestionCard';
import { nextSet, suggest } from '../domain/suggest';
import { defaultSettings, type ExerciseSettings } from '../domain/progression';
import { isHoldLift } from '../domain/care';
import { byOrderDone, sameExercise } from '../domain/stats';
import { cardioTarget } from '../domain/cardio';
import type { SetEntry } from '../domain/types';

// Every state a lift card can be in, and what it shows for the next set (owner, 2026-12-07: "each exercise card should always
// suggest the weight and reps for the next set"): the target line, its short why, the "?" sheet's lines, the Next set line, and
// what the Weight and Reps steppers start at. Synthetic lifts and numbers only.

let seq = 0;
const set = (date: string, exercise: string, weight: number, reps: number | null, flags: SetEntry['flags'] = [], x: Partial<SetEntry> = {}): SetEntry =>
  ({ id: `${date}|${exercise}|${seq}`, date, seq: seq++, exercise, setNo: 1, weight, reps, flags, source: 'app', ...x });
const sess = (date: string, exercise: string, w: number, reps: number[], flags: SetEntry['flags'] = [], x: Partial<SetEntry> = {}) =>
  reps.map((r) => set(date, exercise, w, r, flags, x));

/** The card as it renders for `exercise` on `date` (ExerciseCard's own calls, in its order). */
function card(log: SetEntry[], exercise: string, date: string, o: { planned?: number | null; light?: boolean; gym?: string; from?: string; st?: ExerciseSettings } = {}) {
  const hold = isHoldLift(exercise, log);
  const st = o.st ?? defaultSettings(exercise, hold);
  const sug = suggest(log, exercise, st, date, o.planned ?? null, o.light ?? false, o.gym, o.from);
  const today = log.filter((e) => e.date === date && sameExercise(e.exercise, exercise)).sort(byOrderDone);
  const next = nextSet(log, exercise, date, sug, today);
  const pre = cardPrefill(sug, next, { exercise, hold, pulley: [] });
  return {
    line: targetLine(sug), why: sug.why ?? null, reason: sug.reason, sheet: sug.parts.map((p) => `${p.what}: ${p.value}`),
    next: next && `${next.extra ? 'Extra set' : 'Next set'} ${next.reps}${sug.unit}${fmtLoad(next.weight)}`, weight: pre.weight, reps: pre.reps, sug,
  };
}

const D = '2026-12-07';
/** Three sessions of DB curls at 30 lb: a level for the learning core to carry over from. */
const curls = [...sess('2026-11-23', 'DB Curl', 30, [10, 10, 9]), ...sess('2026-11-27', 'DB Curl', 30, [10, 10, 10]), ...sess('2026-12-01', 'DB Curl', 30, [11, 10, 10])];
const bench = [...sess('2026-11-23', 'Bench Press', 135, [10, 10, 9]), ...sess('2026-11-27', 'Bench Press', 135, [10, 10, 10]), ...sess('2026-12-01', 'Bench Press', 135, [11, 10, 10])];

describe('a lift with nothing of its own to go on', () => {
  it('a catalog lift, nothing alike logged: the range’s bottom, and the card says to pick a weight for it', () => {
    const c = card([], 'Cable Crunch', D);
    expect(c).toMatchObject({ line: '3 × 8–12', why: 'Pick a weight you could do about 8 reps with', weight: null, reps: 8, next: null });
    expect(c.reason).toBe('No history yet, and no lift of yours like it to estimate from: pick a weight you could do about 8 reps with, and log every set.');
    expect(c.sheet[0]).toBe('No history yet: pick a weight you could do about 8 reps with');
  });
  it('a custom lift the app can’t place: the same, never a weight made up', () => {
    const c = card(curls, 'Zottman Thing', D);
    expect(c).toMatchObject({ line: '3 × 8–12', why: 'Pick a weight you could do about 8 reps with', weight: null, reps: 8 });
  });
  it('a catalog lift with a similar one logged (same movement and gear): an estimate from it, on the light side, prefilled', () => {
    const c = card(curls, 'Incline DB Curl', D);
    expect(c.sug.kind).toBe('carry');
    expect(c.line).toBe(`Estimate: 3 × 8+ @ ${c.weight} lb`);
    // Under what he curls on the flat (30 lb for 10–11), and a weight dumbbells come in.
    expect(c.weight).toBeGreaterThan(15);
    expect(c.weight).toBeLessThan(30);
    expect(c.weight! % 5).toBe(0);
    expect(c.reps).toBe(8);
    expect(c.why).toBe('From your DB Curl, on the light side: adjust after the first set');
    expect(c.sheet.some((l) => /^From your DB Curl: e1RM about \d+ lb → \d+ lb × 8\+$/.test(l))).toBe(true);
    expect(c.sug.parts.find((p) => p.key === 'similar')?.evidence).toMatchObject({ ev: 'b' });
  });
  it('a bodyweight lift, no body weight known: bodyweight at the range’s bottom', () => {
    const c = card([], 'Pull-up', D);
    expect(c).toMatchObject({ line: '3 × 8–12 @ BW', why: 'Bodyweight to start: aim for 8, with help (a weight below 0) if 8 is out of reach', weight: 0, reps: 8 });
  });
  it('a timed hold: its range’s bottom at bodyweight, said in seconds (it said "about 60 times")', () => {
    const c = card([], 'Plank', D);
    expect(c).toMatchObject({ line: '3 × 30–60 s @ BW', why: 'Hold about 30 s to start', weight: 0, reps: 30 });
    expect(c.reason).not.toMatch(/times/);
  });
  it('a hold whose sets were logged as reps before it was timed: no timed sets yet, not "no history"', () => {
    const c = card(sess('2026-12-01', 'Dead Hang', 0, [8, 8]), 'Dead Hang', D);
    expect(c).toMatchObject({ line: '2 × 30–60 s @ BW', why: 'Hold about 30 s to start', weight: 0, reps: 30 });
    expect(c.sheet[0]).toMatch(/^No timed sets yet: /);
  });
  it('a lift whose only sets are marked not used: as new, from a similar lift when there is one', () => {
    const c = card([...curls, ...sess('2026-12-01', 'Incline DB Curl', 25, [10, 10], [], { excluded: true })], 'Incline DB Curl', D);
    expect(c.sug.kind).toBe('carry');
  });
});

describe('a lift swapped in for today’s planned one', () => {
  it('with a catalog ratio to it (Bench → Smith flat press): an estimate from the planned lift', () => {
    const c = card(bench, 'Smith Flat Press', D, { from: 'Bench Press', planned: 3 });
    expect(c.sug.kind).toBe('carry');
    expect(c.line).toBe(`Estimate: 3 × 8+ @ ${c.weight} lb`);
    expect(c.weight).toBeGreaterThan(95);
    expect(c.weight).toBeLessThan(135);
    expect(c.why).toBe('From your Bench Press, on the light side: adjust after the first set');
    expect(c.sug.parts.find((p) => p.key === 'similar')?.evidence).toMatchObject({ ev: 'b', method: expect.stringContaining('the catalog’s ratio') });
  });
  it('with nothing that compares (a cable pushdown for skullcrushers): no weight made up, and it says so', () => {
    const c = card(sess('2026-12-01', 'Cable Pushdown', 50, [12, 11, 10]), 'Skullcrusher', D, { from: 'Cable Pushdown', planned: 3 });
    expect(c).toMatchObject({ line: '3 × 8–12', why: 'Pick a weight you could do about 8 reps with', weight: null, reps: 8 });
    expect(c.reason).toContain('no lift of yours like it to estimate from');
  });
});

describe('a lift with history', () => {
  it('done only as a test: the weight the test gives', () => {
    expect(card([set('2026-12-01', 'Bench Press', 185, 5, ['test'])], 'Bench Press', D)).toMatchObject({ line: 'From your test: 3 × 8+ @ 155 lb', weight: 155, reps: 8 });
  });
  it('a test it can’t read as an e1RM (past 20 reps): its weight again, said as a test, not "no complete sets"', () => {
    const c = card([set('2026-12-01', 'DB Curl', 20, 25, ['test'])], 'DB Curl', D);
    expect(c).toMatchObject({ line: '3 × 8+ @ 20 lb', weight: 20, reps: 8 });
    expect(c.sheet).toContain('Only a test last time: its weight again');
  });
  it('done only as warm-ups: their weight, said as warm-ups', () => {
    const c = card(sess('2026-12-01', 'Bench Press', 95, [5, 5], ['warmup']), 'Bench Press', D);
    expect(c).toMatchObject({ line: '3 × 8+ @ 95 lb', weight: 95, reps: 8 });
    expect(c.sheet).toContain('Only warm-ups last time: start from their weight');
  });
  it('warm-ups only last time, after a real session: from the real session, not the warm-up weight', () => {
    const c = card([...sess('2026-11-30', 'Bench Press', 135, [10, 10, 9]), ...sess('2026-12-04', 'Bench Press', 95, [5], ['warmup'])], 'Bench Press', D);
    expect(c).toMatchObject({ line: '10 · 10 · 9 @ 135 lb', weight: 135, reps: 10 });
    expect(c.sug.sets).toBe(3);
  });
  it('partial sets and a set with no reps: the weight again, every rep logged', () => {
    const c = card([set('2026-12-01', 'Bench Press', 135, null), set('2026-12-01', 'Bench Press', 135, 6, ['partial'])], 'Bench Press', D);
    expect(c).toMatchObject({ line: '3 × 8+ @ 135 lb', weight: 135, reps: 8 });
    expect(c.sheet).toContain('No complete sets last time: repeat the weight');
  });
  it('pain last time holds it: last time’s weight and reps', () => {
    const log = [...sess('2026-12-04', 'Bench Press', 135, [12, 12]), { ...set('2026-12-04', 'Bench Press', 135, 12, ['pain']), painSeverity: 2 as const }];
    expect(card(log, 'Bench Press', D, { planned: 3 })).toMatchObject({ line: 'Hold: 12 · 12 · 12 @ 135 lb', weight: 135, reps: 12 });
  });
  it('a light week: lighter, half the sets', () => {
    expect(card(bench, 'Bench Press', D, { light: true, planned: 4 })).toMatchObject({ line: 'Light week: 8 · 8 @ 120 lb', weight: 120, reps: 8 });
  });
  it('only light-week sessions so far: from them (it said "No history yet")', () => {
    const c = card(sess('2026-12-01', 'Bench Press', 120, [8, 8], ['light']), 'Bench Press', D);
    expect(c).toMatchObject({ line: '8 · 8 @ 120 lb', weight: 120, reps: 8 });
    expect(c.sheet).toContain('Only light-week sessions so far: from them, until a full one');
  });
  it('a light week on a lift with nothing of its own: the estimate, lightened', () => {
    const full = card(curls, 'Incline DB Curl', D);
    const c = card(curls, 'Incline DB Curl', D, { light: true, planned: 4 });
    expect(c.sug.kind).toBe('light');
    expect(c.line).toBe(`Light week: 8 · 8 @ ${c.weight} lb`);
    expect(c.weight).toBeLessThan(full.weight!);
  });
  it('a full stack: the same weight, reps past the range', () => {
    const log = [...sess('2026-12-01', 'Lat Pulldown', 200, [12, 12, 12]), ...sess('2026-12-04', 'Lat Pulldown', 200, [12, 12, 11], ['full_stack'])];
    expect(card(log, 'Lat Pulldown', D)).toMatchObject({ line: '12 · 12 · 11 @ 200 lb', weight: 200, reps: 12 });
  });
  it('last done past the layoff window: each set at last time’s average', () => {
    const c = card(sess('2026-11-01', 'Bench Press', 135, [10, 9, 8]), 'Bench Press', D);
    expect(c).toMatchObject({ line: '9 · 9 · 9 @ 135 lb', why: '36 days away: each set at last time’s average', weight: 135, reps: 9 });
  });
  it('a bodyweight lift, no body weight known: BW and last time’s reps', () => {
    expect(card(sess('2026-12-01', 'Pull-up', 0, [8, 7]), 'Pull-up', D)).toMatchObject({ line: '8 · 7 @ BW', weight: 0, reps: 8 });
  });
  it('a hold: +5 s a set at its weight', () => {
    expect(card(sess('2026-12-01', 'Plank', 0, [45, 40], ['hold']), 'Plank', D)).toMatchObject({ line: '50 · 45 s @ BW', weight: 0, reps: 50 });
  });
  it('done at another gym last time: the target holds there too; a Full stack there doesn’t hold this gym’s weight', () => {
    const log = [...sess('2026-12-01', 'Lat Pulldown', 200, [12, 12, 12], ['full_stack'], { gym: 'A' }), ...sess('2026-12-04', 'Lat Pulldown', 200, [12, 12, 12], ['full_stack'], { gym: 'A' })];
    expect(card(log, 'Lat Pulldown', D, { gym: 'B' })).toMatchObject({ line: 'Go up: 3 × 8+ @ 205 lb', weight: 205 });
    expect(card(log, 'Lat Pulldown', D, { gym: 'A' })).toMatchObject({ line: '12 · 12 · 12 @ 200 lb', weight: 200 });
  });
});

describe('during the session', () => {
  it('after the first set: the next set comes from what was just done', () => {
    const c = card([...bench, set(D, 'Bench Press', 140, 9)], 'Bench Press', D, { planned: 3 });
    expect(c).toMatchObject({ line: '11 · 10 · 10 @ 135 lb', next: 'Next set 9 @ 140 lb', weight: 140, reps: 9 });
  });
  it('past the planned sets: an extra one', () => {
    expect(card([...bench, ...sess(D, 'Bench Press', 135, [11, 10])], 'Bench Press', D, { planned: 2 })).toMatchObject({ next: 'Extra set 10 @ 135 lb', weight: 135, reps: 10 });
  });
  it('a set edited: the next set from it as it is now', () => {
    expect(card([...bench, set(D, 'Bench Press', 145, 8)], 'Bench Press', D, { planned: 3 })).toMatchObject({ next: 'Next set 8 @ 145 lb', weight: 145, reps: 8 });
  });
  it('the last set deleted: the next set from the one before it, or back to the target', () => {
    const one = set(D, 'Bench Press', 135, 11);
    // His reps hold set to set on this lift (the learned drop), so 11 again.
    expect(card([...bench, one, set(D, 'Bench Press', 135, 7)], 'Bench Press', D, { planned: 3 })).toMatchObject({ next: 'Next set 7 @ 135 lb', weight: 135, reps: 7 });
    expect(card([...bench, one], 'Bench Press', D, { planned: 3 })).toMatchObject({ next: 'Next set 11 @ 135 lb', weight: 135, reps: 11 });
    expect(card(bench, 'Bench Press', D, { planned: 3 })).toMatchObject({ next: null, weight: 135, reps: 11 });
  });
  it('a brand-new lift after its first set: the next set from it', () => {
    expect(card([...curls, set(D, 'Incline DB Curl', 20, 10)], 'Incline DB Curl', D)).toMatchObject({ next: 'Next set 10 @ 20 lb', weight: 20, reps: 10 });
  });
  it('a superset’s partner: its own target, whatever its partner just did', () => {
    const alone = card(curls, 'DB Curl', D, { planned: 3 });
    const paired = card([...curls, ...sess(D, 'Bench Press', 135, [10])], 'DB Curl', D, { planned: 3 });
    expect(paired).toMatchObject({ line: '11 · 10 · 10 @ 30 lb', weight: 30, reps: 11 });
    expect(paired.line).toBe(alone.line);
  });
  it('another day viewed: that day’s target, from the sessions before it, and the next set from its sets', () => {
    const log = [...sess('2026-11-28', 'Bench Press', 135, [10, 9]), set('2026-12-01', 'Bench Press', 135, 10), ...sess('2026-12-04', 'Bench Press', 150, [10, 10])];
    expect(card(log, 'Bench Press', '2026-12-01')).toMatchObject({ line: '10 · 9 @ 135 lb', next: 'Next set 9 @ 135 lb', weight: 135, reps: 9 });
  });
});

describe('cardio', () => {
  it('always has a target: an easy start with no history, else last time’s pace', () => {
    expect(cardioTarget([], 'Treadmill', null, D).text).toBe('Easy start · 10 min');
    expect(cardioTarget([{ ...set('2026-12-01', 'Treadmill', 0, null, ['cardio']), cardio: { seconds: 1200, miles: 2 } }], 'Treadmill', null, D).text).toBe('20 min · aim 2.1 mi');
  });
});

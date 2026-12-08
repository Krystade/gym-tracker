import { afterEach, describe, expect, it } from 'vitest';
import { LIFTS, setWorksLike } from './lifts';
import type { SetEntry } from './types';
import { dedupeVariations, groupVariations, liftDone, preferVariations, sameVariation, variationIn, variationKey } from './variation';

// Owner, 2026-12-07: Cable Crunch, Seated Cable Crunch and Standing Cable Crunch are one exercise; similar-sounding lifts aren't.
// Generic names only.

/** Both ways round: the rule must be symmetric. */
const same = (a: string, b: string) => [sameVariation(a, b), sameVariation(b, a)];

describe('sameVariation: the owner’s example', () => {
  const crunches = ['Cable Crunch', 'Seated Cable Crunch', 'Standing Cable Crunch', 'Kneeling Cable Crunch', 'Half-Kneeling Cable Crunch'];
  it('every pair of cable crunches that differ only in how he stands, sits or kneels is one exercise, both ways', () => {
    for (const a of crunches) for (const b of crunches) expect(same(a, b), `${a} / ${b}`).toEqual([true, true]);
  });
  it('a spelling or another name of the same lift is the same exercise', () => {
    expect(same('cable  crunch', 'Cable Crunch')).toEqual([true, true]);
    expect(same('Rope Crunch', 'Seated Cable Crunch')).toEqual([true, true]); // a catalog alias of Cable Crunch
    expect(same('Seated Dumbbell Curl', 'DB Curl')).toEqual([true, true]);
  });
});

describe('sameVariation: similar-sounding lifts stay separate', () => {
  // Each pair, both ways, beside a control that the rule does join each side to its own position variant: so a rule that
  // answered false to everything would fail here too.
  const pairs: [string, string, string, string][] = [
    ['Cable Crunch', 'Decline Crunch', 'Seated Cable Crunch', 'Lying Decline Crunch'],
    ['Cable Curl', 'Cable Leg Curl', 'Standing Cable Curl', 'Seated Cable Leg Curl'],
    ['Lat Pulldown', 'Straight-Arm Pulldown', 'Kneeling Lat Pulldown', 'Standing Straight-Arm Pulldown'],
    ['Hanging Leg Raise', 'Hanging Knee Raise', 'Single-Leg Hanging Leg Raise', 'Alternating Hanging Knee Raise'],
    ['Cable Crunch', 'Cable Woodchop', 'Standing Cable Crunch', 'Kneeling Cable Woodchop'],
    // A bench angle or a grip is a different exercise.
    ['Incline DB Curl', 'DB Curl', 'Seated Incline DB Curl', 'Standing DB Curl'],
    ['Hammer Curl', 'DB Curl', 'Seated Hammer Curl', 'Single-Arm DB Curl'],
  ];
  it.each(pairs)('%s and %s are two exercises', (a, b, a2, b2) => {
    expect(same(a, b)).toEqual([false, false]);
    expect(same(a, a2), `${a} / ${a2}`).toEqual([true, true]);
    expect(same(b, b2), `${b} / ${b2}`).toEqual([true, true]);
    // And the variants stay apart from each other's exercise too.
    expect(same(a2, b)).toEqual([false, false]);
    expect(same(a, b2)).toEqual([false, false]);
  });
  it('the gear, an attachment, a grip, an angle or another word makes another exercise', () => {
    const apart: [string, string][] = [
      ['EZ-Bar Curl', 'Barbell Curl'], ['Cable Curl', 'DB Curl'], ['Rope Pushdown', 'Cable Pushdown'], ['Close-Grip Lat Pulldown', 'Lat Pulldown'],
      ['Wide-Grip Pull-up', 'Pull-up'], ['Incline Bench Press', 'Bench Press'], ['Bayesian Cable Curl', 'Cable Curl'], ['Concentration Curl', 'DB Curl'],
      ['Cable Crunch', 'Ab Crunch Machine'], ['Crunch', 'Cable Crunch'], ['Hanging Leg Raise', 'Lying Leg Raise'], ['Weighted Pull-up', 'Pull-up'],
      ['Trap Bar Deadlift', 'Deadlift'], ['Seated DB Press', 'Flat DB Press'], ['Cable Kickback', 'Cable Triceps Kickback'], ['Oblique Crunch', 'Crunch'],
    ];
    for (const [a, b] of apart) expect(same(a, b), `${a} / ${b}`).toEqual([false, false]);
  });
});

describe('sameVariation: one arm or leg, or both', () => {
  it('a unilateral version is the same exercise, both ways', () => {
    const uni: [string, string][] = [
      ['Single-Arm Cable Pushdown', 'Cable Pushdown'], ['Single-Arm Lat Pulldown', 'Lat Pulldown'], ['Single-Arm Cable Row', 'Seated Cable Row'],
      ['DB Row', 'Kneeling DB Row'], ['Bent-Over DB Row', 'DB Row'], ['Single-Leg Leg Press', 'Leg Press'], ['One-Arm Cable Curl', 'Cable Curl'],
      ['Alternating DB Curl', 'DB Curl'], ['Single-Leg RDL', 'DB Romanian Deadlift'], ['1-Arm Seated Cable Crunch', 'Cable Crunch'],
    ];
    for (const [a, b] of uni) expect(same(a, b), `${a} / ${b}`).toEqual([true, true]);
  });
  it('but one arm of another exercise is still that other exercise', () => {
    expect(same('Single-Arm Cable Pushdown', 'Rope Pushdown')).toEqual([false, false]);
    expect(same('Single-Leg Leg Press', 'Leg Press Calf Raise')).toEqual([false, false]);
  });
});

describe('sameVariation: custom names, works like, and names it can’t read', () => {
  afterEach(() => setWorksLike([]));
  it('a custom name is read from its words, so position and side words drop out the same way', () => {
    expect(variationKey('Seated Single-Arm Cable Crunch')).not.toBeNull();
    expect(same('Seated Single-Arm Cable Crunch', 'Cable Crunch')).toEqual([true, true]);
    expect(same('Tall-Kneeling Cable Crunch', 'Standing Cable Crunch')).toEqual([true, true]);
    expect(same('Prone Cable Leg Curl', 'Cable Leg Curl')).toEqual([true, true]);
    expect(same('Neutral-Grip DB Curl', 'Hammer Curl')).toEqual([true, true]); // the same grip, said another way
    expect(same('Paused Cable Crunch', 'Cable Crunch')).toEqual([false, false]); // a word that isn't a position: kept apart
  });
  it('a lift the app can’t read is never one of a pair, not even with itself', () => {
    for (const n of ['Zorbo Flex', 'Treadmill']) {
      expect(variationKey(n)).toBeNull();
      expect(same(n, n)).toEqual([false, false]);
      expect(same(n, 'Cable Crunch')).toEqual([false, false]);
      expect(variationIn(n, [n.toLowerCase(), 'Cable Crunch'])).toBeUndefined();
    }
    // A movement with no gear named or implied: the implement isn't known, so it can't be shared.
    expect(variationKey('Seated Curl')).toBeNull();
    expect(same('Seated Curl', 'Standing Curl')).toEqual([false, false]);
  });
  it('works like…: a name that says no movement counts as the lift it works like, and stops when the choice goes', () => {
    expect(same('Kneeler 3000', 'Seated Cable Crunch')).toEqual([false, false]);
    setWorksLike([['Kneeler 3000', 'Cable Crunch']]);
    expect(same('Kneeler 3000', 'Seated Cable Crunch')).toEqual([true, true]);
    expect(same('Kneeler 3000', 'Decline Crunch')).toEqual([false, false]);
    setWorksLike([]);
    expect(variationKey('Kneeler 3000')).toBeNull();
  });
  it('works like…: a name that says a movement keeps its own words (an incline stays an incline)', () => {
    setWorksLike([['Incline Cable Curl', 'Cable Curl'], ['Seated Rig Crunch', 'Cable Crunch']]);
    expect(same('Incline Cable Curl', 'Cable Curl')).toEqual([false, false]);
    // "Rig" isn't a position word: its own exercise, whatever it works like.
    expect(same('Seated Rig Crunch', 'Cable Crunch')).toEqual([false, false]);
    // Its words name no gear: the lift it works like says it (a cable), so it is a cable crunch.
    setWorksLike([['Seated Crunch', 'Cable Crunch']]);
    expect(same('Seated Crunch', 'Standing Cable Crunch')).toEqual([true, true]);
    setWorksLike([['Seated Crunch', 'Ab Crunch Machine']]);
    expect(same('Seated Crunch', 'Standing Cable Crunch')).toEqual([false, false]);
  });
});

describe('the catalog', () => {
  it('every name a catalog lift goes by is that lift’s exercise', () => {
    const named = LIFTS.filter((l) => l.m);
    expect(named.length).toBeGreaterThan(200);
    for (const l of named) for (const a of l.aka ?? []) expect(sameVariation(a, l.name), `${a} → ${l.name}`).toBe(true);
  });
  it('joins only the catalog lifts that differ in position or side (the reviewed list)', () => {
    const groups = groupVariations(LIFTS.map((l) => l.name), (n) => n).filter((g) => g.length > 1).map((g) => [...g].sort().join(' = ')).sort();
    expect(groups).toEqual([
      'Bent-Over DB Row = DB Row = Kneeling DB Row',
      'Cable Pushdown = Single-Arm Cable Pushdown',
      'Close-Grip Push-up = Diamond Push-up',
      'DB Preacher Curl = Preacher Curl',
      'DB Romanian Deadlift = Single-Leg RDL',
      'DB Wrist Curl = Wrist Curl',
      'Glute Bridge = Single-Leg Glute Bridge',
      'Glute Bridge Hold = Single-Leg Glute Bridge Hold',
      'Lat Pulldown = Single-Arm Lat Pulldown',
      'Leg Press = Single-Leg Leg Press',
      'Lying Leg Curl = Seated Leg Curl = Single-Leg Leg Curl',
      'Seated Cable Row = Single-Arm Cable Row',
      'Seated Calf Raise = Standing Calf Raise',
    ]);
  });
});

let seq = 0;
const set = (date: string, exercise: string, flags: SetEntry['flags'] = []): SetEntry => ({
  id: `v|${seq}`, date, seq: seq++, exercise, setNo: 1, weight: 50, reps: 10, flags, source: 't',
});

describe('liftDone', () => {
  const log = [set('2026-11-01', 'Cable Crunch'), set('2026-11-01', 'Cable Crunch'), set('2026-11-08', 'cable crunch'), set('2026-11-20', 'Cable Crunch', ['warmup']),
    { ...set('2026-11-21', 'Cable Crunch'), reps: null }];
  it('the last day and the days done, spellings together; warm-ups and sets without reps don’t count', () => {
    expect(liftDone(log)('Cable Crunch')).toEqual({ last: '2026-11-08', n: 2 });
    expect(liftDone(log)('Seated Cable Crunch')).toBeUndefined();
  });
  it('only days before the one given', () => {
    expect(liftDone(log, '2026-11-08')('Cable Crunch')).toEqual({ last: '2026-11-01', n: 1 });
  });
});

describe('which variation stays (owner, 2026-12-07)', () => {
  const name = (x: string) => x;
  const doneOf = (d: Record<string, [string, number]>) => (n: string) => (d[n] ? { last: d[n][0], n: d[n][1] } : undefined);
  it('the one done most recently, in the place the exercise first held; other lifts stay put', () => {
    const done = doneOf({ 'Cable Crunch': ['2026-11-01', 9], 'Seated Cable Crunch': ['2026-11-20', 2], 'Decline Crunch': ['2026-11-25', 4] });
    const list = ['Cable Crunch', 'Decline Crunch', 'Standing Cable Crunch', 'Seated Cable Crunch', 'Hanging Leg Raise'];
    expect(dedupeVariations(list, name, done)).toEqual(['Seated Cable Crunch', 'Decline Crunch', 'Hanging Leg Raise']);
    expect(preferVariations(list, name, done)).toEqual(['Seated Cable Crunch', 'Decline Crunch', 'Cable Crunch', 'Standing Cable Crunch', 'Hanging Leg Raise']);
  });
  it('the same last day: the one done on more days', () => {
    const done = doneOf({ 'Cable Crunch': ['2026-11-20', 9], 'Seated Cable Crunch': ['2026-11-20', 2] });
    expect(dedupeVariations(['Seated Cable Crunch', 'Cable Crunch'], name, done)).toEqual(['Cable Crunch']);
  });
  it('the same again, or never done: the one ranked first', () => {
    const done = doneOf({ 'Cable Crunch': ['2026-11-20', 3], 'Seated Cable Crunch': ['2026-11-20', 3] });
    expect(dedupeVariations(['Seated Cable Crunch', 'Cable Crunch'], name, done)).toEqual(['Seated Cable Crunch']);
    expect(dedupeVariations(['Standing Cable Crunch', 'Cable Crunch'], name)).toEqual(['Standing Cable Crunch']);
    expect(dedupeVariations(['Cable Crunch', 'Standing Cable Crunch'], name)).toEqual(['Cable Crunch']);
  });
  it('lifts it can’t read are kept, every one, where they were', () => {
    expect(dedupeVariations(['Zorbo Flex', 'Cable Crunch', 'Zorbo Flex', 'Seated Cable Crunch'], name)).toEqual(['Zorbo Flex', 'Cable Crunch', 'Zorbo Flex']);
  });
  it('variationIn: another variation among the others, never the same lift again', () => {
    expect(variationIn('Seated Cable Crunch', ['Bench Press', 'Cable Crunch'])).toBe('Cable Crunch');
    expect(variationIn('Cable Crunch', ['cable crunch', 'Bench Press'])).toBeUndefined();
    expect(variationIn('Decline Crunch', ['Cable Crunch'])).toBeUndefined();
  });
});

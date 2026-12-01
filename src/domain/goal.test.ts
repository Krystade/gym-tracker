import { describe, expect, it } from 'vitest';
import { defaultSettings, migrateRange, resolveSettings } from './progression';
import { envelope } from './learn/range';

// Owner decision 4 (2026-10-20): the training goal. Synthetic lifts only.
describe('training goal', () => {
  it('size gives 8–12 to compounds and isolation alike (round 69: isolation was 10–15)', () => {
    expect(defaultSettings('Bench Press')).toMatchObject({ repMin: 8, repMax: 12 });
    expect(defaultSettings('Bench Press', undefined, 'size')).toMatchObject({ repMin: 8, repMax: 12 });
    expect(defaultSettings('Cable Curl', undefined, 'size')).toMatchObject({ repMin: 8, repMax: 12 });
  });
  it('strength moves barbell compounds to 5–8, and nothing else', () => {
    for (const lift of ['Bench Press', 'Barbell Squat', 'Deadlift', 'Overhead Press', 'Barbell Row']) {
      expect(defaultSettings(lift, undefined, 'strength'), lift).toMatchObject({ repMin: 5, repMax: 8 });
      expect(envelope(lift).floor).toBeLessThanOrEqual(5); // the range learner allows it
    }
    expect(defaultSettings('Leg Press', undefined, 'strength')).toMatchObject({ repMin: 8, repMax: 12 }); // machine
    expect(defaultSettings('Flat DB Press', undefined, 'strength')).toMatchObject({ repMin: 8, repMax: 12 }); // dumbbell
    expect(defaultSettings('Cable Curl', undefined, 'strength')).toMatchObject({ repMin: 8, repMax: 12 }); // isolation
    expect(defaultSettings('Bench Press', true, 'strength')).toMatchObject({ repMin: 30, repMax: 60 }); // a hold
  });
  it('a lift’s own range wins; a row saved with a default follows the goal', () => {
    const typed = { ...defaultSettings('Bench Press'), repMin: 6, repMax: 10 };
    expect(resolveSettings(typed, 'Bench Press', undefined, 'strength')).toMatchObject({ repMin: 6, repMax: 10 });
    const marked = { ...defaultSettings('Bench Press'), ownRange: true as const };
    expect(resolveSettings(marked, 'Bench Press', undefined, 'strength')).toMatchObject({ repMin: 8, repMax: 12 });
    // Saved for its rest under size, then under strength: the goal decides, both ways.
    const rest = { ...defaultSettings('Bench Press'), rest: 210 };
    expect(resolveSettings(rest, 'Bench Press', undefined, 'strength')).toMatchObject({ repMin: 5, repMax: 8, rest: 210 });
    const restS = { ...defaultSettings('Bench Press', undefined, 'strength'), rest: 210 };
    expect(resolveSettings(restS, 'Bench Press', undefined, 'size')).toMatchObject({ repMin: 8, repMax: 12, rest: 210 });
    expect(resolveSettings(undefined, 'Bench Press', undefined, 'strength')).toMatchObject({ repMin: 5, repMax: 8 });
  });
});

// Round 69 (owner): every 10–15 default became 8–12, and saved rows still at exactly 10–15 move with it, once.
describe('the 10–15 → 8–12 move (round 69)', () => {
  const row = (repMin: number, repMax: number, extra = {}) => ({ key: 'cable curl', repMin, repMax, increment: 5, ...extra });
  it('migrateRange moves exactly 10–15 on a rep lift, and nothing else', () => {
    expect(migrateRange(row(10, 15))).toMatchObject({ repMin: 8, repMax: 12, increment: 5 });
    expect(migrateRange(row(10, 15, { ownRange: true }))).toMatchObject({ repMin: 8, repMax: 12, ownRange: true });
    expect(migrateRange(row(10, 14))).toBeNull();
    expect(migrateRange(row(12, 15))).toBeNull();
    expect(migrateRange(row(8, 12))).toBeNull(); // already moved: running it again changes nothing
    expect(migrateRange(row(10, 15, { timed: true }))).toBeNull(); // a timed lift's seconds
  });
  it('a row saved at 10–15 without its own mark reads as the default, 8–12, not as a typed range', () => {
    expect(resolveSettings(row(10, 15), 'Cable Curl', undefined, 'size')).toMatchObject({ repMin: 8, repMax: 12, rangeFrom: 'default' });
    expect(resolveSettings(row(10, 15, { ownRange: true }), 'Cable Curl', undefined, 'size')).toMatchObject({ repMin: 10, repMax: 15, rangeFrom: 'own' });
    expect(resolveSettings(row(9, 14), 'Cable Curl', undefined, 'size')).toMatchObject({ repMin: 9, repMax: 14, rangeFrom: 'own' });
  });
});

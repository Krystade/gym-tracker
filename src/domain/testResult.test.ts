import { describe, expect, it } from 'vitest';
import type { SetEntry } from './types';
import { defaultSettings } from './progression';
import { nextText, testBannerText, testResult } from './testResult';

let seq = 0;
const s = (date: string, weight: number, reps: number, over: Partial<SetEntry> = {}): SetEntry => ({
  id: `t${seq}`, date, seq: seq++, exercise: 'Incline DB Curl', setNo: 1, weight, reps, flags: [], source: 't', ...over,
});
const st = { ...defaultSettings('Incline DB Curl'), repMin: 8, repMax: 12, increment: 5 };

describe('testResult', () => {
  it('reads the test as progression does, against the recent best, with next time’s target', () => {
    const before = [s('2026-11-01', 30, 10), s('2026-11-01', 30, 9)]; // best 30 × 10: 40 lb
    const t = s('2026-11-08', 35, 7, { flags: ['test'], rir: 0 }); // 35 × 7: 43.2 lb
    const r = testResult([...before, t], t, st)!;
    expect(r).toEqual({ lift: 'Incline DB Curl', points: 1, e1rm: 43, was: 40, next: '30 × 8+' }); // 43 lb's weight for 12 reps, in 5 lb steps
    expect(testBannerText(r)).toEqual({ big: '+3', tone: 'up', title: 'Test done · Incline DB Curl', detail: 'e1RM 43 lb (was 40) · next time 30 × 8+' });
  });
  it('counts reps in reserve in the reading', () => {
    const t = s('2026-11-08', 30, 8, { flags: ['test'], rir: 2 }); // 30 × 10
    expect(testResult([t], t, st)!.e1rm).toBe(40);
  });
  it('leaves out “(was …)” with no reading before it', () => {
    const t = s('2026-11-08', 35, 7, { flags: ['test'] });
    const r = testResult([t], t, st)!;
    expect(r.was).toBeNull();
    expect(testBannerText(r).detail).toBe('e1RM 43 lb · next time 30 × 8+');
  });
  it('is nothing for a set that is not a test, nor for a test that is not a working set', () => {
    const plain = s('2026-11-08', 35, 7);
    expect(testResult([plain], plain, st)).toBeNull();
    const warm = s('2026-11-08', 35, 7, { flags: ['test', 'warmup'] });
    expect(testResult([warm], warm, st)).toBeNull();
  });
  it('says no e1RM for a bodyweight lift, and no points line without points', () => {
    const t: SetEntry = { ...s('2026-11-08', 0, 12, { flags: ['test'] }), exercise: 'Pull-up' };
    const r = testResult([t], t, { ...defaultSettings('Pull-up') })!;
    expect(r.e1rm).toBeNull();
    expect(testBannerText(r).detail).not.toMatch(/e1RM/);
    expect(testBannerText(r).big).toBeNull();
  });
});

describe('testBannerText', () => {
  const r = { lift: 'X', points: 1, e1rm: 208, was: 209, next: null };
  it('shows the e1RM change, down and level too, and nothing without a reading before', () => {
    expect(testBannerText(r)).toMatchObject({ big: '−1', tone: 'down' });
    expect(testBannerText({ ...r, was: 208 })).toMatchObject({ big: '=', tone: 'same' });
    expect(testBannerText({ ...r, was: null })).toMatchObject({ big: null, tone: null });
  });
});

describe('nextText', () => {
  it('says the load weight first, per-set reps where it has them, and open-ended reps unless maxed', () => {
    expect(nextText({ weight: 35, reps: 8, unit: '', kind: 'test' })).toBe('35 × 8+');
    expect(nextText({ weight: 40, reps: 9, perSet: [10, 9, 9], unit: '', kind: 'increase' })).toBe('40 × 10 · 9 · 9');
    expect(nextText({ weight: 0, reps: 12, unit: '', kind: 'repeat' })).toBe('BW × 12+');
    expect(nextText({ weight: -30, reps: 8, unit: '', kind: 'repeat' })).toBe('BW − 30 × 8+');
    expect(nextText({ weight: 50, reps: 12, unit: '', kind: 'maxed' })).toBe('50 × 12');
    expect(nextText({ weight: null, reps: 8, unit: '', kind: 'new' })).toBeNull();
  });
});

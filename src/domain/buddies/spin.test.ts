import { describe, expect, it } from 'vitest';
import { addDays } from '../analytics';
import { mergeMeta } from '../cloud';
import { defaultProfile } from '../profile';
import type { Flag, SetEntry } from '../types';
import { ledgerOf, pull, PULL, rng, starter, walletOf, ticketsOn, allTickets, canSpend, multiBill } from './gacha';
import { INCOME } from './points';
import { BUDDIES } from './roster';
import { isBuddyKey, mergeBuddyItem, mergeBuddyMeta } from './kept';
import {
  canSpin, draw, evOf, FALLBACK_SESSION, MIN_SESSIONS, MIN_TARGET, mergeSpins, ORDER, parseSpin, parseSpins, PER_WEEK, SLICES, spinOf, spinTarget,
  spinTotals, spinWindow, wheelFor, wheelOf, WINDOW_DAYS, type Spin, type Spins,
} from './spin';

// The daily spin (domain/buddies/spin). Synthetic logs only.
let seq = 0;
const set = (date: string, exercise: string, weight: number, reps: number | null, flags: Flag[] = [], extra: Partial<SetEntry> = {}): SetEntry =>
  ({ id: `t|${date}|${exercise}|${++seq}`, date, seq, exercise, setNo: seq, weight, reps, flags, source: 'app', ...extra });
const profile = { ...defaultProfile(), weeklyGoal: 2 };
const TODAY = '2026-12-07';

/** A seeded synthetic lifter: `perWeek` sessions a week of about `sets` working sets, some cardio, for `weeks` before today. */
function lifter(seed: number, weeks: number, perWeek: number, sets: number, cardioMin: number): SetEntry[] {
  const r = rng(seed), out: SetEntry[] = [];
  for (let d = weeks * 7; d >= 1; d--) {
    if (r() >= perWeek / 7) continue;
    const day = addDays(TODAY, -d), n = Math.max(1, Math.round(sets * (0.7 + 0.6 * r())));
    for (let i = 0; i < n; i++) out.push(set(day, i % 2 ? 'Cable Curl' : 'Skullcrusher', 40 + i, 10));
    if (i0(r, 0.5) && cardioMin) out.push(set(day, 'Treadmill', 0, null, ['cardio'], { cardio: { seconds: cardioMin * 60 } }));
    if (i0(r, 0.2)) out.push(set(day, 'Cable Curl', 20, 12, ['warmup'])); // a warm-up: never paid
  }
  return out;
}
const i0 = (r: () => number, p: number) => r() < p;

describe('the target: a seventh of the account’s average session, learned from its own log', () => {
  it('reads the 8 weeks before today, today’s sets aside', () => {
    expect(spinWindow(TODAY)).toEqual({ start: addDays(TODAY, -WINDOW_DAYS), end: addDays(TODAY, -1) });
    const log = [...lifter(1, 8, 3, 12, 20), set(TODAY, 'Cable Curl', 50, 10)];
    const a = wheelOf(log, profile, TODAY).target, b = wheelOf(log.filter((e) => e.date < TODAY), profile, TODAY).target;
    expect(a).toEqual(b);
    // Sets from before the window don't count either.
    const c = wheelOf([...log, ...lifter(2, 30, 6, 40, 60).filter((e) => e.date < addDays(TODAY, -WINDOW_DAYS))], profile, TODAY).target;
    expect(c).toEqual(a);
  });
  it('is the window’s income (sets, cardio, the session bonus, goal weeks) over its sessions, a seventh of it', () => {
    const days = [3, 5, 10, 12, 17].map((n) => addDays(TODAY, -n));
    const log = days.flatMap((d) => [...Array.from({ length: 10 }, () => set(d, 'Cable Curl', 40, 10)), set(d, 'Bike', 0, null, ['cardio'], { cardio: { seconds: 9 * 60 } })]);
    const t = wheelOf(log, profile, TODAY).target;
    expect(t.learned).toBe(true);
    expect(t.sessions).toBe(5);
    // 50 sets, 45 cardio minutes (15), 5 sessions (25), and goal weeks of 2 sessions a week met along the way, at 20 each.
    const goalWeeks = (t.perSession * 5 - 50 - 15 - 25) / INCOME.goalWeek;
    expect(Number.isInteger(goalWeeks) && goalWeeks >= 1 && goalWeeks <= 3).toBe(true);
    expect(t.target).toBeCloseTo(t.perSession / PER_WEEK, 9);
  });
  it(`a new account (under ${MIN_SESSIONS} sessions in the window) goes by a 15-set session: (15 + 5) / 7`, () => {
    expect(FALLBACK_SESSION).toBe(20);
    for (const log of [[], lifter(3, 8, 0.2, 10, 0).slice(0, 10)]) {
      const t = wheelOf(log, profile, TODAY).target;
      if (t.sessions < MIN_SESSIONS) expect(t).toMatchObject({ learned: false, perSession: 20, target: 20 / 7 });
    }
    expect(spinTarget({ start: TODAY, sets: [], prs: [], steps: [], sessions: [], goalWeeks: [], cardio: [] }).target).toBeCloseTo(20 / 7, 9);
  });
});

describe('the wheel: a fixed shape, its odds solved so the average win is the target', () => {
  const targets = [MIN_TARGET, 2.5, 20 / 7, 3.3, 4.1, 5, 6.66, 8, 10, 13.7, 20, 35, 60];
  it.each(targets)('target %s: odds add to 1, none below 0, whole points rising, the average win the target', (T) => {
    const w = wheelFor(T);
    const ps = ORDER.map((k) => w.prizes[k].p);
    expect(ps.every((p) => p >= 0)).toBe(true);
    expect(ps.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    const pts = (['lo', 'one', 'mid', 'top'] as const).map((k) => w.prizes[k].points);
    expect(pts.every(Number.isInteger)).toBe(true);
    expect(pts[0]).toBeGreaterThanOrEqual(1);
    expect(pts.every((x, i) => i === 0 || x > pts[i - 1])).toBe(true);
    expect(w.prizes.buddy.value).toBe(PULL.buddy);
    expect(w.prizes.acc.value).toBe(PULL.acc);
    expect(evOf(w.prizes)).toBeCloseTo(T, 9);
    expect(w.ev).toBeCloseTo(T, 9);
  });
  it('the face: eight slices, points ½, 1, 1½ and 3 times a base, both tickets once, the top prize once', () => {
    expect(SLICES).toHaveLength(8);
    expect(SLICES.filter((s) => s === 'buddy')).toHaveLength(1);
    expect(SLICES.filter((s) => s === 'acc')).toHaveLength(1);
    expect(SLICES.filter((s) => s === 'top')).toHaveLength(1);
    const w = wheelFor(10);
    expect(w.prizes.top.points / w.prizes.one.points).toBeCloseTo(3, 0);
  });
  it('the fallback session’s table (reported): +1, +2, +3, +7, a buddy ticket and an accessory ticket', () => {
    const w = wheelFor(20 / 7);
    const table = ORDER.map((k) => ({ k, pts: w.prizes[k].points, pct: +(w.prizes[k].p * 100).toFixed(1) }));
    console.log(JSON.stringify({ target: +w.target.toFixed(3), ev: +w.ev.toFixed(3), table }));
    expect(table.map((x) => x.pts)).toEqual([1, 2, 3, 7, 0, 0]);
    expect(w.prizes.buddy.p).toBeGreaterThan(0.01);
    expect(w.prizes.acc.p).toBeGreaterThan(0.01);
  });
  it('the expected value is within ±5 % of the target across synthetic logs (and the draw’s mean lands there too)', () => {
    const logs = [
      lifter(11, 8, 1.2, 10, 0), lifter(12, 8, 3, 15, 20), lifter(13, 8, 5, 25, 40), lifter(14, 8, 2, 8, 0), lifter(15, 4, 4, 30, 60),
      lifter(16, 8, 6, 40, 90), lifter(17, 8, 0.6, 6, 0), [],
    ];
    for (const [i, log] of logs.entries()) {
      const { wheel, target } = wheelOf(log, profile, TODAY);
      expect(Math.abs(wheel.ev - target.target) / target.target).toBeLessThanOrEqual(0.05);
      // Drawn over many accounts' days, the mean win is the target too (a ticket at its pull).
      let tot = 0;
      const N = 20_000;
      for (let n = 0; n < N; n++) {
        const d = draw(wheel, `acct${i}-${n % 97}`, addDays(TODAY, n));
        tot += d.kind === 'buddy' ? PULL.buddy : d.kind === 'acc' ? PULL.acc : wheel.prizes[d.kind].points;
      }
      expect(Math.abs(tot / N - target.target) / target.target).toBeLessThan(0.05);
    }
  });
  it('a draw lands on a slice of its prize, the same for the same account and day', () => {
    const w = wheelFor(4);
    for (let n = 0; n < 200; n++) {
      const d = draw(w, 'acct', addDays(TODAY, n));
      expect(SLICES[d.slice]).toBe(d.kind);
      expect(Math.abs(d.offset)).toBeLessThan(0.5);
      expect(draw(w, 'acct', addDays(TODAY, n))).toEqual(d);
    }
    expect(new Set(Array.from({ length: 50 }, (_, n) => draw(w, `a${n}`, TODAY).kind)).size).toBeGreaterThan(2);
  });
});

describe('once a day', () => {
  const w = wheelFor(20 / 7);
  const on = (day: string, at = 1): Spin => spinOf(draw(w, 'acct', day), w, day, at);
  it('today’s spin used, today is done; tomorrow is open again; missed days don’t stack', () => {
    const spins: Spins = { [addDays(TODAY, -3)]: on(addDays(TODAY, -3)) };
    expect(canSpin(spins, TODAY)).toBe(true);
    const after = { ...spins, [TODAY]: on(TODAY) };
    expect(canSpin(after, TODAY)).toBe(false);
    expect(canSpin(after, addDays(TODAY, 1))).toBe(true);
    // Three days away still give one spin today, never four.
    expect(Object.keys(after).filter((d) => d > addDays(TODAY, -3))).toEqual([TODAY]);
  });
  it('a spin pays points or one banner’s ticket, read as untrusted', () => {
    const ok: Spin = { day: TODAY, at: 5, won: 'points', pts: 7 };
    expect(parseSpin(ok)).toEqual(ok);
    expect(parseSpin({ day: TODAY, at: 5, won: 'buddy', pts: 0 })).toEqual({ day: TODAY, at: 5, won: 'buddy', pts: 0 });
    for (const bad of [{ ...ok, pts: 0 }, { ...ok, won: 'buddy' }, { ...ok, won: 'gold' }, { ...ok, pts: 2.5 }, { ...ok, pts: -1 }, { ...ok, pts: 1e9 }, { ...ok, day: '12/7' }, { ...ok, at: NaN }, null, 'x']) {
      expect(parseSpin(bad)).toBeNull();
    }
    // Kept under its own day only.
    expect(parseSpins({ [TODAY]: ok, '2026-12-06': ok, junk: 1 })).toEqual({ [TODAY]: ok });
  });
});

describe('two phones: one result per day', () => {
  const a: Spin = { day: TODAY, at: 100, won: 'points', pts: 3 };
  const b: Spin = { day: TODAY, at: 200, won: 'acc', pts: 0 };
  const y: Spin = { day: '2026-12-06', at: 50, won: 'points', pts: 1 };
  it('a merge keeps every day either has, the first spun of a day both have, the same from either side', () => {
    expect(mergeSpins({ [TODAY]: a }, { [TODAY]: b, [y.day]: y })).toEqual({ [y.day]: y, [TODAY]: a });
    expect(mergeSpins({ [TODAY]: b, [y.day]: y }, { [TODAY]: a })).toEqual({ [y.day]: y, [TODAY]: a });
    const tie = { ...b, at: 100 };
    expect(mergeSpins({ [TODAY]: a }, { [TODAY]: tie })).toEqual(mergeSpins({ [TODAY]: tie }, { [TODAY]: a }));
  });
  it('through the account sync (domain/cloud mergeMeta) and the backup file: the second phone’s spin of the day doesn’t add', () => {
    expect(isBuddyKey('spins')).toBe(true);
    const phone = { spins: { [TODAY]: b } }, cloud = { spins: { [TODAY]: a, [y.day]: y } };
    const m = mergeMeta(phone, cloud, {});
    expect(m.items.spins).toEqual({ [y.day]: y, [TODAY]: a });
    expect(m.pull.spins).toEqual({ [y.day]: y, [TODAY]: a });
    expect(spinTotals(m.items.spins as Spins)).toEqual({ points: 4, tickets: { buddy: 0, acc: 0 } });
    expect(mergeBuddyMeta(phone, cloud).spins).toEqual({ [y.day]: y, [TODAY]: a });
    // A side that doesn't read loses to one that does.
    expect(mergeBuddyItem('spins', 'junk', { [TODAY]: a })).toEqual({ [TODAY]: a });
    expect(mergeBuddyMeta({ spins: 'junk' }, {})).toEqual({});
  });
});

describe('the wallet: spins count beside training, everywhere the balance shows', () => {
  const day = '2026-12-01';
  const l0 = ledgerOf([starter(BUDDIES[0].id, 1, day)]);
  it('points add; a ticket is good on its own banner only, and is spent before either banner’s', () => {
    const spun = spinTotals({ [TODAY]: { day: TODAY, at: 1, won: 'acc', pts: 0 }, [day]: { day, at: 1, won: 'points', pts: 7 } });
    const w = walletOf({ points: 10, tickets: 1 }, l0, spun);
    expect(w).toEqual({ points: 17, tickets: 1, only: { buddy: 0, acc: 1 } });
    expect([ticketsOn(w, 'buddy'), ticketsOn(w, 'acc'), allTickets(w)]).toEqual([1, 2, 2]);
    expect(multiBill(w, 'acc').tickets).toBe(2);
    expect(multiBill(w, 'buddy').tickets).toBe(1);
    // A ticket spent on Accessories takes the spin's first: either banner's stays.
    const t1 = pull(l0, 'acc', 'ticket', 9, 2, TODAY), l1 = ledgerOf([...l0.spends, t1]);
    expect(walletOf({ points: 10, tickets: 1 }, l1, spun)).toEqual({ points: 17 + t1.refund, tickets: 1 });
    // Only the spin's ticket and it's for the other banner: no ticket pull on this one.
    const w2 = walletOf({ points: 0, tickets: 0 }, l0, spun);
    expect(canSpend(w2, l0, { kind: 'ticket', banner: 'buddy', got: null })).toBe(false);
    expect(canSpend(w2, l0, { kind: 'ticket', banner: 'acc', got: null })).toBe(true);
  });
  it('without spins the wallet is as before', () => {
    expect(walletOf({ points: 10, tickets: 2 }, l0)).toEqual({ points: 10, tickets: 2 });
    expect(walletOf({ points: 10, tickets: 2 }, l0, spinTotals({}))).toEqual({ points: 10, tickets: 2 });
  });
});

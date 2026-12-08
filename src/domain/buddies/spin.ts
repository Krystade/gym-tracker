import { addDays } from '../analytics';
import { PULL, rng } from './gacha';
import { INCOME } from './points';
import type { Banner } from './roster';
import type { Context } from '../achievements';
import type { SetEntry } from '../types';
import { trainingOf, type Training } from './stats';

// The daily spin (owner 2026-12-07): once a day per account, just for opening the app (no set needed), the local date the day.
// Missed days don't stack, and there's no streak. What it pays goes into the buddies' wallet (domain/buddies/gacha walletOf)
// beside what training earned, never into `earned` itself: friends see lifetime earned (domain/buddies/share), and they never
// see spins.
// - Its worth is learned from the account's own log: on average a spin pays a seventh of an average session's points over the
//   8 weeks before today (INCOME: 1 a set, 1 per 3 cardio minutes, 5 a session, 20 a goal week, all spread over the sessions),
//   so a week of spins is worth about one more session. Under MIN_SESSIONS sessions in that window it goes by a 15-set session.
// - The wheel's shape is fixed (SLICES: points at ½, 1, 1½ and 3 times a base, a buddy ticket and an accessory ticket); the base
//   and the odds are solved so the average win is the target exactly, a ticket valued at its banner's pull (gacha PULL).
// - Kept as one synced item, `spins`: each day's result by its date (domain/buddies/kept). Two phones' merge keeps one per date,
//   the first spun; the draw is seeded by the account and the date, so a second phone spinning before it syncs lands the same.

export const WINDOW_DAYS = 56;
export const MIN_SESSIONS = 3;
/** A new account's session: 15 working sets and the session's bonus (20 points, so about 2.9 a spin). */
export const FALLBACK_SESSION = 15 * INCOME.set + INCOME.session;
/** A spin is worth a seventh of a session. */
export const PER_WEEK = 7;
/** The least a spin averages: below about 2 points the smallest prize (1) alone is worth more than the target. */
export const MIN_TARGET = 2;

export type PrizeKind = 'lo' | 'one' | 'mid' | 'top' | 'buddy' | 'acc';
export const POINT_KINDS = ['lo', 'one', 'mid', 'top'] as const;
/** Each points prize as a multiple of the base. */
export const MULT: Record<(typeof POINT_KINDS)[number], number> = { lo: 0.5, one: 1, mid: 1.5, top: 3 };
/** How the points' share of the odds is split before it's tuned to the target exactly. */
export const SHAPE: Record<(typeof POINT_KINDS)[number], number> = { lo: 0.4, one: 0.3, mid: 0.2, top: 0.1 };
/** Each ticket's share of the target's worth, and the most the two tickets' odds may come to together. */
export const TICKET_SHARE: Record<Banner, number> = { buddy: 0.1, acc: 0.1 };
export const TICKET_CAP = 0.25;
/** The wheel's face, clockwise from the pointer at rest: eight equal slices (the odds are on the Odds sheet). */
export const SLICES: readonly PrizeKind[] = ['lo', 'one', 'buddy', 'mid', 'lo', 'top', 'one', 'acc'];

export interface Prize { kind: PrizeKind; /** Points it pays (0 for a ticket). */ points: number; p: number; /** In points: a ticket at its pull. */ value: number }
export interface Wheel { target: number; prizes: Record<PrizeKind, Prize>; /** The average win, in points. */ ev: number }

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

/** Points `t` earned, and its sessions (domain/buddies/points INCOME; no achievements, no tickets). */
export function sessionIncome(t: Training): { sessions: number; points: number } {
  const cardioMin = Math.floor(sum(t.cardio.map((c) => c.min)));
  const points = INCOME.set * t.sets.length + Math.floor(cardioMin / INCOME.cardioMin) + INCOME.session * t.sessions.length + INCOME.goalWeek * t.goalWeeks.length;
  return { sessions: t.sessions.length, points };
}

/** The window a spin's worth is read over: the WINDOW_DAYS before `today` (today's sets aside, so the odds hold all day). */
export const spinWindow = (today: string): { start: string; end: string } => ({ start: addDays(today, -WINDOW_DAYS), end: addDays(today, -1) });

export interface Target { target: number; perSession: number; sessions: number; learned: boolean }
/** What a spin averages, from the window's training (stats trainingOf over spinWindow). */
export function spinTarget(t: Training): Target {
  const { sessions, points } = sessionIncome(t);
  const learned = sessions >= MIN_SESSIONS;
  const perSession = learned ? points / sessions : FALLBACK_SESSION;
  return { target: Math.max(MIN_TARGET, perSession / PER_WEEK), perSession, sessions, learned };
}

/** Today's wheel for a log: its target from the window's training (`profile` for the goal weeks), and the wheel solved for it. */
export function wheelOf(entries: readonly SetEntry[], profile: Context['profile'], today: string): { wheel: Wheel; target: Target } {
  const { start, end } = spinWindow(today);
  const target = spinTarget(trainingOf(entries, { start, today: end, profile }));
  return { wheel: wheelFor(target.target), target };
}

/** The value of a prize in points: a ticket at its banner's pull. */
const worth = (k: PrizeKind, points: number) => (k === 'buddy' ? PULL.buddy : k === 'acc' ? PULL.acc : points);

/**
 * The wheel for a target: the tickets' odds a fixed share of it, the points rounded from a base, then the points' odds moved
 * toward the smallest or the largest prize just enough that the average win is the target exactly.
 */
export function wheelFor(target: number): Wheel {
  const T = Math.max(MIN_TARGET, Number.isFinite(target) ? target : MIN_TARGET);
  let pb = (TICKET_SHARE.buddy * T) / PULL.buddy, pa = (TICKET_SHARE.acc * T) / PULL.acc;
  if (pb + pa > TICKET_CAP) { const k = TICKET_CAP / (pb + pa); pb *= k; pa *= k; }
  const mass = 1 - pb - pa, want = T - pb * PULL.buddy - pa * PULL.acc;
  const base = want / (mass * sum(POINT_KINDS.map((k) => SHAPE[k] * MULT[k])));
  // Whole points, each prize above the one before it.
  const v = { lo: 0, one: 0, mid: 0, top: 0 };
  let floor = 1;
  for (const k of POINT_KINDS) { v[k] = Math.max(floor, Math.round(MULT[k] * base)); floor = v[k] + 1; }
  const p0 = Object.fromEntries(POINT_KINDS.map((k) => [k, mass * SHAPE[k]])) as Record<(typeof POINT_KINDS)[number], number>;
  const ev0 = sum(POINT_KINDS.map((k) => p0[k] * v[k]));
  // Mix toward all-smallest (ev too high) or all-largest (too low): a straight line in the mix, solved for the target.
  const to = want < ev0 ? 'lo' : 'top', end = mass * v[to];
  const lam = end === ev0 ? 0 : Math.min(1, Math.max(0, (ev0 - want) / (ev0 - end)));
  const p = Object.fromEntries(POINT_KINDS.map((k) => [k, (1 - lam) * p0[k] + (k === to ? lam * mass : 0)])) as typeof p0;
  const prizes = {
    ...Object.fromEntries(POINT_KINDS.map((k) => [k, { kind: k, points: v[k], p: p[k], value: v[k] }])),
    buddy: { kind: 'buddy', points: 0, p: pb, value: PULL.buddy },
    acc: { kind: 'acc', points: 0, p: pa, value: PULL.acc },
  } as Record<PrizeKind, Prize>;
  return { target: T, prizes, ev: evOf(prizes) };
}

/** The average win of a set of prizes, in points. */
export const evOf = (prizes: Record<PrizeKind, Prize>): number => sum(Object.values(prizes).map((x) => x.p * worth(x.kind, x.points)));

/** Each prize in the order the Odds sheet lists them: the points smallest first, then the tickets. */
export const ORDER: readonly PrizeKind[] = ['lo', 'one', 'mid', 'top', 'buddy', 'acc'];

/** A 32-bit hash of a string (FNV-1a): the account and the day as a seed. */
export function seedOf(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

export interface Draw { kind: PrizeKind; /** The slice it lands on (SLICES' index). */ slice: number; /** Where in that slice, -0.5 … 0.5 of its width. */ offset: number }
/** Today's draw for an account: the same for the same account and day (so a second phone lands where the first did). */
export function draw(w: Wheel, key: string, day: string): Draw {
  const next = rng(seedOf(`${key}|${day}`));
  const x = next();
  let acc = 0, kind: PrizeKind = 'lo';
  for (const k of ORDER) { acc += w.prizes[k].p; kind = k; if (x < acc) break; }
  const at = SLICES.map((s, i) => (s === kind ? i : -1)).filter((i) => i >= 0);
  const slice = at[Math.floor(next() * at.length)];
  return { kind, slice, offset: (next() - 0.5) * 0.7 };
}

export type Won = 'points' | Banner;
/** One day's spin as kept: what it paid. */
export interface Spin { day: string; /** When (epoch ms): the first of two phones' wins a merge. */ at: number; won: Won; /** Points paid (0 for a ticket). */ pts: number }
export type Spins = Record<string, Spin>;

export const spinOf = (d: Draw, w: Wheel, day: string, at: number): Spin =>
  (d.kind === 'buddy' || d.kind === 'acc' ? { day, at, won: d.kind, pts: 0 } : { day, at, won: 'points', pts: w.prizes[d.kind].points });

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const PTS_MAX = 100_000;
/** A kept spin, read as untrusted: anything off shape is none. */
export function parseSpin(x: unknown): Spin | null {
  const s = x as Partial<Spin> | null;
  if (!s || typeof s !== 'object' || typeof s.day !== 'string' || !DAY.test(s.day)) return null;
  if (typeof s.at !== 'number' || !Number.isFinite(s.at) || s.at < 0) return null;
  if (s.won !== 'points' && s.won !== 'buddy' && s.won !== 'acc') return null;
  if (!Number.isInteger(s.pts) || s.pts! < 0 || s.pts! > PTS_MAX || (s.won === 'points') !== s.pts! > 0) return null;
  return { day: s.day, at: s.at, won: s.won, pts: s.pts! };
}
/** Every kept spin that reads, each under its own day. */
export function parseSpins(x: unknown): Spins {
  const out: Spins = {};
  if (x && typeof x === 'object' && !Array.isArray(x)) {
    for (const [d, v] of Object.entries(x)) { const s = parseSpin(v); if (s && s.day === d) out[d] = s; }
  }
  return out;
}

/** The one of two spins on a day that stands: the first spun (a tie: the larger JSON, so every phone picks the same). */
const first = (a: Spin, b: Spin): Spin => (a.at !== b.at ? (a.at < b.at ? a : b) : JSON.stringify(a) >= JSON.stringify(b) ? a : b);
/** Two phones' spins: every day either has, one result per day. */
export function mergeSpins(a: unknown, b: unknown): Spins {
  const x = parseSpins(a), y = parseSpins(b), out: Spins = { ...y, ...x };
  for (const d of Object.keys(x)) if (y[d]) out[d] = first(x[d], y[d]);
  return Object.fromEntries(Object.entries(out).sort(([p], [q]) => (p < q ? -1 : 1)));
}

/** Whether today's spin is still to come: one a day, and missed days don't stack (only today's counts). */
export const canSpin = (spins: Spins, today: string): boolean => !spins[today];

/** What every spin has paid: points, and tickets for one banner each. */
export interface SpinTotals { points: number; tickets: Record<Banner, number> }
export function spinTotals(spins: Spins): SpinTotals {
  const out: SpinTotals = { points: 0, tickets: { buddy: 0, acc: 0 } };
  for (const s of Object.values(spins)) { if (s.won === 'points') out.points += s.pts; else out.tickets[s.won]++; }
  return out;
}

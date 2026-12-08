import type { Equipment } from './equipment';
import { liftKey } from './ids';
import { liftFactsVersion, movementPhrase, resolveLift, words, type Needs } from './lifts';
import { tagsOf } from './learn/tags';
import { MUSCLES, type Vector } from './muscles';
import type { SetEntry } from './types';

// One exercise, one place in a session (owner, 2026-12-07: Cable Crunch, Seated Cable Crunch and Standing Cable Crunch are never
// recommended together). Two lifts are variations of one exercise when they are the same movement (lifts.ts movementPhrase, and
// learn/tags' move and main muscle) with the same implement, and their names differ only in how the body is placed (seated,
// standing, kneeling, lying...) and/or one arm or leg against both. Anything else keeps them apart: a bench angle (Incline DB
// Curl, DB Curl), a grip (Hammer Curl, DB Curl), an attachment (Rope Pushdown, Cable Pushdown), the gear (EZ-Bar Curl, Barbell
// Curl) or any other word (Bayesian Cable Curl, Cable Curl). Every recommender keeps one variation per session or plan day; a
// lift added by hand is never stopped. Generic names only; no user data.

/** How the body is placed: never a different exercise. */
const POSITION = ['half kneeling', 'tall kneeling', 'side lying', 'bent over', 'bentover', 'seated', 'sitting', 'standing', 'kneeling', 'lying', 'laying', 'prone', 'supine'];
/** One arm or leg at a time, or both: never a different exercise. */
const ONE_SIDE = ['single arm', 'single armed', 'single leg', 'single legged', 'single hand', 'single handed', 'one arm', 'one armed', 'one leg', 'one legged',
  'one hand', 'one handed', '1 arm', '1 leg', 'two arm', 'two armed', 'two leg', 'two legged', 'both arm', 'double arm', 'unilateral', 'bilateral',
  'alternating', 'alternate', 'alt'];
/** Grip words, read as learn/tags' grip (compared there, so "Hammer Curl" and "Neutral-Grip DB Curl" are one). */
const GRIP = ['close grip', 'narrow grip', 'wide grip', 'reverse grip', 'neutral grip', 'diamond', 'close', 'wide', 'underhand', 'supinated', 'neutral', 'hammer', 'vbar'];
/** Bench angles, read as learn/tags' angle (flat when none is named). */
const ANGLE = ['incline', 'decline', 'flat'];
/** Words that say nothing about which exercise it is. */
const FILLER = ['biceps', 'triceps', 'ab', 'abs', 'a', 'the', 'with', 'on', 'attachment'];
/**
 * Gear words, first match in this order (as lifts.ts reads them), and the implement each names. A rope is a cable lift, but it
 * stays in the name's other words: it's the attachment, like a grip (a rope pushdown isn't a bar pushdown).
 */
const IMPLEMENT: [string, string][] = [
  ['smith', 'smith'], ['landmine', 'landmine'], ['tbar', 'landmine'], ['trap bar', 'trap bar'], ['ez', 'ez'], ['kb', 'kb'], ['band', 'band'],
  ['safety bar', 'safety bar'], ['cable', 'cable'], ['rope', 'cable'], ['pulley', 'cable'], ['db', 'db'], ['barbell', 'barbell'], ['plate', 'plate'],
  ['machine', 'machine'], ['bodyweight', 'bodyweight'],
];
const split = (p: string) => p.split(' ');
/** Phrases, the longest first so "single leg" goes before a lone word. */
const phrases = (ps: string[]) => ps.map(split).sort((a, b) => b.length - a.length);
/** Every phrase left out of a name's other words. */
const DROP = phrases([...POSITION, ...ONE_SIDE, ...GRIP, ...ANGLE, ...FILLER, ...IMPLEMENT.map(([w]) => w).filter((w) => w !== 'rope')]);
/** The words that never make another exercise. */
const PLACED = phrases([...POSITION, ...ONE_SIDE]);
const POSITION_WORDS = new Set(POSITION.filter((p) => !p.includes(' ')));
/** Whether the words hold this phrase, word for word. */
const has = (ws: string[], phrase: string): boolean => { const t = split(phrase); return ws.some((_, i) => t.every((x, j) => ws[i + j] === x)); };

/** The gear a lift needs, as an implement: the first way to do it, benches and racks aside. Null: the gear isn't known. */
const BENCH = new Set<Equipment>(['bench press station', 'flat bench', 'incline bench', 'decline bench', 'preacher bench', 'back extension bench', 'hip thrust bench', 'squat rack']);
const GEAR: Partial<Record<Equipment, string>> = {
  barbell: 'barbell', 'ez bar': 'ez', 'trap bar': 'trap bar', landmine: 'landmine', dumbbells: 'db', kettlebells: 'kb', plates: 'plate', 'smith machine': 'smith',
  'cable stack': 'cable', 'dual cable': 'cable', 'lat pulldown': 'cable', 'pull-up bar': 'pull-up bar', 'dip station': 'dip station', 'captain’s chair': 'captain’s chair', sled: 'sled',
};
function implementOf(ws: string[], needs: Needs | null): string | null {
  const named = IMPLEMENT.find(([w]) => has(ws, w));
  if (named) return named[1];
  if (!needs) return null;
  const main = needs[0]?.find((e) => !BENCH.has(e));
  return main ? GEAR[main] ?? 'machine' : 'bodyweight';
}

/** The words without these phrases, in their order. */
function without(ws: string[], drop: string[][]): string[] {
  const out: string[] = [];
  for (let i = 0; i < ws.length;) {
    const hit = drop.find((t) => t.every((x, j) => ws[i + j] === x));
    if (hit) i += hit.length;
    else out.push(ws[i++]);
  }
  return out;
}

/** The muscle a lift trains most (the first at its top weight, as rotation.mainMuscle). */
function mainOf(v: Vector | null): string {
  let best = '', w = 0;
  for (const m of MUSCLES) if ((v?.[m] ?? 0) > w) { w = v![m]!; best = m; }
  return best;
}

function keyOf(name: string): string | null {
  const r = resolveLift(name);
  if (r.how === 'built' || r.how === 'none') {
    // A name the catalog doesn't list may be a catalog lift with position or side words ("Seated Hammer Curl"): it is that lift,
    // whose record also knows the gear its words leave out.
    const ws = words(name), core = without(ws, PLACED);
    const c = core.length && core.length < ws.length ? resolveLift(core.join(' ')) : null;
    if (c?.lift && (c.how === 'catalog' || c.how === 'alias')) return variationKey(c.lift.name);
  }
  // A name the app can't read, or cardio (minutes, not muscles): never a variation of anything.
  if (!r.m) return null;
  // A catalog lift, under any of its names, is that lift. "Works like…" stands in for a name only where the name says no movement
  // itself; otherwise the name's own words count, with the lift it works like for what they leave out (learn/tags does the same).
  const rec = r.lift && (r.how === 'catalog' || r.how === 'alias' || (r.how === 'like' && !movementPhrase(name))) ? r.lift : null;
  const src = rec?.name ?? name;
  const phrase = movementPhrase(src);
  if (!phrase) return null;
  const ws = words(src);
  const imp = implementOf(ws, rec ? rec.needs : r.needs);
  // An unknown implement can't be shared.
  if (!imp) return null;
  const t = tagsOf(src);
  // The movement without the position words its phrase holds (lifts.ts reads "seated leg curl" for its machine): a leg curl.
  const move = split(phrase).filter((w) => !POSITION_WORDS.has(w)).join(' ');
  // Its other words, in any order: all but the movement's, the ones that never make another exercise and the ones compared above.
  const other = without(ws, DROP);
  for (const w of split(move)) { const i = other.indexOf(w); if (i >= 0) other.splice(i, 1); }
  return [move, imp, t.move ?? '', mainOf(r.m), t.ang, t.grip ?? '', other.sort().join(' ')].join('|');
}

const KEYS = new Map<string, string | null>();
let keysVersion = -1;
/**
 * What makes a lift the exercise it is (see the file's head), as one string: two names with the same key are variations of one
 * exercise. Null for a name that can't be read, cardio, or a lift whose gear isn't known: such a name is never one of a pair.
 */
export function variationKey(name: string): string | null {
  const fv = liftFactsVersion();
  if (fv !== keysVersion) { KEYS.clear(); keysVersion = fv; }
  let k = KEYS.get(name);
  if (k === undefined) {
    k = keyOf(name);
    if (KEYS.size >= 2000) KEYS.clear();
    KEYS.set(name, k);
  }
  return k;
}

/** Whether two lifts are variations of one exercise (the same lift included). Never for a lift that can't be read. */
export function sameVariation(a: string, b: string): boolean {
  const ka = variationKey(a);
  return ka != null && ka === variationKey(b);
}

/** Of `others`, the first that is another variation of `name`'s exercise: another name, so the same lift again never counts. */
export function variationIn(name: string, others: Iterable<string>): string | undefined {
  const k = variationKey(name);
  if (k == null) return undefined;
  for (const o of others) if (liftKey(o) !== liftKey(name) && variationKey(o) === k) return o;
  return undefined;
}

/** When a lift was last done (a day), and how often (on how many days, or sets where a recommender counts those). */
export interface Done { last: string; n: number }
/** A set that counts as done: as progression.isWorking (not imported: progression reads care, which reads this). */
const worked = (e: SetEntry) => !e.flags.includes('warmup') && !e.flags.includes('partial') && e.reps != null && e.reps > 0;
/** Each lift's last day and days done, by its spellings together; only days before `before` when given. */
export function liftDone(entries: readonly SetEntry[], before?: string): (name: string) => Done | undefined {
  const by = new Map<string, { last: string; dates: Set<string> }>();
  for (const e of entries) {
    if ((before != null && e.date >= before) || !worked(e)) continue;
    const k = liftKey(e.exercise);
    let x = by.get(k);
    if (!x) by.set(k, (x = { last: '', dates: new Set() }));
    x.dates.add(e.date);
    if (e.date > x.last) x.last = e.date;
  }
  return (name) => { const x = by.get(liftKey(name)); return x && { last: x.last, n: x.dates.size }; };
}

/**
 * The list with each exercise's variations reordered among the places they hold (every other item stays put), the one to keep
 * first (owner, 2026-12-07): the one done most recently, then the one done on more days, then the one ranked first. A
 * recommender that takes the first that fits then keeps the right one.
 */
export function preferVariations<T>(items: readonly T[], nameOf: (t: T) => string, done: (name: string) => Done | undefined = () => undefined): T[] {
  const groups = new Map<string, number[]>();
  items.forEach((t, i) => {
    const k = variationKey(nameOf(t));
    if (k == null) return;
    const g = groups.get(k);
    if (g) g.push(i); else groups.set(k, [i]);
  });
  const out = [...items];
  for (const at of groups.values()) {
    if (at.length < 2) continue;
    const d = at.map((i) => done(nameOf(items[i])));
    const order = at.map((_, j) => j).sort((a, b) => (d[b]?.last ?? '').localeCompare(d[a]?.last ?? '') || (d[b]?.n ?? 0) - (d[a]?.n ?? 0) || a - b);
    at.forEach((slot, j) => { out[slot] = items[at[order[j]]]; });
  }
  return out;
}

/** Variations grouped, in the list's order: each group the one to keep first (see `preferVariations`); a lift that can't be read alone. */
export function groupVariations<T>(items: readonly T[], nameOf: (t: T) => string, done?: (name: string) => Done | undefined): T[][] {
  const out: T[][] = [];
  const at = new Map<string, T[]>();
  for (const t of preferVariations(items, nameOf, done)) {
    const k = variationKey(nameOf(t));
    const g = k == null ? undefined : at.get(k);
    if (g) g.push(t);
    else { const n = [t]; out.push(n); if (k != null) at.set(k, n); }
  }
  return out;
}

/** One variation of each exercise, the one to keep (see `preferVariations`), in the place the exercise first held. */
export const dedupeVariations = <T>(items: readonly T[], nameOf: (t: T) => string, done?: (name: string) => Done | undefined): T[] =>
  groupVariations(items, nameOf, done).map((g) => g[0]);

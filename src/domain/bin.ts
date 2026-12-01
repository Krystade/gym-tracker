import { setId } from './ids';
import { sameExercise } from './stats';
import type { SetEntry } from './types';
import type { DayPlan, Program } from './program';

/**
 * Deleted sets, kept whole for 30 days so a mistake can be put back (owner, 2026-11-30: a lift's sets went with one tap). On the
 * phone (db, config 'bin') and on each month in the cloud (CloudMonth.bin, by the set's date like its tombstone), so another
 * phone or a reinstall can restore them too. The month's `deleted` map, ids and times, is what sync deletes by; this is only
 * what can come back.
 *
 * One entry per delete: the set as it was (`set`), when it went (`at`, epoch ms), and once put back, when (`back`). An entry put
 * back stays, marked, for the rest of its 30 days, so a phone that still has it unmarked takes the mark instead of offering it
 * again. Keyed by the set's id and its delete time, so a set number used again by a new set (ids are reused) keeps the old copy.
 */
export interface BinEntry { at: number; set: SetEntry; back?: number }

export const BIN_DAYS = 30;
const BIN_MS = BIN_DAYS * 24 * 3600 * 1000;
/** At most this many a month (newest kept): a month's cloud document stays well inside its size limit. */
export const BIN_MAX = 500;

export const binKey = (e: Pick<BinEntry, 'at' | 'set'>): string => `${e.set.id}@${e.at}`;

const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
/** An entry read from the cloud or the database, as far as the list and a restore rely on it. */
export const isBinEntry = (x: unknown): x is BinEntry => {
  const e = x as BinEntry | null;
  return !!e && typeof e === 'object' && num(e.at) && (e.back === undefined || num(e.back)) && !!e.set && typeof e.set === 'object'
    && typeof e.set.id === 'string' && typeof e.set.date === 'string' && typeof e.set.exercise === 'string' && Array.isArray(e.set.flags);
};

/**
 * Both sides' entries as one: each delete once (by its key), put back if either side put it back (the earlier time), those older
 * than 30 days on `now` gone, the newest BIN_MAX kept. Oldest first. The same lists in any order give the same result.
 */
export function mergeBin(a: readonly unknown[], b: readonly unknown[], now: number): BinEntry[] {
  const by = new Map<string, BinEntry>();
  for (const x of [...a, ...b]) {
    if (!isBinEntry(x) || now - x.at > BIN_MS) continue;
    const k = binKey(x), cur = by.get(k);
    const back = cur?.back != null && x.back != null ? Math.min(cur.back, x.back) : cur?.back ?? x.back;
    by.set(k, { at: x.at, set: cur?.set ?? x.set, ...(back != null && { back }) });
  }
  return [...by.values()].sort((p, q) => p.at - q.at || (binKey(p) < binKey(q) ? -1 : 1)).slice(-BIN_MAX);
}

/** Adds the sets just deleted at `at` to the bin (BinEntry), pruned as mergeBin prunes. */
export const toBin = (bin: readonly BinEntry[], sets: readonly SetEntry[], at: number): BinEntry[] => mergeBin(bin, sets.map((set) => ({ at, set })), at);

/**
 * Marks the newest delete of each of `ids` not yet put back as put back at `now`: an Undo, a restore from the list, or another
 * phone's copy kept. The same list when nothing matches.
 */
export function markBack(bin: readonly BinEntry[], ids: readonly string[], now: number): BinEntry[] {
  let out = bin as BinEntry[];
  for (const id of ids) {
    const i = out.findLastIndex((e) => e.set.id === id && e.back == null);
    if (i < 0) continue;
    if (out === bin) out = [...bin];
    out[i] = { ...out[i], back: now };
  }
  return out;
}

/** What the Deleted sets list shows: the deletes not put back, newest first. */
export const shownBin = (bin: readonly BinEntry[]): BinEntry[] => bin.filter((e) => e.back == null).sort((a, b) => b.at - a.at);

/** The bin's entries for one month (YYYY-MM), by the set's date. */
export const binOfMonth = (bin: readonly BinEntry[], month: string): BinEntry[] => bin.filter((e) => e.set.date.slice(0, 7) === month);

/**
 * The set to put back from `e`, stamped `now` (SetEntry.restoredAt, so the delete can't win again in sync): under its own id,
 * unless a set logged since holds that id (its set number used again), then as the lift's next set that day, so nothing is
 * overwritten.
 */
export function restoredSet(e: BinEntry, log: readonly SetEntry[], now: number): SetEntry {
  const s = e.set;
  if (!log.some((x) => x.id === s.id)) return { ...s, restoredAt: now };
  const setNo = 1 + Math.max(0, ...log.filter((x) => x.date === s.date && sameExercise(x.exercise, s.exercise)).map((x) => x.setNo));
  return { ...s, id: setId(s.source, s.date, s.exercise, setNo), setNo, restoredAt: now };
}

/**
 * The day's plan with the slot `exercise` fills taken off its skips (a lift skipped by Done or a delete, owner 2026-11-30), so a
 * set put back counts in the plan again; null when there's nothing to take back.
 */
export function unskipped(program: Program | null, plan: DayPlan | undefined, exercise: string): DayPlan | null {
  if (!program || !plan) return null;
  const slots = plan.quick != null ? plan.slots ?? [] : (program.days[plan.day] ?? program.days[0])?.slots ?? [];
  const slot = slots.find((s) => plan.skips.includes(s.exercise) && sameExercise(plan.swaps[s.exercise] ?? s.exercise, exercise));
  return slot ? { ...plan, skips: plan.skips.filter((x) => x !== slot.exercise) } : null;
}

import { countsAsSet, isWorking } from './progression';
import { sameExercise } from './stats';
import type { SetEntry } from './types';
import { variationIn } from './variation';

/** What comes after the last planned set of the day's last planned lift. */
export const PLAN_DONE = 'Plan done';
/** The label for a set still to come on lift `exercise` ("Bench Press · set 4 next"): the bar shows "Set 4 next". */
export const setNext = (exercise: string, n: number) => `${exercise} · set ${n} next`;
/** The label for the next lift once this one's planned sets are done ("Next: Leg Press"). */
export const NEXT = 'Next: ';

/**
 * What the rest after a set leads to, as the rest bar and the lock-screen alert say it. `entries`: the log with that set in it;
 * `planned(lift)`: its sets planned today (null for none); `left`: the plan's lifts not yet done, in its order, as they stood
 * before the set; `round`: inside a superset whose round the set ended, its lifts in order.
 *
 * Never a set past the plan (owner, 2026-10-20: the 4th of 4 said "set 5 next"): once a lift's planned sets are done, the plan's
 * next lift with sets left, or PLAN_DONE. A lift with no planned count counts on. A superset's next round starts on its first
 * lift with sets left. A planned lift that is another variation of one done today (variation.ts) is passed over.
 */
export function upNext(o: { exercise: string; entries: readonly SetEntry[]; date: string; planned: (exercise: string) => number | null | undefined;
  left: readonly string[]; round?: readonly string[]; on?: string }): string {
  const { more } = counts(o);
  const again = roundStart(o) ?? (more(o.exercise) ? o.exercise : undefined);
  if (again) return setNext(again, rows(o, again) + 1);
  if (o.on && !sameExercise(o.on, o.exercise) && more(o.on)) return setNext(o.on, rows(o, o.on) + 1);
  // Another variation of this lift, or of one worked today, would be the same exercise twice (owner, 2026-12-07): never next.
  const today = [o.exercise, ...o.entries.filter((e) => e.date === o.date && isWorking(e)).map((e) => e.exercise)];
  const next = o.left.find((l) => !sameExercise(l, o.exercise) && !o.round?.some((r) => sameExercise(r, l)) && more(l) && !variationIn(l, today));
  return next ? `${NEXT}${next}` : PLAN_DONE;
}

/** The set's number as the card numbers its rows: every set of the lift today, warm-ups too (owner, 2026-12-13: "Set 2 next" under row 3). */
const rows = (o: Day, lift: string) => o.entries.filter((e) => e.date === o.date && sameExercise(e.exercise, lift)).length;

type Day = { entries: readonly SetEntry[]; date: string; planned: (exercise: string) => number | null | undefined };
function counts(o: Day) {
  // A test single isn't one of the plan's sets (owner, 2026-10-23); a test of 5+ reps is (2026-11-30).
  const done = (lift: string) => o.entries.filter((e) => e.date === o.date && sameExercise(e.exercise, lift) && countsAsSet(e)).length;
  const more = (lift: string) => { const p = o.planned(lift); return p == null || p <= 0 || done(lift) < p; };
  return { done, more };
}

/** After a set that ended a superset's round (`round`: its lifts in order), the lift that starts the next: its first with sets left. */
export function roundStart(o: Day & { round?: readonly string[] }): string | undefined {
  return o.round?.find(counts(o).more);
}

/**
 * The lift he's on besides `exercise`, as a set on it is saved: of the day's other lifts (`lifts`, Today's cards) with sets
 * still to do, the one touched last, a set logged on it or its card tapped (`touched`, epoch ms), if that was since this
 * lift's first set today: he went to it while this one was going. None when he hasn't.
 */
export function onLift(o: { exercise: string; entries: readonly SetEntry[]; date: string; planned: (exercise: string) => number | null | undefined;
  lifts: readonly string[]; touched: (lift: string) => number | undefined }): string | undefined {
  const day = o.entries.filter((e) => e.date === o.date);
  const at = (e: SetEntry) => (e.loggedAt ? Date.parse(e.loggedAt) : e.seq);
  const mine = day.filter((e) => sameExercise(e.exercise, o.exercise) && isWorking(e)).map(at);
  if (!mine.length) return undefined;
  const since = Math.min(...mine);
  let best: { lift: string; t: number } | undefined;
  for (const lift of o.lifts) {
    if (sameExercise(lift, o.exercise)) continue;
    const sets = day.filter((e) => sameExercise(e.exercise, lift) && isWorking(e));
    const p = o.planned(lift);
    if (p != null && p > 0 && sets.filter(countsAsSet).length >= p) continue; // done
    const t = Math.max(o.touched(lift) ?? -Infinity, ...sets.map(at));
    if (t > since && (!best || t > best.t)) best = { lift, t };
  }
  return best?.lift;
}

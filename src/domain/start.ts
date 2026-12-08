import { addDays } from './analytics';
import { isCardio } from './cardio';
import { isHoldLift } from './care';
import { liftKey } from './ids';
import { coreBefore, logBefore } from './learn';
import type { Core } from './learn/capacity';
import { bodyShare } from './learn/bodyweight';
import { floorRung, ladderOf } from './learn/ladder';
import { strengthOf } from './learn/strength';
import { liftSimilarity, tagsOf, type Implement } from './learn/tags';
import { carryOver, historyRatio } from './rotation';
import { learnable } from './stats';
import type { ExerciseSettings } from './progression';
import type { SetEntry } from './types';

// A first weight for a lift with nothing of its own to go on (owner, 2026-12-07: "each exercise card should always suggest the
// weight and reps for the next set"): the strength of a lift he does that it compares with, carried over on the light side, as
// rotation.carryOver carries a rotated-in variation's. Only where the loads compare; otherwise no weight is made up.

/** Gear whose weights compare between two lifts of one movement: free weights, a cable stack, a Smith machine. A machine's lever, a band or the body don't. */
const COMPARES: ReadonlySet<Implement> = new Set<Implement>(['barbell', 'dumbbell', 'kettlebell', 'plate', 'cable', 'smith']);
/** (c) How alike two lifts must be (learn/tags liftSimilarity, 0–1) for one's strength to stand in for the other's. */
export const ALIKE_MIN = 0.7;
/**
 * (c) The SD (ln) of the ratio between two alike lifts, as a prior: about 20 % either way (an incline curl to a flat one, a rope
 * to a bar pushdown). (b) Re-estimated from his own alike pairs trained close together (`alikeSpread`), worth two pairs.
 */
const ALIKE_SD = { sd: 0.2, k: 2 } as const;

/**
 * How alike two lifts are when their loads compare: the same movement on the same gear (one whose weights compare), both one arm
 * or leg at a time or neither, and learn/tags similarity at ALIKE_MIN or more; else 0.
 */
export function alike(a: string, b: string): number {
  if (liftKey(a) === liftKey(b)) return 0;
  const ta = tagsOf(a), tb = tagsOf(b);
  if (!ta.imp || ta.imp !== tb.imp || !COMPARES.has(ta.imp) || ta.uni !== tb.uni) return 0;
  const s = liftSimilarity(a, b);
  return s >= ALIKE_MIN - 1e-9 ? s : 0;
}

const SPREAD = new WeakMap<Core, number>();
/**
 * The variance (ln) of an alike pair's ratio about 1: the prior (ALIKE_SD) shrunk toward how far his own alike pairs, trained
 * within 6 weeks of each other (rotation.historyRatio), sit from 1 beyond their levels' noise (b, method of moments).
 */
function alikeSpread(core: Core): number {
  const hit = SPREAD.get(core);
  if (hit != null) return hit;
  const lifts = [...core.lifts.values()].filter((l) => l.unit === 'lb' && l.level.length);
  let n = 0, ss = 0;
  for (let i = 0; i < lifts.length; i++) for (let j = i + 1; j < lifts.length; j++) {
    if (!alike(lifts[i].name, lifts[j].name)) continue;
    const r = historyRatio(core, lifts[i].name, lifts[j].name);
    if (r) { ss += Math.max(0, r.mean ** 2 - r.v); n++; }
  }
  const v = (ALIKE_SD.k * ALIKE_SD.sd ** 2 + ss) / (ALIKE_SD.k + n);
  SPREAD.set(core, v);
  return v;
}

/** A start carried over: `basis` the catalog's ratio, both lifts' own sessions, or an alike lift's level as it is. */
export interface StartEstimate { weight: number; reps: number; from: string; e1rm: number; basis: 'history' | 'catalog' | 'alike'; sim: number }

/**
 * The estimate from an alike lift: its fatigue-adjusted level (learn/strength) at its low end, exp(x − √(u² + v)), u its
 * uncertainty and v the alike pairs' spread; then, as rotation.carryOver, the weight that leaves the range's bottom plus his
 * usual reps in reserve (the habit, b) on the alike lift's reps–load slope (pooled person → family → lift), at or under it on
 * the new lift's loadable weights (learn/ladder; a typed increment wins).
 */
function alikeCarry(core: Core, log: readonly SetEntry[], from: string, to: string, date: string, st: ExerciseSettings, sim: number, gym?: string): StartEstimate | null {
  const now = strengthOf(core, from, date);
  if (!now) return null;
  const est = Math.exp(now.x - Math.sqrt(now.u ** 2 + alikeSpread(core)));
  const want = est / (1 + (st.repMin + core.habit.mean) / now.kappa);
  const ladder = st.increment === 5 ? (gym != null ? ladderOf(log, to, gym) : ladderOf(log, to)) : null;
  const weight = ladder ? floorRung(ladder, want) : Math.floor(want / st.increment + 1e-9) * st.increment;
  return weight > 0 ? { weight, reps: st.repMin, from, e1rm: est, basis: 'alike', sim } : null;
}

/**
 * A first weight for `exercise` on `date` from his strength on another lift, from the log before the day: `from` first (the lift
 * it was swapped in for, when it was), then the lifts most like it (learn/tags similarity, the most recent first on a tie). Each
 * by the catalog's ratio between the two where it has one (rotation.carryOver), else as alike (`alike`). Null for a hold, cardio
 * or a bodyweight lift (its load is the body), and when no lift of his compares: no weight is made up.
 */
export function startEstimate(entries: readonly SetEntry[], exercise: string, st: ExerciseSettings, date: string, o: { from?: string; gym?: string } = {}): StartEstimate | null {
  const log = learnable(entries);
  if (isCardio(exercise) || isHoldLift(exercise, log) || bodyShare(exercise) != null || tagsOf(exercise).imp === 'bodyweight') return null;
  const core = coreBefore(log, date);
  if (!core) return null;
  const prior = logBefore(log, date) as SetEntry[];
  const tried = new Set<string>([liftKey(exercise)]);
  const tryFrom = (from: string): StartEstimate | null => {
    if (tried.has(liftKey(from))) return null;
    tried.add(liftKey(from));
    // rotation.carryOver reads the core to the day after its `today`: the day before this one is the log before the day.
    const c = carryOver(prior, from, exercise, addDays(date, -1), st);
    if (c) return { ...c, from, sim: liftSimilarity(from, exercise) };
    const sim = alike(from, exercise);
    return sim > 0 ? alikeCarry(core, prior, from, exercise, date, st, sim, o.gym) : null;
  };
  const swapped = o.from ? tryFrom(o.from) : null;
  if (swapped) return swapped;
  const near = [...core.lifts.values()].filter((l) => l.unit === 'lb' && l.level.length)
    .map((l) => ({ name: l.name, sim: liftSimilarity(l.name, exercise), day: l.level.at(-1)!.day })).filter((x) => x.sim > 0)
    .sort((a, b) => b.sim - a.sim || b.day - a.day);
  for (const x of near) { const s = tryFrom(x.name); if (s) return s; }
  return null;
}

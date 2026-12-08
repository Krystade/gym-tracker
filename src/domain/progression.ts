import { liftKey } from './ids';
import { resolveLift } from './lifts';
import { e1rm, estimateWeightForReps, sessionsFor, learnable, liftIndex, perLog } from './stats';
import { isCardio } from './cardio';
import { AWAY_CAP, awayShift, awaySlope, type AwayFit, type AwayPoint } from './learn/away';
import { hurts, testCounts, type SetEntry } from './types';
import { addDays } from './analytics';
import { isHold, isHoldLift, isTimedSet } from './care';
import { coreBefore, decay, logBefore } from './learn';
import { strengthOf, weightFor } from './learn/strength';
import { dropsOf, type Drop } from './learn/jump';
import { floorRung, ladderOf, nextRung, prevRung, type Ladder } from './learn/ladder';
import { isLight, LIGHT } from './learn/deload';
import { fitRange, type RangeFit } from './learn/range';
import { painGate, painWhy, SETTLE_DAYS, type PainGate } from './painPlan';
import { addedLoad, bodyShare } from './learn/bodyweight';
import { tagsOf } from './learn/tags';
import type { TrainingGoal } from './profile';

/**
 * A first target carried over from another variation when this lift was rotated in (domain/rotation): an estimate, used until
 * the lift has a session on or after `date`, the day of the switch.
 */
export interface Seed { weight: number; reps: number; from: string; date: string;
  /** The old lift's fatigue-adjusted e1RM carried over (lb), and what the ratio between the two came from (rotation.carryOver). */
  e1rm?: number; basis?: 'history' | 'catalog' }
// testSnoozedUntil: the "time for a test" banner stays hidden until this day.
/** `like`: the catalog lift this one works like, chosen on its page (round 15); its muscles, pattern and gear are that lift's. */
/** `rest`: seconds, the rest last set for this lift with the timer's ±30 s; the timer starts there (domain/timing restSeconds). */
/** `ownRange`: repMin–repMax were typed on the lift's page, so they win over the training goal's default (resolveSettings). */
/**
 * `rangeFrom`: where repMin–repMax came from, set by defaultSettings and resolveSettings as they pick it (never saved: see
 * useSettings): typed on the lift's page, the training goal's (only a barbell compound's range moves with it), or the class default.
 */
export interface ExerciseSettings { key: string; repMin: number; repMax: number; increment: number; testSnoozedUntil?: string; seed?: Seed; like?: string; rest?: number; ownRange?: true; rangeFrom?: RangeFrom;
  /** A lift the table doesn't list, marked timed on its page: logged in seconds (round 32, lifts.setTimedLifts). */ timed?: true }
export type RangeFrom = 'own' | 'strength' | 'size' | 'default';

export const settingsKey = (name: string): string => liftKey(name);
/** A timed hold's default range, in seconds. */
export const HOLD_RANGE = [30, 60] as const;

/** A barbell compound: what the 'strength' goal moves to 5–8 (profile.goalOf). */
export const isBarbellCompound = (name: string): boolean => !resolveLift(name).iso && tagsOf(name).imp === 'barbell';

/**
 * `hold`: the lift is timed — known by name, or by its log (callers that have the log pass it). `goal`: the profile's training
 * goal (profile.goalOf): 'strength' gives a barbell compound 5–8 (a: Currier 2026, ACSM, load ≥ 80 % 1RM ✔ for strength, QoE
 * 79 %, 6 reviews, n=6,574; learn/range's envelope floor for the class is 5). 'size' gives 8–12 (c: neutral, within
 * the 5–30 reps growth is alike over), isolation included since round 69 (owner: its 10–15 became 8–12).
 */
export function defaultSettings(name: string, hold = isHold(name), goal: TrainingGoal = 'size'): ExerciseSettings {
  // Holds count seconds: 30–60 s (round 32, owner), +5 s a set to the top, then weight or a harder variation.
  if (hold) return { key: settingsKey(name), repMin: HOLD_RANGE[0], repMax: HOLD_RANGE[1], increment: 5, rangeFrom: 'default' };
  const goalMoves = isBarbellCompound(name);
  if (goal === 'strength' && goalMoves) return { key: settingsKey(name), repMin: 5, repMax: 8, increment: 5, rangeFrom: 'strength' };
  const r = resolveLift(name);
  // A lift whose reps aren't reps (a sled push's lengths) has its own range.
  const own = r.how !== 'built' && r.how !== 'none' ? r.lift?.reps : undefined;
  if (own) return { key: settingsKey(name), repMin: own[0], repMax: own[1], increment: 5, rangeFrom: 'default' };
  // Isolation too (owner, round 69): its 10–15 became 8–12.
  return { key: settingsKey(name), repMin: 8, repMax: 12, increment: 5, rangeFrom: goalMoves ? 'size' : 'default' };
}

/** The isolation lifts' old default range (before round 69): a saved row still at it is that default shown, not a choice. */
export const OLD_ISO_RANGE = [10, 15] as const;
export const isOldIsoRange = (s: { repMin: number; repMax: number }): boolean => s.repMin === OLD_ISO_RANGE[0] && s.repMax === OLD_ISO_RANGE[1];

/** The round-69 rewrite of a saved row (db.migrateSettingsOnce): exactly 10–15 on a rep lift becomes 8–12; anything else, null. */
export const RANGES_MIGRATION = 'ranges-8-12';
export const migrateRange = (s: ExerciseSettings): ExerciseSettings | null =>
  isOldIsoRange(s) && !s.timed && !isHold(s.key) ? { ...s, repMin: 8, repMax: 12 } : null;

/**
 * An isolation lift (or a hold): what used to be read off its default range starting at 10 before every rep lift's default
 * became 8–12. A lift with its own range (a sled push's lengths) is isolation when that range starts at 10 or more.
 */
export function isIsolationLift(name: string, hold = isHold(name)): boolean {
  if (hold) return true;
  const r = resolveLift(name);
  const own = r.how !== 'built' && r.how !== 'none' ? r.lift?.reps : undefined;
  return own ? own[0] >= 10 : !!r.iso;
}

/**
 * A lift's settings as used: its saved row, with the goal's default range unless the range is its own. Own: typed on its page
 * (`ownRange`), or, for a row saved before that mark, a range that is no goal's default (a typed one). A row saved for its rest
 * or a seed carries whatever default it was shown, which is not a choice.
 */
export function resolveSettings(saved: ExerciseSettings | undefined, name: string, hold: boolean | undefined, goal: TrainingGoal): ExerciseSettings {
  const d = defaultSettings(name, hold, goal);
  if (!saved) return d;
  const isDefault = (g: TrainingGoal) => { const x = defaultSettings(name, hold, g); return x.repMin === saved.repMin && x.repMax === saved.repMax; };
  // A hold's row saved before round 32 carries the old default, 20–40 s: a default shown, not a choice.
  const oldHold = (hold ?? isHold(name)) && saved.repMin === 20 && saved.repMax === 40;
  // An isolation row saved at 10–15 before round 69 (db.migrateRanges moves the stored rows; one synced in late reads the same).
  const oldIso = !(hold ?? isHold(name)) && isOldIsoRange(saved);
  if (saved.ownRange || (!isDefault('size') && !isDefault('strength') && !oldHold && !oldIso)) return { ...saved, rangeFrom: 'own' };
  return { ...saved, repMin: d.repMin, repMax: d.repMax, rangeFrom: d.rangeFrom };
}

/** Where a lift's range came from: as resolved (`rangeFrom`), else, for settings built by hand, read off the defaults. */
function rangeFromOf(st: ExerciseSettings, name: string, hold: boolean): RangeFrom {
  if (st.rangeFrom) return st.rangeFrom;
  if (st.ownRange) return 'own';
  for (const g of ['size', 'strength'] as const) { const d = defaultSettings(name, hold, g); if (d.repMin === st.repMin && d.repMax === st.repMax) return d.rangeFrom!; }
  return 'own';
}

export const isWorking = (s: SetEntry): boolean => !s.flags.includes('warmup') && !s.flags.includes('partial') && s.reps != null && s.reps > 0;

/** A light week's session (item 06): its working sets all light. Progression goes on from the session before it. */
const lightSession = (sets: SetEntry[]): boolean => { const w = sets.filter(isWorking); return w.length > 0 && w.every(isLight); };

export function priorE1rm(entries: SetEntry[], exercise: string, beforeDate: string): number | null {
  entries = learnable(entries); // the log without sets marked not used (stats.learnable)
  // A light week's sets (item 06) are stopped short on purpose: not a reading of the recent best.
  const vals = sessionsFor(entries, exercise).filter((x) => x.date < beforeDate && !lightSession(x.sets)).slice(0, 3)
    .flatMap((x) => x.sets.map(e1rm)).filter((v): v is number => v != null);
  return vals.length ? Math.max(...vals) : null;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Reps the prior e1RM predicts at this weight, minus reps done: how far short of the recent best the set was. */
const shortfall = (set: SetEntry, prior: number): number => (set.weight >= prior ? 1 : 30 * (prior / set.weight - 1)) - (set.reps as number);

/** Recent bests are rarely taken to failure, so "matched my best" still leaves reps in reserve; ~2 is typical. */
export const DEFAULT_RIR_OFFSET = 2;

/** Sets done before this one: by position (callers pass sets in the order done); by set number if it isn't in the list. */
const doneBefore = (set: SetEntry, sessionSets: SetEntry[]): SetEntry[] => {
  const i = sessionSets.findIndex((x) => x.id === set.id);
  return i < 0 ? sessionSets.filter((x) => x.setNo < set.setNo) : sessionSets.slice(0, i);
};

const isFirstAtWeight = (set: SetEntry, sessionSets: SetEntry[]) =>
  !doneBefore(set, sessionSets).some((x) => x.weight === set.weight && isWorking(x));

/**
 * Learn the offset from first working sets where RIR was logged: mean(logged − shortfall), once there are 3,
 * clamped 0..3. Later sets at a weight are fatigue-confounded (the same reason `estimateRir` skips them).
 * One pass, oldest session first, carrying the last three sessions' best e1RM as the prior.
 */
export function rirOffset(entries: SetEntry[], exercise: string): number {
  entries = learnable(entries); // the log without sets marked not used (stats.learnable)
  const window: (number | null)[] = [];
  const diffs: number[] = [];
  for (const session of [...sessionsFor(entries, exercise)].reverse()) {
    const known = window.filter((v): v is number => v != null);
    const prior = known.length ? Math.max(...known) : null;
    if (prior != null) {
      for (const x of session.sets) {
        if (x.rir == null || !isWorking(x) || x.weight <= 0 || x.flags.includes('bodyweight') || !isFirstAtWeight(x, session.sets)) continue;
        diffs.push(x.rir - shortfall(x, prior));
      }
    }
    const vals = session.sets.map(e1rm).filter((v): v is number => v != null);
    window.push(vals.length ? Math.max(...vals) : null);
    if (window.length > 3) window.shift();
  }
  if (diffs.length < 3) return DEFAULT_RIR_OFFSET;
  return clamp(Math.round(diffs.reduce((a, b) => a + b, 0) / diffs.length), 0, 3);
}

/**
 * Estimated reps in reserve for a set without a logged RIR; null when it can't be estimated honestly.
 * Only the first working set at a weight gets a prior-based estimate: later sets lose reps to fatigue,
 * which would read as *more* reserve. `sessionSets` in the order done.
 */
export function estimateRir(set: SetEntry, sessionSets: SetEntry[], prior: number | null, offset = DEFAULT_RIR_OFFSET): number | null {
  if (set.rir != null || !isWorking(set) || set.weight <= 0 || set.flags.includes('bodyweight')) return null;
  const i = sessionSets.findIndex((x) => x.id === set.id);
  const after = i < 0 ? sessionSets.find((x) => x.setNo === set.setNo + 1) : sessionSets[i + 1];
  const next = after && after.weight === set.weight && after.reps != null ? after : undefined;
  if (next && (set.reps as number) - (next.reps as number) >= 3) return 1;
  if (prior == null) return null;
  if (!isFirstAtWeight(set, sessionSets)) return null;
  return clamp(Math.round(shortfall(set, prior) + offset), 0, 5);
}

/**
 * `done`: for an increase, the reps that earned it, over that many sets at the top weight. For 'reps': `perSet`, each set's
 * own target, in order (`reps` is the lowest of them); `why`, the rule that made them, in a few words.
 */
export interface Target {
  kind: 'increase' | 'reps' | 'repeat' | 'maxed' | 'test' | 'carry' | 'hold' | 'ease' | 'light'; weight: number; reps: number; last: SetEntry[]; text: string; done?: { total: number; sets: number };
  perSet?: number[]; why?: string;
  /** The range progression used, when the learned drop moved it off the lift's own (learn/range). */
  range?: RangeFit;
  /** For an increase: the step (lb), and the learned drop behind each set's target, when there is one. */
  step?: number; drop?: Drop;
  /** An increase earned by one topped session at `rir` in reserve on average (TargetRules.oneToppedRir), not two. */
  toppedOnce?: { rir: number };
  /** An increase whose weight and reps the strength estimate picked (TargetRules.dialIn): its e1RM (lb) and the steps up it took. */
  dial?: { e1rm: number; steps: 1 | 2 };
  /** An increase its session's sets didn't earn alone: a test there put the top of the range within reach at `at` (lb). */
  byTest?: { weight: number; reps: number; at: number };
  /**
   * Last time's heaviest weight fell under the range (`from` × `reps`), so the target is at `weight` instead (belowRange): the
   * heaviest lighter weight he reached the range's bottom at, or, `by` 'strength', the weight his strength gives at it.
   */
  below?: { from: number; reps: number; by: 'sets' | 'strength' };
  /** 'hold' and 'ease': the pain behind it (item 08, painPlan). */
  pain?: PainGate;
  /** 'ease': how it's eased: load off, more help (an assisted bodyweight lift), or a rep off each set (bodyweight, no help known). */
  easeBy?: 'load' | 'help' | 'reps';
  /**
   * The inputs that made this target, one line each, for the card's "Why this weight": pushed by the branch that used them, as
   * it used them, so a line is there exactly when its input moved the number.
   */
  parts: TargetPart[];
}

/**
 * Where a line of "Why this weight" comes from: (a) research, with its citation; (b) learned or read from his log, with how;
 * (c) a neutral default, with what it stands in for.
 */
export type Evidence = { ev: 'a'; cite: string } | { ev: 'b'; method: string } | { ev: 'c'; note: string };
/** Which input a line is. */
export type TargetInput = 'last' | 'seed' | 'test' | 'range' | 'goal' | 'progress' | 'hits' | 'rir' | 'step' | 'drop' | 'fit'
  | 'pain' | 'light' | 'plan' | 'sets' | 'bodyweight' | 'new' | 'stack' | 'layoff' | 'away' | 'dial' | 'below' | 'similar';
/** One input to a target: `what` it is (and the `date` it's from), its `value` here, and its evidence. */
export interface TargetPart { key: TargetInput; what: string; value: string; evidence: Evidence; date?: string }

const PLOTKIN = 'Plotkin 2022 (PeerJ 10:e14142): adding reps, then load, grows muscle as well as adding load';
const LOG: Evidence = { ev: 'b', method: 'your log' };
const TYPED: Evidence = { ev: 'b', method: 'you set it on the lift’s page' };
/** A session's sets as one value: "135 lb × 12 · 12 · 10" at one weight, else each set. */
function setsText(sets: SetEntry[], load: (x: SetEntry) => number, unit: string): string {
  if (!sets.length) return 'no complete sets';
  const ws = sets.map(load), reps = sets.map((x) => `${x.reps ?? 0}${unit}`);
  return ws.every((w) => w === ws[0]) ? `${lb(ws[0])} × ${reps.join(' · ')}` : sets.map((_, i) => `${lb(ws[i])} × ${reps[i]}`).join(' · ');
}
const lastPart = (s: { date: string; sets: SetEntry[] }, load: (x: SetEntry) => number, unit: string): TargetPart => {
  const w = s.sets.filter(isWorking);
  return { key: 'last', what: 'Last time', date: s.date, value: setsText(w.length ? w : s.sets, load, unit), evidence: LOG };
};
/** The rep range as used: typed, the training goal's (a barbell compound's moves with it), or the class default. */
export function rangePart(st: ExerciseSettings, exercise: string, hold: boolean, range: { repMin: number; repMax: number } = st): TargetPart {
  const value = `${range.repMin}–${range.repMax}${hold ? ' s' : ' reps'}`;
  switch (rangeFromOf(st, exercise, hold)) {
    case 'own': return { key: 'range', what: 'Rep range', value, evidence: TYPED };
    case 'strength': return { key: 'goal', what: 'Strength goal', value,
      evidence: { ev: 'a', cite: 'Currier 2026 (ACSM position stand): 80 % of 1RM or more for strength, so 5–8 on a barbell compound' } };
    case 'size': return { key: 'goal', what: 'Size goal', value, evidence: { ev: 'c', note: 'neutral: muscle grows alike from about 5 to 30 reps a set' } };
    default: return { key: 'range', what: 'Rep range', value,
      evidence: { ev: 'c', note: hold ? 'default for a timed hold' : resolveLift(exercise).iso ? 'default for an isolation lift' : 'default for a compound lift' } };
  }
}
const STEP_POOL: Record<string, string> = { cable: 'cable', dumbbell: 'dumbbell', plates: 'plate', kettlebell: 'kettlebell' };
/** The step a weight moved by: typed, the learned ladder's rung, or the default 5 lb. */
function stepPart(what: string, value: string, typed: boolean, ladder: Ladder | null): TargetPart {
  if (typed) return { key: 'step', what, value, evidence: TYPED };
  if (!ladder) return { key: 'step', what, value, evidence: { ev: 'c', note: 'default 5 lb until your log shows the weights this lift loads' } };
  const whose = ladder.source === 'pool' && ladder.pool ? `every ${STEP_POOL[ladder.pool] ?? ladder.pool} weight you’ve logged` : ladder.pool ? 'the weights you’ve logged on it' : 'this machine’s weights you’ve logged';
  return { key: 'step', what, value, evidence: { ev: 'b', method: `learned from ${whose} (${ladder.n}), as ${lb(ladder.step)} steps` } };
}
const planPart = (value: string): TargetPart => ({ key: 'plan', what: 'Today’s plan', value, evidence: { ev: 'b', method: 'your program' } });
/** Pain's rule, with its evidence: (a) the pain-monitoring model; pain of unknown size only holds (c). */
function painPart(g: PainGate, value: string): TargetPart {
  const what = g.spill ? `${g.region[0].toUpperCase()}${g.region.slice(1)} pain on ${g.from}` : `Pain last time (${g.region})`;
  const evidence: Evidence = g.unknown && !g.spill ? { ev: 'c', note: 'how bad wasn’t logged: it only holds' }
    : g.why === 'settled' || g.why === 'sore' || g.why === 'worse' ? { ev: 'a', cite: 'Silbernagel 2007 (AJSM 35:897): pain should settle by the next morning' }
    : { ev: 'a', cite: 'Silbernagel & Crossley 2015 (JOSPT 45:876): load goes on within 5/10 and not rising; above it, it comes down' };
  return { key: 'pain', what, date: g.date, value, evidence };
}

/** The default increment: an `increment` other than it was typed on the lift's page and wins over the learned ladder. */
const DEFAULT_INCREMENT = 5;
/**
 * What the log has learned for a lift (items 01–03): its loadable weights (learn/ladder) and the reps its next step costs
 * (learn/jump, fatigue-adjusted by the learning core). Null parts: nothing to learn from yet, so today's rules stand.
 */
/** The reserve a planned set aims to leave: what the dial-in's reps are predicted at. */
export const AIM_RIR = 2;
/** The lift's own sessions the learning core needs before its strength estimate picks a weight (fewer: one step, as before). */
export const DIAL_MIN_SESSIONS = 3;

/**
 * The dial-in (owner, round 69: "a better dialing in on what the correct current weight + reps is"): the lift's strength from the
 * learning core (learn/strength: every working set of it, lighter ones included, reps in reserve counted, fatigue put back),
 * and the reps it leaves at each of `steps` (the next weight up, then the one after): set j's at weight w is κ·(E/w − 1), less
 * AIM_RIR, less the lift's within-session drop over the j sets before it (setDrop's A·ΣK(i·g)). The heavier step when its last
 * set still lands at `repMin` or more ("well under"); else the first. Reps are the prediction rounded down, 1 to `repMax`. Null
 * when the lift has under DIAL_MIN_SESSIONS sessions in the core, or no level (a hold, a bodyweight lift).
 */
export function dialIn(log: readonly SetEntry[], exercise: string, date: string, steps: [number, number], sets: number, repMin: number, repMax: number):
  { weight: number; steps: 1 | 2; perSet: number[]; e1rm: number } | null {
  const core = coreBefore(learnable(log), date);
  const l = core?.lifts.get(liftKey(exercise));
  const s = core && l && l.unit === 'lb' && l.sessions >= DIAL_MIN_SESSIONS ? strengthOf(core, exercise, date) : null;
  if (!core || !l || !s || !(s.e1rm > 0) || !(s.kappa > 0)) return null;
  const a = Math.max(0, l.aSame.mean);
  const fatigue = (j: number) => { let f = 0; for (let i = 1; i <= j; i++) f += a * decay(core, i * core.gap); return f; };
  const n = Math.max(1, sets);
  const pred = (w: number, j: number) => s.kappa * (s.e1rm / w - 1) - AIM_RIR - fatigue(j);
  const two = steps[1] > steps[0] && pred(steps[1], n - 1) >= repMin;
  const weight = two ? steps[1] : steps[0];
  const perSet = Array.from({ length: n }, (_, j) => clamp(Math.floor(pred(weight, j) + 1e-9), 1, repMax));
  return { weight, steps: two ? 2 : 1, perSet, e1rm: s.e1rm };
}

/**
 * The working weight from his strength over recent sessions (TargetRules.strengthWeight): the learning core's fatigue-adjusted
 * level (learn/strength) gives the weights where a fresh first set leaves AIM_RIR in reserve at `repMin`–`repMax` reps (weightFor).
 * Last time's weight `top` when it's inside them; heavier than them, the heaviest rung under them; lighter (unless `down`), the
 * heaviest rung inside them, never past `cap` (the last weight he did in range, one step up). Null when the lift has under
 * DIAL_MIN_SESSIONS sessions in the core, or no level (a hold, a bodyweight lift).
 */
export function strengthWeight(log: readonly SetEntry[], exercise: string, date: string, top: number, repMin: number, repMax: number,
  floor: (w: number) => number, cap: number, down: boolean): { weight: number; e1rm: number; kappa: number; lo: number; hi: number } | null {
  const core = coreBefore(learnable(log), date);
  const l = core?.lifts.get(liftKey(exercise));
  const s = core && l && l.unit === 'lb' && l.sessions >= DIAL_MIN_SESSIONS ? strengthOf(core, exercise, date) : null;
  if (!s || !(s.e1rm > 0) || !(s.kappa > 0)) return null;
  const hi = weightFor(s, repMin + AIM_RIR), lo = weightFor(s, repMax + AIM_RIR);
  const inside = floor(hi);
  const weight = top > hi + 1e-9 ? inside : !down && top < lo - 1e-9 ? Math.max(top, Math.min(inside, cap)) : top;
  return weight > 0 ? { weight, e1rm: s.e1rm, kappa: s.kappa, lo, hi } : null;
}

export function learnedFor(log: readonly SetEntry[], exercise: string, date: string): { ladder: Ladder | null; drop: Drop | null } {
  log = learnable(log); // the log without sets marked not used (stats.learnable)
  // Only what was done before the day: a target doesn't move under you while you train.
  const entries = logBefore(log, date);
  return { ladder: ladderOf(entries, exercise), drop: dropsOf(entries, coreBefore(log, date))?.(exercise) ?? null };
}
const STEP_OF: Record<string, string> = { cable: 'your cable steps', dumbbell: 'your dumbbell steps', plates: 'your plate steps', kettlebell: 'your kettlebell steps' };
const r05 = (x: number) => Math.round(x * 2) / 2;

/** How last time's sets move: +1 (or 5 s) on every set, on the one set with the most room, or not at all. */
export type Step = 'all' | 'one' | 'repeat';
/**
 * Whether recent targets were hit, newest session first, for up to 3 sessions that had any: a session hit them when each of
 * its first `target.sets` training sets at the target's weight did at least its target reps.
 */
export function targetsHit(sessions: { sets: SetEntry[] }[]): boolean[] {
  const out: boolean[] = [];
  for (const x of sessions) {
    if (out.length === 3) break;
    const aimed = x.sets.filter((e) => isTraining(e) && e.target?.weight != null && e.target.weight === e.weight);
    if (!aimed.length) continue;
    out.push(aimed.slice(0, Math.max(1, aimed[0].target!.sets)).every((e) => (e.reps as number) >= e.target!.reps));
  }
  return out;
}
/** Hit last time (or nothing to go by): every set. Missed last time: one set. Missed twice in the last 3: repeat. */
export function stepFrom(hits: boolean[]): Step {
  if (!hits.length || hits[0]) return 'all';
  return hits.slice(1).some((h) => !h) ? 'repeat' : 'one';
}

/**
 * Each set's target from last time's same set (owner, 2026-10-19): reps fall across sets at a fixed load, so each set is
 * aimed at its own number, not the weakest one's. `step` says how they move; a set never goes past `max` (the top of the
 * range) or its capacity, reps + RIR where RIR was logged (so a set at RIR 0 gets no rep). "Most room": the most RIR left,
 * else (RIR not logged) as if 1, the weakest set first. No set with room: last time's reps again.
 */
export function perSetTargets(last: { reps: number; rir?: number }[], step: Step, max: number, by = 1): { perSet: number[]; step: Step; rir: boolean } {
  const cap = last.map((x) => Math.min(max, x.rir != null ? x.reps + x.rir : Infinity));
  const up = (i: number) => Math.min(last[i].reps + by, cap[i]);
  const reps = last.map((x) => x.reps);
  // `rir`: a logged RIR moved a set's target: capped it below +by (and the top), or, once not every set could go up, chose the set.
  const capped = last.some((x) => x.rir != null && x.reps + x.rir < Math.min(max, x.reps + by));
  const logged = last.some((x) => x.rir != null);
  if (step === 'all') {
    const all = reps.map((r, i) => Math.max(r, up(i)));
    if (all.some((r, i) => r > reps[i])) return { perSet: all, step, rir: capped };
  }
  if (step !== 'repeat') {
    const room = last.map((x, i) => (cap[i] <= x.reps ? 0 : Math.min(cap[i] - x.reps, x.rir ?? 1)));
    let best = -1;
    for (let i = 0; i < last.length; i++) if (room[i] > 0 && (best < 0 || room[i] > room[best] || (room[i] === room[best] && reps[i] < reps[best]))) best = i;
    if (best >= 0) return { perSet: reps.map((r, i) => (i === best ? up(i) : r)), step: 'one', rir: logged };
    return { perSet: reps, step: 'repeat', rir: logged };
  }
  return { perSet: reps, step: 'repeat', rir: false };
}

const r2 = (w: number) => Math.round(w * 100) / 100;
/** A weight as the target says it: BW, help below it (an assisted bodyweight lift, item 14), or lb. */
const lb = (w: number) => (w === 0 ? 'BW' : w < 0 ? `BW − ${r2(-w)} lb` : `${r2(w)} lb`);

export const isTest = (s: SetEntry): boolean => s.flags.includes('test');
/**
 * A set double progression works from: any working set, a test included (owner, 2026-10-19). A session of only tests
 * recalibrates instead (see `nextTarget`): a lone max-effort set isn't a session to add reps to.
 */
export const isProgressionSet = (s: SetEntry): boolean => isWorking(s);
/** A working set that isn't a test: what progression aims from (a test is strength, not a set to repeat; owner, 2026-10-23). */
export const isTraining = (s: SetEntry): boolean => isWorking(s) && !isTest(s);
/**
 * A working set that counts as one of the day's sets: what the plan's sets, a card's count and Up Next count. A test counts from
 * 5 reps (types testCounts, owner 2026-11-30); a single or a triple stays a strength reading only.
 */
export const countsAsSet = (s: SetEntry): boolean => isWorking(s) && testCounts(s);

/**
 * `planned`: the sets the plan has for this lift today, where known. Last time's extra sets at the top weight don't hold the
 * target down: it goes from the best that many (owner, 2026-10-19: 11, 11, 8 with 2 planned is 12+, not 9+).
 * `light`: a light week is on (item 06): the target it would be, lightened (see `lighten`). Sessions of a light week are never
 * progressed from: the first target after it is the one before it.
 */
/**
 * The slots in the target rules a learned value can fill later (owner, 2026-10-28: "I will still want it to learn"): today's fixed
 * rules are the defaults. `plusOneRir`: the reps in reserve logged on a set that earn it +1 next time. `toppedSessions`: how many
 * sessions running must top the range before the weight goes up.
 */
export interface TargetRules { plusOneRir: number; toppedSessions: number;
  /**
   * One topped session is enough when its sets at the top weight averaged this many in reserve or more (logged RIR; owner,
   * round 69); 0–1 or none logged, `toppedSessions` as before. Left out: always `toppedSessions`.
   */
  oneToppedRir?: number;
  /** An increase's weight (1 or 2 steps) and reps from the strength estimate (dialIn), where the lift has enough data. */
  dialIn?: boolean;
  /** The days-since-the-lift term on the rep rule (learn/away, awayStep); left out: as TARGET_RULES has it. */
  away?: boolean;
  /** The guard (workingTop, strengthBelow); left out, on: false is the rule before it, for the backtest's comparison. */
  guard?: boolean;
  /**
   * The working weight from his strength over recent sessions (strengthWeight), where the range isn't topped: true moves it
   * either way, 'down' only lowers it. Left out: last session's weight, as before.
   */
  strengthWeight?: boolean | 'down' }
/**
 * `away` on (owner, 2026-11-23): scripts/backtest-rules §G, rolling-origin CV on his log (369 sets the rule aimed, 5 blocks): the
 * shipped term (prior SD 0.05, rounded) scored the rule's own MAE, 1.491 against 1.491 (0 ± 0), and as the app runs it (this
 * replay, refitted before each day) it moved 0 of 541 targets. His sessions don't support a per-day effect inside 1–14 days yet
 * (unshrunk, 0.034 ± 0.047 reps a day, which would cost +0.019 ± 0.017 MAE; kept, 0.018, at most 0.16 of a rep), so it moves no
 * target today, and only will once his log pins one. The 0.1 a day the readiness proxy found came from layoffs (15+ days, where
 * the layoff rule already aims at last time's average): under 15 days, first sets show −0.012 ± 0.042.
 */
/*
 * `oneToppedRir` on, `dialIn` off (round 69, scripts/backtest-progress, walk-forward on his log): one topped session at 2+ in
 * reserve kept the rule's own accuracy at the planned weight (MAE 1.54 against 1.54 with the old ranges) and lets the weight go
 * up sooner. The dial-in's reps at the new weight ran about 4 reps under what he did (a handful of increases): clearly worse
 * than the jump rule's, so it stays off until a fit of it predicts as well.
 */
/*
 * `guard` on, `strengthWeight` off (2026-12-07, scripts/backtest-progress §3, walk-forward on his log, 445 lift-sessions at the
 * default ranges). The guard moved 66 targets; reps per set at the planned weight went from MAE 1.58 to 1.44 (on those 66, 1.94 to
 * 0.97), targets with a set outside the range from 102 to 40, and he did the target's weight 61.8 % of the time against 62.2 %.
 * Its "every set under the range" half (strengthBelow) never fired there. The strength weight on top of it, down only: MAE 1.44
 * (no better), weight done 59.1 %, out of range 35; either way: MAE 1.62, 56.2 %, 60; with the band at 0 or −2 in reserve
 * instead of AIM_RIR, no better. Not as accurate and it doesn't clear the targets outside the range, so it stays off.
 */
export const TARGET_RULES: TargetRules = { plusOneRir: 2, toppedSessions: 2, away: true, oneToppedRir: 2, dialIn: false };
/** The rules before round 69 (two topped sessions always, one step at a time), for the backtest's comparison. */
export const OLD_TARGET_RULES: TargetRules = { plusOneRir: 2, toppedSessions: 2, away: true };

/** `gym`: where the lift is done today, when known: a Full stack session elsewhere doesn't hold this gym's weight (see `fullStack`). */
export function nextTarget(entries: SetEntry[], exercise: string, st: ExerciseSettings, date: string, planned?: number | null, light = false,
  rules: TargetRules = TARGET_RULES, gym?: string): Target | null {
  entries = learnable(entries); // the log without sets marked not used (stats.learnable)
  const t = baseTarget(entries, exercise, st, date, planned, rules, gym);
  return light && t ? lighten(t, entries, exercise, st, date, planned) : t;
}

/**
 * A light week's target (item 06; a: Bell 2025, SCJ, moderate recovery need): half the sets (volume down 40–60 %), the weight
 * about 10 % lighter on the lift's loadable weights (a typed increment wins), the range's bottom, stopping about 3 short (1–3 RIR
 * further from failure). Help or bodyweight keeps its load (the body can't be made lighter); a hold, its seconds' bottom.
 */
export function lighten(t: Target, entries: SetEntry[], exercise: string, st: ExerciseSettings, date: string, planned?: number | null): Target {
  const unit = isHoldLift(exercise, entries) ? ' s' : '';
  const n = planned ?? t.perSet?.length ?? Math.max(1, t.last.filter((x) => isWorking(x) && !isTest(x)).length);
  const sets = Math.max(1, Math.round(n * LIGHT.volume));
  let w = t.weight, down: TargetPart | null = null;
  if (!unit && t.weight > 0) {
    const want = t.weight * (1 - LIGHT.load);
    const typed = st.increment !== DEFAULT_INCREMENT;
    const ladder = !typed ? learnedFor(entries, exercise, date).ladder : null;
    const x = ladder ? floorRung(ladder, want) : Math.floor(want / st.increment + 1e-9) * st.increment;
    if (x > 0 && x < t.weight) { w = x; down = stepPart('Down to a weight that loads', `${lb(t.weight)} → ${lb(w)}`, typed, ladder); }
  }
  const perSet = Array<number>(sets).fill(st.repMin);
  // The week's own lines first, then what made the weight it lightens (not its reps or sets: the week sets those). The reps are
  // the range's bottom, so the range is always a line.
  const parts: TargetPart[] = [{ key: 'light', what: 'Light week', value: `about ${Math.round(LIGHT.load * 100)} % lighter, ${sets} of ${n} sets, stop about ${LIGHT.rir} short`,
    evidence: { ev: 'a', cite: 'Bell 2025 (SCJ): a deload cuts volume 40–60 %, load about 10 %, or stops 1–3 reps further from failure' } },
  ...(down ? [down] : []), ...t.parts.filter((p) => !LIGHT_DROPS.has(p.key))];
  if (!parts.some((p) => p.key === 'range' || p.key === 'goal')) parts.push(rangePart(st, exercise, !!unit));
  if (planned != null) parts.push(planPart(`${planned} sets, halved`));
  return { kind: 'light', weight: w, reps: st.repMin, perSet, last: t.last, why: `Light week: about ${Math.round(LIGHT.load * 100)} % lighter, half the sets, stop about ${LIGHT.rir} short`,
    text: `Light week: ${lb(w)} × ${perSet.join(' · ')}${unit}`, parts };
}
/** A light week's reps and sets are its own: the lines that set them in the target it lightens don't carry over. */
const LIGHT_DROPS = new Set<TargetInput>(['hits', 'rir', 'drop', 'plan', 'bodyweight']);

/**
 * A rep lift's sets next time (owner, 2026-10-28): last time's same set again, +1 only on a set logged at 2+ in reserve, never past
 * `max` (the range's top; a set already past it keeps its reps). Replayed on his log, repeating last time foretold his reps best
 * (off by 1.41 a set, against 1.61 for the old +1 a set after a hit, which hit 39 % of the time).
 */
export function repStep(last: SetEntry[], max: number, plusOneRir = TARGET_RULES.plusOneRir, at?: string): { aimed: number[]; rule: string; parts: TargetPart[] } {
  const room = last.map((x) => x.rir != null && x.rir >= plusOneRir && (x.reps as number) < max);
  const aimed = last.map((x, i) => (x.reps as number) + (room[i] ? 1 : 0));
  const up = room.flatMap((r, i) => (r ? [i + 1] : []));
  // What was read, said as it was (owner, round 69: "each had 2+" over one set read): only the sets at the top weight count.
  const n = last.length, where = at ? ` at ${at}` : '';
  const which = n === 1 ? `your one set${where}` : `all ${n} sets${where}`;
  const rule = !up.length ? `Same reps as last time: +1 only on a set you log at ${plusOneRir}+ in reserve`
    : up.length === n ? `+1 rep${n === 1 ? '' : ' a set'}: ${which} had ${plusOneRir}+ in reserve last time`
    : `+1 rep on set ${up.join(', ')} of ${n}${where}: ${plusOneRir}+ in reserve last time`;
  const parts: TargetPart[] = up.length ? [{ key: 'rir', what: 'Reps in reserve you logged',
    value: up.length === n ? `${plusOneRir}+ on ${which}: +1 on ${n === 1 ? 'it' : 'each'}` : `${plusOneRir}+ on set ${up.join(', ')} of ${n}${where}: +1 there, the rest as last time`,
    evidence: { ev: 'b', method: `your log, replayed: last time’s reps foretold yours best; +1 only where you left ${plusOneRir} or more` } }] : [];
  return { aimed, rule, parts };
}

/**
 * Days away from a lift after which each set aims at last time's average reps (owner, 2026-11-21). After 15 days or more the
 * order the sets fell in last time says little about today: on his log, replayed (scripts/backtest, r66), last time's average
 * missed by 1.57 reps a set there against 1.72 for last time's same set. Under it, repStep as before.
 */
export const LAYOFF_AVERAGE_DAYS = 15;
/** After a layoff: every set at last time's average reps (rounded), never past `max`; no +1 for reps in reserve. */
export function layoffStep(last: SetEntry[], max: number, away: number): { aimed: number[]; rule: string; parts: TargetPart[] } {
  const mean = last.reduce((a, x) => a + (x.reps as number), 0) / Math.max(1, last.length);
  const each = Math.max(1, Math.min(max, Math.round(mean)));
  const rule = `${away} days away: each set at last time’s average`;
  const parts: TargetPart[] = [{ key: 'layoff', what: `${away} days since last time`, value: `each set at last time’s average, ${Math.round(mean * 10) / 10} reps`,
    evidence: { ev: 'b', method: `your log, replayed: after ${LAYOFF_AVERAGE_DAYS}+ days away, last time’s average foretold your sets better than last time’s same set` } }];
  return { aimed: last.map(() => each), rule, parts };
}

/**
 * His lift-sessions the rep rule aimed, replayed on `log`, as learn/away's points: each session 1–14 days after the lift's one
 * before it (light weeks skipped, as the rule skips them), its training sets at that session's top weight against repStep's
 * targets from it (the k-th set against the k-th target, the extra ones against the last), as their mean miss; a session pain
 * held or eased (painGate) left out. A replay, not the rule itself (nextTarget would be a target per session, each with its own
 * learned step and drop): the class's range for the +1 (a saved range isn't in the log), and Full stack or a range topped twice
 * are replayed as the rep rule; the backtest (§G) counts how often that differs from the rule.
 */
export function awayPoints(log: readonly SetEntry[]): AwayPoint[] {
  const out: AwayPoint[] = [];
  const hurtDays = [...new Set(log.filter(hurts).map((e) => e.date))];
  for (const sets of liftIndex(log).values()) {
    const exercise = sets[sets.length - 1].exercise;
    if (isCardio(exercise) || isHoldLift(exercise, log) || bodyShare(exercise) != null) continue;
    const { repMin: min, repMax: max } = defaultSettings(exercise, false);
    const sessions = sessionsFor(log, exercise).filter((x) => !lightSession(x.sets));
    for (let i = 0; i + 1 < sessions.length; i++) {
      const now = sessions[i], last = sessions[i + 1];
      const away = Math.round((Date.parse(`${now.date}T12:00:00Z`) - Date.parse(`${last.date}T12:00:00Z`)) / 864e5);
      if (away < 1 || away >= LAYOFF_AVERAGE_DAYS) continue;
      const train = last.sets.filter(isTraining);
      if (!train.length) continue; // only tests (or nothing whole): not the rep rule
      const top = workingTop(train, (x) => x.weight, min, max).top; // the guard, as the rule reads it
      // Pain held or eased it: not the rep rule. painGate reads the lift's last day and the 3 days before (SETTLE_DAYS), so with no
      // pain logged from the older of those on, it has nothing to gate (and the log before the day needn't be cut for it).
      const from = addDays(now.date, -SETTLE_DAYS) < last.date ? addDays(now.date, -SETTLE_DAYS) : last.date;
      if (!(top > 0) || (hurtDays.some((d) => d >= from && d < now.date) && painGate(logBefore(log, now.date), exercise, now.date))) continue;
      const { aimed } = repStep(train.filter((x) => x.weight === top).map(unspotted), max);
      // Set k (counting the day's training sets at any weight, as the card does) against target k, at the target's weight.
      let k = 0, miss = 0, n = 0;
      for (const x of now.sets) {
        if (!isTraining(x)) continue;
        if (x.weight === top && (x.reps as number) <= 30 && !x.flags.includes('bodyweight')) { miss += (x.reps as number) - aimed[Math.min(k, aimed.length - 1)]; n++; }
        k++;
      }
      if (n) out.push({ x: Math.min(AWAY_CAP, away), r: miss / n, date: now.date, key: liftKey(exercise) });
    }
  }
  return out;
}
/** learn/away's fit on a log (once per log array): what `date`'s targets use, from the log before it (logBefore). */
export const awayFitOf: (log: readonly SetEntry[]) => AwayFit = perLog((log) => awaySlope(awayPoints(learnable(log))));
/**
 * The rep rule's sets moved by the days-since-the-lift term (learn/away): `shift` reps a set, up never past `max` (a set already
 * past it keeps its reps), down never under 1. Its line says so; a shift that moves no set changes nothing.
 */
function awayStep(rep: { aimed: number[]; rule: string; parts: TargetPart[] }, shift: number, max: number, away: number, fit: AwayFit): { aimed: number[]; rule: string; parts: TargetPart[] } {
  const aimed = rep.aimed.map((a) => (shift > 0 ? Math.min(Math.max(a, max), a + shift) : Math.max(Math.min(a, 1), a + shift)));
  if (aimed.every((a, i) => a === rep.aimed[i])) return rep;
  const by = `${shift > 0 ? '+' : '−'}${Math.abs(shift)} rep${Math.abs(shift) === 1 ? '' : 's'} a set`;
  const per = Math.round(Math.abs(fit.c) * 100) / 100, usual = Math.round(fit.ref * 10) / 10;
  return { aimed, rule: `${rep.rule} · ${away} days away: ${by}`, parts: [...rep.parts, { key: 'away', what: `${away} days since last time`,
    value: `${by}: ${per} ${(fit.c > 0) === (away > fit.ref) ? 'more' : 'fewer'} a set for each day ${away > fit.ref ? 'past' : 'under'} your usual ${usual} days`,
    evidence: { ev: 'b', method: `learned from ${fit.n} of your sessions, held toward no effect until they show one` } }] };
}

/**
 * A timed hold's sets next time: +5 s a set while its targets are hit (no RIR on a hold), on one set after a miss, and last time
 * again after two misses in 3 (`targetsHit`, `stepFrom`); never past `max`.
 */
function holdStep(sessions: { sets: SetEntry[] }[], last: SetEntry[], max: number): { aimed: number[]; rule: string; parts: TargetPart[] } {
  const hits = targetsHit(sessions);
  const wanted = stepFrom(hits);
  const { perSet: aimed, step } = perSetTargets(last.map((x) => ({ reps: x.reps as number })), wanted, max, 5);
  const rule = step === 'all' ? (hits[0] ? 'Targets hit last time: +5 s a set' : 'Last time +5 s a set')
    : step === 'one' ? (wanted === 'one' ? 'Missed last time: +5 s on one set' : 'Most sets at their limit: +5 s on one set')
    : wanted === 'repeat' ? 'Missed twice lately: repeat last time' : 'Sets at their limit last time: repeat them';
  const parts: TargetPart[] = hits.some((h) => !h) ? [{ key: 'hits', what: `Targets, last ${hits.length === 1 ? 'session' : `${hits.length} sessions`}`,
    value: `${hits.map((h) => (h ? 'hit' : 'missed')).join(' · ')}: ${wanted === 'repeat' ? 'repeat last time' : '+5 s on one set'}`,
    evidence: { ev: 'c', note: 'a fixed rule: missed once, one set goes up; missed twice in 3, repeat' } }] : [];
  return { aimed, rule, parts };
}

/**
 * Full stack (owner, 2026-11-21): the lift's last session, test-only sessions since included, had a set tagged Full stack, at the
 * stack's top: the heaviest such set's load, or null. `gym` (where it's done today, when known): a set at another gym doesn't hold
 * it; either gym unknown (no gym today, or a set logged without one), it holds (the lift is next done where it was last,
 * learn/ladder). While it holds, no target adds weight: the reps go on past the range, and the card says to switch lift once the
 * range is topped.
 */
export function fullStack(sessions: readonly { sets: SetEntry[] }[], gym?: string): number | null {
  let w: number | null = null;
  for (const x of sessions) for (const e of x.sets) {
    if (!e.flags.includes('full_stack') || (gym != null && e.gym && e.gym !== gym)) continue;
    w = Math.max(w ?? -Infinity, e.weight);
  }
  return w;
}
const stackPart = (w: number, topped: boolean, date: string): TargetPart => ({ key: 'stack', what: 'Full stack last time', date,
  value: topped ? `${lb(w)} is the stack’s top: reps past the range, or switch lift` : `${lb(w)} is the stack’s top: no more weight here`,
  evidence: { ev: 'b', method: 'your Full stack tag on that session' } });
/**
 * No spot (owner, 2026-11-21: never read as lower strength): a set tagged No spot that fell short of its own target aims from
 * that target next time, not from the reps it got without a spotter. One that met it aims from what it did, as any set.
 */
const unspotted = (x: SetEntry): SetEntry => (x.flags.includes('no_spot') && x.target?.weight != null && x.target.weight === x.weight
  && x.reps != null && x.reps < x.target.reps ? { ...x, reps: x.target.reps } : x);

/**
 * The working weight of a session's training sets (owner, 2026-12-07: a 30 × 4 he forgot to tag as a test, then 20 × 12 and
 * 20 × 9, made a leg raise's target 4 · 4 · 4 · 4 @ 30 under his 8–14). Its heaviest weight, unless every set there fell below
 * `repMin` and a lighter weight reached it: then the heaviest weight that did (`inRange`: with a set inside the range, not only
 * past its top). The heavier set stays strength evidence (its e1RM, records); it just doesn't set the weight trained at. Null
 * `below`: the heaviest weight, as before.
 */
export function workingTop(sets: readonly SetEntry[], load: (x: SetEntry) => number, repMin: number, repMax: number):
  { top: number; below: { from: number; reps: number; inRange: boolean } | null } {
  const train = sets.filter(isTraining);
  const top = Math.max(...train.map(load));
  const best = Math.max(...train.filter((x) => load(x) === top).map((x) => x.reps as number));
  const ok = best < repMin ? train.filter((x) => load(x) < top && (x.reps as number) >= repMin) : [];
  if (!ok.length) return { top, below: null };
  const to = Math.max(...ok.map(load));
  return { top: to, below: { from: top, reps: best, inRange: ok.some((x) => load(x) === to && (x.reps as number) <= repMax) } };
}
/**
 * Every set under `repMin`, at more than one weight (a loaded lift): the weight the session's strength gives at `repMin`, on the
 * lift's loadable weights. The strength: each weight's best set as e1RM (Epley, reps in reserve counted), the lowest of them (the
 * heavier sets' few reps read high at more reps). One weight only is how a step up lands, so double progression keeps it.
 */
function strengthBelow(sets: readonly SetEntry[], repMin: number, snap: (w: number) => number): { weight: number; e1rm: number } | null {
  const train = sets.filter(isTraining);
  const ws = [...new Set(train.map((x) => x.weight))];
  if (ws.length < 2 || train.some((x) => (x.reps as number) >= repMin) || ws.some((w) => !(w > 0))) return null;
  const e = Math.min(...ws.map((w) => Math.max(0, ...train.filter((x) => x.weight === w).map((x) => e1rm({ ...x, reps: (x.reps as number) + (x.rir ?? 0) }) ?? 0))));
  const w = e > 0 ? snap(estimateWeightForReps(e, repMin)) : 0;
  return w > 0 ? { weight: w, e1rm: e } : null;
}
const belowPart = (from: number, reps: string, range: string, value: string, date: string): TargetPart => ({ key: 'below',
  what: `${lb(from)} × ${reps} was below your ${range}`, date, value,
  evidence: { ev: 'c', note: 'a fixed rule: a set under the range counts as strength (e1RM, records), not as the weight to train at' } });

function baseTarget(entries: SetEntry[], exercise: string, st: ExerciseSettings, date: string, planned: number | null | undefined, rules: TargetRules, gym?: string): Target | null {
  const hold = isHoldLift(exercise, entries);
  // A hold reads only its timed sets: a set logged as reps before the lift became timed is no number of seconds (round 32).
  const sessions = sessionsFor(entries, exercise).filter((x) => x.date < date)
    .flatMap((x) => { if (!hold) return [x]; const sets = x.sets.filter(isTimedSet); return sets.length ? [{ ...x, sets }] : []; });
  // A light week's sessions are skipped, unless they are all there is (owner, 2026-12-07: a lift first done in a light week said
  // "No history yet" after it): then they are last time, stopped short or not.
  const full = sessions.filter((x) => !lightSession(x.sets));
  const lightOnly = !full.length && sessions.length > 0;
  const before = lightOnly ? sessions : full;
  // Just rotated in: the carried-over estimate, until the first session since the switch.
  const seed = st.seed;
  if (seed && date >= seed.date && !before.some((x) => x.date >= seed.date && x.sets.some(isWorking))) {
    // (b) rotation.carryOver: the old lift's fatigue-adjusted e1RM (the learning core) times the two lifts' ratio, at its low end.
    const ratio = seed.basis === 'catalog' ? 'the catalog’s ratio between the two' : seed.basis === 'history' ? 'the ratio your sessions of both show' : 'the ratio between the two';
    const parts: TargetPart[] = [{ key: 'seed', what: `Carried over from ${seed.from}`, date: seed.date,
      value: seed.e1rm ? `e1RM ${seed.e1rm} lb → ${lb(seed.weight)} × ${seed.reps}+` : `${lb(seed.weight)} × ${seed.reps}+`,
      evidence: { ev: 'b', method: `its fatigue-adjusted e1RM (the learning core) × ${ratio}, on the light side` } }];
    return { kind: 'carry', weight: seed.weight, reps: seed.reps, last: before[0]?.sets ?? [], text: `Estimate: ${lb(seed.weight)} × ${seed.reps}+`, parts };
  }
  if (!before.length) return null;
  // The session to progress from: the last one that isn't only test sets, nor only warm-ups (a ramp set and then nothing says
  // nothing of the working weight: owner, 2026-12-07, it made the target the warm-up's weight).
  const warmOnly = (x: { sets: SetEntry[] }) => x.sets.every((e) => e.flags.includes('warmup'));
  const at = before.findIndex((x) => x.sets.some(isTraining) || (!x.sets.some(isTest) && !warmOnly(x)));
  // A test newer than it resets the working weight: the weight its e1RM (reps in reserve counted) gives at the top of the range.
  const tests = (at < 0 ? before : before.slice(0, at)).flatMap((x) => x.sets.filter((t) => isTest(t) && isWorking(t)));
  const testE1rm = (t: SetEntry) => e1rm({ ...t, reps: (t.reps as number) + (t.rir ?? 0) }) ?? 0;
  const best = Math.max(0, ...tests.map(testE1rm));
  // Full stack on the last session (or a test-only one since): no weight past it.
  const stack = fullStack(before.slice(0, Math.max(0, at) + 1), gym);
  if (best > 0) {
    const fromTest = Math.max(st.increment, Math.round(estimateWeightForReps(best, st.repMax) / st.increment) * st.increment);
    const w = stack != null && stack > 0 ? Math.min(fromTest, stack) : fromTest;
    const t = tests.find((x) => testE1rm(x) === best)!;
    const parts: TargetPart[] = [
      { key: 'test', what: 'Your test set', date: t.date, value: `${lb(t.weight)} × ${t.reps}${t.rir ? `, ${t.rir} in reserve` : ''} → e1RM ${Math.round(best)} lb`,
        evidence: { ev: 'b', method: 'its e1RM by Epley, reps in reserve counted; the weight for the top of the range' } },
      rangePart(st, exercise, hold),
      stepPart('Rounded to', `${lb(st.increment)} steps`, st.increment !== DEFAULT_INCREMENT, null),
      ...(w < fromTest ? [stackPart(stack!, false, before[0].date)] : []),
    ];
    return { kind: 'test', weight: w, reps: st.repMin, last: before[0].sets, text: `From your test: ${lb(w)} × ${st.repMin}+`, parts };
  }
  const last = before[Math.max(0, at)];
  // A test there counts as strength (its e1RM, below), never as a set to repeat or the weight to repeat it at (owner, 2026-10-23:
  // a 45 × 1 single before 35 × 9, 35 × 7 made the target 1 · 1 · 1 @ 45). A session with a test always has training sets (`at`).
  const working = last.sets.filter(isTraining);
  // Item 14: a lift whose load is the body reads each set's weight as what was added to it, help kept in an older import's note
  // counted below bodyweight (learn/bodyweight), so "BW × 10" and "BW − 30 × 10" are different sets.
  const unit = hold ? 's' : '';
  const body = !unit && bodyShare(exercise) != null;
  const load = (x: SetEntry) => (body ? addedLoad(x) : x.weight);
  const parts: TargetPart[] = [lastPart(last, load, unit ? ' s' : '')];
  if (lightOnly) parts.push({ key: 'light', what: 'Only light-week sessions so far', value: 'from them, until a full one',
    evidence: { ev: 'c', note: 'a light week stops short on purpose, but it is all there is to go on' } });
  if (!working.length) {
    const w = Math.max(...last.sets.map(load));
    // Said as what last time was: only warm-ups (none with working sets before them), only a test it can't read as an e1RM (past
    // 20 reps, or at bodyweight), or sets with no whole reps (partials, a set logged without reps).
    const [what, value, note] = warmOnly(last) ? ['Only warm-ups last time', 'start from their weight', 'a warm-up is lighter than the work: your first working set says where you are']
      : last.sets.every((x) => isTest(x) || x.flags.includes('warmup')) ? ['Only a test last time', 'its weight again', 'a test past 20 reps, or at bodyweight, reads no e1RM: its weight is the start']
      : ['No complete sets last time', 'repeat the weight', 'nothing whole to add reps to'];
    parts.push({ key: 'progress', what, value, evidence: { ev: 'c', note } }, rangePart(st, exercise, hold));
    return { kind: 'repeat', weight: w, reps: st.repMin, last: last.sets, why: `${what}: ${value}`, text: `Repeat ${lb(w)} and log every rep`, parts };
  }
  const heaviest = Math.max(...working.map(load));
  // Items 01–03 for loaded rep lifts: the learned step and drop, and the range fitted to them.
  const none = { ladder: null, drop: null };
  let learned: { ladder: Ladder | null; drop: Drop | null } = !unit && heaviest > 0 ? learnedFor(entries, exercise, date) : none;
  const rangeOf = (l: { drop: Drop | null }) => {
    const fit = l.drop ? fitRange(exercise, st, Math.max(0, l.drop.mean)) : null;
    return fit && fit.how !== 'fits' && fit.how !== 'too-big' ? fit : null;
  };
  let range = rangeOf(learned);
  let repMin = range?.repMin ?? st.repMin, repMax = range?.repMax ?? st.repMax;
  // The guard (workingTop): a heaviest weight under the range, with a lighter one that reached it, isn't the weight to train at.
  const guard = rules.guard === false ? { top: heaviest, below: null } : workingTop(working, load, repMin, repMax);
  const top = guard.top, below = guard.below;
  if (below && !(top > 0) && heaviest > 0) { learned = none; range = null; repMin = st.repMin; repMax = st.repMax; } // down to bodyweight or help
  /** A session's working weight, read the same way (the session before, for "topped two sessions running"). */
  const topOf = (sets: SetEntry[]) => (rules.guard === false ? Math.max(...sets.filter(isTraining).map(load)) : workingTop(sets, load, repMin, repMax).top);
  // Full stack holds a loaded lift's weight (an assisted lift's "less help" is not more on the stack it maxed: it still steps), unless
  // the guard took the target below the stack's top.
  const stacked = stack != null && top > 0 && !(below && top < stack);
  const rangeText = `${repMin}–${repMax}${unit ? ' s' : ''}`;
  const belowTag = below ? { below: { from: below.from, reps: below.reps, by: 'sets' as const } } : {};
  if (below) parts.push(belowPart(below.from, `${below.reps}${unit ? ' s' : ''}`, rangeText, `so ${lb(top)}: the heaviest weight you did ${below.inRange ? 'in range' : `${repMin}${unit ? ' s' : ''} or more at`}`, last.date));
  /**
   * A session's sets at the top weight (the best N, kept in the order done, when the plan has N and it had more), their total and
   * least reps, its best test as e1RM evidence (reps in reserve counted: the reps it puts within reach at the working weight), and
   * whether it topped the range: up once the sets total within 2 reps of all at the top (12/12/10 at 3 × 8–12), none below its
   * bottom (one heavier top set gets no slack), or once a test there puts the top within reach (owner, 2026-10-19).
   */
  const read = (sets: SetEntry[]) => {
    const all = sets.filter((x) => isTraining(x) && load(x) === top);
    const bestN = planned != null && planned > 0 && all.length > planned ? new Set([...all].sort((a, b) => (b.reps as number) - (a.reps as number)).slice(0, planned)) : null;
    const atTop = bestN ? all.filter((x) => bestN.has(x)) : all;
    const total = atTop.reduce((a, x) => a + (x.reps as number), 0), minReps = Math.min(...atTop.map((x) => x.reps as number));
    const tests = sets.filter((x) => isTest(x) && isWorking(x));
    const bestTest = !unit && !body && top > 0 && tests.length ? tests.reduce((a, b) => (testE1rm(b) > testE1rm(a) ? b : a)) : null;
    const testE = bestTest ? testE1rm(bestTest) : 0;
    const testReps = testE > 0 ? 30 * (testE / top - 1) : null;
    const bySets = atTop.length > 0 && total >= atTop.length * repMax - Math.min(2, atTop.length - 1) && minReps >= repMin;
    // Reps in reserve logged on those sets (4+ is 4), on average: what lets one topped session be enough (oneToppedRir).
    const rirs = atTop.flatMap((x) => (x.rir != null ? [Math.min(4, Math.max(0, x.rir))] : []));
    const rir = rirs.length ? rirs.reduce((a, b) => a + b, 0) / rirs.length : null;
    return { all, bestN, atTop, total, minReps, bestTest, testE, testReps, bySets, byTest: testReps != null && testReps >= repMax - 1e-6, rir };
  };
  const { all, bestN, atTop, total, minReps, bestTest, testE, testReps, bySets: toppedBySets, byTest, rir: rirNow } = read(last.sets);
  // The session before it, when it was at the same top weight: the range must be topped there too (owner, 2026-10-28: on his log
  // one topped session went up and held 12 times in 37).
  const priors = before.slice(Math.max(0, at) + 1).filter((x) => x.sets.some(isTraining)).slice(0, Math.max(0, rules.toppedSessions - 1))
    .map((x) => (topOf(x.sets) === top ? read(x.sets) : null));
  const prev = priors[0] ?? null;
  const toppedBefore = priors.length === Math.max(0, rules.toppedSessions - 1) && priors.every((x) => !!x && (x.bySets || x.byTest));
  if (bestTest && testReps != null) parts.push({ key: 'test', what: 'Your test set', date: last.date,
    value: `${lb(bestTest.weight)} × ${bestTest.reps}${bestTest.rir ? `, ${bestTest.rir} in reserve` : ''} → e1RM ${Math.round(testE)} lb: about ${Math.max(0, Math.floor(testReps + 1e-6))} reps at ${lb(top)}${byTest ? ', the top of the range' : ''}`,
    evidence: { ev: 'b', method: 'its e1RM by Epley, reps in reserve counted: a test counts as strength, not as reps to repeat' } });
  /** A plan with more sets than last time: the extra sets aim at the last one's number. */
  const extend = (aimed: number[]) => (planned != null && planned > aimed.length ? [...aimed, ...Array<number>(planned - aimed.length).fill(aimed.at(-1)!)] : aimed);
  /** The plan's line, when it moved this target: the best N of more sets, or, for a target a set, sets added past last time's `n`. */
  const planLine = (n?: number) => {
    if (bestN) parts.push(planPart(`${planned} sets: from your best ${planned} of ${all.length} at ${lb(top)}`));
    else if (n != null && planned != null && planned > n) parts.push(planPart(`${planned} sets: the extra ${planned - n === 1 ? 'one aims' : `${planned - n} aim`} at the last one’s number`));
  };
  // Item 08: pain last time (or in a region this lift loads, lately) holds the lift, or eases it a step after sharp pain (a:
  // painPlan). Same reps as last time: a hold progresses nothing; an ease takes the load off, not the reps.
  const gate = painGate(entries, exercise, date);
  if (gate) {
    const reps = atTop.map((x) => unspotted(x).reps as number);
    const perSet = extend(reps);
    // One step lighter: the smallest change the gear allows (a typed increment, else the learned ladder's rung below), so the
    // next session says whether it was enough. A bodyweight lift (item 14) can go down to bodyweight, and below it with help:
    // one rung more on its assisted machine's stack (learned like any stack, item 01), or, at bodyweight, the first rung where he
    // has used help on this lift at this gym. With no help known, the load can't come down, so the dose does: one rep off each
    // set, the smallest change the log can express (the same rule as one rung; a: Silbernagel & Crossley 2015, above 5/10 the load
    // must come down; here, how close each set goes to failure). A hold, with nothing to take off, is held.
    const typed = st.increment !== DEFAULT_INCREMENT;
    let down: number | null = null, easeBy: Target['easeBy'] = 'load', stepLadder: Ladder | null = null;
    if (gate.kind === 'ease' && top > 0) {
      stepLadder = !typed ? learned.ladder : null;
      const w = stepLadder ? prevRung(stepLadder, top) : top - st.increment;
      down = body ? Math.max(0, w) : w > 0 ? w : null;
    } else if (gate.kind === 'ease' && body) {
      const help = !typed ? ladderOf(entries, exercise, undefined, true) : null;
      if (top < 0 || help?.known.length) { stepLadder = help; down = -(help ? nextRung(help, -top) : -top + st.increment); easeBy = 'help'; }
    }
    const fewer = gate.kind === 'ease' && body && down == null && perSet.some((r) => r > 1);
    const kind = down != null || fewer ? 'ease' as const : 'hold' as const;
    const w = down ?? top;
    const aimed = fewer ? perSet.map((r) => Math.max(1, r - 1)) : perSet;
    if (fewer) easeBy = 'reps';
    const why = painWhy(gate, kind === 'hold' ? 'hold' : easeBy ?? 'load', lb(w));
    parts.push(painPart(gate, kind === 'hold' ? `hold ${lb(w)} and last time’s reps` : easeBy === 'reps' ? 'one rep fewer a set' : easeBy === 'help' ? 'a step more help' : 'one step lighter'));
    if (down != null) parts.push(stepPart(easeBy === 'help' ? 'More help' : 'Down', `${lb(top)} → ${lb(w)}`, typed, stepLadder));
    planLine(reps.length);
    return { kind, weight: w, reps: Math.min(...aimed), perSet: aimed, last: last.sets, ...belowTag, why, pain: gate, ...(kind === 'ease' && { easeBy }), text: `${lb(w)} × ${aimed.join(' · ')}${unit ? ' s' : ''}`, parts };
  }
  // Up once the range is topped two sessions running (owner, 2026-10-28), each by its sets or a test there (a test counts toward
  // progression: owner, 2026-10-19). Topped once: the same weight again, to top it twice.
  const toppedNow = toppedBySets || byTest;
  // One topped session is enough when its sets had reserve to spare (owner, round 69): read off its actual reps, as above, and
  // the reps in reserve logged on them (2+ on average); 0–1 or none logged, two sessions running as before.
  const oneEnough = rules.oneToppedRir != null && toppedBySets && rirNow != null && rirNow >= rules.oneToppedRir - 1e-9;
  const topped = toppedNow && (toppedBefore || oneEnough);
  const onceUp = topped && !toppedBefore ? { rir: Math.round(rirNow! * 10) / 10 } : null;
  const toppedWhat = !topped ? (toppedNow ? 'Range topped once' : 'Range not topped yet')
    : onceUp ? `Range topped last time, ${onceUp.rir} in reserve on average`
    : rules.toppedSessions <= 1 ? (toppedBySets ? 'Range topped last time' : 'Range topped by your test')
    : `Range topped ${rules.toppedSessions === 2 ? 'two' : rules.toppedSessions} sessions running${toppedBySets && priors.every((x) => x!.bySets) ? '' : ', with your test'}`;
  const testUp = !toppedBySets && byTest ? { byTest: { weight: bestTest!.weight, reps: bestTest!.reps as number, at: top } } : {};
  // The range, and the fit that moved it (item 03: a, growth alike over 5–30 reps; b, his drop, on its own line), as read here.
  const rangeLines = (): TargetPart[] => [rangePart(st, exercise, hold), ...(range ? [{ key: 'fit' as const, what: range.how === 'top' ? 'Range raised for your jumps' : 'Range lowered for your jumps',
    value: `${range.repMin}–${range.repMax} reps, so the next weight lands inside it`,
    evidence: { ev: 'a' as const, cite: 'Schoenfeld 2017 (JSCR 31:3508), Lopez 2021 (MSSE 53:1206): growth is alike from 5 to 30 reps, so the range can move' } }] : [])];
  // Topped twice: the totals that went up; once, that it goes up when topped again; not yet, the total it goes up at (and every
  // set at the bottom, when one wasn't).
  const need = atTop.length * repMax - Math.min(2, atTop.length - 1);
  const u = unit ? ' s' : ' reps';
  const progress = (what: string): TargetPart => ({ key: 'progress', what, evidence: { ev: 'a', cite: PLOTKIN },
    value: `${total}${u} over ${atTop.length} × ${repMax}${unit ? ' s' : ''}${topped ? (prev ? `, and ${prev.total}${u} the time before` : '')
      : toppedNow ? `: top it once more to go up${rules.oneToppedRir != null ? `, or once at ${rules.oneToppedRir}+ in reserve` : ''}`
      : `: up at ${need}${minReps < repMin ? `, every set ${repMin}+` : ''}, two sessions running${rules.oneToppedRir != null ? ` (once, at ${rules.oneToppedRir}+ in reserve)` : ''}`}` });
  // Every set under the range, at more than one weight, none of them reaching its bottom (strengthBelow): the weight his strength
  // from those sets gives at the bottom, on the lift's loadable weights, each set aimed there.
  const typedStep = st.increment !== DEFAULT_INCREMENT;
  const snapLadder = !typedStep ? learned.ladder : null;
  const weak = rules.guard !== false && !below && !unit && !body && top > 0 && !stacked
    ? strengthBelow(working, repMin, (x) => (snapLadder ? floorRung(snapLadder, x) : Math.floor(x / st.increment + 1e-9) * st.increment)) : null;
  if (weak) {
    const n = planned != null && planned > 0 ? planned : working.length;
    const perSet = Array<number>(n).fill(repMin);
    const best = Math.max(...atTop.map((x) => x.reps as number));
    parts.push(belowPart(top, `${best}`, rangeText, `and nothing reached ${repMin}: so ${lb(weak.weight)}, where your strength from those sets (e1RM about ${Math.round(weak.e1rm)} lb) puts ${repMin} reps`, last.date),
      ...rangeLines(), stepPart('Down to a weight that loads', `${lb(top)} → ${lb(weak.weight)}`, typedStep, snapLadder));
    if (planned != null && planned > 0) parts.push(planPart(`${planned} sets`));
    return { kind: 'reps', weight: weak.weight, reps: repMin, perSet, last: last.sets, below: { from: top, reps: best, by: 'strength' },
      why: `Every set under ${rangeText}: ${lb(weak.weight)} from your strength`, text: `${lb(weak.weight)} × ${perSet.join(' · ')}`, parts };
  }
  // Item 14: an assisted bodyweight lift whose range is topped takes a step less help: the rung below on its assisted machine's
  // stack (learned, item 01; a typed increment wins), up to bodyweight.
  if (body && top < 0 && topped) {
    const typed = st.increment !== DEFAULT_INCREMENT;
    const help = !typed ? ladderOf(entries, exercise, undefined, true) : null;
    const w = Math.min(0, help ? -prevRung(help, -top) : top + st.increment) || 0;
    const step = Math.round((w - top) * 100) / 100;
    parts.push(progress(toppedWhat), ...rangeLines(), stepPart('Less help', `${lb(top)} → ${lb(w)}`, typed, help));
    planLine();
    return { kind: 'increase', weight: w, reps: repMin, last: last.sets, ...belowTag, done: { total, sets: atTop.length }, step, text: `Go up: ${lb(w)} × ${repMin}+`, parts };
  }
  if (top > 0 && topped && !stacked) {
    // The next loadable weight (item 01): a typed increment wins, else the learned ladder's next rung, else +increment.
    const typed = st.increment !== DEFAULT_INCREMENT;
    const up1 = (x: number) => (!typed && learned.ladder ? nextRung(learned.ladder, x) : x + st.increment);
    const one = up1(top);
    // Dial-in (owner, round 69): the strength estimate from every recent set picks one step or two, and the reps there.
    const nSets = planned != null && planned > 0 ? planned : atTop.length;
    const dial = rules.dialIn && !unit && !body ? dialIn(entries, exercise, date, [one, up1(one)], nSets, repMin, repMax) : null;
    // Under a Full stack the guard came down from, never past the stack's top.
    const w = Math.min(dial?.weight ?? one, stack != null && stack > top ? stack : Infinity);
    const step = Math.round((w - top) * 100) / 100;
    const base = { kind: 'increase' as const, weight: w, last: last.sets, ...belowTag, done: { total, sets: atTop.length }, step, ...(range && { range }), ...testUp,
      ...(onceUp && { toppedOnce: onceUp }) };
    parts.push(progress(toppedWhat), ...rangeLines(), stepPart(dial?.steps === 2 ? 'Up two steps' : 'Up', `${lb(top)} → ${lb(w)}`, typed, typed ? null : learned.ladder));
    if (dial) {
      parts.push({ key: 'dial', what: 'Your strength, from your recent sets', value: `e1RM about ${Math.round(dial.e1rm)} lb: ${lb(w)} × ${dial.perSet.join(' · ')} leaves about ${AIM_RIR} in reserve${dial.steps === 2 ? ', so two steps up' : ''}`,
        evidence: { ev: 'b', method: `the learning core's estimate from every working set of the lift (lighter ones too, reps in reserve counted), less your usual drop set to set` } });
      planLine();
      const perSet = dial.perSet;
      return { ...base, reps: Math.min(...perSet), perSet, dial: { e1rm: Math.round(dial.e1rm), steps: dial.steps }, why: `+${lb(step)}${dial.steps === 2 ? ' (two steps)' : ''} · from your strength estimate`,
        text: `Go up: ${lb(w)} × ${perSet.join(' · ')}`, parts };
    }
    const drop = learned.drop;
    if (!unit && drop) {
      // Item 02: each set from last time's same set, less the learned drop (floored: a miss costs more than an easy day), so
      // the sets keep their shape (12, 12, 11 → 10, 10, 9); never past the range's top.
      const aimed = atTop.map((x) => clamp(Math.floor((x.reps as number) - Math.max(0, drop.mean) + 1e-9), 1, repMax));
      const perSet = extend(aimed);
      const ladder = learned.ladder;
      const stepWhy = typed || !ladder ? `+${lb(step)}` : `+${lb(step)}, ${ladder.pool && ladder.source === 'pool' ? STEP_OF[ladder.pool] ?? 'your steps' : ladder.pool ? 'its own steps' : 'this machine’s steps'}`;
      const why = `${stepWhy} · jumps cost you ${r05(Math.max(0, drop.mean))}`;
      parts.push({ key: 'drop', what: 'Reps a jump costs you', value: `${r05(Math.max(0, drop.mean))} a set, off last time’s same set`,
        evidence: { ev: 'b', method: `learned from ${drop.all} weight increase${drop.all === 1 ? '' : 's'}${drop.n ? ` (${drop.n} on this lift)` : ''}, fatigue-adjusted by the learning core` } });
      planLine(aimed.length);
      return { ...base, reps: Math.min(...perSet), perSet, why, drop, text: `Go up: ${lb(w)} × ${perSet.join(' · ')}`, parts };
    }
    planLine();
    return { ...base, reps: repMin, text: `Go up: ${lb(w)} × ${repMin}${unit}+`, parts };
  }
  // A bodyweight hold at the top of its range has nowhere to go in time: add weight or a harder variation.
  if (unit && top === 0 && topped) {
    parts.push(progress(toppedWhat), rangePart(st, exercise, hold));
    planLine();
    return { kind: 'maxed', weight: 0, reps: st.repMax, last: last.sets, ...belowTag, text: `BW × ${st.repMax}s held: add weight or try a harder variation`, parts };
  }
  // The weight from his strength over recent sessions (TargetRules.strengthWeight), where the range isn't topped: moved when last
  // time's weight is outside the weights the estimate puts his range at, each set last time's same set moved by what the weight
  // change is worth on his reps–load slope (κ·E·(1/w − 1/top)), within the range.
  if (rules.strengthWeight && !unit && !body && top > 0 && !stacked) {
    const ladder = !typedStep ? learned.ladder : null;
    const floor = (x: number) => (ladder ? floorRung(ladder, x) : Math.floor(x / st.increment + 1e-9) * st.increment);
    const up1 = (x: number) => (ladder ? nextRung(ladder, x) : x + st.increment);
    const reached = (xs: SetEntry[]) => { const t = topOf(xs); return Math.max(...xs.filter((x) => isTraining(x) && load(x) === t).map((x) => x.reps as number)) >= repMin; };
    const ok = before.slice(Math.max(0, at)).find((x) => x.sets.some(isTraining) && reached(x.sets));
    const m = strengthWeight(entries, exercise, date, top, repMin, repMax, floor, up1(ok ? topOf(ok.sets) : top), rules.strengthWeight === 'down');
    if (m && m.weight !== top) {
      const dC = m.kappa * m.e1rm * (1 / m.weight - 1 / top);
      const aimed = atTop.map((x) => clamp(Math.floor((unspotted(x).reps as number) + dC + 1e-9), 1, repMax));
      const perSet = extend(aimed);
      parts.push(progress(toppedWhat), ...rangeLines(), { key: 'dial', what: 'Your strength, from your recent sessions',
        value: `e1RM about ${Math.round(m.e1rm)} lb puts ${repMin}–${repMax} reps at ${lb(Math.round(m.lo))}–${lb(Math.round(m.hi))}: last time’s reps ${dC >= 0 ? '+' : '−'}${r05(Math.abs(dC))} a set at ${lb(m.weight)}`,
        evidence: { ev: 'b', method: 'the learning core’s fatigue-adjusted estimate from every working set of the lift, the recent ones weighted most' } },
        stepPart(m.weight > top ? 'Up' : 'Down', `${lb(top)} → ${lb(m.weight)}`, typedStep, ladder));
      planLine(aimed.length);
      return { kind: 'reps', weight: m.weight, reps: Math.min(...perSet), perSet, last: last.sets, ...belowTag, why: `${lb(m.weight)}: from your strength over recent sessions`,
        text: `${lb(m.weight)} × ${perSet.join(' · ')}`, parts };
    }
  }
  // Bodyweight reps have no weight to add, so their target is not capped by the range. Holds step in 5 s, like the stepper,
  // and have no RIR.
  const capless = top === 0 && !unit;
  // Full stack: the reps go on past the range (owner, 2026-11-21), since the weight can't.
  const uncapped = capless || stacked;
  // Days since the lift was last done (any session of it): 15+ and each set aims at last time's average (layoffStep).
  const away = Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${before[0].date}T12:00:00Z`)) / 864e5);
  // Under the layoff's 15 days, a loaded lift's sets move by the days-since-the-lift term (learn/away), learned before the day.
  const awayFit = (rules.away ?? TARGET_RULES.away) && !unit && !body && top > 0 && away < LAYOFF_AVERAGE_DAYS ? awayFitOf(logBefore(entries, date)) : null;
  const shift = awayFit ? awayShift(awayFit, away, LAYOFF_AVERAGE_DAYS) : 0;
  const rep = unit ? holdStep(before.slice(Math.max(0, at)), atTop, repMax)
    : away >= LAYOFF_AVERAGE_DAYS ? layoffStep(atTop.map(unspotted), uncapped ? Infinity : repMax, away)
    : shift ? awayStep(repStep(atTop.map(unspotted), uncapped ? Infinity : repMax, rules.plusOneRir, lb(top)), shift, uncapped ? Infinity : repMax, away, awayFit!)
    : repStep(atTop.map(unspotted), uncapped ? Infinity : repMax, rules.plusOneRir, lb(top));
  const { aimed, rule } = rep;
  // A plan with more sets than last time: the extra sets aim at the last one's number.
  const perSet = extend(aimed);
  const once = stacked ? (topped ? ' · full stack: reps past the range, or switch lift' : ' · full stack: no more weight here')
    : toppedNow && !topped ? ' · range topped once: top it again to go up' : '';
  // Item 03: a range moved by the learned drop says so, in a few words.
  // Item 14: at bodyweight with the range topped there's no weight to go up to here (without his body weight the app can't say how
  // much to add), so the reps keep climbing, and the card says the range is done (display only).
  const atBw = body && top === 0 && topped ? ' · range topped at bodyweight: add weight or a harder variation' : '';
  const under = below ? ` · ${lb(below.from)} × ${below.reps}${unit ? ' s' : ''} was under the range: from ${lb(top)}` : '';
  const why = (range ? `${rule} · ${range.how === 'top' ? `to ${range.repMax} before going up` : `${range.repMin}+ is fine after going up`}` : rule) + under + once + atBw;
  // The range read for "topped" (and, loaded, each set's cap). Bodyweight reps aren't capped, so the range moves no number there:
  // its own line says what it does.
  if (!uncapped) parts.push(progress(toppedWhat), ...rangeLines());
  if (stacked) parts.push(...rangeLines(), stackPart(stack!, topped, before[0].date));
  parts.push(...rep.parts);
  if (capless) parts.push({ key: 'bodyweight', what: 'Bodyweight reps', value: topped ? `past ${repMax}: add weight or a harder variation` : 'not capped by the range',
    evidence: { ev: 'c', note: 'no weight to add here without your body weight' } });
  planLine(aimed.length);
  return { kind: 'reps', weight: top, reps: Math.min(...perSet), last: last.sets, ...belowTag, perSet, why, ...(range && { range, drop: learned.drop! }), text: `${lb(top)} × ${perSet.join(' · ')}${unit ? ' s' : ''}`, parts };
}

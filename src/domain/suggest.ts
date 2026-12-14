import { isHold, isHoldLift } from './care';
import { defaultSettings, isIsolationLift, isTest, isWorking, lighten, nextTarget, rangePart, type ExerciseSettings, type Target, type TargetPart } from './progression';
import { floorRung, ladderOf, nextRung, type Ladder } from './learn/ladder';
import type { DayPlan, Program } from './program';
import { daySets, liftSets, sameExercise, sessionsFor, learnable } from './stats';
import { startEstimate, type StartEstimate } from './start';
import { tagsOf } from './learn/tags';
import { bodyShare } from './learn/bodyweight';
import { fmtWeight } from './format';
import { hurts, testCounts, type SetEntry } from './types';
import { oneRm, weightForReps } from './estimators';
import { addDays } from './analytics';
import { coreBefore, decay, logBefore } from './learn';
import { liftKey } from './ids';

export interface Ramp { weight: number; reps: number }
export interface Suggestion {
  weight: number | null; reps: number; repMax: number; sets: number;
  setsFrom: 'program' | 'last' | 'default'; kind: Target['kind'] | 'new'; reason: string; warmups: Ramp[];
  /** ' s' for timed holds, so reps read as seconds. */
  unit: '' | ' s';
  /** Same weight, more reps: each set's own target, one per set (`reps` is the lowest), and the rule in a few words. */
  perSet?: number[]; why?: string;
  /** The top of the range progression works to (the learned one where it moved it, else the lift's own); absent with no history. */
  top?: number;
  /** Full stack last time (progression fullStack): no weight to go up to, so a set's reps may go past the top. */
  stacked?: true;
  /** The inputs that made it, a line each, for the card's "Why this weight" (progression Target.parts), and the sets' own line. */
  parts: TargetPart[];
}

/** Sets planned today for this lift: its own slot, or the slot it was swapped into. A skipped slot plans nothing. */
export function plannedSets(program: Program | null, plan: DayPlan | null, exercise: string): number | null {
  if (!program || !plan) return null;
  const slots = plan.slots ?? program.days[plan.day]?.slots ?? [];
  for (const slot of slots) {
    if (plan.skips.some((x) => sameExercise(x, slot.exercise))) continue;
    const doing = plan.swaps[slot.exercise] ?? slot.exercise;
    if (sameExercise(doing, exercise)) return slot.sets;
  }
  return null;
}

/** Minutes planned today for this cardio machine (its own slot or the one it was swapped into); null when it has no cardio slot. */
export function plannedMinutes(program: Program | null, plan: DayPlan | null, exercise: string): number | null {
  if (!program || !plan) return null;
  for (const slot of plan.slots ?? program.days[plan.day]?.slots ?? []) {
    if (slot.minutes == null || plan.skips.some((x) => sameExercise(x, slot.exercise))) continue;
    if (sameExercise(plan.swaps[slot.exercise] ?? slot.exercise, exercise)) return slot.minutes;
  }
  return null;
}

/** The ramp set's share of the working weight (owner, round 69: about 70 %, was 55 %). */
export const RAMP_SHARE = 0.7;

/**
 * One ramp set at about 70% × 5 for compound lifts of 60 lb or more; nothing under 20 lb is listed. Warm-up sets only
 * measurably help near-maximal loads, and this is 8–12 rep work, so it's the least that still grooves the lift. The weight is one
 * the lift loads: the nearest rung of its learned steps (learn/ladder) at or under the working weight, else the nearest multiple
 * of its increment (`step`, 5 lb when not given).
 */
export function warmups(weight: number, exercise: string, ladder?: Ladder | null, step = 5): Ramp[] {
  if (weight < 60 || isHold(exercise) || isIsolationLift(exercise)) return [];
  const want = weight * RAMP_SHARE;
  let w: number;
  if (ladder) {
    const lo = floorRung(ladder, want), hi = nextRung(ladder, lo);
    w = hi < weight && hi - want < want - lo ? hi : lo;
  } else w = Math.round(want / step) * step;
  return w >= 20 && w < weight ? [{ weight: w, reps: 5 }] : [];
}

/** A compound lift already worked on `date` (not this one) means the session is warm: only the first compound ramps. */
const warmAlready = (entries: SetEntry[], exercise: string, date: string) =>
  daySets(entries, date).some((e) => isWorking(e) && !sameExercise(e.exercise, exercise) && warmups(e.weight, e.exercise).length > 0);

/** The ramp set on the lift's own weights: a typed increment wins, else its learned steps from before the day, else 5 lb. */
const rampFor = (entries: SetEntry[], exercise: string, st: ExerciseSettings, date: string, weight: number): Ramp[] =>
  st.increment !== 5 ? warmups(weight, exercise, null, st.increment)
    : warmups(weight, exercise, weight >= 60 && !isIsolationLift(exercise) ? ladderOf(logBefore(entries, date), exercise) : null);

/**
 * What to do next time: weight and reps from double progression, sets from the program or last session. Ignores `date`'s own sets.
 * `light`: a light week is on (item 06): its target, and its sets (half). `gym`: where it's done today, when known (Full stack).
 * `from`: the lift it was swapped in for today, if it was: with nothing of its own, its start is carried over from that one first.
 */
export function suggest(entries: SetEntry[], exercise: string, st: ExerciseSettings, date: string, planned: number | null, light = false, gym?: string, from?: string): Suggestion {
  entries = learnable(entries); // the log without sets marked not used (stats.learnable)
  // Sets as in the last session of working sets: a test counts toward the weight, not the set count; warm-ups alone, toward neither.
  const training = (e: SetEntry) => isWorking(e) && !isTest(e);
  const last = sessionsFor(entries, exercise).find((x) => x.date < date
    && (x.sets.some(training) || (!x.sets.some(isTest) && !x.sets.every((e) => e.flags.includes('warmup')))));
  const lastWorking = last ? last.sets.filter(training).length : 0;
  const [sets, setsFrom]: [number, Suggestion['setsFrom']] =
    planned != null ? [planned, 'program'] : lastWorking ? [lastWorking, 'last'] : [3, 'default'];
  const unit = isHoldLift(exercise, entries) ? ' s' : '';
  let t = nextTarget(entries, exercise, st, date, planned, light, undefined, gym);
  // Nothing of its own to go on: a start carried over from a lift it compares with (domain/start), lightened in a light week.
  const start = t ? null : startEstimate(entries, exercise, st, date, { from, gym });
  if (start) t = startTarget(start, st, exercise, light ? Math.min(6, Math.max(1, sets)) : 0);
  if (t && start && light) t = lighten(t, entries, exercise, st, date, planned);
  const clamped = t?.kind === 'light' ? t.perSet!.length : Math.min(6, Math.max(1, sets));
  // How many sets: the plan's, last time's, or 3. A light week's are its own (its line says so).
  const setsPart: TargetPart = { key: 'sets', what: 'Sets', value: `${clamped}`, evidence: setsFrom === 'program' ? { ev: 'b', method: 'today’s plan' }
    : setsFrom === 'last' ? { ev: 'b', method: 'as many as last time' } : { ev: 'c', note: 'default 3 until a session or a plan says otherwise' } };
  if (!t) {
    const { part, ...s } = newStart(entries, exercise, st, date, unit);
    return { ...s, repMax: st.repMax, sets: clamped, setsFrom, kind: 'new', warmups: [], parts: [part, rangePart(st, exercise, !!unit), setsPart] };
  }
  const top = t.range?.repMax ?? st.repMax;
  // Item 14: up from help (a weight at or below bodyweight) is less help.
  const up = t.weight <= 0 ? `${t.step ?? st.increment} lb less help` : `+${t.step ?? st.increment} lb`;
  const reason = t.kind === 'increase' ? (t.byTest ? `Your test set (${t.byTest.weight} lb × ${t.byTest.reps}) puts ${top} reps within reach at ${t.byTest.at} lb, so ${up}.`
      : t.toppedOnce ? `Range topped last time (${t.done!.total}${unit || ' reps'}, within 2 of ${t.done!.sets} × ${top}${unit}) with ${t.toppedOnce.rir} in reserve on average, so ${up}.`
      : `Range topped two sessions running (${t.done!.total}${unit || ' reps'} last time, within 2 of ${t.done!.sets} × ${top}${unit}), so ${up}.`)
      + (t.dial ? ` Your recent sets put your e1RM near ${t.dial.e1rm} lb, so ${t.dial.steps === 2 ? 'two steps up, ' : ''}${t.perSet!.join(' · ')} there leaves about 2 in reserve.` : '')
      + (t.drop ? ` Each set aims at last time’s less ${Math.round(Math.max(0, t.drop.mean) * 2) / 2}: what your ${t.drop.all} weight increases cost you.` : '')
    : t.kind === 'repeat' ? (t.why ? `${t.why}, and log every rep.` : 'Last time had no complete sets: repeat the weight and log every rep.')
    : t.kind === 'maxed' ? `You held about ${st.repMax}${unit} a set: add weight, or move to a harder variation.`
    : t.kind === 'test' ? `Your test set puts ${st.repMax} reps at about ${t.weight} lb, so that’s the working weight now.`
    : t.kind === 'carry' && start ? `No history yet: an estimate from your ${start.from} (${BASIS[start.basis]}), on the light side. Adjust after the first set.`
    : t.kind === 'carry' ? `An estimate carried over from your ${st.seed?.from ?? 'last variation'}, on the light side: adjust after the first set.`
    : t.kind === 'hold' ? `${t.why}. Same weight and reps as last time.`
    : t.kind === 'light' ? `${t.why}. Your normal targets pick up again after the week.`
    : t.kind === 'ease' ? `${t.why}, ${t.easeBy === 'reps' ? 'the same load' : 'the same reps'}. Once it’s mild or gone, it builds back up from here.`
    : t.perSet ? `Same weight; each set aims at last time’s same set. ${t.why}.`
      + (t.range?.how === 'top' ? ` Your increases cost about ${Math.round(Math.max(0, t.drop?.mean ?? 0) * 2) / 2} reps here, so ${t.range.repMin}–${t.range.repMax} before the next weight.` : '')
    : `Same weight; beat last time with ${t.reps}${unit}+ on every set.`;
  // One target a set: the plan's count, or last time's; a set past last time's aims at the last one's number.
  const aims = t.perSet;
  const perSet = aims && Array.from({ length: clamped }, (_, i) => aims[Math.min(i, aims.length - 1)]);
  // The line's few words: the rule a set at a time, or where a start's weight came from.
  const why = perSet ? t.why : t.kind === 'carry' && start ? `From your ${start.from}, on the light side: adjust after the first set` : undefined;
  return { unit, weight: t.weight, reps: perSet ? Math.min(...perSet) : t.reps, repMax: st.repMax, top, ...(t.parts.some((p) => p.key === 'stack') && { stacked: true as const }), sets: clamped, setsFrom, kind: t.kind, reason,
    warmups: warmAlready(entries, exercise, date) ? [] : rampFor(entries, exercise, st, date, t.weight), ...(perSet && { perSet }), ...(why && { why }),
    parts: t.kind === 'light' ? t.parts : [...t.parts, setsPart] };
}

/** How a start's ratio between the two lifts was had, in a few words. */
const BASIS: Record<StartEstimate['basis'], string> = { catalog: 'the catalog’s ratio between the two', history: 'the ratio your sessions of both show', alike: 'a lift like it: the same movement and gear' };

/**
 * A start carried over (domain/start) as a target: the estimate at the range's bottom, with its lines for "Why this weight". `sets`:
 * that many sets at it, for a light week to halve (0: none listed, so the line reads "3 × 8+").
 */
function startTarget(s: StartEstimate, st: ExerciseSettings, exercise: string, sets: number): Target {
  const method = s.basis === 'alike'
    ? `its fatigue-adjusted e1RM (the learning core), taken as alike (${Math.round(s.sim * 100)} % similar: the same movement and gear) at its low end, by the spread your alike lifts show; the weight leaves the range’s bottom plus your usual reps in reserve`
    : `its fatigue-adjusted e1RM (the learning core) × ${BASIS[s.basis]}, at its low end; the weight leaves the range’s bottom plus your usual reps in reserve`;
  const parts: TargetPart[] = [
    { key: 'new', what: 'No history yet', value: `an estimate from your ${s.from}: adjust after the first set`, evidence: { ev: 'c', note: 'nothing of its own logged: a lift it compares with stands in until your first sets' } },
    { key: 'similar', what: `From your ${s.from}`, value: `e1RM about ${Math.round(s.e1rm)} lb → ${fmtWeight(s.weight)} lb × ${s.reps}+`, evidence: { ev: 'b', method } },
    rangePart(st, exercise, false),
  ];
  return { kind: 'carry', weight: s.weight, reps: s.reps, last: [], ...(sets > 0 && { perSet: Array<number>(sets).fill(s.reps) }), text: `Estimate: ${fmtWeight(s.weight)} lb × ${s.reps}+`, parts };
}

/**
 * The start for a lift with nothing to carry over from (owner, 2026-12-07), never a weight made up: the range's bottom, and a
 * weight to pick for it; a lift whose load is the body at bodyweight (help below 0 where it takes help); a hold for its bottom's
 * seconds, at bodyweight unless it's held with a weight.
 */
function newStart(entries: readonly SetEntry[], exercise: string, st: ExerciseSettings, date: string, unit: '' | ' s'):
  { unit: '' | ' s'; weight: number | null; reps: number; why: string; reason: string; part: TargetPart } {
  const n = st.repMin, imp = tagsOf(exercise).imp;
  // A hold with sets logged as reps before it was timed has history, only no seconds.
  const head = unit && liftSets(entries, exercise).some((e) => e.date < date) ? 'No timed sets yet' : 'No history yet';
  const part = (value: string, note: string): TargetPart => ({ key: 'new', what: head, value, evidence: { ev: 'c', note } });
  if (unit) {
    const body = imp == null || imp === 'bodyweight';
    const what = body ? `hold about ${n} s to start` : `pick a weight you could hold about ${n} s with`;
    return { unit, weight: body ? 0 : null, reps: n, why: body ? `Hold about ${n} s to start` : `Pick a weight you could hold about ${n} s with`,
      reason: `${head}: ${what}${body ? ', the range’s bottom' : ''}, and log every set.`, part: part(what, 'a hold starts at its range’s bottom: your first holds set it') };
  }
  const share = bodyShare(exercise) != null;
  if (share || imp === 'bodyweight') {
    const help = share ? `, with help (a weight below 0) if ${n} is out of reach` : '';
    return { unit, weight: 0, reps: n, why: `Bodyweight to start: aim for ${n}${help}`, reason: `${head}: start at bodyweight and aim for ${n}${help}, and log every set.`,
      part: part(`bodyweight, aim for ${n}`, 'a lift whose load is the body starts at bodyweight: your first sets set the reps') };
  }
  return { unit, weight: null, reps: n, why: `Pick a weight you could do about ${n} reps with`,
    reason: `${head}, and no lift of yours like it to estimate from: pick a weight you could do about ${n} reps with, and log every set.`,
    part: part(`pick a weight you could do about ${n} reps with`, 'nothing logged to go on, and no lift of yours like it (the same movement, on gear whose weights compare) to carry a weight over from: your first sets set it') };
}

/**
 * For the exercise screen's "Next time": before training it today, today's suggestion (with today's program sets);
 * once it has working sets today, the session after — today counts as the last session.
 */
export function nextTime(entries: SetEntry[], exercise: string, st: ExerciseSettings, date: string, planned: number | null, light = false): { s: Suggestion; trainedToday: boolean } {
  entries = learnable(entries); // the log without sets marked not used (stats.learnable)
  const trainedToday = daySets(entries, date).some((e) => sameExercise(e.exercise, exercise) && isWorking(e));
  return trainedToday ? { s: suggest(entries, exercise, st, addDays(date, 1), null, light), trainedToday } : { s: suggest(entries, exercise, st, date, planned, light), trainedToday };
}

/** How many warm-up sets the next session of this lift would suggest (default rep range), for time estimates. */
export const warmupCount = (entries: SetEntry[], exercise: string, date: string): number =>
  warmups(suggest(entries, exercise, defaultSettings(exercise), date, null).weight ?? 0, exercise).length;

/**
 * Reps the next set of a lift loses to the one before it today, as learned (learn/capacity: A_same, at his τ and ρ), after `n`
 * working sets of it: with sets his usual gap g apart, set n + 1 carries A·Σ K(j·g) for j = 1..n and set n A·Σ K(j·g) for
 * j = 1..n − 1, so the step between them is A·K(n·g). Null until the lift has a within-session contrast of its own.
 */
export function setDrop(entries: readonly SetEntry[], exercise: string, date: string, n: number): number | null {
  entries = learnable(entries); // the log without sets marked not used (stats.learnable)
  const core = coreBefore(entries, date);
  const l = core?.lifts.get(liftKey(exercise));
  if (!core || !l?.aSameOwn || n < 1) return null;
  return Math.max(0, l.aSame.mean) * decay(core, n * core.gap);
}

/** The logged reserve ("4+" is 4) that raises the next set by one. */
export const RAISE_RIR = 4;
/** The logged reserve from which the next set is never fewer reps than the last (owner, round 69). */
export const HOLD_RIR = 3;

/** A within-session drop in the words people use: "about half a rep", "about 1 rep", "1–2 reps". */
export function dropWords(d: number): string {
  if (d < 0.75) return 'about half a rep';
  if (d < 1.25) return 'about 1 rep';
  const lo = Math.floor(d + 0.25);
  return Math.abs(d - Math.round(d)) < 0.25 ? `about ${Math.round(d)} reps` : `${lo}–${lo + 1} reps`;
}

/** The set to do next (item 11): `extra` past the sets planned, `learned` when the drop is his. */
export interface NextSet { weight: number; reps: number; extra: boolean; learned: boolean; why: string }
/**
 * The next set, from the last one done today (owner, 2026-10-23: "a suggested next set that's recalculated when data is entered,
 * in case I want to do more than planned"): its weight, its reps less the learned within-session drop (setDrop); without one,
 * less the step the day's targets take between those sets; without those, the same reps. `done`: today's sets of the lift, in
 * the order done. A test of 5+ reps is one of the sets planned, and the next set aims from it (owner, 2026-12-10: a 9-rep test
 * left no next set); a single or a triple is strength, not a set to aim from. Null before a training set.
 *
 * Reps in reserve (owner, round 69: 12 reps at 4+ in reserve, then "11"): a set logged at 3+ in reserve means the next is never
 * fewer reps than it; at 4+ it is one more while under the range's top (more reps past it are the next weight's job). 0–2 in
 * reserve, no RIR logged, or a hold: the drop above. scripts/backtest-progress replays this against the round-2 rule (+1 over
 * the drop at 4+ only) and a drop learned per reserve logged.
 */
export function nextSet(entries: readonly SetEntry[], exercise: string, date: string, s: Suggestion, done: readonly SetEntry[]): NextSet | null {
  entries = learnable(entries); // the log without sets marked not used (stats.learnable)
  const working = done.filter(isWorking), training = working.filter(testCounts);
  const last = training.findLast((x) => x.loggedAt) ?? training.at(-1);
  if (!last || last.reps == null) return null;
  const learned = s.unit ? null : setDrop(entries, exercise, date, working.length);
  const sameWeight = !!s.perSet && s.weight === last.weight;
  // Which planned set is next: the sets that count (a test of 5+ reps among them, types testCounts), and the set aimed
  // from is the last of them.
  const i = working.filter(testCounts).length, plan = sameWeight && i < s.perSet!.length ? Math.max(0, s.perSet![i - 1] - s.perSet![i]) : 0;
  const d = learned ?? plan;
  // The number the note says: last set's less the drop (a hold of 47 s again is 47 s, not 45).
  const base = Math.max(1, Math.round(last.reps - d));
  const extra = i >= s.sets;
  const rir = s.unit || last.rir == null ? null : Math.min(4, Math.max(0, last.rir));
  // Full stack: the weight can't go up, so nothing caps the reps (owner, 2026-11-21).
  const top = s.stacked ? Infinity : s.top ?? s.repMax;
  const u = s.unit;
  const n = last.reps;
  const out = (reps: number, why: string): NextSet => ({ weight: last.weight, reps, extra, learned: learned != null, why });
  // Fell far short of the plan (60 % of its reps or less), or hurt (owner, 2026-12-13: 135 x 5 at 0 in reserve with elbow pain, then "3 @ 135"): drop the
  // weight to one the set's own e1RM (its reps plus its reserve) says gives the planned reps after the usual drop; 10 % less again
  // for pain. Down the lift's ladder, else 5 lb steps.
  const want = sameWeight && i < s.perSet!.length ? s.perSet![i] : s.reps;
  const hurt = hurts(last);
  if (!u && last.weight > 0 && (hurt || base <= want * 0.6)) {
    const e = oneRm('epley', last.weight, last.reps + (rir ?? 0));
    if (e) {
      const raw = weightForReps('epley', e, want + d) * (hurt ? 0.9 : 1);
      const ladder = ladderOf(logBefore(entries, addDays(date, 1)), exercise);
      const w = ladder ? floorRung(ladder, raw) : Math.floor(raw / 5) * 5;
      if (w > 0 && w < last.weight) return { weight: w, reps: want, extra, learned: learned != null,
        why: hurt ? `Lighter for ${want}. That set hurt: drop the weight, and stop before the pain.`
          : `Lighter for ${want}. ${n} reps was well short of the plan, so drop the weight to get your reps back.` };
    }
  }
  if (rir != null && rir >= RAISE_RIR && n < top) return out(n + 1, `Aim for ${n + 1}. You had 4+ left last set.`);
  if (rir != null && rir >= HOLD_RIR && base < n) return out(n, rir >= RAISE_RIR ? `${n} again. You had 4+ left, and ${n} is the top of your range.` : `${n} again. You had ${rir} left last set.`);
  if (base >= n) return out(base, learned != null ? `${n}${u} again. Your reps usually hold set to set.` : plan > 0 ? `${n}${u} again.` : `${n}${u} again, as your last set.`);
  return out(base, learned != null ? `Aim for ${base}${u}. You usually lose ${dropWords(d)} a set.`
    : `Aim for ${base}${u}. Today’s targets step down ${plan === 1 ? '1 rep' : `${plan} reps`} here.`);
}

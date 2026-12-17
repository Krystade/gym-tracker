import { MUSCLES, muscleVector, type Muscle } from './muscles';
import { DEFAULT_LOW_SHARE, goalOf, type Profile, type Tier } from './profile';
import { liftKey, localDate } from './ids';
import { defaultSettings, isWorking } from './progression';
import { daySets, perLog, sameExercise } from './stats';
import { addDays } from './analytics';
import { hurts, type SetEntry } from './types';
import { PROGRAM_LIFTS } from './catalog';
import { CARDIO_TARGETS, cardioSlots, cardioTierOf, isCardio, pickMachine, weeklyCardioMinutes } from './cardio';
import { weekStart } from './analytics';
import { perSessionForMinutes } from './timing';
import { groupVariations, liftDone, preferVariations, variationIn } from './variation';

/** `minutes`: a cardio slot (one bout of that long on `exercise`, a machine); its `sets` is 1 and the rep range is unused. */
export interface Slot { exercise: string; sets: number; repMin: number; repMax: number; minutes?: number }
export interface ProgramDay { name: string; slots: Slot[] }
/**
 * `aims`: the weekly sets each muscle was planned at (owner, 2026-10-20: learn/volume planAims), and `block` the day those were
 * read, which starts its 3-week block (programUpdateDue).
 */
export interface Program { key: 'program'; days: ProgramDay[]; perSession: number; createdAt: string; aims?: Partial<Record<Muscle, number>>; block?: string; /** Minutes per session it was built for; unset when built by sets. */ minutes?: number; /** Set once its days were hand-edited; a rebuild drops it. */ edited?: boolean; newToYou?: string[]; unavailable?: Muscle[]; /** Cardio has a weekly goal but this gym has no cardio machine. */ cardioUnavailable?: boolean;
  /** Why the days hold fewer sets than asked: every muscle at its range's top, or these still short with no lift here that has room. */
  short?: { why: 'tops' } | { why: 'lifts'; muscles: Muscle[] } }
/** What happened to the program on one date: which day was run, and what was skipped or swapped. */
/** `slots` is the day as planned when the session was logged, so later program edits don't rewrite history. */
/**
 * `quick`: a one-off Flex day (FLEX_NAME) built for this many minutes; its `slots` are the day, and it doesn't move the rotation.
 * `quickSets`: built to this many sets instead (round 69, owner); `quick` then holds the plan's own minutes, so what reads it as
 * the day's minutes still can.
 */
export interface DayPlan { key: string; date: string; day: number; skips: string[]; swaps: Record<string, string>; slots?: Slot[]; quick?: number; quickSets?: number }

/** The one-off day's name wherever the app shows it (round 69, owner: "Quick" became "Flex"; one place, so it can change again). */
export const FLEX_NAME = 'Flex';

export const MAX_SETS_PER_DAY = 4;
/** Sets are allocated in pairs so no exercise is ever programmed for a single set. */
const UNIT = 2;
const TIER_WEIGHT: Record<Tier, number> = { 1: 4, 2: 3, 3: 2, 4: 1 };

/**
 * Which muscle gets the next pair (owner, 2026-11-21): the most priority-weighted goals met per set, so the cheapest to finish
 * first. `cost`: the sets still needed to reach `goal` from `have`, in whole pairs; the score is the priority's weight per set
 * of that, so a muscle 2 sets from its minimum goes before one 6 sets from it, at any fraction done. A goal of 0, or one met,
 * scores 0: nothing to do. Ties go to the one furthest behind as a fraction of its goal (`behind`), weighted the same.
 */
export function fillScore(tier: Tier, goal: number, have: number): number {
  const rem = goal - have;
  if (!(goal > 0) || rem <= 1e-9) return 0;
  return TIER_WEIGHT[tier] / (Math.ceil(rem / UNIT - 1e-9) * UNIT);
}
const behind = (tier: Tier, goal: number, have: number): number => (goal > 0 ? (TIER_WEIGHT[tier] * Math.max(0, goal - have)) / goal : 0);
/**
 * The floor (owner, 2026-11-22): a muscle with a minimum that has nothing toward it yet gets its first pair before cheapest-first
 * goes on, so a muscle far from its minimum is never starved by ones nearly there. Among those, the higher priority first (a
 * priority 3's small minimum would otherwise be "cheapest" ahead of a priority 1's), then cheapest first as before.
 */
const atZero = (goal: number, have: number): boolean => goal > 0 && have <= 1e-9;
/** The first muscle of `ms` (already in fill order) still at 0 of its minimum, the highest priority first. */
const floorOf = (ms: readonly Muscle[], tier: (m: Muscle) => Tier, zero: (m: Muscle) => boolean): Muscle | undefined =>
  ms.filter(zero).sort((a, b) => tier(a) - tier(b))[0];

/** Catalog lifts per muscle, most suitable first: the fallback when the history has no lift for it that this gym can do. All train the muscle directly, except Face Pull for Traps. */
export const PREFERENCE: Record<Muscle, string[]> = {
  Chest: ['Machine Chest Press', 'Flat DB Press', 'Bench Press', 'Incline DB Press', 'Smith Flat Press', 'Push-up'],
  Triceps: ['Cable Pushdown', 'Overhead Cable Extension', 'Rope Pushdown', 'Overhead DB Triceps Extension', 'DB Kickback', 'Triceps Press Machine'],
  Biceps: ['Cable Curl', 'DB Curl', 'Incline DB Curl', 'Hammer Curl', 'Preacher Curl', 'Machine Biceps Curl'],
  'Front Delts': ['Machine Shoulder Press', 'DB Shoulder Press', 'Arnold Press', 'Overhead Press', 'Landmine Press', 'Front Raise'],
  'Side Delts': ['Cable Lateral Raise', 'DB Lateral Raise', 'Machine Lateral Raise'],
  'Rear Delts': ['Reverse Pec Deck', 'Cable Rear Delt Fly', 'Face Pull'],
  Lats: ['Lat Pulldown', 'Pull-up', 'Close-Grip Lat Pulldown', 'Straight-Arm Pulldown', 'Lat Pull-In'],
  'Mid-Back': ['Chest-Supported Row', 'Seated Cable Row', 'Kneeling DB Row', 'T-Bar Row'],
  // Shrugs train them directly (added round 15, owner); Face Pull, the long-standing default, after them.
  Traps: ['DB Shrug', 'Barbell Shrug', 'Face Pull'],
  Erectors: ['Back Extension', 'Bird Dog'],
  Quads: ['Leg Press', 'Leg Extension', 'Smith Squat', 'Pendulum Squat', 'Bulgarian Split Squat', 'Barbell Squat', 'Front Squat'],
  Hamstrings: ['Seated Leg Curl', 'Lying Leg Curl', 'DB Romanian Deadlift', 'Romanian Deadlift'],
  Glutes: ['Hip Thrust', 'Glute Press'],
  Calves: ['Seated Calf Raise', 'Standing Calf Raise'],
  Abs: ['Cable Crunch', 'Ab Crunch Machine', 'Hanging Leg Raise', 'Decline Sit-up', 'Supported Leg Raise'],
  Forearms: ['Wrist Curl', 'Farmer’s Carry', 'Reverse Curl'],
  Adductors: ['Hip Adduction Machine'],
  Abductors: ['Hip Abduction Machine'],
};
export const DEFAULT_PICK: Record<Muscle, string> = Object.fromEntries(MUSCLES.map((m) => [m, PREFERENCE[m][0]])) as Record<Muscle, string>;

/** `available`: what the gym can do. `include`: lifts the user added to the gym — they know them. */
/** `keepDone` (quickDay): today's sets so far stay in the day, as Flex re-picked mid-session does. */
export interface BuildContext { available?: Set<string>; include?: string[]; keepDone?: boolean }

/** Every logged spelling's score as of `today`, in the order first logged: one pass per log array and day, for every muscle. */
const scoresOf = perLog(() => new Map<string, Map<string, number>>());
function exerciseScores(entries: SetEntry[], today: string): Map<string, number> {
  const byDay = scoresOf(entries);
  let score = byDay.get(today);
  if (!score) {
    const yearAgo = addDays(today, -365), painSince = addDays(today, -120);
    score = new Map<string, number>();
    for (const e of entries) {
      if (e.flags.includes('warmup')) continue;
      let v = e.date >= yearAgo ? 1 : 0.25;
      if (hurts(e) && e.date >= painSince) v -= 10;
      score.set(e.exercise, (score.get(e.exercise) ?? 0) + v);
    }
    byDay.set(today, score);
  }
  return score;
}
// Whether a set counts for a muscle depends on its name alone, so this is the per-muscle pass: the same sums in the same order.
const historyScores = (m: Muscle, entries: SetEntry[], today: string): Map<string, number> =>
  new Map([...exerciseScores(entries, today)].filter(([ex]) => muscleVector(ex)?.[m] === 1));

/**
 * Lifts for a muscle, best first: the ones the user actually does (most-used in the last year, older sets a quarter,
 * minus a heavy penalty for recent pain), then lifts added to the gym, then catalog lifts in PREFERENCE order, then any
 * other program lift (PROGRAM_LIFTS) that trains it directly. Only what `available` allows.
 */
export function candidates(m: Muscle, entries: SetEntry[], today: string, ctx: BuildContext = {}): string[] {
  const ok = (ex: string) => !ctx.available || ctx.available.has(ex);
  const direct = (ex: string) => muscleVector(ex)?.[m] === 1;
  const out = [...historyScores(m, entries, today)].filter(([ex, c]) => c > 0 && ok(ex)).sort((a, b) => b[1] - a[1]).map(([ex]) => ex);
  const add = (xs: Iterable<string>) => { for (const ex of xs) if (ok(ex) && !out.some((u) => sameExercise(u, ex))) out.push(ex); };
  add((ctx.include ?? []).filter(direct));
  add(PREFERENCE[m]);
  if (m !== 'Traps') add([...(ctx.available ?? PROGRAM_LIFTS)].filter(direct));
  return out;
}

/** The exercise the user actually does for a muscle (see `candidates`), else the catalog default. */
export function primaryExercise(m: Muscle, entries: SetEntry[], today = '9999-12-31'): string {
  return candidates(m, entries, today)[0] ?? DEFAULT_PICK[m];
}

const zero = (): Record<Muscle, number> => Object.fromEntries(MUSCLES.map((m) => [m, 0])) as Record<Muscle, number>;

/** Best (lowest) tier among the muscles an exercise trains directly — decides its place in the session. */
function bestTier(ex: string, p: Profile): Tier {
  const v = muscleVector(ex) ?? {};
  const direct = (Object.entries(v) as [Muscle, number][]).filter(([, f]) => f === 1).map(([m]) => p.tiers[m]);
  return (direct.length ? Math.min(...direct) : 4) as Tier;
}

/**
 * `opts.aims`: each muscle's weekly sets to plan at, [lower, upper] (learn/volume planAims: a +20 % step from his own volume,
 * owner 2026-10-20); a muscle without one is planned at its priority's range. The aims order the fill, they don't cap it (owner,
 * 2026-10-22: 3 days of 20 gave days of 8): once every aim is met, the sets left go toward each range the same way, up to its top.
 * `opts.held`: the muscles learn/volume held at his own volume (low energy, a decline, pain): they fill toward their ranges
 * last, only once every muscle not held is at its range's top.
 */
export function buildProgram(profile: Profile, entries: SetEntry[], opts: { days: number; perSession: number; aims?: Partial<Record<Muscle, [number, number]>>; held?: readonly Muscle[] }, now: Date, ctx: BuildContext = {}): Program {
  const { days, perSession } = opts;
  // Sets go in pairs so no lift gets a single set; only a 1-set session, which cannot hold a pair, goes a set at a time.
  const STEP = perSession < UNIT ? 1 : UNIT;
  const held = new Set(opts.held ?? []);
  const range = (m: Muscle): [number, number] => profile.targets[profile.tiers[m]];
  const goalFor = (m: Muscle): [number, number] => opts.aims?.[m] ?? range(m);
  // The goals in fill order: the aim's lower and upper, then the range's (never below the aim: an aim above the range is his own volume).
  // An aim's upper counts before the ranges only when it's his own volume above the range: a muscle planned at its whole range
  // fills toward its top with the maximums, not ahead of another muscle's minimum (owner, 2026-12-16: side delts went to 12
  // while abs, priority 1, sat under its 12).
  const goals = (m: Muscle): number[] => { const [a, b] = goalFor(m), [lo, hi] = range(m); const own = b > hi ? b : a; return [a, own, Math.max(lo, own), Math.max(hi, b)]; };
  const today = localDate(now);
  const achieved = zero();
  const weekly = new Map<string, number>();
  const saturated = new Set<Muscle>(); // no lift left with room this week
  // Of an exercise's variations (variation.ts), the one he did last comes first in each list, so it's the one a day takes.
  const lastDone = liftDone(entries);
  const cands = new Map<Muscle, string[]>(MUSCLES.map((m) => [m, preferVariations(candidates(m, entries, today, ctx), (x) => x, lastDone)]));
  const missing = MUSCLES.filter((m) => !cands.get(m)!.length && goalFor(m)[0] > 0);
  for (const m of missing) saturated.add(m);
  // Worth a warning only for priority 1–2: a gym that can't train a priority 3–4 muscle is no news.
  const unavailable = missing.filter((m) => profile.tiers[m] <= 2);

  // Greedy, a pair of sets at a time (owner, 2026-11-21): phase 1 fills the minimums, a muscle still at 0 of its minimum first
  // (atZero, owner 2026-11-22), then the muscle cheapest to finish (weighted by priority: fillScore), a minimum of 0 already done; once every minimum is met, phase 2 fills toward the maximums the
  // same way. A pair counts for every muscle its lift trains (a press's triceps too).
  const score = (m: Muscle, bound: number) => fillScore(profile.tiers[m], goals(m)[bound], achieved[m]);
  const lag = (m: Muscle, bound: number) => behind(profile.tiers[m], goals(m)[bound], achieved[m]);
  // Whole pairs per day, so an odd sets-per-session never pushes a day over it.
  const dayCap = Math.floor(perSession / STEP) * STEP;
  // Dedicated sets for priority 3–4 muscles are capped at a share of the week while any priority 1–2 muscle is still short.
  const lowBudget = (profile.lowShare ?? DEFAULT_LOW_SHARE) * days * dayCap;
  let low = 0;
  const isLow = (m: Muscle) => profile.tiers[m] >= 3;
  // A held muscle is short only of its aim: its range comes last, so it never holds priority 3–4 muscles back from theirs.
  const prioritiesShort = () => MUSCLES.some((m) => !isLow(m) && !saturated.has(m) && achieved[m] < goals(m)[held.has(m) ? 1 : 3]);
  const perDay = Array.from({ length: days }, () => new Map<string, number>());
  const totals = Array(days).fill(0) as number[];
  const room = (ex: string, d: number) => (perDay[d].get(ex) ?? 0) + STEP <= MAX_SETS_PER_DAY;
  const known = new Set([...entries.map((e) => e.exercise), ...(ctx.include ?? [])].map(liftKey));
  const isKnown = (ex: string) => known.has(liftKey(ex));
  // The lift for muscle m on day d, best candidate first within each step: a lift you know that no other day uses,
  // then a lift you know (repeated), then a new one no other day uses, then any with room. Varied days, familiar lifts.
  // One variation of an exercise a day (owner, 2026-12-07): never another variation of a lift the day has, and a variation of
  // a lift on another day counts as that lift there.
  const pick = (m: Muscle, d: number): string | undefined => {
    const cs = cands.get(m)!.filter((c) => room(c, d) && !variationIn(c, perDay[d].keys()));
    const elsewhere = (c: string) => perDay.some((x, i) => i !== d && (x.has(c) || !!variationIn(c, x.keys())));
    return cs.find((c) => isKnown(c) && !elsewhere(c)) ?? cs.find(isKnown) ?? cs.find((c) => !elsewhere(c)) ?? cs[0];
  };
  for (let pairs = days * Math.floor(perSession / STEP); pairs > 0; pairs--) {
    const open = MUSCLES.filter((m) => !saturated.has(m));
    // Over the low-priority budget, priority 3–4 muscles wait — re-checked every pair, so they come back once priorities are covered.
    const capped = low + STEP > lowBudget && prioritiesShort();
    const below = (bound: number) => open.filter((m) => score(m, bound) > 0 && !(capped && isLow(m))).sort((a, b) => score(b, bound) - score(a, bound) || lag(b, bound) - lag(a, bound));
    // Toward the ranges, the muscles not held first, each to its top; then the held ones.
    const fill = (keep: boolean) => (bound: number) => below(bound).find((x) => held.has(x) === keep);
    const m = floorOf(below(0), (x) => profile.tiers[x], (x) => atZero(goals(x)[0], achieved[x])) ?? below(0)[0] ?? below(1)[0] ?? fill(false)(2) ?? fill(false)(3) ?? fill(true)(2) ?? fill(true)(3);
    if (!m) break;
    // The pair goes on the day with the fewest sets for m (then the lightest) that has room and a lift for m with room,
    // so each muscle spreads over the days with its best lifts split between them; none means this muscle is done.
    const mSets = (i: number) => [...perDay[i]].reduce((a, [ex, n]) => a + (muscleVector(ex)?.[m] === 1 ? n : 0), 0);
    const d = totals.map((t, i) => [mSets(i), t, i]).filter(([, t, i]) => t + STEP <= dayCap && pick(m, i)).sort((a, b) => a[0] - b[0] || a[1] - b[1])[0]?.[2];
    if (d === undefined) { saturated.add(m); pairs++; continue; }
    const ex = pick(m, d)!;
    if (isLow(m)) low += STEP;
    perDay[d].set(ex, (perDay[d].get(ex) ?? 0) + STEP);
    totals[d] += STEP;
    weekly.set(ex, (weekly.get(ex) ?? 0) + STEP);
    for (const [mm, f] of Object.entries(muscleVector(ex) ?? {}) as [Muscle, number][]) achieved[mm] += f * STEP;
  }

  // Short of what was asked: say why (every muscle at its top, or some still short with no lift here that has room).
  const stuck = MUSCLES.filter((m) => saturated.has(m) && !missing.includes(m) && score(m, 3) > 0);
  const short: Program['short'] = totals.some((t) => t < dayCap) ? (stuck.length ? { why: 'lifts', muscles: stuck } : { why: 'tops' }) : undefined;
  const order = [...weekly.keys()].sort((a, b) => bestTier(a, profile) - bestTier(b, profile) || weekly.get(b)! - weekly.get(a)!);
  const newToYou = order.filter((ex) => !isKnown(ex) && perDay.some((d) => d.has(ex)));
  // Cardio: the priority's weekly minutes in slots of about 25, on the days with the fewest lifting sets, each last in its day.
  const goal = CARDIO_TARGETS[cardioTierOf(profile)][0];
  const cardioMachine = goal > 0 ? pickMachine(entries, today, (n) => !ctx.available || ctx.available.has(n)) : null;
  const cardio = new Map<number, number>();
  if (cardioMachine) {
    const lightest = totals.map((t, i) => [t, i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(([, i]) => i);
    cardioSlots(goal, days).forEach((min, k) => cardio.set(lightest[k], min));
  }
  return {
    key: 'program', perSession, createdAt: now.toISOString(), newToYou, unavailable,
    ...(opts.aims && { block: today, aims: Object.fromEntries(Object.entries(opts.aims).map(([m, [lo]]) => [m, lo])) }),
    ...(goal > 0 && !cardioMachine && { cardioUnavailable: true }),
    ...(short && { short }),
    days: perDay.map((m, i) => ({
      name: `Day ${i < 26 ? String.fromCharCode(65 + i) : i + 1}`,
      slots: [
        ...order.filter((ex) => m.has(ex)).map((ex) => { const st = defaultSettings(ex, undefined, goalOf(profile)); return { exercise: ex, sets: m.get(ex)!, repMin: st.repMin, repMax: st.repMax }; }),
        ...(cardio.has(i) ? [cardioSlot(cardioMachine!, cardio.get(i)!)] : []),
      ],
    })),
  };
}

/** A cardio slot of `minutes` on `machine`. */
export const cardioSlot = (machine: string, minutes: number): Slot => ({ exercise: machine, sets: 1, repMin: 0, repMax: 0, minutes });

/** (a) A volume block: Barsuhn 2025's 3 weeks (learn/volume BASE_WEEKS): the aims are read again after each. */
export const BLOCK_DAYS = 21;
/**
 * The 3-week blocks since the program's aims were read (`block`, a local day), or for one built before them its build day:
 * createdAt's LOCAL day (it's a UTC instant: built at 18:00 in California is already tomorrow in UTC), as cycleDone reads it.
 */
export const programBlock = (p: Program, today: string): number => {
  const built = new Date(p.createdAt);
  const from = p.block ?? (Number.isNaN(built.getTime()) ? p.createdAt.slice(0, 10) : localDate(built));
  return Math.max(0, Math.floor((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 864e5 / BLOCK_DAYS));
};

/**
 * A program built like `p` (its days, sets or minutes per session) at `aims`. By minutes: the most sets per session whose every
 * day `est`imates within them (minutes).
 */
export function rebuildLike(p: { days: number; perSession: number; minutes?: number }, profile: Profile, entries: SetEntry[], now: Date, ctx: BuildContext,
  aims: Partial<Record<Muscle, [number, number]>> | undefined, est: (day: ProgramDay) => number, held: readonly Muscle[] = []): Program {
  const { days } = p;
  const build = (perSession: number) => buildProgram(profile, entries, { days, perSession, aims, held }, now, ctx);
  return p.minutes != null ? { ...build(perSessionForMinutes(p.minutes, build, est)), minutes: p.minutes } : build(p.perSession);
}

/** Whether two programs' weekly sets differ by a set or more for any muscle: an update worth offering. */
export const volumeDiffers = (a: Program, b: Program): boolean => {
  const x = programVolume(a), y = programVolume(b);
  return MUSCLES.some((m) => Math.abs(x[m] - y[m]) >= 1);
};

/** Adds a slot to a day: a lift before the day's first cardio slot, so cardio stays last; cardio at the end. */
export function addSlot(day: ProgramDay, slot: Slot) {
  const at = slot.minutes == null ? day.slots.findIndex((x) => x.minutes != null) : -1;
  day.slots.splice(at < 0 ? day.slots.length : at, 0, slot);
}

/** Weekly fractional sets per muscle for one pass through every day. */
export function programVolume(p: Program): Record<Muscle, number> {
  const v = zero();
  for (const slot of p.days.flatMap((d) => d.slots)) {
    for (const [m, f] of Object.entries(muscleVector(slot.exercise) ?? {}) as [Muscle, number][]) v[m] += f * slot.sets;
  }
  return v;
}

/** A day counts as trained with a working set or a cardio bout, so a cardio-only day still moves the rotation. */
const counts = (e: SetEntry) => isWorking(e) || !!e.cardio;
const trainedDates = perLog((entries) => new Set(entries.filter(counts).map((e) => e.date)));
const trainedOn = (entries: SetEntry[], date: string) => trainedDates(entries).has(date);

/**
 * The program days done in the current cycle: the days trained before `today` (a plan with nothing logged, or a quick day, doesn't
 * count) since the program was built (readiness S4: a rebuilt program starts its cycle fresh; its day numbers are new days), in
 * date order, cut into cycles. A cycle closes once every day is done, or when a day comes round again before it is (so a
 * reordered week still counts each day once).
 */
export function cycleDone(p: Program, plans: readonly DayPlan[], entries: readonly SetEntry[], today: string): Set<number> {
  // createdAt is a UTC instant; plans are local days. Built at 18:00 in California is the next day in UTC: its local day.
  const built = new Date(p.createdAt);
  const since = Number.isNaN(built.getTime()) ? '' : localDate(built);
  const xs = plans.filter((x) => x.date < today && x.date >= since && x.quick == null && x.day < p.days.length && trainedOn(entries as SetEntry[], x.date)).sort((a, b) => a.date.localeCompare(b.date));
  let done = new Set<number>();
  for (const x of xs) {
    if (done.has(x.day)) done = new Set();
    done.add(x.day);
    if (done.size === p.days.length) done = new Set();
  }
  return done;
}

/** The first program day not yet done this cycle (readiness S3: so a day skipped or done out of order comes up next). */
export function nextDay(p: Program, plans: readonly DayPlan[], entries: readonly SetEntry[], today: string): number {
  const done = cycleDone(p, plans, entries, today);
  for (let i = 0; i < p.days.length; i++) if (!done.has(i)) return i;
  return 0;
}

/** Planned vs done working sets over training days (dates with sets logged) since `since`. */
export function adherence(p: Program, plans: DayPlan[], entries: SetEntry[], since: string, today: string): { planned: number; done: number } {
  let planned = 0, done = 0;
  for (const x of plans) {
    const slots = x.slots ?? p.days[x.day]?.slots;
    if (x.date < since || x.date > today || !slots || !trainedOn(entries, x.date)) continue;
    // Each logged set counts toward one slot, so a swap onto an exercise already planned can't be counted twice.
    const left = daySets(entries, x.date).filter(counts);
    for (const slot of slots) {
      planned += slot.sets;
      if (x.skips.includes(slot.exercise)) continue;
      const target = x.swaps[slot.exercise] ?? slot.exercise;
      for (let k = 0; k < slot.sets; k++) {
        const i = left.findIndex((e) => sameExercise(e.exercise, target));
        if (i < 0) break;
        left.splice(i, 1);
        done++;
      }
    }
  }
  return { planned, done };
}

/**
 * The plan to store for `date` once working sets are logged: fixes the rotation and snapshots the day's slots. Null when nothing
 * needs saving. `suggested`: the day Today suggested (readiness S4: the week's plan may put another day first), else nextDay.
 */
export function planToRecord(p: Program, plans: DayPlan[], entries: SetEntry[], date: string, suggested?: number | null): DayPlan | null {
  if (!trainedOn(entries, date)) return null;
  const stored = plans.find((x) => x.date === date);
  if (stored?.slots) return null;
  const pick = suggested != null && suggested >= 0 && suggested < p.days.length ? suggested : nextDay(p, plans, entries, date);
  const base = stored ?? { key: `day:${date}`, date, day: pick, skips: [], swaps: {} };
  const day = p.days[base.day] ?? p.days[0];
  return day ? { ...base, day: p.days[base.day] ? base.day : 0, slots: structuredClone(day.slots) } : null;
}

/** How far back a lift counts as one of his for a muscle (rotationOf), and the working sets it takes in that time. */
export const ROTATION_DAYS = 180;
export const ROTATION_MIN_SETS = 4;
/** As exerciseScores' penalty: a lift that hurt in this many days is out of the rotation. */
const PAIN_DAYS = 120;

/**
 * The lifts a Flex day rotates through for a muscle (round 69, owner): the ones he has done for it (trained directly) in the last
 * ROTATION_DAYS, with at least ROTATION_MIN_SETS working sets there so a one-off try isn't "his" lift, that the gym can do and that
 * haven't hurt in PAIN_DAYS, the least recently done first (ties: more sets, then the name). Only days before `date`, so the plan
 * holds while he works through it. Spellings of one lift count as one, under the spelling he used last; so do variations of one
 * exercise (variation.ts, owner 2026-12-07), under the one done last (then the one with more sets), with their sets together.
 */
export function rotationOf(m: Muscle, entries: SetEntry[], date: string, ctx: BuildContext = {}): string[] {
  return rotationFrom(liftsLately(entries, date), m, ctx);
}
interface Lately { name: string; n: number; last: string; pain: boolean }
/** Each lift's working sets in ROTATION_DAYS before `date`, the day it was last done (and its spelling then), and recent pain: one pass for every muscle. */
function liftsLately(entries: SetEntry[], date: string): Lately[] {
  const since = addDays(date, -ROTATION_DAYS), painSince = addDays(date, -PAIN_DAYS);
  const by = new Map<string, Lately>();
  for (const e of entries) {
    // ROTATION_DAYS reaches further back than PAIN_DAYS: nothing older counts for either.
    if (e.date >= date || e.date < since) continue;
    const k = liftKey(e.exercise);
    let x = by.get(k);
    if (!x) by.set(k, (x = { name: e.exercise, n: 0, last: '', pain: false }));
    if (!e.flags.includes('warmup') && hurts(e) && e.date >= painSince) x.pain = true;
    if (isWorking(e)) { x.n++; if (e.date >= x.last) { x.last = e.date; x.name = e.exercise; } }
  }
  return [...by.values()];
}
function rotationFrom(lately: Lately[], m: Muscle, ctx: BuildContext): string[] {
  const mine = lately.filter((x) => !x.pain && muscleVector(x.name)?.[m] === 1 && (!ctx.available || ctx.available.has(x.name)));
  const of = new Map(mine.map((x) => [x.name, x]));
  return groupVariations(mine, (x) => x.name, (n) => of.get(n))
    .map((g) => ({ name: g[0].name, n: g.reduce((a, x) => a + x.n, 0), last: g.reduce((a, x) => (x.last > a ? x.last : a), '') }))
    .filter((x) => x.n >= ROTATION_MIN_SETS)
    .sort((a, b) => a.last.localeCompare(b.last) || b.n - a.n || a.name.localeCompare(b.name)).map((x) => x.name);
}

/**
 * A one-off Flex day (FLEX_NAME) that fits the time or sets you have: a pair of sets at a time, against the calendar week so far
 * (Monday on, the day's own sets left out so the plan holds while you work through it). `fits`: whether the slots fit.
 *
 * Which muscle (round 69, owner): a tier cascade first. Until every priority 1 muscle with a minimum has half of it for the week
 * (the week so far plus what this plan has added), only priority 1 muscles below half get pairs; then priority 2 the same way, then
 * 3, then 4. Inside the open tier a muscle at 0 goes first (the floor, owner 2026-11-22), then the cheapest to finish (fillScore),
 * ties to the one furthest behind, then whatever was trained longest ago. A muscle with no lift left here is passed over, so a tier
 * the gym can't train never stalls the day. Once every tier is at half, the builder's fill (owner, 2026-11-21) goes on for all:
 * the minimums, cheapest first, then toward the maximums the same way.
 *
 * The builder's cap on priority 3–4 (the profile's low share) isn't used here: the cascade is a stricter form of the same guard
 * (no priority 3–4 pair at all until every priority 1–2 muscle is half done), and kept on top of it, the cap would hold a priority
 * 3 muscle back from the half the cascade had just opened to it.
 *
 * Which lift: rotationOf (the lifts he does for it, least recently done first), then `candidates` as before. One variation of an
 * exercise in the day (owner, 2026-12-07): each of his lifts stands for its variations (rotationOf), the rest are ordered so the
 * one done last comes first, and a lift is passed over while another variation of it is in the day.
 *
 * With `keepDone`, sets done today stay (owner, 2026-12-13: "when I have some sets done and I adjust flex, I don't ever want the sets I've already
 * done removed from the plan or not taken into account"): every lift with working sets today is in the day with at least those
 * sets, first; they count toward the week's muscles; and `fits` sees only what is left to do, so the minutes or sets asked for
 * are what's still to come.
 */
export function quickDay(profile: Profile, entries: SetEntry[], date: string, fits: (slots: Slot[]) => boolean, ctx: BuildContext = {}): Slot[] {
  const monday = weekStart(date);
  const achieved = zero();
  const last = new Map<Muscle, string>();
  for (const e of entries) {
    if (e.date >= date || !isWorking(e)) continue;
    for (const [m, f] of Object.entries(muscleVector(e.exercise) ?? {}) as [Muscle, number][]) {
      if (e.date >= monday) achieved[m] += f;
      if (f > 0 && e.date > (last.get(m) ?? '')) last.set(m, e.date);
    }
  }
  // Today's working sets so far, by lift (cardio aside): they stay in the day and count toward the week.
  const doneToday = new Map<string, number>();
  for (const e of entries) {
    if (!ctx.keepDone || e.date !== date || !isWorking(e) || isCardio(e.exercise)) continue;
    const k = [...doneToday.keys()].find((x) => sameExercise(x, e.exercise)) ?? e.exercise;
    doneToday.set(k, (doneToday.get(k) ?? 0) + 1);
    if (date >= monday) for (const [m, f] of Object.entries(muscleVector(e.exercise) ?? {}) as [Muscle, number][]) achieved[m] += f;
  }
  const lately = liftsLately(entries, date);
  const lastDone = liftDone(entries, date);
  const cands = new Map<Muscle, string[]>(MUSCLES.map((m) => {
    const rot = rotationFrom(lately, m, ctx);
    const more = candidates(m, entries, date, ctx).filter((c) => !rot.some((r) => sameExercise(r, c)));
    return [m, [...rot, ...preferVariations(more, (x) => x, lastDone)]];
  }));
  const done = new Set<Muscle>(MUSCLES.filter((m) => !cands.get(m)!.length));
  const boundOf = (m: Muscle, bound: 0 | 1) => profile.targets[profile.tiers[m]][bound];
  const score = (m: Muscle, bound: 0 | 1) => fillScore(profile.tiers[m], boundOf(m, bound), achieved[m]);
  const lag = (m: Muscle, bound: 0 | 1) => behind(profile.tiers[m], boundOf(m, bound), achieved[m]);
  const order = (bound: 0 | 1) => (a: Muscle, b: Muscle) =>
    score(b, bound) - score(a, bound) || lag(b, bound) - lag(a, bound) || (last.get(a) ?? '').localeCompare(last.get(b) ?? '');
  /** Below half its weekly minimum: what the cascade fills. */
  const underHalf = (m: Muscle) => boundOf(m, 0) > 0 && achieved[m] < boundOf(m, 0) / 2 - 1e-9;
  const day = new Map<string, number>(doneToday);
  // Cardio at priority 1–2 that's behind for the week: its shortfall, 10–20 minutes, if it fits.
  const tier = cardioTierOf(profile), short = CARDIO_TARGETS[tier][0] - weeklyCardioMinutes(entries.filter((e) => e.date < date), weekStart(date));
  const m0 = tier <= 2 && short > 0 ? pickMachine(entries, date, (n) => !ctx.available || ctx.available.has(n)) : null;
  let cardio: Slot[] = m0 ? [cardioSlot(m0, Math.min(20, Math.max(10, Math.round(short / 5) * 5)))] : [];
  if (cardio.length && !fits(cardio)) cardio = [];
  /** What's left to do: each lift's sets less those done today. */
  const left = () => slots().map((x) => ({ ...x, sets: x.sets - (doneToday.get(x.exercise) ?? 0) })).filter((x) => x.sets > 0);
  const lifts = () => [...day].map(([exercise, sets]) => { const st = defaultSettings(exercise, undefined, goalOf(profile)); return { exercise, sets, repMin: st.repMin, repMax: st.repMax }; });
  const slots = () => [...lifts(), ...cardio];
  for (;;) {
    const open = MUSCLES.filter((m) => !done.has(m));
    const tierOpen = ([1, 2, 3, 4] as Tier[]).find((t) => open.some((m) => profile.tiers[m] === t && underHalf(m)));
    let m: Muscle | undefined;
    if (tierOpen) {
      const ms = open.filter((x) => profile.tiers[x] === tierOpen && underHalf(x)).sort(order(0));
      m = floorOf(ms, (x) => profile.tiers[x], (x) => atZero(boundOf(x, 0), achieved[x])) ?? ms[0];
    } else {
      const below = (bound: 0 | 1) => open.filter((x) => score(x, bound) > 0).sort(order(bound));
      m = below(0)[0] ?? below(1)[0];
    }
    if (!m) break;
    const ex = cands.get(m)!.find((c) => (day.get(c) ?? 0) + UNIT <= MAX_SETS_PER_DAY && !variationIn(c, day.keys()));
    if (!ex) { done.add(m); continue; }
    day.set(ex, (day.get(ex) ?? 0) + UNIT);
    if (!fits(left())) { day.set(ex, day.get(ex)! - UNIT); if (!day.get(ex)) day.delete(ex); break; }
    for (const [mm, f] of Object.entries(muscleVector(ex) ?? {}) as [Muscle, number][]) achieved[mm] += f * UNIT;
  }
  const doneFirst = (x: string) => (doneToday.has(x) ? 0 : 1);
  return [...lifts().sort((a, b) => doneFirst(a.exercise) - doneFirst(b.exercise) || bestTier(a.exercise, profile) - bestTier(b.exercise, profile) || b.sets - a.sets), ...cardio];
}

/** A day's size in sets, as a Flex day built to sets counts it: every lift set, and a cardio slot as 1 (its `sets`). */
export const slotSets = (slots: readonly Slot[]): number => slots.reduce((a, s) => a + s.sets, 0);

// Round 69's walk-forward replay of the next-set rule (suggest.nextSet) and weight progression (progression TARGET_RULES:
// one topped session at 2+ in reserve, the dial-in) against the rules before it, on an exported log; and (2026-12-07) the working
// weight: the guard, and the weight from the strength estimate over recent sessions.
//
//   npx jiti scripts/backtest-progress.ts log.csv [--out result.json]
//
// Every prediction for a date D sees the log before D only (a next set also sees that day's sets before it). The log is
// personal data: keep it and the output out of the repo. Nothing is sent anywhere.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseCsv } from '../src/domain/csv';
import { byOrderDone, learnable } from '../src/domain/stats';
import { logBefore } from '../src/domain/learn';
import { liftKey } from '../src/domain/ids';
import { isCardio, isCardioEntry } from '../src/domain/cardio';
import { isHoldLift } from '../src/domain/care';
import { bodyShare } from '../src/domain/learn/bodyweight';
import { defaultSettings, isIsolationLift, isTraining, isWorking, nextTarget, OLD_ISO_RANGE, OLD_TARGET_RULES, TARGET_RULES, type ExerciseSettings, type Target, type TargetRules } from '../src/domain/progression';
import { nextSet, RAISE_RIR, suggest } from '../src/domain/suggest';
import type { SetEntry } from '../src/domain/types';

const args = process.argv.slice(2);
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const file = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
if (!file) { console.error('usage: npx jiti scripts/backtest-progress.ts log.csv [--out result.json]'); process.exit(1); }
const log = learnable(parseCsv(readFileSync(file, 'utf8')).entries);
const dates = [...new Set(log.map((e) => e.date))].sort();

type Pair = { p: number; a: number };
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const stats = (xs: Pair[]) => {
  const e = xs.map((x) => x.p - x.a), n = e.length;
  return n ? { n, mae: r3(e.reduce((s, v) => s + Math.abs(v), 0) / n), within1: r3(100 * e.filter((v) => Math.abs(v) <= 1).length / n), bias: r3(e.reduce((s, v) => s + v, 0) / n) } : { n: 0 };
};
const measured = (e: SetEntry) => isTraining(e) && !isCardioEntry(e) && !isCardio(e.exercise) && e.weight > 0 && !e.flags.includes('bodyweight') && bodyShare(e.exercise) == null;
const newSt = (L: string): ExerciseSettings => defaultSettings(L, false);
const oldSt = (L: string): ExerciseSettings => (isIsolationLift(L, false) ? { ...defaultSettings(L, false), repMin: OLD_ISO_RANGE[0], repMax: OLD_ISO_RANGE[1] } : defaultSettings(L, false));

// ---- 1. The next set ----------------------------------------------------------------------------------------------------------
// old: the round-2 rule (the drop, +1 at 4+ under the top). new: the shipped rule (never fewer at 3+, +1 at 4+ under the top).
// byRir: the drop learned per reserve logged on the set before (0–1, 2, 3, 4+), from the days before, shrunk toward his overall
// drop (5 pairs' worth), with no floor.
const NS: Record<'old' | 'new' | 'byRir' | 'same', Pair[]> = { old: [], new: [], byRir: [], same: [] };
const nsByRir: Record<string, Record<string, Pair[]>> = {};
const bucket = (r: number | null) => (r == null ? 'none' : r >= 4 ? '4+' : r >= 3 ? '3' : r >= 2 ? '2' : '0-1');
const pairsBefore = (D: string) => {
  const out: { rir: number | null; drop: number }[] = [];
  const byDay = new Map<string, SetEntry[]>();
  for (const e of log) if (e.date < D && measured(e)) (byDay.get(`${e.date}|${liftKey(e.exercise)}`) ?? byDay.set(`${e.date}|${liftKey(e.exercise)}`, []).get(`${e.date}|${liftKey(e.exercise)}`)!).push(e);
  for (const xs of byDay.values()) {
    xs.sort(byOrderDone);
    for (let i = 1; i < xs.length; i++) if (xs[i].weight === xs[i - 1].weight) out.push({ rir: xs[i - 1].rir ?? null, drop: (xs[i - 1].reps as number) - (xs[i].reps as number) });
  }
  return out;
};
for (const D of dates) {
  const day = log.filter((e) => e.date === D).sort(byOrderDone);
  if (!day.some((e) => e.loggedAt)) continue; // the app's own days: RIR and order are real
  const before = logBefore(log, D) as SetEntry[];
  if (!before.length) continue;
  const pairs = pairsBefore(D);
  const all = pairs.length ? pairs.reduce((a, x) => a + x.drop, 0) / pairs.length : 0;
  const dOf = (b: string) => { const xs = pairs.filter((x) => bucket(x.rir) === b); return (xs.reduce((a, x) => a + x.drop, 0) + 5 * all) / (xs.length + 5); };
  const sugs = new Map<string, ReturnType<typeof suggest> | null>();
  for (let a = 0; a < day.length; a++) {
    const e = day[a];
    if (!measured(e) || isHoldLift(e.exercise, before)) continue;
    const key = liftKey(e.exercise);
    if (!sugs.has(key)) { try { sugs.set(key, suggest(before, e.exercise, newSt(e.exercise), D, null)); } catch { sugs.set(key, null); } }
    const sug = sugs.get(key);
    const done = day.slice(0, a).filter((x) => liftKey(x.exercise) === key);
    const lastT = done.filter((x) => isWorking(x) && !x.flags.includes('test'));
    const last = lastT.findLast((x) => x.loggedAt) ?? lastT.at(-1);
    if (!sug || !last || last.weight !== e.weight) continue;
    const n = nextSet(before, e.exercise, D, sug, done), nb = nextSet(before, e.exercise, D, sug, done.map((x) => ({ ...x, rir: undefined })));
    if (!n || !nb) continue;
    const rir = last.rir == null ? null : Math.min(4, Math.max(0, last.rir));
    const top = sug.stacked ? Infinity : sug.top ?? sug.repMax;
    const old = rir != null && rir >= RAISE_RIR && nb.reps < top ? nb.reps + 1 : nb.reps;
    const byRir = rir == null ? nb.reps : Math.max(1, Math.round((last.reps as number) - dOf(bucket(rir))));
    const act = e.reps as number;
    const b = bucket(rir);
    for (const [k, p] of [['old', old], ['new', n.reps], ['byRir', byRir], ['same', last.reps as number]] as const) {
      NS[k].push({ p, a: act });
      ((nsByRir[b] ??= {})[k] ??= []).push({ p, a: act });
    }
  }
}

// ---- 2. Weight progression ----------------------------------------------------------------------------------------------------
// Each lift-session: the target from the log before it, under the old rules (10–15 isolation, two topped sessions, one step)
// and the new (8–12, one topped session at 2+ in reserve, the dial-in). Scored on the sets he did at the target's weight
// (set k against target k), and how often and how far the weight went up.
type Run = { pairs: Pair[]; upPairs: Pair[]; ups: number; twoSteps: number; dial: number; once: number; sessions: number; upDone: number; stepSum: number };
const run = (): Run => ({ pairs: [], upPairs: [], ups: 0, twoSteps: 0, dial: 0, once: 0, sessions: 0, upDone: 0, stepSum: 0 });
const R = { old: run(), shipped: run(), withDial: run(), onceOldRanges: run() };
const VARIANTS: [keyof typeof R, (L: string) => ExerciseSettings, TargetRules][] = [
  ['old', oldSt, OLD_TARGET_RULES], ['shipped', newSt, TARGET_RULES], ['withDial', newSt, { ...TARGET_RULES, dialIn: true }],
  ['onceOldRanges', oldSt, { ...OLD_TARGET_RULES, oneToppedRir: 2 }]];
for (const D of dates) {
  const day = log.filter((e) => e.date === D).sort(byOrderDone);
  const before = logBefore(log, D) as SetEntry[];
  if (!before.length) continue;
  const lifts = [...new Map(day.filter(measured).map((e) => [liftKey(e.exercise), e.exercise])).values()];
  for (const L of lifts) {
    if (isHoldLift(L, before)) continue;
    const sets = day.filter((e) => liftKey(e.exercise) === liftKey(L) && isTraining(e));
    for (const [name, stOf, rules] of VARIANTS) {
      let t: Target | null = null;
      try { t = nextTarget(before, L, stOf(L), D, null, false, rules); } catch { t = null; }
      if (!t || t.kind === 'carry' || t.kind === 'test') continue;
      const r = R[name];
      r.sessions++;
      const up = t.kind === 'increase';
      if (up) { r.ups++; r.stepSum += t.step ?? 0; if (t.dial) r.dial++; if (t.dial?.steps === 2) r.twoSteps++; if (t.toppedOnce) r.once++; }
      let k = 0, hit = false;
      for (const x of sets) {
        if (x.weight === t.weight) {
          hit = true;
          const p = t.perSet ? t.perSet[Math.min(k, t.perSet.length - 1)] : t.reps;
          r.pairs.push({ p, a: x.reps as number });
          if (up) r.upPairs.push({ p, a: x.reps as number });
        }
        k++;
      }
      if (up && hit) r.upDone++;
    }
  }
}
// ---- 3. The working weight (2026-12-07) ----------------------------------------------------------------------------------------
// before: the shipped rules without the guard (the weight is last session's heaviest). guard: with it (progression workingTop,
// strengthBelow). strength / strengthDown: the guard and the weight from the strength estimate over recent sessions
// (TargetRules.strengthWeight), either way or only down. Scored as §2 (set k at the target's weight against target k), plus how
// often he did the target's weight at all, how often a target's reps land outside the range, and the same on only the sessions
// where a variant's target differs from before's.
type W = { pairs: Pair[]; diffPairs: Pair[]; baseDiffPairs: Pair[]; sessions: number; hit: number; out: number; under: number; diff: number; diffHit: number; baseDiffHit: number };
const w0 = (): W => ({ pairs: [], diffPairs: [], baseDiffPairs: [], sessions: 0, hit: 0, out: 0, under: 0, diff: 0, diffHit: 0, baseDiffHit: 0 });
const WV: [string, TargetRules][] = [['before', { ...TARGET_RULES, guard: false }], ['guard', TARGET_RULES],
  ['strength', { ...TARGET_RULES, strengthWeight: true }], ['strengthDown', { ...TARGET_RULES, strengthWeight: 'down' }]];
const WR: Record<string, W> = Object.fromEntries(WV.map(([k]) => [k, w0()]));
const score = (t: Target, sets: SetEntry[]) => {
  const pairs: Pair[] = [];
  let k = 0;
  for (const x of sets) { if (x.weight === t.weight) pairs.push({ p: t.perSet ? t.perSet[Math.min(k, t.perSet.length - 1)] : t.reps, a: x.reps as number }); k++; }
  return pairs;
};
for (const D of dates) {
  const day = log.filter((e) => e.date === D).sort(byOrderDone);
  const before = logBefore(log, D) as SetEntry[];
  if (!before.length) continue;
  const lifts = [...new Map(day.filter(measured).map((e) => [liftKey(e.exercise), e.exercise])).values()];
  for (const L of lifts) {
    if (isHoldLift(L, before)) continue;
    const sets = day.filter((e) => liftKey(e.exercise) === liftKey(L) && isTraining(e));
    const st = newSt(L);
    const ts = WV.map(([, rules]) => { try { return nextTarget(before, L, st, D, null, false, rules); } catch { return null; } });
    const base = ts[0];
    if (!base || base.kind === 'carry' || base.kind === 'test') continue;
    const basePairs = score(base, sets);
    WV.forEach(([name], i) => {
      const t = ts[i];
      if (!t) return;
      const r = WR[name], pairs = score(t, sets);
      r.sessions++;
      r.pairs.push(...pairs);
      if (pairs.length) r.hit++;
      const min = t.range?.repMin ?? st.repMin, max = t.range?.repMax ?? st.repMax;
      const reps = t.perSet ?? [t.reps];
      if (reps.some((x) => x < min)) r.under++;
      if (reps.some((x) => x < min || x > max)) r.out++;
      if (t.weight !== base.weight || JSON.stringify(t.perSet) !== JSON.stringify(base.perSet)) {
        r.diff++; r.diffPairs.push(...pairs); r.baseDiffPairs.push(...basePairs);
        if (pairs.length) r.diffHit++;
        if (basePairs.length) r.baseDiffHit++;
      }
    });
  }
}
const weight = Object.fromEntries(Object.entries(WR).map(([k, r]) => [k, { sessions: r.sessions, atPlannedWeight: stats(r.pairs), weightHit: r3(100 * r.hit / Math.max(1, r.sessions)),
  outOfRange: r.out, underRange: r.under, outShare: r3(100 * r.out / Math.max(1, r.sessions)),
  differs: { sessions: r.diff, here: stats(r.diffPairs), before: stats(r.baseDiffPairs), weightHit: r3(100 * r.diffHit / Math.max(1, r.diff)), beforeWeightHit: r3(100 * r.baseDiffHit / Math.max(1, r.diff)) } }]));

const prog = Object.fromEntries(Object.entries(R).map(([k, r]) => [k, { sessions: r.sessions, ups: r.ups, upShare: r3(100 * r.ups / Math.max(1, r.sessions)), meanStepLb: r3(r.stepSum / Math.max(1, r.ups)),
  twoSteps: r.twoSteps, dialled: r.dial, oneSession: r.once, upsDoneAtThatWeight: r.upDone, atPlannedWeight: stats(r.pairs), atNewWeight: stats(r.upPairs) }]));
const out = { nextSet: Object.fromEntries(Object.entries(NS).map(([k, v]) => [k, stats(v)])),
  nextSetByRir: Object.fromEntries(Object.entries(nsByRir).map(([b, m]) => [b, Object.fromEntries(Object.entries(m).map(([k, v]) => [k, stats(v)]))])), progression: prog, weight };
const o = opt('--out');
if (o) writeFileSync(o, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 1));

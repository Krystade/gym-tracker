// Walk-forward test of context terms on top of the pain risk (learn/pain): does what happened before a lift (the region's sets
// earlier that day, its load over the last days, the recovery deficit, the lift's place in the session) predict pain better than
// the pain history alone?
//
//   npx jiti scripts/backtest-pain-context.ts log.csv [--out result.json] [--rows rows.json] [--tz Area/City] [--no-recovery]
//
// For every lift-session on day D (in the order done) the baseline is the app's own painRisk, as the app asks it at the start of
// the lift: from the days before D and that day's sets done before the lift's first set. Each candidate adds terms to its log
// odds, logit p' = logit p + Σ β_j·z_j, z_j the term standardised on the rows before D, β fitted by penalised logistic regression
// (a normal prior N(0, s²) on each β, s small: pain events are few, so a term has to earn its weight) on the lift-sessions of the
// days before D only. Scored by Brier and log loss over every row, against the baseline on the same rows; a paired bootstrap
// over days gives how often the candidate's gain survives resampling. Terms marked "realised" are known only once the lift is
// done (its sets, its top load): a ceiling on what load could add, never usable as a pre-lift risk.
// The log is personal data: keep it and the output out of the repo.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseCsv } from '../src/domain/csv';
import { byOrderDone, e1rm, learnable } from '../src/domain/stats';
import { liftKey } from '../src/domain/ids';
import { isCardio, isCardioEntry, } from '../src/domain/cardio';
import { likelyRegion, loadsRegion } from '../src/domain/care';
import { resolveLift } from '../src/domain/lifts';
import { isWorking } from '../src/domain/progression';
import { addDays } from '../src/domain/analytics';
import { dayOf, logBefore } from '../src/domain/learn';
import { painRisk } from '../src/domain/learn/pain';
import { recoveryOf } from '../src/domain/learn/recovery';
import { MUSCLES, type Muscle } from '../src/domain/muscles';
import { hurts, type SetEntry } from '../src/domain/types';

const args = process.argv.slice(2);
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const file = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
if (!file) { console.error('usage: npx jiti scripts/backtest-pain-context.ts log.csv [--out result.json] [--tz Area/City]'); process.exit(1); }
const TZ = opt('--tz') ?? 'UTC';
const noRecovery = args.includes('--no-recovery');
const { entries: raw } = parseCsv(readFileSync(file, 'utf8'));
const log = learnable(raw) as SetEntry[];
const lifting = (e: SetEntry) => !isCardioEntry(e) && !isCardio(e.exercise);
const dates = [...new Set(log.filter(lifting).map((e) => e.date))].sort();

// ---- Rows: one per lift-session, with the baseline and every candidate term ----------------------------------------------------
const TERMS = ['regToday', 'reg72', 'reg48', 'regFade', 'regGap', 'deficit', 'pos', 'setsToday', 'topLoad'] as const;
type Term = typeof TERMS[number];
const REALISED: Term[] = ['setsToday', 'topLoad'];
interface Row { date: string; base: number; dayAhead: number; app: number; appAhead: number; y: number; x: Record<Term, number> }
const rows: Row[] = [];
const ln1p = Math.log1p;
for (const D of dates) {
  const before = logBefore(log, D) as SetEntry[];
  if (!before.length) continue;
  const day = log.filter((e) => e.date === D && lifting(e)).sort(byOrderDone);
  const lifts: string[] = [];
  for (const e of day) if (!lifts.includes(liftKey(e.exercise))) lifts.push(liftKey(e.exercise));
  const rec = noRecovery ? null : recoveryOf(before, D, TZ);
  const recent = before.filter((e) => lifting(e) && isWorking(e) && e.date >= addDays(D, -3));
  const week = before.filter((e) => lifting(e) && isWorking(e) && e.date >= addDays(D, -14));
  lifts.forEach((k, pos) => {
    const sets = day.filter((e) => liftKey(e.exercise) === k);
    const ex = sets[0].exercise, region = likelyRegion(ex);
    const first = day.indexOf(sets[0]);
    const earlier = day.slice(0, first);
    // The pain history alone is the risk before its context term (PainRisk.cal); the app's own risk, context term and all, is p.
    const atStart = painRisk([...before, ...earlier], ex, D), ahead = painRisk(before, ex, D);
    const base = atStart.cal, dayAhead = ahead.cal;
    // The recovery deficit the lift reads: Σ_m u_m·D_m, u = v/Σv² (learn/recovery's reading of a lift), at D's reference time.
    let deficit = 0;
    const v = resolveLift(ex).m;
    if (rec && v) {
      let v2 = 0;
      for (const m of MUSCLES) v2 += (v[m as Muscle] ?? 0) ** 2;
      if (v2 > 0) for (const m of MUSCLES) { const w = v[m as Muscle] ?? 0; if (w) deficit += (w / v2) * rec.deficit(m as Muscle, D).mean; }
    }
    // The lift's top set against its best e1RM before D (realised: known once the lift is done).
    const prior = before.filter((e) => liftKey(e.exercise) === k).map(e1rm).filter((x): x is number => x != null && x > 0);
    const top = Math.max(0, ...sets.map(e1rm).filter((x): x is number => x != null));
    const best = prior.length ? Math.max(...prior) : 0;
    rows.push({
      date: D, base, dayAhead, app: atStart.p, appAhead: ahead.p, y: sets.some(hurts) ? 1 : 0,
      x: {
        regToday: ln1p(earlier.filter((e) => isWorking(e) && loadsRegion(e.exercise, region)).length),
        reg72: ln1p(recent.filter((e) => loadsRegion(e.exercise, region)).length),
        reg48: ln1p(recent.filter((e) => e.date >= addDays(D, -2) && loadsRegion(e.exercise, region)).length),
        // The region's working sets over the last two weeks, each faded by a 2-day half-life; and log days since it was last loaded.
        regFade: ln1p(week.filter((e) => loadsRegion(e.exercise, region)).reduce((a, e) => a + 2 ** (-(dayOf(D) - dayOf(e.date)) / 2), 0)),
        regGap: (() => { const last = before.filter((e) => lifting(e) && loadsRegion(e.exercise, region)).reduce((m, e) => (e.date > m ? e.date : m), ''); return last ? Math.log(dayOf(D) - dayOf(last)) : Math.log(365); })(),
        deficit,
        pos,
        setsToday: ln1p(sets.filter(isWorking).length),
        topLoad: best > 0 && top > 0 ? Math.log(top / best) : 0,
      },
    });
  });
}

// ---- Penalised logistic regression with an offset (Newton) ---------------------------------------------------------------------
const clamp = (p: number) => Math.min(1 - 1e-6, Math.max(1e-6, p));
const logit = (p: number) => Math.log(clamp(p) / (1 - clamp(p)));
const sig = (z: number) => 1 / (1 + Math.exp(-z));
function fit(X: number[][], off: number[], y: number[], s: number): number[] {
  const k = X[0]?.length ?? 0;
  let b = new Array(k).fill(0);
  for (let it = 0; it < 30; it++) {
    const g = b.map((bj) => -bj / (s * s)), H = b.map((_, i) => b.map((_, j) => (i === j ? -1 / (s * s) : 0)));
    for (let r = 0; r < X.length; r++) {
      let z = off[r]; for (let j = 0; j < k; j++) z += b[j] * X[r][j];
      const p = sig(z), w = p * (1 - p);
      for (let i = 0; i < k; i++) { g[i] += (y[r] - p) * X[r][i]; for (let j = 0; j < k; j++) H[i][j] -= w * X[r][i] * X[r][j]; }
    }
    const step = solve(H.map((row) => row.map((x) => -x)), g);
    b = b.map((bj, i) => bj + step[i]);
    if (Math.max(...step.map(Math.abs)) < 1e-9) break;
  }
  return b;
}
function solve(A: number[][], b: number[]): number[] {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let j = c; j <= n; j++) M[r][j] -= f * M[c][j]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}

/** Walk-forward predictions of a candidate: each day's β from the days before it. */
function walk(terms: Term[], s: number, baseOf: (r: Row) => number = (r) => r.base) {
  const out: number[] = new Array(rows.length);
  const betas: number[][] = [];
  for (const D of [...new Set(rows.map((r) => r.date))]) {
    const tr = rows.filter((r) => r.date < D), te = rows.map((r, i) => [r, i] as const).filter(([r]) => r.date === D);
    const mu = terms.map((t) => tr.reduce((a, r) => a + r.x[t], 0) / Math.max(1, tr.length));
    const sd = terms.map((t, j) => Math.sqrt(tr.reduce((a, r) => a + (r.x[t] - mu[j]) ** 2, 0) / Math.max(1, tr.length)));
    // Clipped at ±3 SD: a term nearly flat before D (an early log) can't blow up a later day's risk.
    const z = (r: Row) => terms.map((t, j) => (sd[j] < 1e-9 ? 0 : Math.max(-3, Math.min(3, (r.x[t] - mu[j]) / sd[j]))));
    const b = tr.length && tr.some((r) => r.y) ? fit(tr.map(z), tr.map((r) => logit(baseOf(r))), tr.map((r) => r.y), s) : terms.map(() => 0);
    betas.push(b);
    for (const [r, i] of te) out[i] = sig(logit(baseOf(r)) + z(r).reduce((a, zj, j) => a + b[j] * zj, 0));
  }
  // The last day's β is the in-sample effect size: log odds per SD of the term (a day's fit sees every day before it).
  return { p: out, last: betas[betas.length - 1] };
}
const brier = (p: number[], idx = rows.map((_, i) => i)) => idx.reduce((a, i) => a + (p[i] - rows[i].y) ** 2, 0) / idx.length;
const logloss = (p: number[], idx = rows.map((_, i) => i)) => -idx.reduce((a, i) => a + (rows[i].y ? Math.log(clamp(p[i])) : Math.log(1 - clamp(p[i]))), 0) / idx.length;

// Paired bootstrap over days: the share of resamples in which the candidate beats the baseline on both scores.
const days = [...new Set(rows.map((r) => r.date))];
const byDay = new Map(days.map((d) => [d, rows.map((r, i) => [r, i] as const).filter(([r]) => r.date === d).map(([, i]) => i)]));
let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
function boot(p: number[], q: number[], B = 2000) {
  let both = 0;
  for (let b = 0; b < B; b++) {
    const idx: number[] = [];
    for (let i = 0; i < days.length; i++) idx.push(...byDay.get(days[Math.floor(rnd() * days.length)])!);
    if (brier(p, idx) < brier(q, idx) && logloss(p, idx) < logloss(q, idx)) both++;
  }
  return both / B;
}

const basP = rows.map((r) => r.base), aheadP = rows.map((r) => r.dayAhead);
const S = [0.1, 0.25, 0.5, 1];
const mid = days[Math.floor(days.length / 2)];
const halves = [rows.map((_, i) => i).filter((i) => rows[i].date < mid), rows.map((_, i) => i).filter((i) => rows[i].date >= mid)];
const candidates: Term[][] = [...TERMS.map((t) => [t]), ['reg72', 'regGap'], ['regToday', 'reg72'], ['regToday', 'deficit'], ['reg72', 'deficit'], ['regToday', 'pos']];
const results = candidates.flatMap((terms) => S.map((s) => {
  const w = walk(terms, s);
  return { terms: terms.join('+'), realised: terms.some((t) => REALISED.includes(t)), s, brier: brier(w.p), logloss: logloss(w.p),
    dBrier: brier(w.p) - brier(basP), dLogloss: logloss(w.p) - logloss(basP), pBeatsBoth: boot(w.p, basP), betaLast: w.last,
    // The same gains in each half of the days: a term that only helps in one half is the era, not the term.
    halves: halves.map((idx) => ({ events: idx.filter((i) => rows[i].y).length, dBrier: brier(w.p, idx) - brier(basP, idx), dLogloss: logloss(w.p, idx) - logloss(basP, idx) })) };
}));
const summary = {
  rows: rows.length, events: rows.filter((r) => r.y).length, days: days.length,
  baseline: { brier: brier(basP), logloss: logloss(basP) }, dayAhead: { brier: brier(aheadP), logloss: logloss(aheadP) },
  // The app's risk as it now is (learn/pain with its context term), against the pain history alone, on the same rows.
  app: (() => {
    const at = rows.map((r) => r.app), ah = rows.map((r) => r.appAhead);
    const cmp = (p: number[], q: number[]) => ({ brier: brier(p), logloss: logloss(p), dBrier: brier(p) - brier(q), dLogloss: logloss(p) - logloss(q), pBeatsBoth: boot(p, q),
      halves: halves.map((idx) => ({ events: idx.filter((i) => rows[i].y).length, dBrier: brier(p, idx) - brier(q, idx), dLogloss: logloss(p, idx) - logloss(q, idx) })) });
    return { atStart: cmp(at, basP), dayAhead: cmp(ah, aheadP) };
  })(),
  flat: (() => { const m = rows.filter((r) => r.y).length / rows.length; const p = rows.map(() => m); return { brier: brier(p), logloss: logloss(p), note: 'in-sample overall rate' }; })(),
  results,
};
const rowsOut = opt('--rows');
if (rowsOut) writeFileSync(rowsOut, JSON.stringify(rows.map((r) => [r.date, r.y, ...TERMS.map((t) => +r.x[t].toFixed(4))])));
const out = opt('--out');
if (out) writeFileSync(out, JSON.stringify(summary, null, 1));
console.log(`rows ${summary.rows}, events ${summary.events}, days ${summary.days}`);
console.log('pain history alone: at lift start', summary.baseline, 'day-ahead', summary.dayAhead);
console.log('the app now:', JSON.stringify(summary.app));
for (const r of results) console.log(`${r.terms.padEnd(18)} s=${String(r.s).padEnd(4)} ${r.realised ? 'R' : ' '} dBrier ${(r.dBrier * 1e4).toFixed(1).padStart(6)}e-4  dLogloss ${(r.dLogloss * 1e3).toFixed(1).padStart(6)}e-3  boot ${r.pBeatsBoth.toFixed(2)}  β ${r.betaLast.map((b) => b.toFixed(2)).join(',')}  halves ${r.halves.map((h) => `${h.events}ev ${(h.dBrier * 1e4).toFixed(1)}/${(h.dLogloss * 1e3).toFixed(1)}`).join(' | ')}`);

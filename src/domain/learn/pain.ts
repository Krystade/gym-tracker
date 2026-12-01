import { addDays } from '../analytics';
import { isCardio, isCardioEntry } from '../cardio';
import { likelyRegion, loadsRegion } from '../care';
import { liftKey } from '../ids';
import { byOrderDone, perLog, learnable } from '../stats';
import { hurts, type Region, type SetEntry } from '../types';
import { dayOf } from './capacity';
import { logBefore } from './index';
import { betaCdf } from './num';

// Item 08: how likely a lift is to hurt next time, learned from his own pain flags (00-core §2: "could be learned as a
// recurrence hazard"), and the zones of the pain-monitoring model that say what a level of pain allows.
//
// Evidence labels: (a) research, cited; (b) learned from his log, by the method named; (c) a neutral default that only shapes a
// prior or holds something back.
//
// The model (b), one profile's log, partial pooling person → family → lift (00-core §1.1), the family being the region a lift
// loads (care.likelyRegion: pain is joint-specific, so a pushdown and an overhead extension share their elbow; c, a grouping):
//   p_L(t) = (a_L + m_F·π_F) / (n_L + m_F)                the lift's own pain sessions a_L of n_L, shrunk to its family's rate
//   π_F(t) = (a_F + m_P·π_P) / (n_F + m_P)                the region's other lifts' a_F of n_F, shrunk to the person's rate
//   π_P    = (A + 1) / (N + 2)                            every lift-session he has logged (c: a uniform prior, washed out)
// a and n count lift-sessions with any pain-flagged set (warm-ups included: pain from the very first set counts), each weighted
// by 2^(−days ago / h): pain is a state that fades, so the lift's and the region's recent sessions speak for now and a layoff
// leaves the lift with little evidence of its own, back toward its family's rate with a wider spread (owner: long layoffs widen
// uncertainty). The person's rate is his long-run one. Lifts are taken in the order done, so a lift done after another that hurt
// the same region today already counts it (owner: position in the session).
// h, m_F and m_P are learned (b) by their prequential likelihood: every lift-session predicted from the sessions before it, over
// a grid, and averaged by posterior weight (Bayesian model averaging, as the capacity fit does over (τ, ρ)). The grid is (c)
// log-uniform, and h stops at 224 days (a: Smidt 2002, Lancet 359:657, a wait-and-see policy resolved 83 % of lateral elbow
// pain within a year: pain does not last for ever; at h = 224 d a third of the effect is left after a year).
// The next morning (round 20): where he answered the morning question on a session's pain, that region was looked at once more,
// the next day, through the lift that hurt: one more lift-session for that lift on that day, with pain if still sore or worse,
// without if it settled (c: the weight of one look). So the fit learns from it like any session (b): pain that settles every time
// fades the risk, pain that lingers keeps it up. An answer counts only from its morning on (never before it could be given).
// What came before the lift (round 69, owner 2026-11-29: not only pain history): one context term on the calibrated risk's log
// odds, logit p'' = logit p' + β·(x − x̄), x = ln(1 + the working sets that loaded the lift's region, care.loadsRegion,
// on the CONTEXT_DAYS days before), x̄ its mean in the fit. β (b) is the MAP of a logistic regression on the lift-sessions in the fit
// (morning looks left out), each with its own calibrated p' as the offset, under a N(0, CONTEXT_PRIOR_SD²) prior (c: pain events
// are few, so the term is held hard toward none). Chosen by a walk-forward backtest (scripts/backtest-pain-context.ts) over the
// terms the owner named: the region's sets earlier the same day, over 2 and 3 days and faded over two weeks, the days since the
// region was loaded, the recovery deficit (learn/recovery), the lift's place in the session, and (as a ceiling, known only after
// the lift) its sets and top load. Only the region's last 2–3 days lowered both the Brier score and the log loss in both halves
// of the log. It is predictive, not causal: its sign is whatever the log says.

/**
 * (a) The pain-monitoring model's zones (Silbernagel & Crossley 2015, JOSPT 45:876, fig. 10: 0–2 safe, 2–5 acceptable, above 5
 * high risk; Silbernagel 2007, AJSM 35:897: loading within them did as well as rest), which the severity chips are: 1 mild
 * (≤ 3/10), 2 moderate (4–5/10), 3 sharp (> 5/10); 0 no pain. A pain set without a severity (an import) reads as moderate
 * (c: moderate only holds a lift where it is, so a pain of unknown size never lowers a load or acts in any other way).
 */
export type Zone = 0 | 1 | 2 | 3;
export function zoneOf(sets: readonly SetEntry[]): Zone {
  let z = 0;
  for (const e of sets) if (hurts(e)) z = Math.max(z, e.painSeverity ?? 2);
  return z as Zone;
}

/** Half-lives on the grid, days (see the header). */
export const HALF_LIVES = [7, 14, 28, 56, 112, 224] as const;
/** Prior strengths of the family and person levels, in lift-sessions: from barely a session to a strong pull. */
const STRENGTHS = [0.5, 1, 2, 4, 8, 16, 32, 64, 128] as const;
const NH = HALF_LIVES.length, NS = STRENGTHS.length, NC = NH * NS * NS;
/** The calibration's ridge toward λ = 1 (c; see fitPain): as much as one lift-session predicted a whole 1 from his rate. */
const SHRINK_PULL = 1;
/** Days a fade is tabulated for; longer is gone (2^(−4000/224) < 1e-5). */
const MAXD = 4000;
const FADE = HALF_LIVES.map((h) => { const t = new Float64Array(MAXD + 1); for (let d = 0; d <= MAXD; d++) t[d] = 2 ** (-d / h); return t; });
const fade = (hi: number, d: number) => (d > MAXD ? 0 : FADE[hi][Math.max(0, d)]);
/** Days before a lift-session whose region load is the context term (see the header). */
export const CONTEXT_DAYS = 2;
/** Prior SD of the context term's β, log odds per unit of ln(1 + sets) (c: hard toward none; at one prior SD, twice the sets moves the odds by about ×1.2). */
export const CONTEXT_PRIOR_SD = 0.25;
const logit = (p: number) => { const q = Math.min(1 - 1e-9, Math.max(1e-9, p)); return Math.log(q / (1 - q)); };
const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
/** A set that counts as load: any lifting set but a warm-up or a partial. */
const loads = (e: SetEntry) => !e.flags.includes('warmup') && !e.flags.includes('partial');

/** One lift's sessions on one day: its index, its region's, the day and whether any set hurt; `morning`: a next-morning look. */
interface Event { lift: number; region: number; day: number; y: number; morning?: true }

/** Each day's load-bearing sets' lift names (see `loads`), by day number: what the context term counts. */
type DayLoad = Map<number, string[]>;
const regionMemo = new Map<string, boolean>();
const loadsR = (exercise: string, region: Region) => {
  const k = `${exercise}|${region}`;
  let v = regionMemo.get(k);
  if (v === undefined) { if (regionMemo.size > 5000) regionMemo.clear(); regionMemo.set(k, v = loadsRegion(exercise, region)); }
  return v;
};
/** The context term's raw value: ln(1 + the sets loading `region` on the CONTEXT_DAYS days before `day`). */
function regionLoad(load: DayLoad, region: Region, day: number): number {
  let n = 0;
  for (let d = day - CONTEXT_DAYS; d < day; d++) for (const ex of load.get(d) ?? []) if (loadsR(ex, region)) n++;
  return Math.log1p(n);
}

/** The next morning's answer on a pain set as an outcome: 1 still sore or worse, 0 settled, null none (or skipped). */
const morningY = (e: SetEntry): number | null => (!e.morning || e.morning === 'skipped' ? null : e.morning === 'settled' ? 0 : 1);

/**
 * Each lift-session in the order done (by day, then by its first set), with its lift and region; and each next-morning answer as
 * one more, first thing on the day after (see the header). `upTo`: the last day an answer may count on (a risk asked for a day
 * leaves out the mornings after it); none: all.
 */
function eventsOf(entries: readonly SetEntry[], upTo = Infinity): { ev: Event[]; keys: string[]; regions: Region[]; load: DayLoad } {
  const byDate = new Map<string, SetEntry[]>();
  const load: DayLoad = new Map();
  for (const e of entries) {
    if (isCardioEntry(e) || isCardio(e.exercise)) continue;
    const d = byDate.get(e.date);
    if (d) d.push(e); else byDate.set(e.date, [e]);
  }
  const keys: string[] = [], regions: Region[] = [], regionOf: number[] = [];
  const lix = new Map<string, number>(), rix = new Map<string, number>();
  const ev: Event[] = [];
  let mornings: Event[] = [];
  const answers = new Map<number, number>();
  const flush = (before: number) => {
    if (!mornings.length) return;
    const due = mornings.filter((x) => x.day < before && x.day <= upTo);
    if (due.length) { ev.push(...due); mornings = mornings.filter((x) => x.day >= before); }
  };
  for (const date of [...byDate.keys()].sort()) {
    const day = dayOf(date);
    flush(day + 1); // the mornings after earlier days, this one's included: before its sessions
    const at = new Map<number, Event>();
    load.set(day, byDate.get(date)!.filter(loads).map((e) => e.exercise));
    for (const e of byDate.get(date)!.sort(byOrderDone)) {
      const k = liftKey(e.exercise);
      let l = lix.get(k);
      if (l === undefined) {
        l = keys.length; lix.set(k, l); keys.push(k);
        const r = likelyRegion(e.exercise);
        let ri = rix.get(r);
        if (ri === undefined) { ri = regions.length; rix.set(r, ri); regions.push(r); }
        regionOf.push(ri);
      }
      let x = at.get(l);
      if (!x) { x = { lift: l, region: regionOf[l], day, y: 0 }; at.set(l, x); ev.push(x); }
      if (hurts(e)) {
        x.y = 1;
        const y = e.morning ? morningY(e) : null;
        if (y != null) answers.set(l, Math.max(answers.get(l) ?? 0, y));
      }
    }
    if (answers.size) {
      for (const [l, y] of answers) mornings.push({ lift: l, region: regionOf[l], day: day + 1, y, morning: true });
      answers.clear();
    }
  }
  flush(Infinity);
  return { ev, keys, regions, load };
}

export interface PainRisk {
  /** P(the lift hurts at its session on the day), averaged over the grid (b). */
  p: number;
  /** Its SD: how sure that is (a lift with little recent evidence of its own is less sure). */
  sd: number;
  /** P(this lift's rate is above its family's): its own sessions say it hurts more than lifts like it. */
  worse: number;
  /** p before the calibration (see fitPain): the grid's own. */
  raw: number;
  /** p after the calibration, before the context term (see the header). */
  cal: number;
}
export interface PainFit {
  /** Lift-sessions and those with pain. */
  sessions: number; pains: number;
  /** The person's long-run rate π_P. */
  base: number;
  /** Posterior weight of each half-life (days). */
  h: [number, number][];
  /** Log marginal likelihood of the log under the model (nats), and under his overall rate alone (the flat baseline). */
  logScore: number; flatScore: number;
  /** Each lift-session's predicted p (the posterior-weighted grid, before calibration) and whether it hurt: for calibration checks. */
  trace: { p: number; y: number }[];
  /** How far a risk is kept from his overall rate (1: as the grid says, 0: his rate alone): the calibration (see fitPain). */
  lambda: number;
  /** The context term (see the header): β (log odds per unit of x), x's mean and SD over the lift-sessions it was fitted on. */
  context: { beta: number; mu: number; sd: number };
  /** The risk for a lift's session on `date` (on or after the log's last day). */
  risk(exercise: string, date: string): PainRisk;
}

/** The fit (see the header). Pure: the same log gives the same result. `upTo`: as eventsOf (a day number, dayOf). */
export function fitPain(entries: readonly SetEntry[], upTo = Infinity): PainFit {
  entries = learnable(entries); // the log without sets marked not used (stats.learnable)
  const { ev, keys, regions, load } = eventsOf(entries, upTo);
  const S = ev.length, L = keys.length, R = regions.length;
  // The person's rate before each session, and its log score alone (the flat baseline).
  const piP = new Float64Array(S);
  let A = 0, flat = 0;
  for (let s = 0; s < S; s++) {
    piP[s] = (A + 1) / (s + 2);
    flat += Math.log(ev[s].y ? piP[s] : 1 - piP[s]);
    A += ev[s].y;
  }
  const ll = new Float64Array(NC);
  // Per half-life, before each session: the lift's own faded counts and its family's (the region without the lift); and the
  // faded state after the last session, for predictions.
  const aL = new Float64Array(S), nL = new Float64Array(S), aF = new Float64Array(S), nF = new Float64Array(S);
  const finals: { la: Float64Array; ln: Float64Array; ld: Int32Array; ra: Float64Array; rn: Float64Array; rd: Int32Array }[] = [];
  const perCell = (hi: number, mf: number, mp: number) => (hi * NS + mf) * NS + mp;
  for (let hi = 0; hi < NH; hi++) {
    const la = new Float64Array(L), ln = new Float64Array(L), ld = new Int32Array(L);
    const ra = new Float64Array(R), rn = new Float64Array(R), rd = new Int32Array(R);
    for (let s = 0; s < S; s++) {
      const { lift: l, region: r, day, y } = ev[s];
      const fl = fade(hi, day - ld[l]), fr = fade(hi, day - rd[r]);
      const a = la[l] * fl, n = ln[l] * fl, ar = ra[r] * fr, nr = rn[r] * fr;
      aL[s] = a; nL[s] = n; aF[s] = Math.max(0, ar - a); nF[s] = Math.max(0, nr - n);
      la[l] = a + y; ln[l] = n + 1; ld[l] = day;
      ra[r] = ar + y; rn[r] = nr + 1; rd[r] = day;
    }
    finals.push({ la, ln, ld, ra, rn, rd });
    for (let mf = 0; mf < NS; mf++) for (let mp = 0; mp < NS; mp++) {
      const MF = STRENGTHS[mf], MP = STRENGTHS[mp];
      // The product of predictive probabilities, renormalised into the log now and then (one log per many sessions).
      let acc = 1, sum = 0;
      for (let s = 0; s < S; s++) {
        const pF = (aF[s] + MP * piP[s]) / (nF[s] + MP);
        const p = (aL[s] + MF * pF) / (nL[s] + MF);
        acc *= ev[s].y ? p : 1 - p;
        if (acc < 1e-250) { sum += Math.log(acc); acc = 1; }
      }
      ll[perCell(hi, mf, mp)] = sum + Math.log(acc);
    }
  }
  // Posterior weights (uniform prior over the grid).
  let mx = -Infinity;
  for (let c = 0; c < NC; c++) mx = Math.max(mx, ll[c]);
  const w = new Float64Array(NC);
  let z = 0;
  for (let c = 0; c < NC; c++) { w[c] = Math.exp(ll[c] - mx); z += w[c]; }
  for (let c = 0; c < NC; c++) w[c] /= z;
  const logScore = S ? mx + Math.log(z / NC) : 0;
  const base = (A + 1) / (S + 2);
  const h = HALF_LIVES.map((x, hi) => { let s = 0; for (let mf = 0; mf < NS; mf++) for (let mp = 0; mp < NS; mp++) s += w[perCell(hi, mf, mp)]; return [x, s] as [number, number]; });
  const lix = new Map(keys.map((k, i) => [k, i])), rix = new Map(regions.map((r, i) => [r, i]));

  let trace: { p: number; y: number }[] | null = null;
  // Each lift-session's predicted p, the grid weighted by its posterior (only the cells that carry weight, by half-life).
  const traced = () => {
    if (trace) return trace;
    const p = new Float64Array(S);
    for (let hi = 0; hi < NH; hi++) {
      const cells: [number, number, number][] = [];
      for (let mf = 0; mf < NS; mf++) for (let mp = 0; mp < NS; mp++) { const wc = w[perCell(hi, mf, mp)]; if (wc >= 1e-9) cells.push([wc, STRENGTHS[mf], STRENGTHS[mp]]); }
      if (!cells.length) continue;
      // The faded counts again for this half-life (the fit kept only the last one's).
      const la = new Float64Array(L), ln = new Float64Array(L), ld = new Int32Array(L), ra = new Float64Array(R), rn = new Float64Array(R), rd = new Int32Array(R);
      for (let s = 0; s < S; s++) {
        const { lift: l, region: r, day, y } = ev[s];
        const fl = fade(hi, day - ld[l]), fr = fade(hi, day - rd[r]);
        const a = la[l] * fl, n = ln[l] * fl, ar = ra[r] * fr, nr = rn[r] * fr, af = Math.max(0, ar - a), nf = Math.max(0, nr - n);
        for (const [wc, MF, MP] of cells) p[s] += wc * (a + MF * (af + MP * piP[s]) / (nf + MP)) / (n + MF);
        la[l] = a + y; ln[l] = n + 1; ld[l] = day; ra[r] = ar + y; rn[r] = nr + 1; rd[r] = day;
      }
    }
    return (trace = ev.map((x, s) => ({ p: p[s], y: x.y })));
  };
  // The calibration (round 69, owner 2026-11-22: risks above ½ ran overconfident in a walk-forward backtest): a day's risk is pulled
  // toward his overall rate by λ, p' = π_P + λ·(p − π_P). λ is fitted (b) to the lift-sessions before the day, each its predicted
  // p against what happened, by least squares on the Brier score (the line through his running rate at each session that fits the
  // outcomes best), held to [0, 1], with a ridge toward λ = 1 (SHRINK_PULL, c: no pull without evidence). Walk-forward, as every
  // fit here: a day's λ is from the days before it. Checked with scripts/backtest.ts: the Brier score and the log loss went down.
  let lambda: number | null = null;
  const shrink = () => {
    if (lambda != null) return lambda;
    const t = traced();
    let num = SHRINK_PULL, den = SHRINK_PULL;
    for (let s = 0; s < S; s++) { const d = t[s].p - piP[s]; num += d * (t[s].y - piP[s]); den += d * d; }
    return (lambda = Math.min(1, Math.max(0, num / den)));
  };
  // The context term (see the header): β by Newton on the penalised log likelihood, the offsets the calibrated trace.
  let ctx: { beta: number; mu: number; sd: number } | null = null;
  const context = () => {
    if (ctx) return ctx;
    const t = traced(), k = shrink();
    const xs: number[] = [], off: number[] = [], ys: number[] = [];
    for (let s = 0; s < S; s++) {
      const x = ev[s];
      if (x.morning) continue;
      xs.push(regionLoad(load, regions[x.region], x.day)); off.push(logit(piP[s] + k * (t[s].p - piP[s]))); ys.push(x.y);
    }
    const n = xs.length, mu = n ? xs.reduce((a, b) => a + b, 0) / n : 0;
    const sd = n ? Math.sqrt(xs.reduce((a, b) => a + (b - mu) ** 2, 0) / n) : 0;
    let beta = 0;
    if (sd > 1e-9 && ys.some((y) => y)) {
      const z = xs.map((x) => x - mu), v = CONTEXT_PRIOR_SD ** 2;
      for (let it = 0; it < 50; it++) {
        let g = -beta / v, h = 1 / v;
        for (let i = 0; i < n; i++) { const p = sigmoid(off[i] + beta * z[i]); g += (ys[i] - p) * z[i]; h += p * (1 - p) * z[i] * z[i]; }
        const step = g / h;
        beta += step;
        if (Math.abs(step) < 1e-12) break;
      }
    }
    return (ctx = { beta, mu, sd });
  };
  // A screen asks for the same lift on the same day many times (every render): each once.
  const asked = new Map<string, PainRisk>();
  const fit: PainFit = {
    sessions: S, pains: A, base, h, logScore, flatScore: flat,
    get trace() { return traced(); },
    get lambda() { return shrink(); },
    get context() { return context(); },
    risk(exercise, date) {
      const memo = `${liftKey(exercise)}|${date}`;
      const hit = asked.get(memo);
      if (hit) return hit;
      const l = lix.get(liftKey(exercise)), r = rix.get(likelyRegion(exercise));
      const day = dayOf(date);
      let p = 0, m2 = 0, worse = 0;
      for (let hi = 0; hi < NH; hi++) {
        const f = finals[hi];
        const fl = l === undefined ? 0 : fade(hi, day - f.ld[l]), fr = r === undefined ? 0 : fade(hi, day - f.rd[r]);
        const a = l === undefined ? 0 : f.la[l] * fl, n = l === undefined ? 0 : f.ln[l] * fl;
        const ar = r === undefined ? 0 : f.ra[r] * fr, nr = r === undefined ? 0 : f.rn[r] * fr;
        for (let mf = 0; mf < NS; mf++) for (let mp = 0; mp < NS; mp++) {
          const wc = w[perCell(hi, mf, mp)];
          if (wc < 1e-9) continue;
          const pF = (Math.max(0, ar - a) + STRENGTHS[mp] * base) / (Math.max(0, nr - n) + STRENGTHS[mp]);
          const al = a + STRENGTHS[mf] * pF, be = n - a + STRENGTHS[mf] * (1 - pF), t = al + be;
          const pc = al / t;
          p += wc * pc; m2 += wc * (pc * pc + al * be / (t * t * (t + 1)));
          worse += wc * (1 - betaCdf(pF, al, be));
        }
      }
      // Calibrated toward his overall rate (see λ above); its SD shrinks by the same factor, the lift-against-family odds don't move.
      const k = shrink();
      const cal = base + k * (p - base), sdCal = k * Math.sqrt(Math.max(0, m2 - p * p));
      // Then the context term on its log odds (see the header); the SD through the same map (its slope at the point).
      const c = context();
      const zx = c.sd > 1e-9 ? regionLoad(load, likelyRegion(exercise), day) - c.mu : 0;
      const pc = c.beta === 0 ? cal : sigmoid(logit(cal) + c.beta * zx);
      const slope = cal > 0 && cal < 1 ? (pc * (1 - pc)) / (cal * (1 - cal)) : 1;
      const out = { p: pc, sd: sdCal * slope, worse, raw: p, cal };
      if (asked.size > 500) asked.clear();
      asked.set(memo, out);
      return out;
    },
  };
  return fit;
}

/** The fit, once per log array. */
export const painFit: (entries: readonly SetEntry[]) => PainFit = perLog((entries) => fitPain(learnable(entries)));

/**
 * The risk for a lift's session on `date`, from everything logged up to now on that day: earlier lifts today count (an elbow
 * that hurt on the first lift raises the next elbow lift's risk), later days don't.
 */
export function painRisk(entries: readonly SetEntry[], exercise: string, date: string): PainRisk {
  entries = learnable(entries); // the log without sets marked not used (stats.learnable)
  const log = logBefore(entries, addDays(date, 1));
  // A morning answer counts from its morning on: with none in the log, every day's fit is the one fit.
  if (!answered(log)) return painFit(log).risk(exercise, date);
  const fits = fitsAt(log);
  let fit = fits.get(date);
  if (!fit) { if (fits.size > 8) fits.clear(); fits.set(date, fit = fitPain(log, dayOf(date))); }
  return fit.risk(exercise, date);
}
const answered = perLog((entries) => entries.some((e) => hurts(e) && e.morning != null && e.morning !== 'skipped'));
const fitsAt = perLog(() => new Map<string, PainFit>());

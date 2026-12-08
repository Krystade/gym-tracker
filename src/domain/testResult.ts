import { addDays } from './analytics';
import { bodyShare } from './learn/bodyweight';
import { fmtWeight } from './format';
import { isTest, isWorking, priorE1rm, type ExerciseSettings } from './progression';
import { e1rm } from './stats';
import { suggest, type Suggestion } from './suggest';
import { setPoints } from './buddies/points';
import type { SetEntry } from './types';

/**
 * What a test set just logged says (owner, 2026-12-07, the mockup's option B: a banner at the top for about 6 s, a tap keeps it).
 * `points`: what the set earned, as its row's "+1" (buddies/points setPoints). `e1rm`: the test's reading as progression reads a
 * test (Epley, reps in reserve counted), rounded; null where it reads none (bodyweight, past 20 reps). `was`: the recent best before
 * the day (progression priorE1rm: the last 3 sessions), null with none. `next`: the lift's next target with the test in, as the card
 * will show it next time; null when there is no weight to say.
 */
export interface TestResult { lift: string; points: number; e1rm: number | null; was: number | null; next: string | null }

/** A target's load and reps, weight first, as a set reads ("35 × 8+", "BW × 12+", "40 × 10 · 9 · 9"). */
export function nextText(s: Pick<Suggestion, 'weight' | 'reps' | 'perSet' | 'unit' | 'kind'>): string | null {
  if (s.weight == null) return null;
  const w = s.weight === 0 ? 'BW' : s.weight < 0 ? `BW − ${fmtWeight(-s.weight)}` : fmtWeight(s.weight);
  const reps = s.perSet ? s.perSet.join(' · ') : `${s.reps}${s.kind !== 'maxed' ? '+' : ''}`;
  return `${w} × ${reps}${s.unit}`;
}

/** `entries`: the log with `set` in it. Null unless `set` is a working test set. */
export function testResult(entries: SetEntry[], set: SetEntry, st: ExerciseSettings, o: { planned?: number | null; gym?: string } = {}): TestResult | null {
  if (!isTest(set) || !isWorking(set)) return null;
  const read = bodyShare(set.exercise) != null ? null : e1rm({ ...set, reps: (set.reps as number) + (set.rir ?? 0) });
  const prior = read == null ? null : priorE1rm(entries, set.exercise, set.date);
  const next = suggest(entries, set.exercise, st, addDays(set.date, 1), o.planned ?? null, false, o.gym);
  return {
    lift: set.exercise, points: setPoints(set),
    e1rm: read == null ? null : Math.round(read), was: prior == null ? null : Math.round(prior),
    next: next.kind === 'new' ? null : nextText(next),
  };
}

/** The banner's words: the big change in e1RM against the recent best ("+3", "−1", "="; none without both readings, as the mockup's
 * "+3" beside "e1RM 43 lb (was 40)"), its tone (up / down / same), its title, and the line under it. */
export function testBannerText(r: TestResult): { big: string | null; tone: 'up' | 'down' | 'same' | null; title: string; detail: string } {
  const parts = [
    ...(r.e1rm != null ? [`e1RM ${r.e1rm} lb${r.was != null ? ` (was ${r.was})` : ''}`] : []),
    ...(r.next ? [`next time ${r.next}`] : []),
  ];
  const d = r.e1rm != null && r.was != null ? r.e1rm - r.was : null;
  const big = d == null ? null : d > 0 ? `+${d}` : d < 0 ? `−${-d}` : '=';
  const tone = d == null ? null : d > 0 ? 'up' : d < 0 ? 'down' : 'same';
  return { big, tone, title: `Test done · ${r.lift}`, detail: parts.join(' · ') };
}

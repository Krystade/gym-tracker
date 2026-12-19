import { describe, expect, it } from 'vitest';
import { lastSupersets, nextAfter, supersets, type GapModel } from './superset';
import { coldGaps, gapModel } from './learn/switch';
import { restAfter } from './timing';
import { roundStart } from './upNext';
import type { SetEntry } from './types';

const D = '2026-10-16';
const A = 'Cable Curl', B = 'Cable Pushdown', C = 'Lateral Raise', E = 'Face Pull', X = 'Hammer Curl';
let n = 0;
/**
 * Sets one after another on day D: a lift, then the seconds to the next, and so on. A lift ending in `*` is a warm-up;
 * one ending in `?` has no time (entered without one).
 */
const run = (...steps: (string | number)[]): SetEntry[] => runOn(D, ...steps);
/** The same on another day. */
function runOn(D: string, ...steps: (string | number)[]): SetEntry[] {
  let t = 0;
  const out: SetEntry[] = [];
  for (const s of steps) {
    if (typeof s === 'number') { t += s; continue; }
    const warm = s.endsWith('*'), untimed = s.endsWith('?');
    n++;
    out.push({
      id: `s${n}`, date: D, seq: n, exercise: s.replace(/[*?]$/, ''), setNo: n, weight: 50, reps: 10, flags: warm ? ['warmup'] : [], source: 'app',
      ...(!untimed && { loggedAt: new Date(Date.parse(`${D}T18:00:00`) + t * 1000).toISOString() }),
    });
  }
  return out;
}
/** Nothing learned yet: the trials' switch against the research rests (learn/switch). */
const usual = coldGaps();
const afters = (day: SetEntry[], i = 0) => day.map((s) => supersets(day, D, usual)[i]?.after.get(s.id));

describe('supersets', () => {
  it('finds a pair from A B A: the switch well inside the usual rest, the full rest after the second lift', () => {
    const day = run(A, 60, B, 150, A, 60, B, 150, A, 60, B);
    const groups = supersets(day, D, usual);
    expect(groups.map((g) => [g.lifts, g.live])).toEqual([[[A, B], true]]);
    expect(afters(day)).toEqual([B, null, B, null, B, null]);
  });

  it('needs the first lift back: A then B alone is not one yet', () => {
    expect(supersets(run(A, 60, B), D, usual)).toEqual([]);
    expect(supersets(run(A, 60, B, 150, A), D, usual).map((g) => g.lifts)).toEqual([[A, B]]);
  });

  it('finds a tri-set: a switch after each of the first two lifts, the full rest after the third', () => {
    const day = run(A, 60, B, 60, C, 150, A, 60, B, 60, C);
    expect(supersets(day, D, usual).map((g) => g.lifts)).toEqual([[A, B, C]]);
    expect(afters(day)).toEqual([B, C, null, B, C, null]);
    // A round in another order: after the first lift, the one next in order; after the second, the one still to go.
    const mixed = run(A, 60, B, 60, C, 150, A, 60, C, 60, B);
    expect(afters(mixed)).toEqual([B, C, null, B, B, null]);
  });

  it('finds a circuit of four, rested once a round or not at all', () => {
    const day = run(A, 50, B, 50, C, 50, E, 150, A, 50, B, 50, C, 50, E);
    expect(supersets(day, D, usual).map((g) => g.lifts)).toEqual([[A, B, C, E]]);
    expect(afters(day)).toEqual([B, C, E, null, B, C, E, null]);
    const flat = run(A, 50, B, 50, C, 50, A, 50, B, 50, C);
    expect(supersets(flat, D, usual).map((g) => g.lifts)).toEqual([[A, B, C]]);
  });

  it('starts the round after its rest, wherever the day picked it up', () => {
    // A once, a full rest, then B and A back to back: the round is B then A.
    const day = run(A, 150, B, 60, A, 150, B, 60, A);
    expect(supersets(day, D, usual).map((g) => g.lifts)).toEqual([[B, A]]);
    expect(afters(day)).toEqual([undefined, A, null, A, null]);
  });

  it('is not moving on to the next lift, however quickly, nor going back to one', () => {
    expect(supersets(run(A, 150, A, 150, A, 180, B, 150, B, 150, B, 180, C, 150, C), D, usual)).toEqual([]);
    expect(supersets(run(A, 150, A, 150, A, 45, B, 150, B, 150, B), D, usual)).toEqual([]);
    // Back for a forgotten set after moving on.
    expect(supersets(run(A, 150, A, 150, A, 180, B, 150, B, 150, B, 150, A), D, usual)).toEqual([]);
    // One set of B and back to A, a full rest each way.
    expect(supersets(run(A, 150, A, 180, B, 150, A, 150, A), D, usual)).toEqual([]);
    // Two sets of B in between: not going round.
    expect(supersets(run(A, 60, B, 60, B, 150, A), D, usual)).toEqual([]);
  });

  it('is not alternating two lifts with a full rest each way', () => {
    expect(supersets(run(A, 150, B, 150, A, 150, B, 150, A), D, usual)).toEqual([]);
    // A quick switch, then a 15-minute break before A again: a break, not a round's rest.
    expect(supersets(run(A, 60, B, 900, A, 60, B), D, usual)).toEqual([]);
  });

  it('ignores warm-ups: they neither break a superset nor make one', () => {
    const day = run(`${A}*`, 40, `${A}*`, 60, A, 30, `${B}*`, 40, B, 150, A, 60, B);
    const [g, ...more] = supersets(day, D, usual);
    expect(more).toEqual([]);
    expect(g.lifts).toEqual([A, B]);
    expect(day.filter((s) => s.flags.includes('warmup')).some((s) => g.after.has(s.id))).toBe(false);
    // B's warm-ups slipped in between A's sets.
    expect(supersets(run(A, 50, `${B}*`, 60, A, 50, `${B}*`, 60, A), D, usual)).toEqual([]);
  });

  it('keeps a round done the other way round, switching after the first lift of it', () => {
    const day = run(A, 60, B, 150, A, 60, B, 150, B, 60, A, 150, A, 60, B);
    expect(supersets(day, D, usual).map((g) => g.lifts)).toEqual([[A, B]]);
    expect(afters(day)).toEqual([B, null, B, null, A, null, B, null]);
  });

  it('follows a lift swapped in partway: the new pair takes over', () => {
    const day = run(A, 60, B, 150, A, 60, B, 150, A, 60, X, 150, A, 60, X);
    const groups = supersets(day, D, usual);
    expect(groups.map((g) => [g.lifts, g.live])).toEqual([[[A, B], false], [[A, X], true]]);
    expect(day.map((s) => nextAfter(groups, s.id))).toEqual([B, null, B, null, X, null, X, null]);
  });

  it('reads a gap against his own rest for the lift, learned from the days before', () => {
    const day = run(A, 70, B, 150, A, 70, B);
    expect(supersets(day, D, usual)).toHaveLength(1); // 70 s against research's 2:00 and the set: a switch
    // He rests about 1:15 between sets of both: 70 s is his rest, and 150 s more than it. Not a superset.
    const fast = ['2026-10-02', '2026-10-06', '2026-10-09', '2026-10-13'].flatMap((d) => runOn(d, A, 75, A, 80, A, 70, A, 300, B, 75, B, 72, B, 78, B));
    expect(supersets([...fast, ...day], D, gapModel([...fast, ...day], D))).toEqual([]);
  });

  it('stays for the rest of the day once found, through other lifts and straight sets', () => {
    const day = run(A, 60, B, 150, A, 60, B, 150, A, 60, B, 300, C, 150, C, 150, A, 150, A);
    expect(supersets(day, D, usual).map((g) => [g.lifts, g.live])).toEqual([[[A, B], true]]);
  });

  it('rests after a lift once the other’s planned sets are done, or once it comes twice running', () => {
    const day = run(A, 60, B, 150, A, 60, B, 150, A, 60, B, 150, A);
    const last = day.at(-1)!.id;
    expect(supersets(day, D, usual, { planned: (ex) => (ex === B ? 3 : 4) })[0].after.get(last)).toBeNull();
    // No plan to go by: B is next until A comes again with no B between.
    expect(supersets(day, D, usual)[0].after.get(last)).toBe(B);
    const more = [...day, ...run(A).map((s) => ({ ...s, loggedAt: new Date(Date.parse(day.at(-1)!.loggedAt!) + 150_000).toISOString() }))];
    expect(supersets(more, D, usual)[0].after.get(more.at(-1)!.id)).toBeNull();
  });

  it('takes a lift left out of a round back into it once it’s done again', () => {
    // A tri-set; a round goes A B A (Face Pull's turn skipped), and Face Pull comes back later.
    const day = run(A, 60, B, 60, C, 150, A, 60, B, 150, A, 60, B, 150, C, 60, A, 60, B, 150, A, 60, B, 60, C);
    expect(afters(day)).toEqual([B, C, null, B, C, B, null, A, B, null, B, C, null]);
  });

  it('leaves out a group marked “not a superset” that day, and any part of it', () => {
    expect(supersets(run(A, 60, B, 150, A), D, usual, { dismissed: [['cable curl', 'cable pushdown']] })).toEqual([]);
    expect(supersets(run(A, 60, B, 150, A), D, usual, { dismissed: [['cable pushdown', 'cable curl', 'lateral raise']] })).toEqual([]);
    expect(supersets(run(A, 60, C, 150, A), D, usual, { dismissed: [['cable curl', 'cable pushdown']] }).map((g) => g.lifts)).toEqual([[A, C]]);
  });

  it('weighs every place the round could rest, not the one that fits best', () => {
    // 80 s reads a little like a switch (λ ≈ +0.3), and 160 s much like a rest: read with the round resting after the curl,
    // the 160 s is the switch. Averaged over both places it falls short; the better place alone would call it one.
    const day = run(A, 80, B, 160, A);
    const pace = usual.day([]);
    expect(pace.llr(A, B, 80)).toBeGreaterThan(0);
    expect(pace.llr(B, A, 160)).toBeLessThan(-1);
    expect(supersets(day, D, usual)).toEqual([]);
    expect(supersets(run(A, 60, B, 160, A), D, usual)).toHaveLength(1);
  });

  it('is not sets entered back to back, seconds apart', () => {
    expect(supersets(run(A, 5, B, 8, A, 5, B), D, usual)).toEqual([]);
  });

  it('reads only sets with a time, on that day', () => {
    expect(supersets(run(`${A}?`, 60, `${B}?`, 150, `${A}?`), D, usual)).toEqual([]);
    expect(supersets(run(A, 60, B, 150, A), '2026-10-17', usual)).toEqual([]);
  });

  it('follows a lift swapped in for a partner whose sets are done, from its first set (a double superset, block by block)', () => {
    // A×4 with B×2, then with C×2: A B A B, then A C A C. A switch of 0:45, the round's rest 2:00.
    const plan: Record<string, number> = { [A]: 4, [B]: 2, [C]: 2 }, planned = (ex: string) => plan[ex];
    const day = run(A, 45, B, 120, A, 45, B, 120, A, 45, C, 120, A, 45, C);
    const live = (k: number) => {
      const sofar = day.slice(0, k), groups = supersets(sofar, D, usual, { planned });
      const next = nextAfter(groups, sofar.at(-1)!.id), round = groups.find((g) => g.after.has(sofar.at(-1)!.id))?.lifts;
      return { groups: groups.map((g) => [g.lifts, g.live]), next, start: next === null ? roundStart({ entries: sofar, date: D, planned, round }) : undefined };
    };
    // B's sets done: nothing says C is coming; the full rest, A starts the next round.
    expect(live(5)).toEqual({ groups: [[[A, B], true]], next: null, start: A });
    // C 0:45 after A: it has taken B's place. Its round is done (the full rest), and A starts the next.
    expect(live(6)).toEqual({ groups: [[[A, B], false], [[A, C], true]], next: null, start: A });
    expect(live(7)).toEqual({ groups: [[[A, B], false], [[A, C], true]], next: C, start: undefined });
    // By the day's end, as History shows it (no plan there): the same two groups.
    const groups = supersets(day, D, usual, { planned });
    expect(groups.map((g) => [g.lifts, g.live])).toEqual([[[A, B], false], [[A, C], true]]);
    expect(day.map((s) => nextAfter(groups, s.id))).toEqual([B, null, B, null, C, null, C, null]);
    expect(supersets(day, D, usual).map((g) => [g.lifts, g.live])).toEqual([[[A, B], false], [[A, C], true]]);
    // One set of C, a break, then A goes round with a third: C keeps its place until Face Pull's group takes over.
    const third = run(A, 45, B, 120, A, 45, B, 120, A, 45, C, 700, A, 45, E, 120, A, 45, E), more: Record<string, number> = { ...plan, [A]: 5, [C]: 1, [E]: 2 };
    const all = supersets(third, D, usual, { planned: (ex) => more[ex] });
    expect(all.map((g) => [g.lifts, g.live])).toEqual([[[A, B], false], [[A, E], true], [[A, C], false]]);
    expect(third.map((s) => nextAfter(all, s.id))).toEqual([B, null, B, null, C, null, E, null, E, null]);
  });

  it('is not a lift swapped in: moving on after a full rest, the lift that stays done too, or no plan to say the partner is', () => {
    const plan: Record<string, number> = { [A]: 4, [B]: 2, [C]: 2 };
    /** The groups by the day's last set, and what follows that set. */
    const read = (day: SetEntry[], p: Record<string, number> | null = plan, model: GapModel = usual, dismissed: string[][] = []) => {
      const groups = supersets(day, D, model, { planned: (ex) => p?.[ex], dismissed });
      return [groups.map((g) => [g.lifts, g.live]), nextAfter(groups, day.at(-1)!.id)];
    };
    const ab = [[[A, B], true]], keen: GapModel = { day: usual.day, prior: () => 0.95 };
    // On to C after the round's full rest: moving on. Even for a pair he always does as one: the gap itself must read as a switch.
    expect(read(run(A, 45, B, 120, A, 45, B, 120, A, 120, C))).toEqual([ab, undefined]);
    expect(read(run(A, 45, B, 120, A, 45, B, 120, A, 120, C), plan, keen)).toEqual([ab, undefined]);
    // A switch by the gap, but a pair he as good as never does as one: its odds stay under even.
    expect(read(run(A, 45, B, 120, A, 45, B, 120, A, 45, C), plan, { day: usual.day, prior: (k) => (k.includes('lateral raise') ? 0.01 : 0.5) })).toEqual([ab, undefined]);
    // Entered back to back, seconds apart: the gap says nothing, so nothing is swapped in.
    expect(read(run(A, 45, B, 120, A, 45, B, 120, A, 5, C), plan, keen)).toEqual([ab, undefined]);
    // Marked “not a superset” today.
    expect(read(run(A, 45, B, 120, A, 45, B, 120, A, 45, C), plan, usual, [['cable curl', 'lateral raise']])).toEqual([ab, undefined]);
    // A's sets done as well: C, however quickly, is the next lift, not A's new partner.
    expect(read(run(A, 45, B, 120, A, 45, B, 120, A, 45, C), { ...plan, [A]: 3 })).toEqual([ab, undefined]);
    // No plan: B isn't done, so C where B was due isn't a swap until A comes back round with it.
    expect(read(run(A, 45, B, 120, A, 45, B, 120, A, 45, C), null)).toEqual([ab, undefined]);
    // B still to go, the round's rest due after A: C there doesn't take B's place.
    expect(read(run(B, 45, A, 120, B, 45, A, 45, C), { ...plan, [B]: 3 })).toEqual([[[[B, A], true]], undefined]);
    // Straight sets of C after it, then on: the day's order goes against A and C.
    expect(read(run(A, 45, B, 120, A, 45, B, 120, A, 45, C, 120, C, 120, E), { ...plan, [C]: 3 })).toEqual([ab, undefined]);
    // A back after C: the day's reading of the group by every place its rest could take decides (80 s reads a little like a
    // switch, the 160 s much like a rest: not one), as without a swap.
    expect(read(run(A, 45, B, 120, A, 45, B, 120, A, 80, C, 160, A))).toEqual([ab, null]);
  });

  it('times each position of a round: a switch after every lift with another to go, the lift’s full rest after the last', () => {
    const timers = (day: SetEntry[], p = coldGaps()) => {
      const groups = supersets(day, D, usual);
      return day.map((s) => restAfter(p, s.exercise, nextAfter(groups, s.id)).seconds);
    };
    // Nothing learned: the trials' switch (0:45 with the set, 0:05 without), 2:00 rests. A pair, a tri-set, a circuit of four.
    expect(timers(run(A, 60, B, 150, A, 60, B))).toEqual([5, 120, 5, 120]);
    expect(timers(run(A, 60, B, 60, C, 150, A, 60, B, 60, C))).toEqual([5, 5, 120, 5, 5, 120]);
    expect(timers(run(A, 50, B, 50, C, 50, E, 150, A, 50, B, 50, C, 50, E))).toEqual([5, 5, 5, 120, 5, 5, 5, 120]);
    // Not a superset: every set gets the full rest.
    expect(timers(run(A, 150, A, 150, A, 180, B, 150, B))).toEqual([120, 120, 120, 120, 120]);
    // His switches of 1:15 (less the set: 0:35) move it most of the way there; the round's rest stays the research 2:00.
    const past = ['2026-10-02', '2026-10-06', '2026-10-09', '2026-10-13'].flatMap((d) => runOn(d, A, 75, B, 150, A, 75, B, 150, A, 75, B));
    const [sw, rest] = timers(run(A, 60, B, 150, A, 60, B), gapModel([...past, ...run(A)], D));
    expect(sw).toBeGreaterThan(25);
    expect(sw).toBeLessThanOrEqual(35);
    expect(rest).toBe(120);
  });
});

describe('supersets carried over from last session', () => {
  const LAST = '2026-10-09', BEFORE = '2026-10-02';
  /** Last week's pair, alternated: curls and pushdowns. */
  const pair = () => runOn(LAST, A, 60, B, 150, A, 60, B);
  const lastFor = (entries: SetEntry[], lifts: string[], dismissedOn?: (date: string) => string[][]) =>
    lastSupersets(entries, D, gapModel(entries, D, Object.fromEntries([...new Set(entries.map((e) => e.date))].map((d) => [d, dismissedOn?.(d) ?? []]))), { lifts, dismissedOn }).map((g) => g.lifts);
  /** Today's groups, with what last session carries for today's lifts. */
  const today = (past: SetEntry[], day: SetEntry[], lifts: string[], o: { dismissed?: string[][]; planned?: (ex: string) => number | null } = {}) =>
    { const all = [...past, ...day], m = gapModel(all, D); return supersets(all, D, m, { ...o, carried: lastSupersets(all, D, m, { lifts }) }); };
  const after = (past: SetEntry[], day: SetEntry[], lifts: string[]) => {
    const groups = today(past, day, lifts);
    return day.map((s) => nextAfter(groups, s.id));
  };

  it('finds last session’s groups for a session with all of their lifts', () => {
    expect(lastFor(pair(), [A, B])).toEqual([[A, B]]);
    expect(lastFor(pair(), [B, C, A])).toEqual([[A, B]]);
    expect(lastFor(pair(), [A])).toEqual([]); // the pushdown isn't in today's session
    expect(lastFor(pair(), [])).toEqual([]);
    // Today's names as typed: case and spacing don't matter.
    expect(lastFor(pair(), ['cable curl', ' Cable  Pushdown'])).toEqual([[A, B]]);
    // A tri-set comes in its round order.
    expect(lastFor(runOn(LAST, A, 60, B, 60, C, 150, A, 60, B, 60, C), [C, B, A])).toEqual([[A, B, C]]);
  });

  it('only from the last session of those lifts: one since that did them separately carries nothing', () => {
    const apart = runOn('2026-10-12', A, 150, A, 150, A, 180, B, 150, B);
    expect(lastFor([...pair(), ...apart], [A, B])).toEqual([]);
    // Untimed, it can't say: still the last session of them.
    expect(lastFor([...pair(), ...runOn('2026-10-12', `${A}?`, 60, `${B}?`)], [A, B])).toEqual([]);
    // Only warm-ups of one of them: not a session of both.
    expect(lastFor([...pair(), ...runOn('2026-10-12', A, 150, A, 150, `${B}*`)], [A, B])).toEqual([[A, B]]);
    // A session since with only one of them leaves the pair's last session as it was.
    expect(lastFor([...pair(), ...runOn('2026-10-12', A, 150, A, 150, A)], [A, B])).toEqual([[A, B]]);
    // An older pair, then a session of them done separately: nothing to carry.
    expect(lastFor([...runOn(BEFORE, A, 60, B, 150, A, 60, B), ...runOn(LAST, A, 150, A, 180, B, 150, B)], [A, B])).toEqual([]);
  });

  it('carries the group a session ended with, not one a lift swapped in took over from', () => {
    const swapped = runOn(LAST, A, 60, B, 150, A, 60, B, 150, A, 60, X, 150, A, 60, X);
    expect(lastFor(swapped, [A, B, X])).toEqual([[A, X]]);
  });

  it('leaves out a group marked “not a superset” that day', () => {
    expect(lastFor(pair(), [A, B], (d) => (d === LAST ? [['cable curl', 'cable pushdown']] : []))).toEqual([]);
    expect(lastFor(pair(), [A, B], (d) => (d === BEFORE ? [['cable curl', 'cable pushdown']] : []))).toEqual([[A, B]]);
  });

  it('looks back 8 weeks at most, and never at the day itself or after it', () => {
    expect(lastFor(runOn('2026-08-21', A, 60, B, 150, A, 60, B), [A, B])).toEqual([[A, B]]);
    expect(lastFor(runOn('2026-08-20', A, 60, B, 150, A, 60, B), [A, B])).toEqual([]);
    expect(lastFor(run(A, 60, B, 150, A, 60, B), [A, B])).toEqual([]);
    expect(lastFor(runOn('2026-10-17', A, 60, B, 150, A, 60, B), [A, B])).toEqual([]);
  });

  it('newest first, each from its own last session', () => {
    const older = runOn(BEFORE, A, 60, B, 150, A, 60, B), newer = runOn(LAST, A, 60, C, 150, A, 60, C);
    expect(lastFor([...older, ...newer], [A, B, C])).toEqual([[A, C], [A, B]]);
  });

  it('switches from the very first set today, the full rest after the round', () => {
    expect(after(pair(), run(A), [A, B])).toEqual([B]);
    expect(after(pair(), run(A, 60, B), [A, B])).toEqual([B, null]);
    expect(today(pair(), run(A), [A, B]).map((g) => [g.lifts, g.live])).toEqual([[[A, B], true]]);
    // In force before any set: the cards can say so.
    expect(today(pair(), [], [A, B]).map((g) => g.lifts)).toEqual([[A, B]]);
    // Not without last session's.
    expect(after([], run(A), [A, B])).toEqual([undefined]);
    // A tri-set; and a round begun on another lift of it.
    const tri = runOn(LAST, A, 60, B, 60, C, 150, A, 60, B, 60, C);
    expect(after(tri, run(A, 60, B, 60, C), [A, B, C])).toEqual([B, C, null]);
    expect(after(pair(), run(B, 60, A), [A, B])).toEqual([A, null]);
    // Other lifts before it neither start nor stop it.
    expect(after(pair(), run(C, 150, C, 180, A), [A, B, C])).toEqual([undefined, undefined, B]);
    // Warm-ups on the way to the next lift don't stop it.
    expect(after(pair(), run(A, 20, `${B}*`, 40, B), [A, B])).toEqual([B, undefined, null]);
  });

  it('times the first round as the switch and the full rest', () => {
    const day = run(A, 60, B);
    const g = today(pair(), day, [A, B]);
    expect(day.map((s) => restAfter(coldGaps(), s.exercise, nextAfter(g, s.id)).seconds)).toEqual([5, 120]);
  });

  it('goes by today’s plan: a lift whose planned sets are done is out of the round', () => {
    const day = run(A, 60, B, 150, A);
    const g = today(pair(), day, [A, B], { planned: (ex) => (ex === B ? 1 : 3) });
    expect(day.map((s) => nextAfter(g, s.id))).toEqual([B, null, null]);
  });

  it('gives way to today’s own sets: the same lift again, another lift, or a full rest where the switch was due', () => {
    // Straight sets of curls: after the second, the group is gone, and the pushdowns get their own rest.
    expect(after(pair(), run(A, 150, A), [A, B])).toEqual([undefined, undefined]);
    expect(today(pair(), run(A, 150, A, 150, A, 180, B), [A, B])).toEqual([]);
    // On to another lift where the switch was due.
    expect(after(pair(), run(A, 60, C), [A, B, C])).toEqual([undefined, undefined]);
    // The switch taken as a full rest.
    expect(after(pair(), run(A, 150, B), [A, B])).toEqual([undefined, undefined]);
    // The same lift after the round's rest is a new round, not straight sets.
    expect(after(pair(), run(A, 60, B, 150, B), [A, B])).toEqual([B, null, A]);
  });

  it('gives way to a group today’s own alternation finds', () => {
    const day = run(A, 60, X, 150, A, 60, X);
    expect(today(pair(), day, [A, B, X]).map((g) => g.lifts)).toEqual([[A, X]]);
    // The same group found again today is one group, not two.
    expect(today(pair(), run(A, 60, B, 150, A, 60, B), [A, B]).map((g) => g.lifts)).toEqual([[A, B]]);
  });

  it('keeps a lift in last session’s group there: it isn’t swapped in elsewhere', () => {
    const day = run(A, 45, B, 120, A, 45, B, 120, A, 45, C);
    const plan: Record<string, number> = { [A]: 4, [B]: 2, [C]: 2, [E]: 2 };
    const g = today(runOn(LAST, C, 60, E, 150, C, 60, E), day, [A, B, C, E], { planned: (ex) => plan[ex] ?? null });
    expect(g.map((x) => [x.lifts, x.live])).toEqual([[[A, B], true], [[C, E], true]]);
    expect(nextAfter(g, day.at(-1)!.id)).toBe(E);
  });

  it('stays out once marked “not a superset” today, and the next one back takes its place', () => {
    expect(today(pair(), run(A), [A, B], { dismissed: [['cable curl', 'cable pushdown']] })).toEqual([]);
    expect(today(pair(), run(A), [A, B], { dismissed: [['cable curl', 'cable pushdown', 'lateral raise']] })).toEqual([]);
    const past = [...runOn(BEFORE, A, 60, B, 150, A, 60, B), ...runOn(LAST, A, 60, C, 150, A, 60, C)];
    expect(today(past, run(A), [A, B, C]).map((g) => g.lifts)).toEqual([[A, C]]);
    expect(today(past, run(A), [A, B, C], { dismissed: [['cable curl', 'lateral raise']] }).map((g) => g.lifts)).toEqual([[A, B]]);
  });
});

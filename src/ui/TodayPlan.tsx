import { useMemo, useState, type ReactNode } from 'react';
import type { PairPlan } from '../domain/supersetPlan';
import type { SetEntry } from '../domain/types';
import { countsAsSet, defaultSettings } from '../domain/progression';
import { FLEX_NAME, nextDay, slotSets, type DayPlan, type Program, type Slot } from '../domain/program';
import { repUnit } from '../domain/lifts';
import { FlexHelp, FlexSize, flexValue, keptFlexUnit, type FlexUnit } from './FlexSize';
import { sameExercise } from '../domain/stats';
import { isHoldLift } from '../domain/care';
import type { ProgramStore } from '../state/useProgram';
import { hhmm, usualMinutes } from '../domain/timing';
import { paceBefore, sessionLengths, sizing, type Lengths } from '../domain/learn/session';
import { DELTA, kneePlan, restDelta } from '../domain/learn/rest';
import { warmupCount } from '../domain/suggest';
import { fmtLoad } from './SuggestionCard';
import { cardioTarget } from '../domain/cardio';
import { Icon } from './icons';

const toMin = (s: number) => Math.round(s / 60);
/**
 * A plan's length wherever a plan shows its minutes (Today's plan, a program day, Suggested today), and how a plan built to minutes
 * is sized (learn/session sizing reads the same pace): his pace's forecast (learn/session) with its middle 80 % once 2 days are
 * timed, else the timer's rests and that his pace isn't known yet. Owner, 2026-11-22: the timer's rests ran about 24 min short
 * of what his sessions take, so that number is no plan's length once his pace is known (Stats' Next session still sets them side by side).
 */
export const planSeconds = (L: Lengths): number => (L.pace ? L.pace.seconds : L.plan);
/** Which number that is, said after it. */
export const planHow = (L: Lengths): string => L.pace
  ? `at your pace (${toMin(L.pace.lo)}–${toMin(L.pace.hi)})`
  : 'at the timer’s rests · your pace sizes it after 2 timed days';
/** Both, as one line. */
export const planLength = (L: Lengths): string => `≈ ${toMin(planSeconds(L))} min ${planHow(L)}`;

/** Done for the plan: a working set that counts (a test from 5 reps; a max single is strength, not one of the sets), or a cardio bout. */
const doneEntry = (e: SetEntry) => countsAsSet(e) || !!e.cardio;

/**
 * The day's plan: the one stored, else the suggested day (readiness S4: today's session in the week's plan, which may reorder the
 * days, owner Q3), else program.nextDay. He can still pick any day on the plan.
 */
export const todayPlanFor = (store: ProgramStore, entries: SetEntry[], date: string, suggested?: number | null): DayPlan | null => {
  if (!store.program) return null;
  const day = suggested != null && suggested >= 0 && suggested < store.program.days.length ? suggested : nextDay(store.program, store.plans, entries, date);
  return store.plans.find((x) => x.date === date) ?? { key: `day:${date}`, date, day, skips: [], swaps: {} };
};

const daySlots = (program: Program, plan: DayPlan): Slot[] => (plan.quick != null ? plan.slots ?? [] : (program.days[plan.day] ?? program.days[0]).slots);

/** The day's slots as he'll do them: skips left out, swaps under the names they're done under. */
export const planSlots = (program: Program, plan: DayPlan): Slot[] => daySlots(program, plan).filter((s) => !plan.skips.includes(s.exercise))
  .map((s) => (plan.swaps[s.exercise] ? { ...s, exercise: plan.swaps[s.exercise] } : s));

/** The day's lifts in plan order, by the names they're done under (swaps applied). */
export const plannedNames = (program: Program, plan: DayPlan): string[] => daySlots(program, plan).map((s) => plan.swaps[s.exercise] ?? s.exercise);

/** Cards in plan order: planned lifts fill the places planned lifts hold, in the plan's order; any other card keeps its place. */
export function inPlanOrder(cards: string[], planned: string[]): string[] {
  const at = (n: string) => planned.findIndex((p) => sameExercise(p, n));
  const queue = cards.filter((n) => at(n) >= 0).sort((a, b) => at(a) - at(b));
  return cards.map((n) => (at(n) >= 0 ? queue.shift()! : n));
}

/** The day's lifts not yet done and not skipped, by the names they're done under (swaps applied). */
export function leftToDo(program: Program, plan: DayPlan, entries: SetEntry[]): string[] {
  const day = { slots: daySlots(program, plan) };
  return day.slots.filter((s) => !plan.skips.includes(s.exercise)).map((s) => ({ ex: plan.swaps[s.exercise] ?? s.exercise, sets: s.sets }))
    .filter(({ ex, sets }) => entries.filter((e) => e.date === plan.date && sameExercise(e.exercise, ex) && doneEntry(e)).length < sets).map(({ ex }) => ex);
}

/** The day's slots to do, by the names they're done under (swaps applied, skips left out). */
const todoOf = (program: Program, plan: DayPlan) => daySlots(program, plan).filter((s) => !plan.skips.includes(s.exercise))
  .map((s) => ({ exercise: plan.swaps[s.exercise] ?? s.exercise, sets: s.sets, minutes: s.minutes }));

/**
 * The day's δ for his knees (item 17, learn/rest restDelta): the plan's own minutes for a Flex day or a program built by
 * minutes, else his usual session; raised only where the plan at his knees runs past it. The timer and the plan's length use it.
 */
export function dayRestDelta(program: Program, plan: DayPlan, entries: SetEntry[], keptRest?: (exercise: string) => number | undefined): number {
  if (!kneePlan(entries, plan.date)) return DELTA;
  const minutes = plan.quick ?? program.minutes ?? usualMinutes(entries, plan.date);
  return restDelta(entries, plan.date, todoOf(program, plan), minutes,
    { warmups: (ex) => warmupCount(entries, ex, plan.date), kept: keptRest, overhead: paceBefore(entries, plan.date)?.overhead ?? 0 });
}

/**
 * Lifts worked today that the day's slots don't have (owner, 2026-12-13: 2 sets of Overhead Cable Extension left the header at 9
 * of 11 done): each joins the plan as done, its sets counted, so no set done today goes unseen. Cardio aside (it's minutes).
 */
export function offPlan(slots: readonly Slot[], plan: Pick<DayPlan, 'date' | 'swaps'>, entries: readonly SetEntry[]): Slot[] {
  const inPlan = (ex: string) => slots.some((s) => sameExercise(plan.swaps[s.exercise] ?? s.exercise, ex) || sameExercise(s.exercise, ex));
  const out: Slot[] = [];
  for (const e of entries) {
    if (e.date !== plan.date || e.cardio || !doneEntry(e) || inPlan(e.exercise) || out.some((x) => sameExercise(x.exercise, e.exercise))) continue;
    const st = defaultSettings(e.exercise, isHoldLift(e.exercise, entries as SetEntry[]));
    const sets = entries.filter((x) => x.date === plan.date && sameExercise(x.exercise, e.exercise) && doneEntry(x)).length;
    out.push({ exercise: e.exercise, sets, repMin: st.repMin, repMax: st.repMax });
  }
  return out;
}

/** `buildQuick`: a one-off day of lifts that fits, for the Flex chip (FLEX_NAME). `restDelta`: the day's (dayRestDelta). */
export function TodayPlan({ program, plan, entries, past, open, onToggle, onEdit, onChange, onOpen, onSwap, buildQuick, loadFor, rangeFor, keptRest, restDelta: delta = DELTA, pairs = [], onSwapPair, onPairNotToday }: {
  /** Suggested supersets among today's lifts (domain/supersetPlan pairsFor), with Swap order and Not today. */
  pairs?: readonly PairPlan[]; onSwapPair?: (p: PairPlan) => void; onPairNotToday?: (p: PairPlan) => void;
  program: Program; plan: DayPlan; entries: SetEntry[]; past?: boolean; open: boolean; onToggle: () => void;
  /** The program's editor (IA A1: Edit on the plan's header, in place of the Today header's Program button). */
  onEdit?: () => void;
  onChange: (p: DayPlan) => void; onOpen: (exercise: string) => void; onSwap: (original: string) => void;
  buildQuick: (fits: (slots: Slot[]) => boolean) => Slot[];
  /** The weight the lift's card will suggest, if it has one. */
  loadFor?: (exercise: string, sets: number) => number | null;
  /** A lift's rep range from its settings, for one swapped in. */
  rangeFor?: (exercise: string, hold: boolean) => { repMin: number; repMax: number };
  /** His rest setting for a lift (the timer's base), if he's set one: the plan's rests. */
  keptRest?: (exercise: string) => number | undefined;
  restDelta?: number;
}) {
  const quick = plan.quick != null;
  const day = quick ? { name: FLEX_NAME, slots: plan.slots ?? [] } : program.days[plan.day] ?? program.days[0];
  // Flex by minutes or by sets (round 69, owner): the day's own choice once built, else the last one made on this device.
  const [unit, setUnit] = useState<FlexUnit>(() => (plan.quickSets != null ? 'sets' : plan.quick != null ? 'minutes' : keptFlexUnit()));
  const [minutes, setMinutes] = useState(String(plan.quickSets == null ? plan.quick ?? program.minutes ?? 30 : program.minutes ?? 30));
  const [setsAsked, setSetsAsked] = useState(String(plan.quickSets ?? Math.max(2, Math.floor(program.perSession / 2) * 2)));
  const doneOf = (ex: string) => entries.filter((e) => e.date === plan.date && sameExercise(e.exercise, ex) && doneEntry(e)).length;
  const title = past ? 'Plan' : 'Today’s plan';
  // Warm-up counts per lift, worked out once per log change.
  const warm = useMemo(() => {
    const cache = new Map<string, number>();
    return (ex: string) => {
      const k = ex.toLowerCase();
      if (!cache.has(k)) cache.set(k, warmupCount(entries, ex, plan.date));
      return cache.get(k)!;
    };
  }, [entries, plan.date]);
  // Quick: as many pairs of sets as fit the minutes at his own pace (learn/session sizing); under 2 timed days, at the timer's
  // rests (his knees where in use, at the plain δ).
  const size = useMemo(() => sizing(entries, plan.date, { warmups: warm, kept: keptRest, knee: kneePlan(entries, plan.date) ?? undefined }), [entries, plan.date, warm, keptRest]);
  // By sets: as many pairs as fit that many sets (a cardio slot counts 1); `quick` then holds the day's own minutes.
  const pickQuick = (u: FlexUnit, n: number) => {
    const slots = buildQuick(u === 'minutes' ? (s) => size.seconds(s) <= n * 60 : (s) => slotSets(s) <= n);
    onChange({ ...plan, skips: [], swaps: {}, slots, ...(u === 'minutes' ? { quick: n, quickSets: undefined } : { quick: Math.round(size.seconds(slots) / 60), quickSets: n }) });
  };
  const valueOf = (u: FlexUnit) => flexValue(u, u === 'minutes' ? minutes : setsAsked) ?? (u === 'minutes' ? 30 : 10);
  // A swapped-in lift's own range (a hold swapped for a lift counts seconds), as its card will show.
  const range = (slot: Slot, target: string) => {
    const hold = isHoldLift(target, entries);
    // The lift's range as its card will use it (its own, else the training goal's default); a slot's is what it was built with.
    const r = rangeFor?.(target, hold) ?? (target === slot.exercise ? slot : defaultSettings(target, hold));
    return `${r.repMin}–${r.repMax}${hold ? ' s hold' : ` ${repUnit(target)}`}`;
  };
  const extras = offPlan(day.slots, plan, entries);
  const extra = (slot: Slot) => extras.includes(slot);
  const slots = [...day.slots, ...extras];
  const live = slots.filter((s) => !plan.skips.includes(s.exercise));
  const finished = live.filter((s) => doneOf(plan.swaps[s.exercise] ?? s.exercise) >= s.sets).length;
  // What a lift adds to the day's count (owner, 2026-12-16): its planned sets, or more where more were done (3 curls of 2 make
  // the day 1 longer, as a lift not in the plan does); skipped once started ("ended"), the sets it got, all done.
  // So the count is every set done of every set the day now holds: 9/12, or 9/9 with the leg raise ended.
  const counted = slots.map((s) => {
    const done = doneOf(plan.swaps[s.exercise] ?? s.exercise), lift = s.minutes == null;
    if (plan.skips.includes(s.exercise)) return { of: done, done, lift };
    return { of: Math.max(s.sets, done), done, lift };
  });
  // The day in sets, for the bar under the header: each set the day holds a segment, lit once it's done.
  const total = counted.reduce((n, c) => n + c.of, 0);
  const setsDone = counted.reduce((n, c) => n + c.done, 0);
  // The header (IA A1, owner 2026-10-21): "Day B · 14 sets · ≈ 41 min", Edit › beside it. The length is at his pace once 2 days
  // are timed, else the timer's rests (planSeconds); which number it is, with the pace's middle 80 %, and once started when it
  // ends at his pace, go on the line under it, inside the toggle so it fills the 44 px tap area.
  const length = () => {
    const L = sessionLengths(entries, plan.date, todoOf(program, plan), { warmups: warm, kept: keptRest, delta });
    const when = L.started != null ? `started ${hhmm(new Date(L.started))} · ends ≈ ${hhmm(new Date(L.endsAt!))}` : null;
    const mins = toMin(planSeconds(L));
    const more = [planHow(L), when].filter(Boolean);
    return <span className="plan-len" aria-label="Plan length">≈ {mins} min{more.length > 0 && <> <span className="plan-more">{more.map((x, i) => <span key={i}>{i > 0 && ' '}{x}</span>)}</span></>}</span>;
  };
  // Under the Flex stepper: the day in the other unit.
  const flexHint = () => {
    if (!day.slots.length) return null;
    if (unit === 'minutes') return `about ${slotSets(day.slots)} sets`;
    const L = sessionLengths(entries, plan.date, todoOf(program, plan), { warmups: warm, kept: keptRest, delta });
    return `about ${toMin(planSeconds(L))} min ${L.pace ? 'at your pace' : 'at the timer’s rests'}`;
  };
  // Lift sets, as the Program screen counts a day (a cardio slot is minutes, not sets); how many are done once he's started.
  const liftSets = counted.reduce((n, c) => n + (c.lift ? c.of : 0), 0);
  const liftDone = counted.reduce((n, c) => n + (c.lift ? c.done : 0), 0);
  /** One planned lift's row; `n`: its place inside a superset's bracket. */
  const row = (slot: Slot, n?: number) => {
    const skipped = plan.skips.includes(slot.exercise);
    const target = plan.swaps[slot.exercise] ?? slot.exercise;
    const done = doneOf(target);
    // Ended (owner, 2026-12-16, option C): a lift skipped once started stops at the sets done, and reads as done at them.
    const ended = skipped && done > 0;
    const full = ended || (!skipped && done >= slot.sets);
    return (
      <li key={slot.exercise} className={ended ? 'done ended' : skipped ? 'skipped' : full ? 'done' : ''} data-state={!skipped && done > 0 && done < slot.sets ? 'going' : undefined}>
        <button className="plan-name" data-exercise={target} disabled={skipped} onClick={() => { onChange(plan); onOpen(target); }}>
          <span className="slot-glyph" aria-hidden="true">{full && <Icon name="check" size={16} sw={2.75} />}</span>
          <b>{n != null && <span className="ss-n">{n} · </span>}{target}</b>
          {target !== slot.exercise && <span className="muted small">for {slot.exercise}</span>}
          {/* The count rides under the name, so the name gets the width it needs. */}
          <span className="muted small"><span className="plan-count">{ended ? `${done}/${done} · ended` : skipped ? 'Skipped' : `${done}/${slot.sets}`}</span> · {extra(slot) ? 'not in the plan' : slot.minutes != null
            ? cardioTarget(entries, target, slot.minutes, plan.date).text
            : <>{range(slot, target)}{!skipped && loadFor && <span className="plan-load">{fmtLoad(loadFor(target, slot.sets))}</span>}</>}</span>
        </button>
        {extra(slot) ? <><span aria-hidden="true" /><span aria-hidden="true" /></> : <><button type="button" className={!skipped && done > 0 && done < slot.sets ? 'plan-end' : undefined}
          aria-label={!skipped && done > 0 && done < slot.sets ? `End ${target} at ${done} set${done === 1 ? '' : 's'}` : undefined} onClick={() => onChange({ ...plan, skips: skipped ? plan.skips.filter((x) => x !== slot.exercise) : [...plan.skips, slot.exercise] })}>
          {skipped ? 'Undo' : done > 0 && done < slot.sets ? 'End' : 'Skip'}
        </button>
        {skipped ? <span aria-hidden="true" /> : <button type="button" onClick={() => onSwap(slot.exercise)}>Swap</button>}</>}
      </li>
    );
  };
  // Suggested supersets (owner, 2026-11-22, option A): a pair's lifts together under one bracket, in today's order, where the
  // first of them sits in the plan; "saves ~N min" only when his own timed supersets back it.
  const slotOf = (name: string) => slots.find((s) => !plan.skips.includes(s.exercise) && sameExercise(plan.swaps[s.exercise] ?? s.exercise, name));
  const rows = () => {
    const placed = new Set<string>(), out: ReactNode[] = [];
    for (const slot of slots) {
      const target = plan.swaps[slot.exercise] ?? slot.exercise;
      const p = plan.skips.includes(slot.exercise) ? undefined : pairs.find((x) => x.lifts.some((l) => sameExercise(l, target)));
      const both = p && p.lifts.map(slotOf);
      if (!p || !both || both.some((x) => !x)) { out.push(row(slot)); continue; }
      if (placed.has(p.id)) continue;
      placed.add(p.id);
      const first = p.lifts[0];
      out.push(
        <li key={`ss:${p.id}`} className="plan-superset" aria-label={`Superset: ${p.lifts.join(' then ')}`}>
          <span className="ss-tag">Superset{p.saves != null && ` · saves ~${p.saves} min`}</span>
          <ol className="plan-slots">{both.map((s, i) => row(s!, i + 1))}</ol>
          <p className="ss-note">
            <span>{p.why === 'effect' ? `${first} first: about ${Math.round(p.effect! * 10) / 10} reps a set better for you` : `${p.lastFirst} went first last time`}</span>
            {onSwapPair && <button type="button" className="mini" onClick={() => onSwapPair(p)}>Swap order</button>}
            {onPairNotToday && <button type="button" className="mini" onClick={() => onPairNotToday(p)}>Not today</button>}
          </p>
        </li>,
      );
    }
    return out;
  };
  return (
    <section className="card plan" aria-label={title}>
      <div className={`plan-head${quick && open ? ' flex-head' : ''}`}>
        <h2><button type="button" className="plan-toggle" aria-expanded={open} onClick={onToggle}>
          {/* "Today's plan" for a screen reader: the card's name, which the eye gets from where it sits. */}
          <span className="plan-title"><span className="sr-only">{title} · </span><b>{day.name}</b>
            {liftSets > 0 && <span className="plan-meta"> · {liftDone > 0 ? `${liftDone}/${liftSets}` : liftSets} sets</span>}
            {open ? <span className="plan-meta"> · {length()}</span> : <span className="plan-meta"> · {finished} of {live.length} done</span>}</span>
        </button></h2>
        {quick && open && <FlexHelp />}
        {onEdit && <button type="button" className="plan-edit" aria-label="Edit plan" data-tour="program" onClick={onEdit}>Edit<Icon name="chev-right" size={18} sw={2} /></button>}
      </div>

      {open && (<>
      {/* Which day, right under the header (owner, 2026-10-23: it stays in one place however long the day's list is). */}
      <div className="chips seg-wide plan-days" role="group" aria-label="Program day">
        {program.days.map((d, i) => (
          <button key={d.name} type="button" className="chip" aria-pressed={!quick && i === plan.day} onClick={() => onChange({ ...plan, day: i, skips: [], swaps: {}, slots: undefined, quick: undefined })}>{d.name}</button>
        ))}
        <button type="button" className="chip" aria-pressed={quick} onClick={() => { if (!quick) pickQuick(unit, valueOf(unit)); }}>{FLEX_NAME}</button>
      </div>
      {quick && (
        <FlexSize unit={unit} value={unit === 'minutes' ? minutes : setsAsked} hint={flexHint()}
          onUnit={(u) => {
            setUnit(u);
            // To sets: the day as it stands, so switching alone changes nothing; to minutes: the minutes last asked.
            if (u === 'sets') { const n = Math.max(2, slotSets(day.slots)); setSetsAsked(String(n)); pickQuick('sets', n); } else pickQuick('minutes', valueOf('minutes'));
          }}
          onValue={(v) => {
            if (unit === 'minutes') setMinutes(v); else setSetsAsked(v);
            const n = flexValue(unit, v);
            if (n != null) pickQuick(unit, n);
          }} />
      )}
      {total > 0 && (
        <div className="sets-progress">
          <div className="sets-bar" aria-hidden="true">{Array.from({ length: total }, (_, i) => <i key={i} className={i < setsDone ? 'on' : undefined} />)}</div>
        </div>
      )}
      <ol className="plan-slots" aria-label="Planned exercises">
        {rows()}
      </ol>
      </>)}
    </section>
  );
}

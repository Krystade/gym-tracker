import { useMemo, useState } from 'react';
import type { Profile } from '../domain/profile';
import { quickDay, slotSets } from '../domain/program';
import { repUnit } from '../domain/lifts';
import { FlexHelp, FlexSize, flexValue, keptFlexUnit, type FlexUnit } from './FlexSize';
import { availableSet, type Gym } from '../domain/equipment';
import { PROGRAM_LIFTS } from '../domain/catalog';
import { isWorking } from '../domain/progression';
import { exerciseNames, sameExercise } from '../domain/stats';
import { usualMinutes } from '../domain/timing';
import { sessionLengths, sizing } from '../domain/learn/session';
import { kneePlan } from '../domain/learn/rest';
import { planLength } from './TodayPlan';
import { warmupCount } from '../domain/suggest';
import { cardioTarget } from '../domain/cardio';
import { isHoldLift } from '../domain/care';
import type { SetEntry } from '../domain/types';
import { fmtLoad } from './SuggestionCard';

/**
 * With no program: a session for today from what the week is furthest behind on (the Flex day's builder), as long as your
 * sessions usually run, or to the sets asked (round 69). Nothing is saved; today's own sets don't move it, so it holds still while you work
 * through it, and it folds once every row is done. A tap on a row starts that lift.
 */
export function SuggestedToday({ profile, entries, date, gym, loadFor, onOpen }: {
  profile: Profile; entries: SetEntry[]; date: string; /** The gym you're at: only what it has. */ gym?: Gym | null;
  loadFor: (exercise: string, sets: number) => number | null; onOpen: (exercise: string) => void;
}) {
  const [unit, setUnit] = useState<FlexUnit>(keptFlexUnit);
  const [minutes, setMinutes] = useState(() => String(usualMinutes(entries, date)));
  const [mins, setMins] = useState(() => Number(minutes));
  // By sets: unset until asked, then the sets asked (a cardio slot counts 1).
  const [setsText, setSetsText] = useState('');
  const [setsAsked, setSetsAsked] = useState<number | null>(null);
  // Warm-ups as the day started: a lift logged today would drop them from the length and grow the list under you.
  const warm = useMemo(() => {
    const before = entries.filter((e) => e.date < date);
    const cache = new Map<string, number>();
    return (ex: string) => { const k = ex.toLowerCase(); if (!cache.has(k)) cache.set(k, warmupCount(before, ex, date)); return cache.get(k)!; };
  }, [entries, date]);
  // Sized at his own pace (learn/session sizing), else at the timer's rests (research or his knees where in use; not his rest
  // settings, which a tap on the timer changes mid-session). Both read only the days before today.
  const size = useMemo(() => sizing(entries, date, { warmups: warm, knee: kneePlan(entries, date) ?? undefined }), [entries, date, warm]);
  const slots = useMemo(() => {
    const available = gym ? availableSet(gym, [...PROGRAM_LIFTS, ...exerciseNames(entries), ...gym.include]) : undefined;
    // quickDay reads only the days before today, so a set logged now never moves the list.
    const fits = unit === 'sets' && setsAsked != null ? (s: Parameters<typeof slotSets>[0]) => slotSets(s) <= setsAsked : (s: Parameters<typeof slotSets>[0]) => size.seconds(s) <= mins * 60;
    return quickDay(profile, entries, date, fits, available ? { available, include: gym!.include } : {});
  }, [profile, entries, date, mins, size, gym, unit, setsAsked]);
  // Sets mode before any sets were asked: the day the minutes give, in sets, so switching alone changes nothing.
  const setsShown = setsText || String(slotSets(slots));
  // How long it runs, saying which number sized it (owner).
  const L = useMemo(() => slots.length ? sessionLengths(entries, date, slots, { warmups: warm }) : null, [entries, date, slots, warm]);
  const doneOf = (ex: string) => entries.filter((e) => e.date === date && sameExercise(e.exercise, ex) && (isWorking(e) || !!e.cardio)).length;
  const finished = slots.filter((s) => doneOf(s.exercise) >= s.sets).length;
  const [openPick, setOpen] = useState<boolean | null>(null);
  const open = openPick ?? (finished < slots.length);
  if (!slots.length) return null;
  return (
    <section className="card suggested" aria-label="Suggested today">
      <div className="suggested-head">
        <h2><button type="button" className="suggested-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span>Suggested today</span>
          <span className="muted small">{open ? 'What your week is furthest behind on' : `${finished} of ${slots.length} done`}</span>
        </button></h2>
        {open && <FlexHelp />}
      </div>
      {open && <>
        <FlexSize unit={unit} value={unit === 'minutes' ? minutes : setsShown}
          // By sets, the minutes are the Plan length line right under it.
          hint={unit === 'minutes' ? `about ${slotSets(slots)} sets` : null}
          onUnit={(u) => {
            if (u === 'sets') { const n = Math.max(2, slotSets(slots)); setSetsText(String(n)); setSetsAsked(n); }
            setUnit(u);
          }}
          onValue={(v) => {
            if (unit === 'minutes') { setMinutes(v); const n = flexValue('minutes', v); if (n != null) setMins(n); }
            else { setSetsText(v); const n = flexValue('sets', v); if (n != null) setSetsAsked(n); }
          }} />
        {L && <p className="muted small suggested-pace" aria-label="Plan length">{planLength(L)}</p>}
        <ol className="suggested-slots" aria-label="Suggested exercises">
          {slots.map((s) => {
            const done = doneOf(s.exercise);
            return (
              <li key={s.exercise} className={done >= s.sets ? 'done' : ''}>
                <button type="button" className="suggested-name" data-exercise={s.exercise} onClick={() => onOpen(s.exercise)}>
                  <b>{s.exercise}</b>
                  <span className="muted small"><span className="suggested-count">{done}/{s.sets}</span> · {s.minutes != null
                    ? cardioTarget(entries, s.exercise, s.minutes, date).text
                    : <>{s.repMin}–{s.repMax}{isHoldLift(s.exercise, entries) ? ' s hold' : ` ${repUnit(s.exercise)}`}{fmtLoad(loadFor(s.exercise, s.sets))}</>}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </>}
    </section>
  );
}

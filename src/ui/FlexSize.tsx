import { useState } from 'react';
import { FLEX_NAME } from '../domain/program';
import { Stepper } from './Stepper';
import { StatsSheet } from './StatsSheet';
import { Icon } from './icons';

// A Flex day's size (round 69, owner, mockup A): Minutes | Sets above one stepper, the other unit in a line under it. Used by
// Today's plan (the Flex chip) and Suggested today; the last choice is kept on this device for both.

export type FlexUnit = 'minutes' | 'sets';
const KEY = 'gym-tracker:flex-unit';
/** The unit last chosen on this device; minutes until one is. */
export const keptFlexUnit = (): FlexUnit => { try { return localStorage.getItem(KEY) === 'sets' ? 'sets' : 'minutes'; } catch { return 'minutes'; } };
const keepFlexUnit = (u: FlexUnit) => { try { localStorage.setItem(KEY, u); } catch { /* this visit only */ } };

/** What each unit allows: the stepper's step and the range a typed value must fall in to rebuild the day. */
export const FLEX_LIMITS: Record<FlexUnit, { step: number; min: number; max: number }> = {
  minutes: { step: 5, min: 5, max: 180 },
  sets: { step: 2, min: 2, max: 60 },
};
/** A typed value as a size for that unit, or null while it isn't one (mid-typing, out of range). */
export const flexValue = (u: FlexUnit, v: string): number | null => {
  const n = Number(v), { min, max } = FLEX_LIMITS[u];
  return v.trim() !== '' && Number.isInteger(n) && n >= min && n <= max ? n : null;
};

/** `hint`: the day in the other unit ("about 10 sets", "about 38 min at your pace"). */
export function FlexSize({ unit, value, hint, onUnit, onValue }: {
  unit: FlexUnit; value: string; hint?: string | null; onUnit: (u: FlexUnit) => void; onValue: (v: string) => void;
}) {
  const pick = (u: FlexUnit) => { if (u === unit) return; keepFlexUnit(u); onUnit(u); };
  return (
    <div className="flex-size">
      <div className="chips seg-wide flex-unit" role="group" aria-label="Size by">
        <button type="button" className="chip" aria-pressed={unit === 'minutes'} onClick={() => pick('minutes')}>Minutes</button>
        <button type="button" className="chip" aria-pressed={unit === 'sets'} onClick={() => pick('sets')}>Sets</button>
      </div>
      <Stepper label={unit === 'minutes' ? 'Minutes' : 'Sets'} value={value} onChange={onValue} step={FLEX_LIMITS[unit].step} min={FLEX_LIMITS[unit].min} mode="numeric" />
      {hint && <p className="muted small flex-hint" aria-label="In the other unit">{hint}</p>}
    </div>
  );
}

/** The "?" beside a Flex plan's title, and the sheet it opens: how the day is picked, in plain words. */
export function FlexHelp() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="why-btn flex-why" aria-label={`How ${FLEX_NAME} picks`} aria-haspopup="dialog" onClick={() => setOpen(true)}><Icon name="help" size={22} /></button>
      {open && (
        <StatsSheet title={`How ${FLEX_NAME} picks`} onClose={() => setOpen(false)}>
          <ol className="flex-help">
            <li>It fills your <b>priority 1</b> muscles first, until each has half its weekly minimum (this week so far, plus today).</li>
            <li>Then <b>priority 2</b> the same way, then priority 3, then 4.</li>
            <li>Once every priority is half done, it goes to whatever is <b>closest to its weekly goal</b>: the minimums first, then the maximums.</li>
            <li>For each muscle it <b>rotates</b> through the lifts you’ve done for it lately, the one you did longest ago first, and skips any that hurt or this gym can’t do.</li>
            <li>It adds sets in pairs and <b>stops when the minutes or sets run out</b>.</li>
          </ol>
        </StatsSheet>
      )}
    </>
  );
}

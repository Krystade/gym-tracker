import { useCallback, useEffect, useState } from 'react';
import { useDb } from './profileDb';
import type { DayPlan, Program } from '../domain/program';

export function useProgram() {
  const db = useDb();
  const [program, setProgram] = useState<Program | null>(null);
  const [plans, setPlans] = useState<DayPlan[]>([]);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => Promise.all([db.getProgram(), db.getDayPlans()])
    .then(([p, d]) => { setProgram(p ?? null); setPlans(d); })
    .catch((e) => setError(`Could not load the program: ${String(e)}`)), []);
  useEffect(() => { void reload(); }, [reload]);
  // On screen at once (owner, 2026-12-12: an accepted update's card stayed up while the phone's storage was slow to write);
  // a write that fails puts the program it replaced back.
  const save = useCallback(async (p: Program) => {
    let was: Program | null = null;
    setProgram((x) => { was = x; return p; });
    try { await db.putProgram(p); setError(null); } catch (e) { setProgram((x) => (x === p ? was : x)); setError(`Saving the program failed: ${String(e)}`); }
  }, []);
  const savePlan = useCallback(async (d: DayPlan) => {
    // The plan as it's kept (a planned lift tapped saves it again) changes nothing, so nothing renders.
    try { await db.putDayPlan(d); setPlans((xs) => (xs.includes(d) ? xs : [...xs.filter((x) => x.key !== d.key), d])); setError(null); }
    catch (e) { setError(`Saving today's plan failed: ${String(e)}`); }
  }, []);
  return { program, plans, error, save, savePlan, reload };
}
export type ProgramStore = ReturnType<typeof useProgram>;

import { useSyncExternalStore } from 'react';

/**
 * One set clock in the whole app (owner, 2026-11-30): a set's own timer (SetForm setTimer) or a hold's stopwatch. Starting one
 * stops any other, which goes back to its Start, untimed; no prompt. Kept outside the screens like the rest timer, so a card
 * folding or a trip to the lift's page doesn't lose it. `key`: whose it is (the form's lift and day, or the form itself).
 */
interface Clock { key: string; from: number }
/**
 * Kept in local storage too (owner, 2026-12-16: a set's timer was back at zero after closing and reopening the app): a clock
 * started under STALE_MS ago comes back running from when it started.
 */
const SAVED = 'gym-tracker:set-clock';
const STALE_MS = 2 * 3600e3;
const local = (): Storage | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };
function restore(): Clock | null {
  try {
    const c = JSON.parse(local()?.getItem(SAVED) ?? 'null') as Clock | null;
    return c && typeof c.key === 'string' && typeof c.from === 'number' && Date.now() - c.from < STALE_MS ? c : null;
  } catch { return null; }
}
let clock: Clock | null = restore();
const subs = new Set<() => void>();
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const set = (c: Clock | null) => {
  clock = c;
  try { if (c) local()?.setItem(SAVED, JSON.stringify(c)); else local()?.removeItem(SAVED); } catch { /* memory only */ }
  for (const f of subs) f();
};

/** Starts `key`'s clock from `from` (now): any other stops. */
export const startClock = (key: string, from = Date.now()) => set({ key, from });
/** Stops `key`'s clock, if it's the one running. */
export const stopClock = (key: string) => { if (clock?.key === key) set(null); };
/** The clock running, if any (for tests). */
export const currentClock = () => clock;
/** When `key`'s clock started (epoch ms), or null when it isn't the one running. */
export function useClock(key: string): number | null {
  const c = useSyncExternalStore(subscribe, () => clock);
  return c?.key === key ? c.from : null;
}

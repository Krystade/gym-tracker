import { useState } from 'react';
import { BIN_DAYS, binKey, shownBin, unskipped, type BinEntry } from '../domain/bin';
import { fmtDay, fmtSet, plural } from '../domain/format';
import { localDate } from '../domain/ids';
import type { SetsStore } from '../state/useSets';
import type { ProgramStore } from '../state/useProgram';

/** When a set was deleted: today by its time, an earlier day by its date. */
const when = (at: number, today: string) => {
  const d = new Date(at);
  return localDate(d) === today ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
};

/**
 * More › Deleted sets (owner, 2026-11-30): every set deleted in the last 30 days, kept whole (domain/bin), on this phone and, signed
 * in, from your other phones too. Grouped by the delete they went in (a lift's sets swiped off together), newest first; each set
 * restores on its own, a group of several all at once. A set put back counts in its day's plan again (a skip Done or the delete
 * made is taken back).
 */
export function DeletedList({ store, programs, today }: { store: SetsStore; programs: ProgramStore; today: string }) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const list = shownBin(store.bin);
  const groups: BinEntry[][] = [];
  for (const e of list) { const g = groups.at(-1); if (g && g[0].at === e.at) g.push(e); else groups.push([e]); }
  const restore = async (es: BinEntry[]) => {
    setBusy(true);
    try {
      let back = 0;
      for (const e of es) if (await store.restoreDeleted(e)) back++;
      // Its day's plan counts it again: the lift's skip, if Done or the delete made one, comes off.
      for (const date of new Set(es.map((e) => e.set.date))) {
        let plan = programs.plans.find((p) => p.date === date);
        for (const e of es.filter((x) => x.set.date === date)) { const p = unskipped(programs.program, plan, e.set.exercise); if (p) plan = p; }
        const was = programs.plans.find((p) => p.date === date);
        if (plan && plan !== was) await programs.savePlan(plan);
      }
      if (back) setDone(es.length === 1 ? `Restored ${es[0].set.exercise} ${fmtSet(es[0].set)} to ${fmtDay(es[0].set.date, today)}` : `Restored ${plural(back, 'set')}`);
    } finally { setBusy(false); }
  };
  return (
    <section className="card deleted">
      <p className="muted small">Sets you delete stay here for {BIN_DAYS} days. Restore puts a set back on its day.</p>
      {done && <p className="small" role="status">{done}</p>}
      {list.length === 0 ? <p className="muted">Nothing deleted in the last {BIN_DAYS} days.</p> : (
        <ul className="deleted-groups" aria-label="Deleted sets">
          {groups.map((g) => (
            <li key={binKey(g[0])} className="deleted-group">
              <div className="deleted-head">
                <span className="muted small">Deleted {when(g[0].at, today)}{g.length > 1 && ` · ${plural(g.length, 'set')}`}</span>
                {g.length > 1 && <button type="button" className="mini" disabled={busy} onClick={() => void restore(g)}>Restore all</button>}
              </div>
              <ul className="deleted-list">
                {g.map((e) => (
                  <li key={binKey(e)}>
                    <span className="deleted-what"><b>{e.set.exercise}</b> <span className="nw">{fmtSet(e.set)}</span> <span className="muted small">· {fmtDay(e.set.date, today)}</span></span>
                    <button type="button" className="mini" disabled={busy} aria-label={`Restore ${e.set.exercise} ${fmtSet(e.set)}, ${fmtDay(e.set.date, today)}`} onClick={() => void restore([e])}>Restore</button>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      {store.error && <p role="alert" className="warn">{store.error}</p>}
    </section>
  );
}

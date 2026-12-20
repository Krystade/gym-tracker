import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { ALIGN_GRID, ALIGN_SCALE, alignOf, ASPECT, clampAlign, framedName, framingOf, NO_ALIGN, refOf, sameAlign, shotName, storedAlign, type Align } from '../domain/photos';
import { useDb } from '../state/profileDb';
import type { PhotosStore } from '../state/usePhotos';
import { Img } from './PhotoCompare';
import { autoAlignBlobs } from './photoMedia';
import './capture.css';

// Align (owner 2026-12-05, mockup "Align A"): a photo lined up over the one before it of its shot and framing, that one shown as
// it's aligned itself at 50 %, so every date chains back to the first set. Black like capture, the frame its framing's shape.
// Pinch sizes about the fingers, one finger moves; Auto searches (domain/photos autoAlign).
// One pass through many (owner 2026-12-19: "open it, align, save, scroll up, back, scroll down to the next one" was the pain):
// `list` is the photos it steps through, in the timeline's order; ‹ › and Save & next keep each photo's change as they leave it,
// Done keeps the one on screen and closes, Undo puts the one on screen back as it was saved. Apply to set: every photo of its day
// and framing (he stood at one distance), each still open to its own tweak after. The first photo of a shot has nothing under
// it (no Auto), but it can be sized and moved like any other.

type Pt = { x: number; y: number };
const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/**
 * The sheet over photo `id`, stepping through `list` (photo ids; just `id` when left out). `start`: an alignment to begin `id`
 * from (Auto's, from the line on Photos). `onClose`: how many photos were saved aligned.
 */
export function PhotoAlign({ photos, id, list, start, onClose }: { photos: PhotosStore; id: string; list?: readonly string[]; start?: Align; onClose: (aligned: number) => void }) {
  const db = useDb();
  const ids = (list ?? [id]).filter((x) => photos.metas.some((m) => m.id === x));
  const [cur, setCur] = useState(id);
  const at = Math.max(0, ids.indexOf(cur));
  const meta = photos.metas.find((m) => m.id === cur);
  const ref = meta ? refOf(photos.metas, meta) : null;
  const framing = meta ? framingOf(meta) : 'full';
  const [a, setA] = useState<Align>(() => start ?? (meta ? alignOf(meta) : NO_ALIGN));
  const now = useRef(a); // read by the gestures between renders
  const set = (n: Align) => { now.current = n; setA(n); };
  const [busy, setBusy] = useState<'auto' | 'save' | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [okMsg, setOk] = useState(false); // msg is news (Applied to …), not a warning
  const saved = useRef(new Set<string>());
  const frame = useRef<HTMLDivElement>(null);
  // The fingers down, in shares of the frame; and the alignment and fingers when the last one went down or up (the gesture's start).
  const pts = useRef(new Map<number, Pt>());
  const from = useRef<{ a: Align; pts: Map<number, Pt> }>({ a, pts: new Map() });

  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('cap-open');
    // iOS's own pinch (page zoom) kept off the sheet; touch-action covers the rest.
    const stop = (e: Event) => e.preventDefault();
    document.addEventListener('gesturestart', stop);
    return () => { root.classList.remove('cap-open'); document.removeEventListener('gesturestart', stop); };
  }, []);
  useEffect(() => { if (!meta) onClose(saved.current.size); }, [meta]); // deleted meanwhile

  const pos = (e: PointerEvent) => { const r = frame.current!.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
  const restart = () => { from.current = { a: now.current, pts: new Map(pts.current) }; };
  function down(e: PointerEvent<HTMLDivElement>) {
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer: moves still reach the frame */ }
    pts.current.set(e.pointerId, pos(e)); restart();
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    if (!pts.current.has(e.pointerId)) return;
    pts.current.set(e.pointerId, pos(e));
    const b = from.current, ids = [...b.pts.keys()].filter((k) => pts.current.has(k));
    if (ids.length === 1) {
      const [p0, p] = [b.pts.get(ids[0])!, pts.current.get(ids[0])!];
      set(clampAlign({ ...b.a, x: b.a.x + p.x - p0.x, y: b.a.y + p.y - p0.y }));
    } else if (ids.length >= 2) {
      // Pinch: sized by how far apart the fingers went (in px, the frame isn't square), the spot under them staying under them.
      const r = frame.current!.getBoundingClientRect();
      const [p0, q0, p, q] = [b.pts.get(ids[0])!, b.pts.get(ids[1])!, pts.current.get(ids[0])!, pts.current.get(ids[1])!];
      const gap = (u: Pt, v: Pt) => Math.hypot((u.x - v.x) * r.width, (u.y - v.y) * r.height);
      const s = Math.max(ALIGN_SCALE[0], Math.min(ALIGN_SCALE[1], b.a.s * gap(p, q) / Math.max(1, gap(p0, q0)))), k = s / b.a.s;
      const [m0, m] = [{ x: (p0.x + q0.x) / 2, y: (p0.y + q0.y) / 2 }, { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }];
      set(clampAlign({ s, x: m.x - 0.5 - k * (m0.x - 0.5 - b.a.x), y: m.y - 0.5 - k * (m0.y - 0.5 - b.a.y) }));
    }
  }
  function up(e: PointerEvent<HTMLDivElement>) { if (pts.current.delete(e.pointerId)) restart(); }

  async function auto() {
    if (!meta || !ref) return;
    setBusy('auto'); setMsg(null); setOk(false);
    await new Promise((ok) => setTimeout(ok, 30)); // Finding… on screen before the search holds the page
    try {
      const [p, r] = await Promise.all([db.getPhotoBlob(meta.id, 'full'), db.getPhotoBlob(ref.id, 'full')]);
      if (!p || !r) throw new Error('a photo is missing');
      set(clampAlign(await autoAlignBlobs(p, r, alignOf(ref), ASPECT[framing], ALIGN_GRID[framing])));
    } catch (e) { setMsg(`Auto couldn’t line them up (${String(e)}). Pinch and drag instead.`); }
    finally { setBusy(null); }
  }
  /** Keeps the photo on screen's alignment (all: its whole day and framing); unchanged, nothing is written. False: it failed. */
  async function keep(all = false): Promise<boolean> {
    if (!meta) return true;
    const to = all ? photos.metas.filter((m) => m.date === meta.date && framingOf(m) === framing).map((m) => m.id) : [meta.id];
    if (!all && sameAlign(now.current, alignOf(meta))) return true;
    setBusy('save'); setMsg(null); setOk(false);
    const ok = await photos.align(to, storedAlign(now.current));
    setBusy(null);
    if (!ok) { setMsg('Couldn’t save the alignment. Is the phone out of space?'); return false; }
    for (const x of to) saved.current.add(x);
    return true;
  }
  /** To photo `k` of the list, the one on screen kept first; past the end, closes. */
  async function go(k: number) {
    if (!(await keep())) return;
    const next = ids[k];
    if (!next) { onClose(saved.current.size); return; }
    const m = photos.metas.find((x) => x.id === next);
    setCur(next); set(m ? alignOf(m) : NO_ALIGN); setMsg(null);
    pts.current.clear(); restart();
  }
  async function done() { if (await keep()) onClose(saved.current.size); }
  async function applyToSet() {
    if (!meta) return;
    const n = photos.metas.filter((m) => m.date === meta.date && framingOf(m) === framing).length;
    if (await keep(true)) { setOk(true); setMsg(`Applied to ${n} photo${n === 1 ? '' : 's'} from ${day(meta.date)}.`); }
  }

  if (!meta) return null;
  const name = shotName(meta), last = at >= ids.length - 1;
  return createPortal(
    <section className={`cap al${framing === 'upper' ? ' upper' : ''}`} role="dialog" aria-modal="true" aria-label={`Align ${name}`}>
      <header className="cap-head al-head">
        <button type="button" className="back" disabled={busy === 'save'} onClick={() => void done()}>Done</button>
        <h2>{name} · {day(meta.date)}</h2>
        {ids.length > 1 && <div className="al-step">
          <button type="button" aria-label="Previous photo" disabled={busy != null || at === 0} onClick={() => void go(at - 1)}>‹</button>
          <button type="button" aria-label="Next photo" disabled={busy != null || last} onClick={() => void go(at + 1)}>›</button>
        </div>}
      </header>
      <div className="cap-stage">
        <div ref={frame} className="cap-frame al-frame" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          <Img id={meta.id} kind="full" version={photos.version} label={`${framedName(meta, framing)}, ${meta.date}`} align={a} />
          {ref && <span className="al-ref"><Img id={ref.id} kind="full" version={photos.version} label={`${framedName(ref, framing)}, ${ref.date}, laid over`} align={alignOf(ref)} /></span>}
          <i className="al-grid" aria-hidden="true" />
          <span className="cap-tag al-scale" aria-label={`Size ${a.s.toFixed(2)} times`}>×{a.s.toFixed(2)}</span>
          <span className="cap-tag">{ref ? `Over ${day(ref.date)}` : 'First photo'}</span>
          {ids.length > 1 && <span className="cap-tag al-count">{at + 1} of {ids.length}</span>}
        </div>
      </div>
      <div className="cap-pose">
        <p className="muted small">Pinch to size, drag to move. Line up the head and {framing === 'upper' ? 'waist' : 'feet'}.</p>
      </div>
      <div className="al-tools">
        <button type="button" disabled={busy != null || !ref} onClick={() => void auto()}>{busy === 'auto' ? 'Finding…' : 'Auto'}</button>
        <button type="button" disabled={busy != null || sameAlign(a, alignOf(meta))} onClick={() => set(alignOf(meta))}>Undo</button>
        <button type="button" disabled={busy != null} onClick={() => set(NO_ALIGN)}>Reset</button>
      </div>
      {msg && <p className={`cap-msg small ${okMsg ? 'ok' : 'warn'}`} role="status">{msg}</p>}
      <div className="cap-bar al-bar">
        <button type="button" disabled={busy != null} onClick={() => void applyToSet()}>Apply to set</button>
        <button type="button" className="primary cap-go" disabled={busy != null} onClick={() => void go(at + 1)}>{last ? 'Save' : 'Save & next'}</button>
      </div>
    </section>,
    document.body,
  );
}

import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { ALIGN_GRID, ALIGN_SCALE, alignOf, ASPECT, clampAlign, framedName, framingOf, NO_ALIGN, refOf, shotName, storedAlign, type Align } from '../domain/photos';
import { useDb } from '../state/profileDb';
import type { PhotosStore } from '../state/usePhotos';
import { Img } from './PhotoCompare';
import { autoAlignBlobs } from './photoMedia';
import './capture.css';

// Align (owner 2026-12-05, mockup "Align A"): a photo lined up over the one before it of its shot and framing, that one shown as
// it's aligned itself at 50 %, so every date chains back to the first set. Black like capture, the frame its framing's shape.
// Pinch sizes about the fingers, one finger moves; Auto searches (domain/photos autoAlign). Save keeps it for this photo; Apply
// to set for every photo of its day and framing (he stood at one distance), each still open to its own tweak after.

type Pt = { x: number; y: number };
const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** The sheet over photo `id`; `start`: an alignment to begin from (Auto's, from the line on Photos). `onClose`: photos aligned. */
export function PhotoAlign({ photos, id, start, onClose }: { photos: PhotosStore; id: string; start?: Align; onClose: (aligned: number) => void }) {
  const db = useDb();
  const meta = photos.metas.find((m) => m.id === id);
  const ref = meta ? refOf(photos.metas, meta) : null;
  const framing = meta ? framingOf(meta) : 'full';
  const [a, setA] = useState<Align>(() => start ?? (meta ? alignOf(meta) : NO_ALIGN));
  const now = useRef(a); // read by the gestures between renders
  const set = (n: Align) => { now.current = n; setA(n); };
  const [busy, setBusy] = useState<'auto' | 'save' | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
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
  useEffect(() => { if (!meta) onClose(0); }, [meta]); // deleted meanwhile

  const at = (e: PointerEvent) => { const r = frame.current!.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
  const restart = () => { from.current = { a: now.current, pts: new Map(pts.current) }; };
  function down(e: PointerEvent<HTMLDivElement>) {
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer: moves still reach the frame */ }
    pts.current.set(e.pointerId, at(e)); restart();
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    if (!pts.current.has(e.pointerId)) return;
    pts.current.set(e.pointerId, at(e));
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
    setBusy('auto'); setMsg(null);
    await new Promise((ok) => setTimeout(ok, 30)); // Finding… on screen before the search holds the page
    try {
      const [p, r] = await Promise.all([db.getPhotoBlob(meta.id, 'full'), db.getPhotoBlob(ref.id, 'full')]);
      if (!p || !r) throw new Error('a photo is missing');
      set(clampAlign(await autoAlignBlobs(p, r, alignOf(ref), ASPECT[framing], ALIGN_GRID[framing])));
    } catch (e) { setMsg(`Auto couldn’t line them up (${String(e)}). Pinch and drag instead.`); }
    finally { setBusy(null); }
  }
  async function save(all: boolean) {
    if (!meta) return;
    const ids = all ? photos.metas.filter((m) => m.date === meta.date && framingOf(m) === framing).map((m) => m.id) : [meta.id];
    setBusy('save'); setMsg(null);
    if (await photos.align(ids, storedAlign(now.current))) { onClose(ids.length); return; }
    setBusy(null); setMsg('Couldn’t save the alignment. Is the phone out of space?');
  }

  if (!meta) return null;
  const name = shotName(meta);
  return createPortal(
    <section className={`cap al${framing === 'upper' ? ' upper' : ''}`} role="dialog" aria-modal="true" aria-label={`Align ${name}`}>
      <header className="cap-head">
        <button type="button" className="back" onClick={() => onClose(0)}>Cancel</button>
        <h2>Align · {name}</h2>
      </header>
      <div className="cap-stage">
        <div ref={frame} className="cap-frame al-frame" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          <Img id={meta.id} kind="full" version={photos.version} label={`${framedName(meta, framing)}, ${meta.date}`} align={a} />
          {ref && <span className="al-ref"><Img id={ref.id} kind="full" version={photos.version} label={`${framedName(ref, framing)}, ${ref.date}, laid over`} align={alignOf(ref)} /></span>}
          <i className="al-grid" aria-hidden="true" />
          <span className="cap-tag al-scale" aria-label={`Size ${a.s.toFixed(2)} times`}>×{a.s.toFixed(2)}</span>
          {ref && <span className="cap-tag">Over {day(ref.date)}</span>}
        </div>
      </div>
      <div className="cap-pose">
        <p className="muted small">Pinch to size, drag to move. Line up the head and {framing === 'upper' ? 'waist' : 'feet'}.</p>
      </div>
      <div className="al-tools">
        <button type="button" disabled={busy != null || !ref} onClick={() => void auto()}>{busy === 'auto' ? 'Finding…' : 'Auto'}</button>
        <button type="button" disabled={busy != null} onClick={() => set(NO_ALIGN)}>Reset</button>
      </div>
      {msg && <p className="cap-msg warn small" role="status">{msg}</p>}
      <div className="cap-bar al-bar">
        <button type="button" disabled={busy != null} onClick={() => void save(true)}>Apply to set</button>
        <button type="button" className="primary cap-go" disabled={busy != null} onClick={() => void save(false)}>Save</button>
      </div>
    </section>,
    document.body,
  );
}

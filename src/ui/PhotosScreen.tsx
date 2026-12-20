import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useDb } from '../state/profileDb';
import { ALIGN_GRID, ALIGN_OFF, alignOf, ASPECT, comparePair, framedName, FRAMING_NAME, FRAMINGS, framingOf, framingsIn, photoDate, photoId, PHOTO_EVERY, POSES, refOf, shotDates, shotName, timeline, VARIANTS, weightNear, type Align, type Framing, type PhotoEvery, type PhotoMeta, type Shot } from '../domain/photos';
import { localDate } from '../domain/ids';
import { trend } from '../domain/body';
import { fmtDate, fmtDay, plural } from '../domain/format';
import type { PhotosStore } from '../state/usePhotos';
import type { BodyStore } from '../state/useBody';
import type { BackupStore } from '../state/useBackup';
import { Input } from './Field';
import { BackupNudge } from './BackupCard';
import { decode, encode } from './photoImage';
import { PhotoCapture } from './PhotoCapture';
import { Img, PhotoCompare } from './PhotoCompare';
import { PhotoAlign } from './PhotoAlign';
import { autoAlignBlobs } from './photoMedia';
import { activeProfileDb } from '../db/db';
import { photoEvery, photoFraming, setPhotoEvery } from '../state/photoDay';
import type { SetEntry } from '../domain/types';

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const alt = (m: Pick<PhotoMeta, 'date' | 'pose' | 'variant' | 'framing'>) => `${framedName(m, framingOf(m))}, ${m.date}`;

/** Front, Side, Back, and Relaxed or Flexed: which photo, as two rows of chips; `children` under them (FramingChips). */
function ShotChips({ label, shot, onPick, children }: { label: string; shot: Shot; onPick: (s: Shot) => void; children?: ReactNode }) {
  return <div className="shot-chips">
    <div className="chips" role="group" aria-label={label}>
      {POSES.map((p) => <button key={p} type="button" className="chip" aria-pressed={shot.pose === p} onClick={() => onPick({ ...shot, pose: p })}>{cap(p)}</button>)}
    </div>
    <div className="chips" role="group" aria-label={`${label}: relaxed or flexed`}>
      {VARIANTS.map((v) => <button key={v} type="button" className="chip" aria-pressed={shot.variant === v} onClick={() => onPick({ ...shot, variant: v })}>{cap(v)}</button>)}
    </div>
    {children}
  </div>;
}

/** Full body or Upper body: which framing's photos a section shows. Only offered where there are photos in both. */
function FramingChips({ label, value, onPick }: { label: string; value: Framing; onPick: (f: Framing) => void }) {
  return <div className="chips" role="group" aria-label={label}>
    {FRAMINGS.map((f) => <button key={f} type="button" className="chip" aria-pressed={value === f} onClick={() => onPick(f)}>{FRAMING_NAME[f]}</button>)}
  </div>;
}

/** The photo-day line's choices (domain/photos PHOTO_EVERY), as Photos says them. */
const EVERY_LABEL: Record<PhotoEvery, string> = { 7: 'Weekly', 14: '2 weeks', 28: '4 weeks', 0: 'Off' };

/**
 * More › Photos. `entries`: the log, for the PRs between a before and after. `shootFirst`: opened from Today's photo-day line, so
 * the backup nudge waits till the new photos are in (then it's about them) rather than stacking on top of the reminder.
 */
export function PhotosScreen({ photos, backup, body, entries, today, shootFirst = false, backLabel = '‹ Back', onBack }: { photos: PhotosStore; backup: BackupStore; body: BodyStore; entries: SetEntry[]; today: string; shootFirst?: boolean; backLabel?: string; onBack: () => void }) {
  const db = useDb();
  const [owner] = useState(activeProfileDb);
  const [every, setEveryNow] = useState(() => photoEvery(owner));
  const [held, setHeld] = useState(shootFirst);
  const [shot, setShot] = useState<Shot>({ pose: 'front', variant: 'relaxed' });
  const [capturing, setCapturing] = useState(false);
  const [capMsg, setCapMsg] = useState<string | null>(null);
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [open, setOpenNow] = useState<PhotoMeta | null>(null);
  // Back from a photo lands where he was in the list (owner 2026-12-19), not at the top: the list's scroll kept on the way in.
  const listY = useRef(0), backTo = useRef<number | null>(null);
  const setOpen = (m: PhotoMeta | null) => {
    if (m && !open) { listY.current = window.scrollY; window.scrollTo(0, 0); }
    if (!m && open) backTo.current = listY.current;
    setOpenNow(m);
  };
  useLayoutEffect(() => { if (!open && backTo.current != null) { window.scrollTo(0, backTo.current); backTo.current = null; } }, [open]);
  const [cmp, setCmp] = useState<Shot>({ pose: 'front', variant: 'relaxed' });
  const [pick, setPick] = useState<[string, string] | null>(null);
  // Compare and the timeline each show one framing: the one last recorded, till he picks; the other where it's all there is.
  const [cmpView, setCmpView] = useState(() => photoFraming(owner));
  const [tlView, setTlView] = useState(() => photoFraming(owner));
  const framings = framingsIn(photos.metas), both = framings.length > 1;
  const shown = (f: Framing): Framing => (framings.includes(f) ? f : framings[0] ?? 'full');
  const [cmpF, tlF] = [shown(cmpView), shown(tlView)];
  const [shareFile, setShareFile] = useState<File | null>(null);
  useEffect(() => {
    setShareFile(null);
    if (!open) return;
    let live = true;
    const name = `progress-${open.date}-${open.pose}${open.variant === 'flexed' ? '-flexed' : ''}${framingOf(open) === 'upper' ? '-upper' : ''}.jpg`;
    void db.getPhotoBlob(open.id, 'full').then((b) => { if (live && b) setShareFile(new File([b], name, { type: 'image/jpeg' })); });
    return () => { live = false; };
  }, [open, photos.version]);
  // Align (owner 2026-12-05): the sheet, from a photo's Align or from the line after a capture whose Auto found today's front
  // photo sized off from last time's (`start`: what Auto found, laid on ready for Apply to set).
  const [aligning, setAligning] = useState<{ id: string; list: string[]; start?: Align } | null>(null);
  // Adjust steps through every photo of a framing in the timeline's order (newest day first, poses in order), from `id`.
  const order = (f: Framing) => timeline(photos.metas.filter((m) => framingOf(m) === f)).flatMap((g) => g.photos.map((m) => m.id));
  const adjust = (m: PhotoMeta) => { setMsg(null); setCapMsg(null); setAligning({ id: m.id, list: order(framingOf(m)) }); };
  const [offBy, setOffBy] = useState<{ id: string; start: Align } | null>(null);
  async function checkAlign(framing: Framing) {
    const metas = await db.getPhotoMetas();
    const m = metas.find((x) => x.id === photoId(localDate(new Date()), 'front', 'relaxed', framing)), ref = m && refOf(metas, m);
    if (!m || !ref || m.align) return;
    const [a, b] = await Promise.all([db.getPhotoBlob(m.id, 'full'), db.getPhotoBlob(ref.id, 'full')]);
    if (!a || !b) return;
    const found = await autoAlignBlobs(a, b, alignOf(ref), ASPECT[framing], ALIGN_GRID[framing]);
    if (Math.abs(found.s - 1) > ALIGN_OFF) setOffBy({ id: m.id, start: found });
  }
  const off = offBy && photos.metas.find((m) => m.id === offBy.id && !m.align);
  const sheet = aligning && <PhotoAlign photos={photos} id={aligning.id} list={aligning.list} start={aligning.start} onClose={(n) => {
    setAligning(null);
    if (n) (open ? setMsg : setCapMsg)(`Aligned ${plural(n, 'photo')}.`);
  }} />;
  const points = trend(body.days);
  const weight = (d: string) => { const w = weightNear(d, points); return w == null ? null : `${w.toFixed(1)} lb`; };

  async function onFile(file: File, source: 'camera' | 'library') {
    const when = photoDate(source, date, localDate(new Date()));
    if (!when) { setMsg('That date is in the future — pick today or earlier.'); return; }
    const { pose, variant } = shot, id = photoId(when, pose, variant), name = shotName(shot).toLowerCase();
    if (photos.metas.some((m) => m.id === id) && !confirm(`Replace the ${name} photo for ${when}?`)) return;
    setBusy(true); setMsg(null);
    try {
      const img = await decode(file);
      const [full, thumb] = [await encode(img, 1600), await encode(img, 320)];
      const ok = await photos.add({ id, date: when, pose, variant, framing: 'full', width: full.width, height: full.height, addedAt: new Date().toISOString() }, full.blob, thumb.blob);
      if (ok) setMsg(`Saved ${name} photo for ${fmtDay(when, today)}.`);
    } catch (e) { setMsg(`Could not read that image: ${String(e)}`); }
    finally { setBusy(false); }
  }

  const dates = shotDates(photos.metas, cmp, cmpF);
  const pair = pick && dates.includes(pick[0]) && dates.includes(pick[1]) ? pick : comparePair(photos.metas, cmp.pose, cmp.variant, cmpF);

  if (open) {
    const cur = photos.metas.find((m) => m.id === open.id) ?? open; // its alignment as it is now
    return (
    <>
      <div className="photo-top">
        <button onClick={() => setOpen(null)}>‹ Photos</button>
        <button onClick={() => adjust(cur)}>Adjust</button>
      </div>
      <h1>{shotName(open)} · {fmtDate(open.date)}</h1>
      <p className="muted">{framingOf(open) === 'upper' && 'Upper body · '}{weight(open.date) ? `Trend weight ${weight(open.date)}` : 'No weigh-in within 3 days'}</p>
      {/* Aligned, it's shown in its frame as everywhere else; as taken, whole. */}
      <div className="photo-full">{cur.align
        ? <div className={`photo-frame${framingOf(cur) === 'upper' ? ' upper' : ''}`}><Img id={open.id} kind="full" version={photos.version} label={alt(open)} align={cur.align} /></div>
        : <Img id={open.id} kind="full" version={photos.version} label={alt(open)} />}</div>
      <div className="form-actions">
        <button disabled={!shareFile} onClick={() => {
          // Called straight from the tap: the share sheet needs the user's gesture, so the file was read in advance.
          if (!shareFile || !navigator.canShare?.({ files: [shareFile] })) { setMsg('Sharing isn’t available here — long-press the photo to save it.'); return; }
          navigator.share({ files: [shareFile] }).catch((e: Error) => { if (e.name !== 'AbortError') setMsg(`Couldn’t open the share sheet (${e.name}) — long-press the photo to save it.`); });
        }}>Save to Photos</button>
        <button className="danger" onClick={async () => { if (confirm(`Delete the ${shotName(open).toLowerCase()}${framingOf(open) === 'upper' ? ' upper body' : ''} photo for ${open.date}? This can’t be undone.`) && (await photos.remove(open.id))) setOpen(null); }}>Delete photo</button>
      </div>
      {msg && <p className="muted small" role="status">{msg}</p>}
      {sheet}
    </>
    );
  }

  return (
    <>
      <button className="back" onClick={onBack}>{backLabel}</button>
      <h1>Progress photos</h1>
      {!held && <BackupNudge backup={backup} />}
      {off && offBy && <div className="align-nudge" role="group" aria-label="Align today’s photos">
        <p className="small"><b>Today’s photos look {offBy.start.s > 1 ? 'further away' : 'closer'} than last time.</b> Line them up so standing {offBy.start.s > 1 ? 'further back' : 'nearer'} doesn’t pass for a change.</p>
        <div className="form-actions">
          <button type="button" className="primary" onClick={() => setAligning({ id: off.id, list: photos.metas.filter((m) => m.date === off.date && framingOf(m) === framingOf(off)).map((m) => m.id), start: offBy.start })}>Align them</button>
          <button type="button" onClick={() => setOffBy(null)}>Not now</button>
        </div>
      </div>}
      <section className="card">
        <p className="muted small">Kept only on this phone, never uploaded or synced; the backup file under More › Backup is their one copy. Same spot, light and time of day each time.</p>
        <button type="button" className="primary wide" onClick={() => { setCapMsg(null); setCapturing(true); }}>Record the 6 poses</button>
        {/* Adjust from the top (owner 2026-12-19): no scrolling down to a photo first; it starts on the timeline's newest. */}
        {photos.metas.length > 0 && <button type="button" className="wide" onClick={() => { const first = order(tlF)[0]; const m = photos.metas.find((x) => x.id === first); if (m) adjust(m); }}>Adjust photos</button>}
        <p className="muted small" role="status">{capMsg ?? 'Prop the phone up, step back into the outline and walk through front, side and back, relaxed then flexed. Then pick the best frame of each; the video isn’t kept.'}</p>
      <div className="chips photo-every" role="group" aria-label="Photo day reminder">
          <span className="chip-label small muted">Remind me on Today</span>
          {PHOTO_EVERY.map((n) => <button key={n} type="button" className="chip" aria-pressed={every === n} onClick={() => { setEveryNow(n); setPhotoEvery(owner, n); }}>{EVERY_LABEL[n]}</button>)}
        </div>
      </section>
      {capturing && <PhotoCapture photos={photos} onClose={(n) => {
        setCapturing(false);
        if (n) { setCapMsg(`Saved ${plural(n, 'photo')} for today.`); setHeld(false); void checkAlign(photoFraming(owner)).catch(() => { /* no line: Align is still on each photo */ }); }
      }} />}
      {sheet}

      <section className="card" aria-labelledby="one-h">
        <h2 id="one-h">One photo</h2>
        <ShotChips label="Pose" shot={shot} onPick={setShot} />
        <label className="photo-date">Date for library photos<Input type="date" aria-label="Photo date" value={date} max={today} onChange={(e) => setDate(e.target.value || today)} /></label>
        <div className="photo-add">
          <label className={`button${busy ? ' disabled' : ''}`}>Take photo
            <input type="file" accept="image/*" capture="environment" hidden disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void onFile(f, 'camera'); }} />
          </label>
          <label className={`button${busy ? ' disabled' : ''}`}>From library
            <input type="file" accept="image/*" hidden disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void onFile(f, 'library'); }} />
          </label>
        </div>
        {msg && <p className="muted small" role="status">{msg}</p>}
      </section>

      <section className="card" aria-labelledby="cmp-h">
        <h2 id="cmp-h">Compare</h2>
        <ShotChips label="Compare pose" shot={cmp} onPick={(s) => { setCmp(s); setPick(null); }}>
          {both && <FramingChips label="Compare framing" value={cmpF} onPick={(f) => { setCmpView(f); setPick(null); }} />}
        </ShotChips>
        {!pair ? <p className="muted">Two dates with a {shotName(cmp).toLowerCase()}{cmpF === 'upper' ? ' upper body' : ''} photo are needed to compare.</p> : (<>
          <div className="compare-pick">
            {[0, 1].map((k) => (
              <select key={k} aria-label={k === 0 ? 'Before' : 'After'} value={pair[k]} onChange={(e) => setPick(k === 0 ? [e.target.value, pair[1]] : [pair[0], e.target.value])}>
                {dates.map((d) => <option key={d} value={d}>{fmtDay(d, today)}</option>)}
              </select>
            ))}
          </div>
          <PhotoCompare photos={photos} shot={cmp} framing={cmpF} pair={pair} weight={weight} entries={entries} today={today} />
        </>)}
      </section>

      <section className="card" aria-labelledby="tl-h">
        <h2 id="tl-h">Timeline</h2>
        {photos.metas.length === 0 && <p className="muted">No photos yet.</p>}
        {both && <FramingChips label="Timeline framing" value={tlF} onPick={setTlView} />}
        {timeline(photos.metas.filter((m) => framingOf(m) === tlF)).map((g) => (
          <div className="tl-day" key={g.date}>
            <p><b>{fmtDate(g.date)}</b>{weight(g.date) && <span className="muted small"> · {weight(g.date)}</span>}</p>
            <div className={`tl-row${tlF === 'upper' ? ' upper' : ''}`}>
              {g.photos.map((m) => (
                <button key={m.id} className="tl-thumb" aria-label={alt(m)} onClick={() => { setMsg(null); setOpen(m); }}>
                  <span className="tl-pic"><Img id={m.id} kind="thumb" version={photos.version} label={alt(m)} align={m.align} /></span>
                  <span className="small">{shotName(m)}</span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </section>
    </>
  );
}

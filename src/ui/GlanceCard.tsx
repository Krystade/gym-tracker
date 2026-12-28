import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { feedUrl, readFeed, startFeed, stopFeed, webcalUrl } from '../cloud/calendar';
import { cloudError, loadCloud } from '../cloud/firebase';
import { badgeSupported } from '../push/badge';
import { calFor, currentEvents, glanceState, saveGlance, subscribeGlance, type GlanceLocal } from '../state/glance';

// A Home Screen web app can't have widgets (owner, 2026-12-07): two glanceable stand-ins, both off until turned on here, under
// Notifications. The icon badge counts what's due today (state/useGlance); the calendar feed puts the next two weeks' gym and
// photo days in his calendar (cloud/calendar, served by the Worker). Rows as the Notifications card's.

type Perm = NotificationPermission;
const permNow = (): Perm => ('Notification' in window ? Notification.permission : 'default');

export function GlanceCard({ signedIn, uid }: { /** The signed-in account is this person's. */ signedIn: boolean; uid: string | null }) {
  const local = useSyncExternalStore(subscribeGlance, () => JSON.stringify(glanceState()));
  const g = JSON.parse(local) as GlanceLocal;
  const token = signedIn ? calFor(uid) : null;
  const [perm, setPerm] = useState<Perm>(permNow);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  /** The calendar switch as tapped, while its write is under way. */
  const [want, setWant] = useState<boolean | null>(null);
  /** The badge switch, on while iOS asks about notifications. */
  const [wantBadge, setWantBadge] = useState<boolean | null>(null);
  const canBadge = badgeSupported();
  const acted = useRef(0);

  // The account's feed as it stands: on from another phone, or reset or turned off there. Not after a tap here.
  useEffect(() => {
    if (!signedIn || !uid) return;
    const at = acted.current;
    let live = true;
    void loadCloud().then((c) => readFeed(c, uid)).then((t) => {
      if (live && at === acted.current && t !== calFor(uid)) saveGlance({ cal: t ? { uid, token: t } : null, sent: undefined });
    }, () => {});
    return () => { live = false; };
  }, [signedIn, uid]);

  async function act(f: () => Promise<unknown>, done?: string) {
    acted.current++;
    setBusy(true); setMsg(null);
    try { await f(); if (done) setMsg({ ok: true, text: done }); } catch (e) { setMsg({ ok: false, text: cloudError(e) }); }
    finally { setBusy(false); }
  }

  /** On, from the tap: iOS shows a badge only with notifications allowed, and asks only from a tap, so that comes first. */
  async function badge(on: boolean) {
    setMsg(null);
    if (!on) { saveGlance({ badge: false }); return; }
    let p = permNow();
    if (p === 'default' && 'Notification' in window) {
      setWantBadge(true);
      try { p = await Notification.requestPermission(); } catch { p = permNow(); } finally { setWantBadge(null); }
    }
    setPerm(p);
    if (p === 'granted' || !('Notification' in window)) saveGlance({ badge: true });
  }

  /** A feed under a new token (on, or Reset), with the events as they stand now. */
  const start = (c: Awaited<ReturnType<typeof loadCloud>>, u: string) => {
    const events = currentEvents();
    return startFeed(c, u, events).then((t) => saveGlance({ cal: { uid: u, token: t }, sent: `${t}|${JSON.stringify(events)}` }));
  };
  const calendar = (on: boolean) => {
    if (!uid) return;
    // The switch shows the tap at once; it settles to the account's state when the write is done (back, if it failed).
    setWant(on);
    void act(async () => {
      const c = await loadCloud();
      if (on) await start(c, uid);
      else { await stopFeed(c, uid); saveGlance({ cal: null, sent: undefined }); }
    }, on ? undefined : 'Calendar feed is off. Its link no longer works.').finally(() => setWant(null));
  };
  const reset = () => { if (uid) void act(async () => start(await loadCloud(), uid), 'New link made; the old one stopped working. Add it to Calendar again.'); };
  const copy = () => {
    if (!token) return;
    void act(async () => {
      try { await navigator.clipboard.writeText(feedUrl(token)); } catch { throw Object.assign(new Error('Couldn’t copy here. Use Add to Calendar instead.'), { plain: true }); }
    }, 'Link copied.');
  };

  return (
    <section className="card notify" aria-labelledby="glance-h">
      <h2 id="glance-h">Badge and calendar</h2>
      <label className="check"><input type="checkbox" checked={(wantBadge ?? !!g.badge) && canBadge} disabled={!canBadge} onChange={(e) => void badge(e.target.checked)} />
        <span>Icon badge<br /><span className="muted small">A count on the app icon: 1 for a gym day with no lifts or cardio yet, 1 for progress photos due.</span></span></label>
      {!canBadge ? <p className="muted small">This browser can’t show a badge on the app icon.</p>
        : perm === 'denied' && <p className="muted small">The badge needs notifications allowed: iPhone Settings → Notifications → Gym Tracker.</p>}
      <label className="check"><input type="checkbox" checked={want ?? !!token} disabled={!signedIn || !uid || busy} onChange={(e) => calendar(e.target.checked)} />
        <span>Calendar feed<br /><span className="muted small">Gym days and progress photo days for the next two weeks, in your calendar. Titles and times only.</span></span></label>
      {!signedIn && <p className="muted small">The calendar feed needs an account.</p>}
      {token && (<>
        <a className="button primary wide" href={webcalUrl(token)}>Add to Calendar</a>
        <button className="wide" disabled={busy} onClick={copy}>Copy link</button>
        <button className="wide" disabled={busy} onClick={reset}>Reset link</button>
        <p className="muted small">iPhone refreshes subscribed calendars on its own schedule, so a change can take a while to show.</p>
      </>)}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'ok small' : 'warn small'}>{msg.text}</p>}
    </section>
  );
}

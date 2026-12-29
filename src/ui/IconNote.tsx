import { useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { clearIcon, iconCount, noteText, type Waiting } from '../push/badge';
import { tellSeen } from '../push/client';
import { isRoute } from '../push/routes';
import type { Route } from '../push/payload';
import { take } from '../push/store';
import { tapShowing } from '../push/usePush';
import { Icon } from './icons';

// What the app icon's number was for (owner, 2026-12-28): opening the app clears the number, and this says once what it
// counted, under the notch, for NOTE_FOR. A tap opens it; × or leaving the app puts it away, and it doesn't come back. Opened
// from the notification itself there's no note: its screen is up.

export const NOTE_FOR = 6_000;

let shown: { w: Waiting; id: number } | null = null;
let ids = 0;
const subs = new Set<() => void>();
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const set = (v: typeof shown) => { if (v === shown) return; shown = v; for (const f of subs) f(); };
export const hideIconNote = () => set(null);

let openedAt = Date.now();
/** The app is on screen: the icon goes to nothing, here and at the Worker, and what came before it opened is said once. */
export function iconSeen(): void {
  if (document.visibilityState !== 'visible') return;
  clearIcon();
  tellSeen();
  void take('waiting').then((w) => {
    // Come while the app was open: its notification has just said it.
    if (w && w.at < openedAt && iconCount(w) > 0 && !tapShowing()) set({ w, id: ++ids });
  }).catch(() => {});
}

export function IconNote({ onGo }: { onGo: (r: Route) => void }) {
  const s = useSyncExternalStore(subscribe, () => shown);
  useEffect(() => {
    const on = () => {
      if (document.visibilityState === 'visible') { openedAt = Date.now(); iconSeen(); }
      else { clearIcon(); hideIconNote(); }
    };
    on();
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return s ? createPortal(<Note key={s.id} w={s.w} onGo={onGo} />, document.body) : null;
}

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function Note({ w, onGo }: { w: Waiting; onGo: (r: Route) => void }) {
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => (reduced() ? hideIconNote() : setLeaving(true)), NOTE_FOR);
    return () => clearTimeout(t);
  }, []);
  const { title, body } = noteText(w);
  return (
    <div className={`test-banner icon-note${leaving ? ' leaving' : ''}`} role="status" aria-label="New since you were last here"
      onAnimationEnd={(e) => { if (leaving && e.target === e.currentTarget) hideIconNote(); }}>
      <button type="button" className="tb-body" onClick={() => { hideIconNote(); onGo(isRoute(w.route) ? w.route : 'today'); }}>
        <span className="icon-note-n" aria-hidden="true">{iconCount(w)}</span>
        <span className="tb-words">
          <b>{title}</b>
          {body && <span className="tb-detail">{body}</span>}
        </span>
      </button>
      <button type="button" className="tb-close" aria-label="Dismiss" onClick={hideIconNote}><Icon name="close" size={20} sw={2.25} /></button>
    </div>
  );
}

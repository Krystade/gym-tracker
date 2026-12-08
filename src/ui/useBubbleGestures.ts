import { useEffect, useRef, type RefObject } from 'react';
import { HOLD_MS, intent, SWIPE_AT, swipeOffset } from './bubbleLayout';

/** A bubble starts to grow this long into a hold, so a tap or the start of a scroll doesn't flicker it. */
const GROW_AFTER = 100;
/** How long a let-go bubble takes to spring back (styles.css .bubble[data-settling]). */
const SETTLE_MS = 220;

export interface BubbleGestures {
  /** Held HOLD_MS without moving: open its reactions and menu. */
  hold: (id: string, li: HTMLElement) => void;
  /** Swiped right past SWIPE_AT and let go: reply to it. */
  reply: (id: string) => void;
}

/**
 * A thread's two gestures on its bubbles (each an `li[data-id]` in `list`; a gym card has none): a hold and a swipe right.
 * - Hold: the bubble grows a little as it's held (data-pressing); at HOLD_MS `hold` fires. A finger that moves MOVE_SLOP first
 *   was something else. Let go after a hold, it's no tap (no click: a sticker's Favourite doesn't open under it).
 * - Swipe: once a move is clearly sideways and to the right (bubbleLayout intent), the bubble is the finger's: it follows it
 *   (--swipe, with resistance past SWIPE_AT) and nothing scrolls; past SWIPE_AT it's armed (data-armed); let go armed, `reply`
 *   fires, and it springs back (data-settling). Anything more down than across stays the list's scroll, or the sheet's swipe down.
 * Touches arrive as touch events, so the browser's scroll can be refused once a swipe is the bubble's; a mouse does the same
 * through its pointer events. Off while `enabled` is false.
 */
export function useBubbleGestures(list: RefObject<HTMLElement | null>, on: BubbleGestures, enabled: boolean) {
  const cb = useRef(on);
  cb.current = on;
  useEffect(() => {
    const el = list.current;
    if (!el || !enabled) return;
    type G = { li: HTMLElement; id: string; x: number; y: number; mode: 'pending' | 'held' | 'swipe'; armed: boolean; mouse: boolean; grow: number; hold: number };
    let g: G | null = null;
    const timers = new Set<number>();
    const later = (f: () => void, ms: number) => { const t = window.setTimeout(() => { timers.delete(t); f(); }, ms); timers.add(t); return t; };

    const begin = (x: number, y: number, target: EventTarget | null, mouse: boolean) => {
      end(false);
      const t = target instanceof Element ? target : null;
      const li = t?.closest<HTMLElement>('li[data-id]');
      // A button of the bubble's own (a sticker's Favourite chip) is just a button.
      if (!li || !el.contains(li) || t!.closest('.bubble-actions')) return false;
      const s: G = { li, id: li.dataset.id!, x, y, mode: 'pending', armed: false, mouse, grow: 0, hold: 0 };
      s.grow = later(() => { if (g === s) li.dataset.pressing = ''; }, GROW_AFTER);
      s.hold = later(() => {
        if (g !== s) return;
        s.mode = 'held';
        delete li.dataset.pressing;
        cb.current.hold(s.id, li);
      }, HOLD_MS);
      g = s;
      return true;
    };
    /** True while the finger is the bubble's (the caller keeps the browser from scrolling with it). */
    const move = (x: number, y: number) => {
      const s = g;
      if (!s) return false;
      if (s.mode === 'held') return true;
      const dx = x - s.x, dy = y - s.y;
      if (s.mode === 'pending') {
        const i = intent(dx, dy);
        if (i === 'still') return false;
        clearTimeout(s.grow); clearTimeout(s.hold);
        delete s.li.dataset.pressing;
        if (i === 'scroll') { g = null; return false; }
        s.mode = 'swipe';
        s.li.dataset.swiping = '';
      }
      const off = swipeOffset(dx);
      s.li.style.setProperty('--swipe', `${off.toFixed(1)}px`);
      s.li.style.setProperty('--swipe-p', Math.min(1, off / SWIPE_AT).toFixed(3));
      if ((off >= SWIPE_AT) !== s.armed) { s.armed = !s.armed; s.li.toggleAttribute('data-armed', s.armed); }
      return true;
    };
    /** The gesture over: what it was ('held', 'swiped', or null for a tap or nothing). `commit`: let go, not cancelled. */
    function end(commit: boolean): 'held' | 'swiped' | null {
      const s = g;
      g = null;
      if (!s) return null;
      clearTimeout(s.grow); clearTimeout(s.hold);
      const li = s.li;
      delete li.dataset.pressing;
      if (s.mode !== 'swipe') return s.mode === 'held' ? 'held' : null;
      delete li.dataset.swiping;
      li.removeAttribute('data-armed');
      li.dataset.settling = '';
      li.style.removeProperty('--swipe');
      li.style.removeProperty('--swipe-p');
      later(() => { delete li.dataset.settling; }, SETTLE_MS);
      if (commit && s.armed) cb.current.reply(s.id);
      return 'swiped';
    }

    const ts = (e: TouchEvent) => { if (e.touches.length === 1) begin(e.touches[0].clientX, e.touches[0].clientY, e.target, false); else end(false); };
    const tm = (e: TouchEvent) => {
      if (!g || g.mouse) return;
      if (e.touches.length !== 1) { end(false); return; }
      if (move(e.touches[0].clientX, e.touches[0].clientY) && e.cancelable) e.preventDefault();
    };
    // After a hold or a swipe, no click: what's under the finger now (the scrim, a sticker) isn't tapped.
    const te = (e: TouchEvent) => { if (g && !g.mouse && end(true) && e.cancelable) e.preventDefault(); };
    const tc = () => { if (g && !g.mouse) end(false); };
    const swallow = (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); };
    const pm = (e: PointerEvent) => { if (move(e.clientX, e.clientY)) e.preventDefault(); };
    const pu = () => {
      window.removeEventListener('pointermove', pm);
      window.removeEventListener('pointerup', pu);
      if (end(true)) { window.addEventListener('click', swallow, { capture: true, once: true }); later(() => window.removeEventListener('click', swallow, true), 0); }
    };
    const pd = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button !== 0 || !begin(e.clientX, e.clientY, e.target, true)) return;
      window.addEventListener('pointermove', pm);
      window.addEventListener('pointerup', pu);
    };
    // The list scrolling (a fling under a still finger, or the browser's own scroll) is no hold.
    const scrolled = () => { if (g?.mode === 'pending') end(false); };
    el.addEventListener('touchstart', ts, { passive: true });
    el.addEventListener('touchmove', tm, { passive: false });
    el.addEventListener('touchend', te);
    el.addEventListener('touchcancel', tc);
    el.addEventListener('pointerdown', pd);
    el.addEventListener('scroll', scrolled, { passive: true });
    return () => {
      end(false);
      for (const t of timers) clearTimeout(t);
      el.removeEventListener('touchstart', ts);
      el.removeEventListener('touchmove', tm);
      el.removeEventListener('touchend', te);
      el.removeEventListener('touchcancel', tc);
      el.removeEventListener('pointerdown', pd);
      el.removeEventListener('scroll', scrolled);
      window.removeEventListener('pointermove', pm);
      window.removeEventListener('pointerup', pu);
      window.removeEventListener('click', swallow, true);
    };
  }, [list, enabled]);
}

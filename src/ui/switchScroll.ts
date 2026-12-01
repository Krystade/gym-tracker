/**
 * A superset's switch brings the next lift's card up (owner, 2026-11-30): a smooth scroll (instant with Reduce Motion) that lands
 * the card's top just under the notch, at its scroll-margin-top (under the profile bar only when that shows). The page often
 * moves after the switch is decided (the last card folding, its "Left" row, a toast), so the aim is taken again as it does; and
 * the instant scrolls into view that would cut the glide short (a card that grew, the rest bar's form) keep still meanwhile.
 * It lets go on his first touch, or once the page has been still for a while.
 */
let held = false;
let live: (() => void) | null = null;
const QUIET_MS = 1500;

/** Said as the switch is decided, before the render that shows it: the scrolls that render would make wait. */
export const holdScrolls = () => { held = true; };
/** A switch is bringing a card up: other scrolls into view keep still. */
export const switchScrolling = () => held || live != null;
/** No card to bring up after all. */
export const releaseScrolls = () => { held = false; live?.(); };

/**
 * Brings `card` up. `watch`: what to watch for the page moving (the cards' list); `room`: asked for `px` more page below when the
 * page ends too soon for the card's top to reach the top. Its Add set stays above the timer's bar and the tab bar: a card too
 * tall for both gives up the least of its top. Returns the stop.
 */
export function glideTo(card: HTMLElement, o: { watch?: Element | null; room?: (px: number) => void } = {}): () => void {
  live?.();
  held = false;
  const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  let aimed = NaN, quiet = 0;
  const aim = () => {
    if (!card.isConnected) return stop();
    const margin = parseFloat(getComputedStyle(card).scrollMarginTop) || 0;
    const box = card.getBoundingClientRect();
    let top = scrollY + box.top - margin;
    const add = card.querySelector('.set-form button[type=submit]');
    if (add) {
      const bar = document.querySelector('.rest-timer')?.getBoundingClientRect().top ?? Infinity, tabs = document.querySelector('nav.tabs')?.getBoundingClientRect().top ?? Infinity;
      const over = margin + (add.getBoundingClientRect().bottom - box.top) - (Math.min(innerHeight, bar, tabs) - 8);
      if (over > 0) top += over;
    }
    top = Math.max(0, Math.round(top));
    const max = document.documentElement.scrollHeight - innerHeight;
    if (top > max) o.room?.(top - max);
    if (Math.abs(top - aimed) < 2) return;
    aimed = top;
    scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' });
    clearTimeout(quiet);
    quiet = window.setTimeout(stop, QUIET_MS);
  };
  const ro = new ResizeObserver(aim);
  if (o.watch) ro.observe(o.watch);
  ro.observe(card);
  const input = ['pointerdown', 'touchstart', 'wheel', 'keydown'] as const;
  function stop() {
    ro.disconnect();
    clearTimeout(quiet);
    for (const t of input) removeEventListener(t, stop, true);
    if (live === stop) live = null;
  }
  for (const t of input) addEventListener(t, stop, { capture: true, passive: true });
  live = stop;
  aim();
  return stop;
}

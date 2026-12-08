import type { Locator } from '@playwright/test';

/**
 * One finger's drag on `on`, as touch events (WebKit here has no Touch constructor, and Playwright's touchscreen only taps):
 * a touchstart at (x, y) in the page, `steps` touchmoves to (x + dx, y + dy), a touchend. Says which moves had their default
 * prevented, that is, what iOS would not have scrolled. Synthetic, so nothing really scrolls: only what the app does with them.
 */
export function drag(on: Locator, at: { x: number; y: number }, dx: number, dy: number, steps = 6): Promise<boolean[]> {
  return on.evaluate((el, { at, dx, dy, steps }) => {
    const ev = (type: string, x: number, y: number, down: boolean) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      const t = { identifier: 1, target: el, clientX: x, clientY: y, pageX: x + scrollX, pageY: y + scrollY, screenX: x, screenY: y };
      Object.defineProperties(e, { touches: { value: down ? [t] : [] }, targetTouches: { value: down ? [t] : [] }, changedTouches: { value: [t] } });
      return e;
    };
    el.dispatchEvent(ev('touchstart', at.x, at.y, true));
    const prevented: boolean[] = [];
    for (let i = 1; i <= steps; i++) {
      const m = ev('touchmove', at.x + (dx * i) / steps, at.y + (dy * i) / steps, true);
      el.dispatchEvent(m);
      prevented.push(m.defaultPrevented);
    }
    el.dispatchEvent(ev('touchend', at.x + dx, at.y + dy, false));
    return prevented;
  }, { at, dx, dy, steps });
}

/** The middle of a box, for `drag`. */
export const mid = async (l: Locator) => { const b = (await l.boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };

/**
 * One finger held still on `on` for `ms`, then lifted, as touch events (a long press: e2e/reactions.spec). The touches target
 * what's under the point, as a real finger's would. Says whether the touchend had its default prevented (no click after it).
 */
export function hold(on: Locator, at: { x: number; y: number }, ms = 600): Promise<boolean> {
  return on.evaluate(async (el, { at, ms }) => {
    const target = document.elementFromPoint(at.x, at.y) ?? el;
    const ev = (type: string, down: boolean) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      const t = { identifier: 1, target, clientX: at.x, clientY: at.y, pageX: at.x + scrollX, pageY: at.y + scrollY, screenX: at.x, screenY: at.y };
      Object.defineProperties(e, { touches: { value: down ? [t] : [] }, targetTouches: { value: down ? [t] : [] }, changedTouches: { value: [t] } });
      return e;
    };
    target.dispatchEvent(ev('touchstart', true));
    await new Promise((r) => setTimeout(r, ms));
    const end = ev('touchend', false);
    target.dispatchEvent(end);
    return end.defaultPrevented;
  }, { at, ms });
}

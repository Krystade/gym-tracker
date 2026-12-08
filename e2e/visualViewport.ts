import type { Page } from '@playwright/test';

// A stand-in visualViewport for WebKit on a desktop, which has no keyboard (e2e/viewport.spec, e2e/reactions.spec).

/**
 * window.visualViewport replaced before the app loads; window.__vv(patch, fire) moves it, firing resize or not. `inner: true`
 * shrinks innerHeight with it, as iOS 26 does while a keyboard is up (owner's 13 mini, 2026-12-07: inner 434, visualViewport
 * 434, documentElement.clientHeight 762); the layout viewport, and so clientHeight, keeps its height.
 */
export async function fakeViewport(page: Page) {
  await page.addInitScript(() => {
    const st: { offsetTop: number; height: number | null; scale: number; inner: boolean } = { offsetTop: 0, height: null, scale: 1, inner: false };
    const full = Object.getOwnPropertyDescriptor(window, 'innerHeight')?.get ?? Object.getOwnPropertyDescriptor(Window.prototype, 'innerHeight')?.get;
    const innerOf = () => (full ? full.call(window) as number : document.documentElement.clientHeight);
    Object.defineProperty(window, 'innerHeight', { get: () => (st.inner && st.height != null ? st.height : innerOf()), configurable: true });
    const vv = new EventTarget();
    const get = (f: () => number) => ({ get: f, configurable: true });
    Object.defineProperties(vv, {
      offsetTop: get(() => st.offsetTop), offsetLeft: get(() => 0), pageTop: get(() => scrollY + st.offsetTop), pageLeft: get(() => scrollX),
      height: get(() => st.height ?? innerOf()), width: get(() => innerWidth), scale: get(() => st.scale),
    });
    Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
    (window as unknown as { __vv: (p: Partial<typeof st>, fire?: boolean) => void }).__vv = (p, fire = true) => {
      Object.assign(st, p);
      if (fire) vv.dispatchEvent(new Event('resize'));
    };
  });
}
export const vv = (page: Page, patch: { offsetTop?: number; height?: number | null; inner?: boolean }, fire = true) =>
  page.evaluate(([p, f]) => (window as unknown as { __vv: (p: object, f: boolean) => void }).__vv(p, f), [patch, fire] as const);

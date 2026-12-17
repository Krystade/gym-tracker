import { afterEach, describe, expect, it, vi } from 'vitest';
import { pinChromeToVisualViewport } from './viewportPin';

// A fake iOS screen: the layout's height (clientHeight), innerHeight, and the visual viewport, with no field focused.
function screen(o: { client: number; inner: number; vvHeight: number; vvTop?: number; focused?: boolean }) {
  const props = new Map<string, string>();
  const root = { style: { setProperty: (k: string, v: string) => props.set(k, v) } } as unknown as HTMLElement;
  const noop = () => {};
  const vv = { height: o.vvHeight, offsetTop: o.vvTop ?? 0, pageTop: o.vvTop ?? 0, scale: 1, addEventListener: noop, removeEventListener: noop };
  const active = { matches: () => !!o.focused };
  vi.stubGlobal('window', { visualViewport: vv, addEventListener: noop, removeEventListener: noop, setInterval: () => 1, setTimeout: () => 1 });
  vi.stubGlobal('innerHeight', o.inner);
  vi.stubGlobal('scrollY', 0);
  vi.stubGlobal('document', {
    activeElement: o.focused ? active : null, visibilityState: 'visible', addEventListener: noop, removeEventListener: noop,
    documentElement: { clientHeight: o.client, scrollHeight: 3000 }, scrollingElement: { scrollHeight: 3000 },
  });
  const stop = pinChromeToVisualViewport(root);
  return { props, stop };
}

afterEach(() => vi.unstubAllGlobals());

describe('viewportPin', () => {
  it('a keyboard-shrunk layout left behind with no field focused: the tab bar goes down to the screen’s bottom (owner, 2026-12-16)', () => {
    // iOS 26 after the Rebuild box's keyboard went: innerHeight and the visual viewport stuck at 434 of the 13 mini's 762.
    const { props, stop } = screen({ client: 762, inner: 434, vvHeight: 434 });
    expect(props.get('--vv-bottom')).toBe('-328px');
    stop();
  });
  it('with a field focused and the keyboard up, the chrome stays put', () => {
    const { props, stop } = screen({ client: 762, inner: 434, vvHeight: 434, focused: true });
    expect(props.get('--vv-bottom')).toBe('0px');
    stop();
  });
  it('a screen taller than the layout moves nothing (3161d4d)', () => {
    const { props, stop } = screen({ client: 700, inner: 762, vvHeight: 762 });
    expect(props.get('--vv-bottom')).toBe('0px');
    stop();
  });
  it('a keyboard-short visual viewport with a full innerHeight and no field: the layout’s edges, as before', () => {
    const { props, stop } = screen({ client: 762, inner: 762, vvHeight: 434 });
    expect(props.get('--vv-bottom')).toBe('0px');
    stop();
  });
});

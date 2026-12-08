import { expect, test, type Page } from '@playwright/test';
import { goto } from './nav';

// iOS 26+ frosts the top of a Home Screen app unless WebKit finds a status-bar colour: it hit-tests the top centre of the
// layout viewport 4px down (ignoring pointer-events), walks up to the first fixed or sticky box, and takes that box's
// background-color if it's at least 0.9 × (width − 8px) wide, over 10px tall, opacity ≥ 0.1, has a background, and no
// backdrop-filter sits on the walk (LocalFrameView::fixedContainerEdges; github.com/rexdotsh/ios-pwa-top-blur).
// index.html's .ios-edge is that box on every screen. This reads the same rules from the DOM.

type Edge = { hit: string; found: string | null; position: string; top: number; width: number; height: number; vw: number;
  opacity: number; bg: string; pageBg: string; backdrop: string[] };

async function topEdge(page: Page): Promise<Edge> {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const label = (el: Element) => `${el.tagName.toLowerCase()}${typeof el.className === 'string' && el.className ? '.' + el.className.split(' ')[0] : ''}`;
    // WebKit's first pass ignores pointer-events, so the strip's pointer-events: none must not hide it from this one.
    const off = document.createElement('style');
    off.textContent = '*, *::before, *::after { pointer-events: auto !important; }';
    document.head.append(off);
    const hit = document.elementFromPoint(vw / 2, 4);
    off.remove();
    const backdrop: string[] = [];
    let found: Element | null = null;
    for (let el = hit; el; el = el.parentElement) {
      const cs = getComputedStyle(el) as CSSStyleDeclaration & { webkitBackdropFilter?: string };
      const bf = cs.backdropFilter || cs.webkitBackdropFilter || 'none';
      if (bf !== 'none') backdrop.push(label(el));
      if (cs.position === 'fixed' || cs.position === 'sticky') { found = el; break; }
    }
    let opacity = 1;
    for (let el = found; el; el = el.parentElement) opacity *= Number(getComputedStyle(el).opacity);
    const r = found?.getBoundingClientRect();
    const cs = found ? getComputedStyle(found) : null;
    return { hit: hit ? label(hit) : 'nothing', found: found ? label(found) : null, position: cs?.position ?? '', top: r?.top ?? NaN,
      width: r?.width ?? 0, height: r?.height ?? 0, vw, opacity, bg: cs?.backgroundColor ?? '', pageBg: getComputedStyle(document.body).backgroundColor, backdrop };
  });
}

function qualifies(e: Edge, where: string) {
  expect(e.found, `${where}: the first fixed/sticky box over the top centre (hit ${e.hit})`).toBe('div.ios-edge');
  expect(e.position, where).toBe('fixed');
  expect(e.top, where).toBe(0);
  expect(e.width, `${where}: wide enough`).toBeGreaterThanOrEqual(0.9 * (e.vw - 8));
  expect(e.height, `${where}: over 10px, so WebKit reads its CSS colour`).toBeGreaterThan(10);
  expect(e.opacity, where).toBeGreaterThanOrEqual(0.1);
  expect(e.backdrop, `${where}: no backdrop-filter on the walk`).toEqual([]);
  expect(e.bg, `${where}: the status bar takes the page's colour`).toBe(e.pageBg);
  expect(e.bg, where).toMatch(/^rgb\(/); // opaque, not rgba(…, 0)
}

test('every screen gives iOS a full-width fixed strip at the top centre in the page colour, and the strip paints nothing', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 762 });
  await page.goto('/');
  const tabs = page.getByRole('navigation', { name: 'Sections' });
  await expect(tabs).toBeVisible();
  qualifies(await topEdge(page), 'Today');

  // Scrolled: content now runs under the top, and the strip still wins the hit test.
  await page.evaluate(() => scrollTo(0, 300));
  qualifies(await topEdge(page), 'Today, scrolled');
  await page.evaluate(() => scrollTo(0, 0));
  // It declares a colour but draws none: over a bright block at the top, the top 12px look the same with it gone.
  await page.evaluate(() => { const d = document.createElement('div'); d.id = 'under-edge'; d.style.cssText = 'height:40px;background:#f0f'; document.body.prepend(d); });
  const clip = { x: 0, y: 0, width: 375, height: 12 };
  const hide = '.ios-edge { display: none !important; }';
  await expect.poll(async () => {
    const withStrip = await page.screenshot({ clip, animations: 'disabled' });
    const tag = await page.addStyleTag({ content: hide });
    const without = await page.screenshot({ clip, animations: 'disabled' });
    await tag.evaluate((s) => s.remove());
    return withStrip.equals(without);
  }, { message: 'the strip paints nothing over the page', timeout: 10_000 }).toBe(true);
  await page.evaluate(() => document.getElementById('under-edge')!.remove());

  // A sheet and its dimmer over Today.
  await page.getByRole('button', { name: /^Odds/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  qualifies(await topEdge(page), 'Today, Odds sheet open');
  await page.keyboard.press('Escape');
  await page.reload();

  for (const place of ['Log', 'Stats', 'Friends', 'More', 'Program'] as const) {
    await goto(page, place);
    await page.waitForTimeout(200);
    qualifies(await topEdge(page), place);
  }
});

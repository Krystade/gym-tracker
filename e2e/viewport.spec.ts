import { expect, test, type Page } from '@playwright/test';
import { addFriend, goto, sendRequest } from './nav';
import { tapAndSync } from './synced';

// The fixed chrome on an iPhone after a picker or keyboard: the owner's 13 mini showed the tab bar halfway up the screen
// with the page below it, and a time input's "6:00 PM" over the clock. iOS 26 leaves visualViewport offset from the
// layout viewport once the keyboard closes and says nothing (src/ui/viewportPin.ts). WebKit on a desktop has no
// keyboard, so each test drives a stand-in visualViewport the way the phone's behaves.
const TOP = 47, BOTTOM = 34;
test.use({ serviceWorkers: 'block' });

async function notched(page: Page) {
  const inset = (s: string) => s.replace(/env\(\s*safe-area-inset-(top|right|bottom|left)\s*(?:,[^)]*)?\)/g, (_, side: string) => `${side === 'top' ? TOP : side === 'bottom' ? BOTTOM : 0}px`);
  await page.route('**/*', async (route) => {
    const req = route.request();
    if (!req.url().startsWith('http://127.0.0.1')) return route.abort();
    if (!['document', 'stylesheet'].includes(req.resourceType())) return route.continue();
    const res = await route.fetch();
    return route.fulfill({ response: res, body: inset(await res.text()) });
  });
}

/**
 * window.visualViewport replaced before the app loads; window.__vv(patch, fire) moves it, firing resize or not. `inner: true`
 * shrinks innerHeight with it, as iOS 26 does while a keyboard is up (owner's 13 mini, 2026-12-07: inner 434, visualViewport
 * 434, documentElement.clientHeight 762); the layout viewport, and so clientHeight, keeps its height.
 */
async function fakeViewport(page: Page) {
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
const vv = (page: Page, patch: { offsetTop?: number; height?: number | null; inner?: boolean }, fire = true) =>
  page.evaluate(([p, f]) => (window as unknown as { __vv: (p: object, f: boolean) => void }).__vv(p, f), [patch, fire] as const);
const box = (page: Page, sel: string) => page.evaluate((s) => { const r = document.querySelector(s)!.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; }, sel);

/** Today with Bench Press's form open at Details → Did this earlier?, its When field showing, and page to scroll. */
async function whenField(page: Page) {
  await notched(page);
  await fakeViewport(page);
  await page.clock.install({ time: new Date('2026-10-02T18:00:00') });
  await page.goto('/');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--sat').trim())).toBe(`${TOP}px`);
  await page.getByRole('button', { name: 'Add exercise' }).click();
  await page.getByRole('searchbox', { name: 'Search exercises' }).fill('Bench Press');
  await page.getByRole('button', { name: 'Bench Press', exact: true }).click();
  const bench = page.locator('[data-card="bench press"]');
  await bench.getByRole('button', { name: 'Details' }).click();
  await bench.getByRole('button', { name: 'Did this earlier?' }).click();
  const when = page.getByRole('textbox', { name: 'When' });
  await expect(when).toBeVisible();
  // Room below the form, so it can scroll up to the top of the screen (a long Today does the same).
  await page.locator('main.screen:visible').evaluate((el) => { el.style.paddingBottom = '1500px'; });
  return when;
}

test('the tab bar sits on the bottom of the screen after a time picker, closed cleanly or left stuck', async ({ page }) => {
  const when = await whenField(page);
  const H = 812;
  expect((await box(page, 'nav.tabs')).bottom).toBe(H);

  // The picker up: the visual viewport shrinks, and the bar stays where it is, behind the picker, as in any app.
  await when.focus();
  await vv(page, { height: 520 });
  await page.waitForTimeout(150);
  expect((await box(page, 'nav.tabs')).bottom).toBe(H);
  // Closed cleanly: everything back to where it was.
  await vv(page, { height: null }, false);
  await when.blur();
  await vv(page, {});
  await expect.poll(() => box(page, 'nav.tabs').then((b) => b.bottom)).toBe(H);

  // Closed and stuck (the owner's screen): the screen shows the layout from 300px down, 24px short of its height,
  // and no event says so. The bar and the status backdrop follow the screen.
  await when.focus();
  await vv(page, { height: 520 });
  await vv(page, { offsetTop: 300, height: H - 24 }, false);
  await when.blur();
  await expect.poll(() => box(page, 'nav.tabs').then((b) => b.bottom)).toBe(300 + H - 24);
  await expect.poll(() => box(page, '.status-backdrop').then((b) => [b.top, b.bottom])).toEqual([300, 300 + TOP]);
  await page.screenshot({ path: 'test-results/viewport-stuck.png' });

  // And when the phone sorts itself out, the chrome goes home.
  await vv(page, { offsetTop: 0, height: null });
  await expect.poll(() => box(page, 'nav.tabs').then((b) => b.bottom)).toBe(H);
  expect((await box(page, '.status-backdrop')).top).toBe(0);
});

/** What is drawn at (x, y) in the top inset: the backdrop is pointer-events: none, so it's let take the hit to be found. */
const topmost = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const bd = document.querySelector<HTMLElement>('.status-backdrop')!;
  bd.style.pointerEvents = 'auto';
  const el = document.elementFromPoint(x, y);
  bd.style.pointerEvents = '';
  return el === bd ? 'backdrop' : `${el?.tagName.toLowerCase()} ${el?.getAttribute('aria-label') ?? ''}`.trim();
}, [x, y] as const);

test('a time field scrolled up under the status bar is covered by the backdrop, on a stuck screen too', async ({ page }) => {
  const when = await whenField(page);
  // Scroll the field until its top is 10px from the top of the screen, inside the 47px inset.
  const under = async (screenTop: number) => {
    const r = await when.evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top + scrollY, x: r.left + r.width / 2 }; });
    await page.evaluate((y) => scrollTo(0, y), r.top - screenTop - 10);
    const now = await when.evaluate((el) => el.getBoundingClientRect().top);
    expect(now, 'the page scrolls far enough to put the field under the inset').toBe(screenTop + 10);
    return r.x;
  };
  // The probe finds the field when nothing covers it: the check below can tell the two apart.
  const x0 = await under(200);
  expect(await topmost(page, x0, 220)).toBe('input When');

  const x = await under(0);
  expect(await topmost(page, x, 20)).toBe('backdrop');

  await when.focus();
  await vv(page, { height: 520 });
  await vv(page, { offsetTop: 300, height: 812 - 24 }, false);
  await when.blur();
  await expect.poll(() => box(page, '.status-backdrop').then((b) => b.top)).toBe(300);
  await under(300);
  expect(await topmost(page, x, 320)).toBe('backdrop');
  await page.screenshot({ path: 'test-results/viewport-backdrop.png' });
});

test('a sticky header stays at the top of the screen when the screen is stuck below the layout', async ({ page }) => {
  await notched(page);
  await fakeViewport(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Add exercise' }).click();
  const search = page.getByRole('searchbox', { name: 'Search exercises' });
  await expect(search).toBeFocused();
  // Scrolled down the list, the picker's head is stuck to the top of the layout.
  await page.evaluate(() => scrollTo(0, 600));
  expect(await page.evaluate(() => scrollY), 'the list scrolls far enough for the head to stick').toBe(600);
  expect((await box(page, '.picker-head')).top).toBe(0);

  // The keyboard goes and leaves the screen 300px down the layout: the head follows the screen, as the backdrop does.
  await vv(page, { height: 520 });
  await vv(page, { offsetTop: 300, height: 812 - 24 }, false);
  await search.blur();
  await expect.poll(() => box(page, '.status-backdrop').then((b) => b.top)).toBe(300);
  expect((await box(page, '.picker-head')).top).toBe(300);
  await page.screenshot({ path: 'test-results/viewport-sticky.png' });

  await vv(page, { offsetTop: 0, height: null });
  await expect.poll(() => box(page, '.picker-head').then((b) => b.top)).toBe(0);
});

test('a select still focused after its picker closes lets the chrome follow a stuck screen', async ({ page }) => {
  await notched(page);
  await fakeViewport(page);
  await page.goto('/');
  // The priority selects live under More → Priorities and goal (owner, 2026-10-20).
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('list', { name: 'Training setup' }).getByRole('button', { name: /^Priorities and goal/ }).click();
  const biceps = page.getByRole('combobox', { name: 'Biceps' });
  const H = 812;
  // The picker up: the screen shrinks and the bar stays put.
  await biceps.focus();
  await vv(page, { height: 420 });
  await page.waitForTimeout(150);
  expect((await box(page, 'nav.tabs')).bottom).toBe(H);
  // A pick closes it and leaves the screen stuck 200px down and a little short, with the select still focused and no event.
  await vv(page, { offsetTop: 200, height: H - 24 }, false);
  await biceps.selectOption('1');
  await expect(biceps).toBeFocused();
  await expect.poll(() => box(page, 'nav.tabs').then((b) => b.bottom)).toBe(200 + H - 24);
  // Focused again, it can hold a picker up once more.
  await vv(page, { offsetTop: 0, height: null });
  await expect.poll(() => box(page, 'nav.tabs').then((b) => b.bottom)).toBe(H);
  await biceps.blur();
  await biceps.focus();
  await vv(page, { height: 420 });
  await page.waitForTimeout(150);
  expect((await box(page, 'nav.tabs')).bottom).toBe(H);
});

// The owner's 13 mini on More, pulled down past the top: an empty band over "More", the tab bar about 400px up the screen
// with the page below it, and the status backdrop gone off the top. A rubber-band bounce puts the visual viewport off the
// page (above its top, or past its end at full height); that is no stuck screen, and the chrome stays on the screen edges.
test('a rubber-band bounce past the top or the end of a page leaves the tab bar and status backdrop on the screen edges', async ({ page }) => {
  await notched(page);
  await fakeViewport(page);
  await page.goto('/');
  await goto(page, 'More');
  const H = 812;
  const edges = async () => [(await box(page, '.status-backdrop')).top, (await box(page, 'nav.tabs')).bottom];
  expect(await edges()).toEqual([0, H]);
  expect(await page.evaluate(() => document.activeElement === document.body), 'no field focused, no keyboard').toBe(true);

  // Pulled down past the top, and let go: the visual viewport above the page, the event firing at every step.
  await finger(page, 'touchstart');
  for (const d of [120, 400, 250, 60]) {
    await vv(page, { offsetTop: -d });
    expect(await edges(), `${d}px past the top`).toEqual([0, H]);
  }
  await page.screenshot({ path: 'test-results/viewport-overscroll-top.png' });
  await page.waitForTimeout(700); // the twice-a-second check has had a look too
  expect(await edges()).toEqual([0, H]);
  await vv(page, { offsetTop: 0 });
  await finger(page, 'touchend');

  // Pushed up past the end: at the bottom of the page, the full-height visual viewport runs past its end.
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await finger(page, 'touchstart');
  for (const d of [80, 300, 120]) {
    await vv(page, { offsetTop: d });
    expect(await edges(), `${d}px past the end`).toEqual([0, H]);
  }
  await page.screenshot({ path: 'test-results/viewport-overscroll-end.png' });
  await page.waitForTimeout(700);
  expect(await edges()).toEqual([0, H]);
  await vv(page, { offsetTop: 0 });
  await finger(page, 'touchend');

  // The stuck screen on the same page still takes the chrome with it: only the bounce is left alone.
  await vv(page, { offsetTop: 300, height: H - 24 });
  expect(await edges()).toEqual([300, 300 + H - 24]);
  await vv(page, { offsetTop: 0, height: null });
  expect(await edges()).toEqual([0, H]);
});

/** A finger on the screen or lifted, as WebKit tells the page (a bounce needs one). */
const finger = (page: Page, type: 'touchstart' | 'touchend') => page.evaluate((t) => document.dispatchEvent(new Event(t, { bubbles: true })), type);
/** The app goes to the background or comes back to the front, as iOS tells it. */
const visibility = (page: Page, state: 'hidden' | 'visible') => page.evaluate((st) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => st });
  document.dispatchEvent(new Event('visibilitychange'));
}, state);

// Owner's 13 mini, 2026-10-20: a "Rest done" notification tapped on the Home Screen opened the app with the tab bar mid-screen
// and the page below it. In the background the page got shorter, and iOS handed back the visual viewport where it was: past the
// page's end at the full height, as a bounce leaves it, but with no finger on the screen. That is a stuck screen.
test('back from the background with the screen left past the end of a shorter page, the bars follow the screen', async ({ page }) => {
  await notched(page);
  await fakeViewport(page);
  await page.goto('/');
  await goto(page, 'More');
  const H = 812;
  const edges = async () => [(await box(page, '.status-backdrop')).top, (await box(page, 'nav.tabs')).bottom];
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  expect(await edges()).toEqual([0, H]);
  await visibility(page, 'hidden');
  await vv(page, { offsetTop: 300 }, false); // full height, past the page's end: what a bounce looks like
  expect(await page.evaluate(() => visualViewport!.pageTop + visualViewport!.height > document.documentElement.scrollHeight), 'past the end').toBe(true);
  await visibility(page, 'visible');
  await expect.poll(edges).toEqual([300, 300 + H]);
  await page.screenshot({ path: 'test-results/viewport-resume.png' });
  // A tap that opened the app on a route re-pins too, with no visibility event (the window was already up).
  await vv(page, { offsetTop: 0 }, false);
  await page.evaluate(() => { location.hash = '#open=rest'; });
  await expect.poll(edges).toEqual([0, H]);
});

// Friends, against the emulators (synthetic users only). The owner's phone showed the bar mid-screen again here after typing in
// Add a friend: each test below has the screen stick where the focus and blur checks alone never look again.
const tabBottom = (page: Page) => box(page, 'nav.tabs').then((b) => b.bottom);

/** Signed up on a fresh account, on Friends at the username form. */
async function onFriends(page: Page) {
  await fakeViewport(page);
  await page.goto('/');
  const name = `u${Math.random().toString(36).slice(2, 10)}`;
  await goto(page, 'Friends');
  await page.getByRole('button', { name: 'Sign in or create an account' }).click();
  const account = page.getByRole('region', { name: 'Account' });
  await account.getByRole('textbox', { name: 'Email' }).fill(`${name}@test.local`);
  await account.getByLabel('Password').fill('synthetic-pass-1');
  await tapAndSync(page, account, account.getByRole('button', { name: 'Create account' }));
  await goto(page, 'Friends');
  const friends = page.getByRole('region', { name: 'Friends', exact: true });
  return { name, friends, username: friends.getByRole('textbox', { name: 'Username' }) };
}
async function claimed(page: Page) {
  const f = await onFriends(page);
  await f.username.fill(f.name);
  await f.friends.getByRole('button', { name: 'Save username' }).click();
  await expect(f.friends).toContainText(`You’re @${f.name}`);
  return f;
}

test('Friends: a field taken off the page while it has the keyboard lets the bar follow a screen stuck afterwards', async ({ page }) => {
  const { name, friends, username } = await onFriends(page);
  const H = 812;
  // Typing a username, keyboard up; Go saves it and the form gives way to the card, the field still focused. WebKit says
  // nothing when a focused field leaves the page (no blur, no focusout), and the screen settles stuck with no event either.
  await username.focus();
  await vv(page, { height: 450 });
  await username.pressSequentially(name, { delay: 100 });
  await page.waitForTimeout(6000); // a while over the keyboard: every check that followed focusing is long done
  await username.press('Enter');
  await expect(friends).toContainText(`You’re @${name}`);
  expect(await page.evaluate(() => document.activeElement === document.body), 'the field went with focus on it').toBe(true);
  await vv(page, { offsetTop: 300, height: H - 24 }, false);
  await expect.poll(() => tabBottom(page)).toBe(300 + H - 24);
  await page.screenshot({ path: 'test-results/viewport-friends-removed.png' });
  // Sorted out, again with no event: the bar goes home.
  await vv(page, { offsetTop: 0, height: null }, false);
  await expect.poll(() => tabBottom(page)).toBe(H);
});

test('Friends: a screen that sticks a second after the keyboard went, with no event, still takes the bar with it', async ({ page }) => {
  await claimed(page);
  const H = 812;
  const add = await addFriend(page);
  const theirs = add.getByRole('textbox', { name: 'Their username' });
  await theirs.focus();
  await vv(page, { height: 450 });
  await theirs.fill('nobody_here_123');
  await theirs.press('Enter');
  await expect(add.getByRole('alert')).toContainText('nobody_here_123');
  // The keyboard goes cleanly; the answer and the page moving under it come later, and the screen sticks then, silently.
  await theirs.blur();
  await vv(page, { height: null });
  await page.waitForTimeout(2000);
  expect(await tabBottom(page)).toBe(H);
  await vv(page, { offsetTop: 300, height: H - 24 }, false);
  await expect.poll(() => tabBottom(page)).toBe(300 + H - 24);
  await vv(page, { offsetTop: 0, height: null }, false);
  await expect.poll(() => tabBottom(page)).toBe(H);
});

test('Friends: the invite link raises no keyboard, so focused on a short stuck screen the bar still follows it', async ({ page }) => {
  await claimed(page);
  const H = 812;
  await (await addFriend(page)).getByRole('button', { name: 'Make an invite link' }).click();
  const link = (await addFriend(page)).getByRole('textbox', { name: 'Your invite link' });
  await expect(link).toHaveAttribute('readonly', '');
  await link.click();
  await expect(link).toBeFocused();
  // Stuck, a little short: the bar follows the screen.
  await vv(page, { offsetTop: 200, height: H - 24 }, false);
  await expect.poll(() => tabBottom(page)).toBe(200 + H - 24);
  // Short of four fifths of the screen, as a keyboard leaves it; but a read-only field can't have one up, so the sheet the
  // link is in stays on the bottom edge rather than ride a keyboard that isn't there, and so does the bar.
  const sheet = await addFriend(page);
  await vv(page, { offsetTop: 0, height: 600 }, false);
  await page.waitForTimeout(700);
  expect(await sheet.evaluate((el) => el.getBoundingClientRect().bottom)).toBe(H);
  expect(await tabBottom(page)).toBe(H);
  // A field that types still holds the bar behind its keyboard, as everywhere else.
  await vv(page, { offsetTop: 0, height: null });
  const theirs = (await addFriend(page)).getByRole('textbox', { name: 'Their username' });
  await theirs.focus();
  await vv(page, { height: 450 });
  await page.waitForTimeout(700);
  expect(await tabBottom(page)).toBe(H);
});

// Owner's 13 mini, 2026-10-22, Friends › Board: ticked the gate's two boxes, left the app, came back to the tab bar across the
// middle of the screen (its foot 318px up: a keyboard's height) with the page drawn whole below it. iOS handed back the visual
// viewport a keyboard leaves, with no field focused and so no keyboard up; the pin took that for a stuck screen and moved the
// bar onto it. A keyboard-short screen counts only while a field that raises one has focus.
test('Friends › Board: back from the background to a keyboard-short screen with no field focused, the bars stay on the screen edges', async ({ page }) => {
  await claimed(page);
  const H = 812;
  await page.getByRole('tab', { name: 'Board' }).click();
  const gate = page.getByRole('region', { name: 'Join the board' });
  await gate.getByLabel('I’m 16 or older').check();
  await gate.getByLabel(/I’ll keep to the board’s rules/).check();
  await gate.getByRole('button', { name: 'Join the board' }).click();
  await expect(gate).toContainText('Posting opens once'); // the gate's next step, whichever it is
  expect(await tabBottom(page)).toBe(H);
  await visibility(page, 'hidden');
  await vv(page, { offsetTop: 0, height: H - 318 }, false);
  await visibility(page, 'visible');
  await page.waitForTimeout(1200); // the resume's checks at once, 100, 400 and 800 ms, and the poll's
  expect(await tabBottom(page)).toBe(H);
  expect((await box(page, '.status-backdrop')).top).toBe(0);
  await page.screenshot({ path: 'test-results/viewport-board-resume.png' });
  // The same with a button focused: no keyboard there either.
  await gate.getByRole('button', { name: 'Not now' }).focus();
  await vv(page, { height: H - 300 });
  await page.waitForTimeout(700);
  expect(await tabBottom(page)).toBe(H);
  // And a stuck screen of the real kind still takes the bar with it.
  await vv(page, { offsetTop: 300, height: H - 24 });
  await expect.poll(() => tabBottom(page)).toBe(300 + H - 24);
});

// Owner's 13 mini, 2026-10-22: a thread open, typing, and the message box nowhere: behind the keyboard, with the last bubble cut
// off just above the keyboard's bar. The sheet stayed on the layout's bottom edge, as the tab bar does, under the keyboard.
test('a sheet with a field rides above the keyboard: the thread’s message box and Add a friend’s username', async ({ browser }) => {
  test.setTimeout(120_000);
  const ctx = async () => { const p = await (await browser.newContext()).newPage(); await fakeViewport(p); return p; };
  const [pa, pb] = await Promise.all([ctx(), ctx()]);
  const [a, b] = await Promise.all([claimed(pa), claimed(pb)]);
  const H = 812, KB = 336;
  // Add a friend: the username field focused, the keyboard up; the sheet's field stays above it.
  const add = await addFriend(pb);
  const theirs = add.getByRole('textbox', { name: 'Their username' });
  await theirs.focus();
  await vv(pb, { height: H - KB });
  await expect.poll(() => add.evaluate((el) => el.getBoundingClientRect().bottom)).toBe(H - KB);
  expect(await theirs.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(H - KB);
  expect(await tabBottom(pb), 'the tab bar stays behind the keyboard').toBe(H);
  await theirs.blur();
  await vv(pb, { height: null });
  await expect.poll(() => add.evaluate((el) => el.getBoundingClientRect().bottom)).toBe(H);
  await sendRequest(pb, a.name);
  await pa.reload();
  await goto(pa, 'Friends');
  await pa.getByRole('region', { name: 'Friends', exact: true }).getByRole('region', { name: 'Requests' }).getByRole('button', { name: 'Accept' }).click();
  await expect(pa.getByRole('region', { name: 'Friends', exact: true }).getByRole('status')).toHaveText(`You and @${b.name} are now friends.`);
  // A's thread with B, typing.
  await pa.getByRole('region', { name: 'Crew' }).getByTestId(`crew-${b.name}`).getByRole('button', { name: `Message @${b.name}` }).click();
  const sheet = pa.getByRole('dialog', { name: `Messages with @${b.name}` });
  const field = sheet.getByRole('textbox', { name: `Message @${b.name}` });
  const bottomOf = (l: typeof field) => l.evaluate((el) => el.getBoundingClientRect().bottom);
  const topOf = (l: typeof field) => l.evaluate((el) => el.getBoundingClientRect().top);
  await expect.poll(() => bottomOf(sheet)).toBe(H);
  await field.focus();
  await vv(pa, { height: H - KB });
  // The message box right above the keyboard, the sheet's top still on the screen.
  await expect.poll(() => bottomOf(sheet)).toBe(H - KB);
  expect(await bottomOf(field)).toBeLessThanOrEqual(H - KB);
  expect(await topOf(sheet)).toBeGreaterThanOrEqual(0);
  await expect(sheet.getByRole('list', { name: 'Messages' })).toBeVisible();
  await pa.screenshot({ path: 'test-results/viewport-thread-keyboard.png' });
  // iOS can pan the screen down the layout as well: the sheet follows what's visible.
  await vv(pa, { offsetTop: 120, height: H - KB });
  await expect.poll(() => bottomOf(sheet)).toBe(120 + H - KB);
  expect(await topOf(sheet)).toBeGreaterThanOrEqual(120);
  // The keyboard changing height under the box (owner, 2026-11-16: the emoji keyboard, its sticker strip, a sticker app's search
  // in it) never takes the box away, focuses it or blurs it: the same node, still focused, untouched. And when the box loses
  // focus with the keyboard still up (an extension in the keyboard taking the typing), nothing gives it back.
  await field.evaluate((el) => {
    const w = window as unknown as { __calls: string[]; __box: Element; __blur: () => void };
    const own = { focus: HTMLElement.prototype.focus, blur: HTMLElement.prototype.blur };
    w.__calls = []; w.__box = el; w.__blur = () => own.blur.call(el);
    HTMLElement.prototype.focus = function (this: HTMLElement, o?: FocusOptions) { if (this === el) w.__calls.push('focus'); return own.focus.call(this, o); };
    HTMLElement.prototype.blur = function (this: HTMLElement) { if (this === el) w.__calls.push('blur'); return own.blur.call(this); };
  });
  const untouched = () => pa.evaluate(() => {
    const w = window as unknown as { __calls: string[]; __box: Element };
    return { same: document.querySelector('.compose [contenteditable]') === w.__box, focused: document.activeElement === w.__box, calls: w.__calls };
  });
  for (const kb of [KB + 52, KB - 40, KB + 120, KB]) { await vv(pa, { height: H - kb }); await pa.evaluate(() => dispatchEvent(new Event('resize'))); }
  await pa.waitForTimeout(900); // past the pin's checks at 100, 400 and 800 ms
  expect(await untouched()).toEqual({ same: true, focused: true, calls: [] });
  await pa.evaluate(() => { (window as unknown as { __blur: () => void }).__blur(); dispatchEvent(new Event('blur')); dispatchEvent(new Event('focus')); });
  await vv(pa, { height: H - KB - 52 });
  await pa.waitForTimeout(900);
  expect(await untouched()).toEqual({ same: true, focused: false, calls: [] });
  await field.focus();
  // The keyboard goes: the sheet back on the bottom edge.
  await field.blur();
  await vv(pa, { offsetTop: 0, height: null });
  await expect.poll(() => bottomOf(sheet)).toBe(H);
  await Promise.all([pa.context().close(), pb.context().close()]);
});

// Owner's 13 mini mid-rest and a friend's bigger phone while scrolling, 2026-12-07: the tab bar half off the bottom of the
// screen, or gone and back. The pin had measured the gap against the layout's height (clientHeight), and where the screen
// (innerHeight and the visual viewport together) is taller than the layout it moved the bar down by the difference. The bar
// stays on the bottom edge however tall the screen grows or shrinks under a scroll, with no field focused.
test('a screen taller than the layout, growing and shrinking while scrolling, never moves the tab bar off the bottom', async ({ page }) => {
  await notched(page);
  await fakeViewport(page);
  await page.clock.install({ time: new Date('2026-10-02T18:00:00') });
  await page.goto('/');
  const H = 812;
  await expect(page.locator('nav.tabs')).toBeVisible();
  await expect.poll(() => tabBottom(page)).toBe(H);
  for (const tall of [H + 50, H + 20, H + 90, H]) {
    await vv(page, { height: tall, inner: true });
    await page.evaluate(() => dispatchEvent(new Event('scroll')));
    await page.waitForTimeout(150);
    expect(await tabBottom(page), `screen ${tall} tall over a ${H} layout`).toBe(H);
  }
});

// Owner's 13 mini, 2026-12-07, on iOS 26: the same thread, typing, and again only the bubbles above the keyboard, the message
// box under it. iOS 26 shrinks innerHeight with the visual viewport while the keyboard is up, so the pin, measuring the keyboard
// against innerHeight, found none. The sheet is fixed in the layout viewport, which keeps its height: measured against that.
// Both ways the phone shows it: the screen left at the top of the layout (the page locked under the sheet), and panned down it
// by the keyboard's height (the board's log of the same phone: offsetTop 328).
test('iOS 26, innerHeight short with the keyboard: the thread’s message box still rides above it', async ({ browser }) => {
  test.setTimeout(120_000);
  const ctx = async () => { const p = await (await browser.newContext()).newPage(); await fakeViewport(p); return p; };
  const [pa, pb] = await Promise.all([ctx(), ctx()]);
  const [a, b] = await Promise.all([claimed(pa), claimed(pb)]);
  const H = 812, KB = 328;
  await sendRequest(pb, a.name);
  await pa.reload();
  await goto(pa, 'Friends');
  await pa.getByRole('region', { name: 'Friends', exact: true }).getByRole('region', { name: 'Requests' }).getByRole('button', { name: 'Accept' }).click();
  await expect(pa.getByRole('region', { name: 'Friends', exact: true }).getByRole('status')).toHaveText(`You and @${b.name} are now friends.`);
  await pa.getByRole('region', { name: 'Crew' }).getByTestId(`crew-${b.name}`).getByRole('button', { name: `Message @${b.name}` }).click();
  const sheet = pa.getByRole('dialog', { name: `Messages with @${b.name}` });
  const field = sheet.getByRole('textbox', { name: `Message @${b.name}` });
  const rect = (l: typeof field) => l.evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; });
  await expect.poll(() => rect(sheet).then((r) => r.bottom)).toBe(H);
  await field.focus();
  for (const offsetTop of [0, KB]) {
    await vv(pa, { offsetTop, height: H - KB, inner: true });
    expect(await pa.evaluate(() => [innerHeight, document.documentElement.clientHeight]), 'iOS 26: innerHeight short, the layout not').toEqual([H - KB, H]);
    // The whole box on the visible part of the screen, under the sheet's top, which is on it too.
    await expect.poll(() => rect(field).then((r) => r.bottom), `the box above the keyboard, screen at ${offsetTop}`).toBeLessThanOrEqual(offsetTop + H - KB);
    const [s, f] = await Promise.all([rect(sheet), rect(field)]);
    expect(f.top, 'the box on the screen').toBeGreaterThanOrEqual(offsetTop);
    expect(s.top, 'the sheet’s top on the screen').toBeGreaterThanOrEqual(offsetTop);
    expect(s.bottom, 'the sheet’s foot on the keyboard').toBe(offsetTop + H - KB);
  }
  await pa.screenshot({ path: 'test-results/viewport-thread-keyboard-ios26.png' });
  // The keyboard goes: everything back on the bottom edge.
  await field.blur();
  await vv(pa, { offsetTop: 0, height: null, inner: false });
  await expect.poll(() => rect(sheet).then((r) => r.bottom)).toBe(H);
  await Promise.all([pa.context().close(), pb.context().close()]);
});

// Owner's 13 mini, 2026-10-27, mid-workout on Today with no keyboard: the rest bar and the tab bar under it drawn as one block
// across the middle of the screen (the tab bar's foot 345px up) and the clock over the page, the status backdrop gone off the
// top. The visual viewport left above the page (a pull past the top) and handed back that way after the fling, or on coming
// back to the app, with no finger down. A screen above the page is never a stuck one: the chrome stays on the screen edges.
test('Today mid-rest: a visual viewport left above the page after a fling or on coming back leaves the bars on the screen edges', async ({ page }) => {
  await notched(page);
  await fakeViewport(page);
  await page.clock.install({ time: new Date('2026-10-27T10:10:00') });
  await page.goto('/');
  await page.getByRole('button', { name: 'Add exercise' }).click();
  await page.getByRole('searchbox', { name: 'Search exercises' }).fill('Cable Pushdown');
  await page.getByRole('button', { name: /^Cable Pushdown/ }).first().click();
  const c = page.locator('[data-card="cable pushdown"]');
  await c.getByRole('textbox', { name: 'Weight' }).fill('120');
  await c.getByRole('textbox', { name: 'Reps' }).fill('10');
  await c.getByRole('button', { name: /^Add set/ }).click();
  await expect(page.getByRole('timer', { name: 'Rest' })).toBeVisible();
  const H = 812;
  const edges = async () => [(await box(page, '.status-backdrop')).top, (await box(page, 'nav.tabs')).bottom];
  const restOnBar = async () => (await box(page, '.rest-timer')).bottom <= (await box(page, 'nav.tabs')).top + 1;
  expect(await edges()).toEqual([0, H]);

  // A pull past the top, let go; the fling's last scroll leaves the viewport there and nothing fires again.
  await finger(page, 'touchstart');
  for (const d of [120, 345]) await vv(page, { offsetTop: -d });
  await finger(page, 'touchend');
  await vv(page, { offsetTop: -345 });
  await page.waitForTimeout(1500); // past the fling's 700 ms, and the poll has looked again
  expect(await edges()).toEqual([0, H]);
  expect(await restOnBar()).toBe(true);
  await vv(page, { offsetTop: 0 });

  // Away during the rest, and back to a viewport above the page, no finger down.
  await visibility(page, 'hidden');
  await vv(page, { offsetTop: -345 }, false);
  await visibility(page, 'visible');
  await page.waitForTimeout(1200);
  expect(await edges()).toEqual([0, H]);
  expect(await restOnBar()).toBe(true);
  await page.screenshot({ path: 'test-results/viewport-rest-resume.png' });
  // A stuck screen of the real kind still takes them with it.
  await vv(page, { offsetTop: 300, height: H - 24 });
  await expect.poll(edges).toEqual([300, 300 + H - 24]);
});

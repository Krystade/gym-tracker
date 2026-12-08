import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { drag, hold, mid } from './finger';
import { check, clean, notched, type Allow } from './layout';
import { goto } from './nav';
import { account, befriend, EMU, PASSWORD, put, rand, Ts, type Seeded } from './seed';
import { fakeViewport, vv } from './visualViewport';

// Reactions (a long press on a bubble) and replies (a swipe right, or the menu's Reply) between two synthetic accounts on the
// emulators, on the 13 mini's 375×812 with its notch and home-bar insets. Synthetic names and words only.
const SHOTS = 'screenshots/reactions';
mkdirSync(SHOTS, { recursive: true });
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

/** Signed in as `who` on Friends, on the real clock (a hold is timed); `before` readies the page before the app loads. */
async function phone(browser: Browser, who: Seeded, before?: (page: Page) => Promise<void>) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', storageState: { cookies: [], origins: [{ origin: `http://127.0.0.1:${process.env.E2E_PORT ?? 4173}`, localStorage: [{ name: 'gym-tracker:walkthrough', value: 'done' }] }] } });
  const page = await ctx.newPage();
  await notched(page);
  await before?.(page);
  await page.goto('/');
  await goto(page, 'Friends');
  await page.getByRole('button', { name: 'Sign in or create an account' }).click();
  const acct = page.getByRole('region', { name: 'Account' });
  await acct.getByRole('textbox', { name: 'Email' }).fill(who.email);
  await acct.getByLabel('Password').fill(PASSWORD);
  await acct.getByRole('button', { name: 'Sign in' }).click();
  await expect(acct.getByRole('status')).toHaveText(/^Synced/, { timeout: 20_000 });
  await goto(page, 'Friends');
  return page;
}
const crewRow = (page: Page, who: Seeded) => page.getByRole('region', { name: 'Crew' }).getByTestId(`crew-${who.name}`);
/** Their thread, opened from their Crew row. */
async function thread(page: Page, who: Seeded) {
  await crewRow(page, who).getByRole('button', { name: new RegExp(`^Message @${who.name}`) }).click();
  const sheet = page.getByRole('dialog', { name: /^Messages with / });
  await expect(sheet.getByRole('list', { name: 'Messages' }).locator('li.bubble').first()).toBeVisible();
  return sheet;
}
/** An inbox doc as the app writes it (rules don't apply to the admin seed). */
async function say(request: Parameters<typeof put>[0], from: Seeded, to: Seeded, at: number, over: Record<string, unknown>) {
  const id = `${over.kind === 'r' ? 'r' : 'm'}${rand()}`;
  await put(request, `users/${to.uid}/inbox/${id}`, { from: from.uid, kind: 'm', at: new Ts(at), ...over });
  return id;
}
/**
 * The reaction documents `from` has stored in `to`'s inbox, oldest first, each as its fields' names and its reaction (null: one
 * taken back), read as an admin: what the app sent, not what it shows.
 */
async function stored(request: Parameters<typeof put>[0], from: Seeded, to: Seeded) {
  const res = await request.get(`${EMU}/users/${to.uid}/inbox?pageSize=300`, { headers: { Authorization: 'Bearer owner' } });
  expect(res.ok()).toBe(true);
  type F = Record<string, { stringValue?: string; nullValue?: null; timestampValue?: string }>;
  const docs = ((await res.json()).documents ?? []) as { fields: F }[];
  return docs.map((d) => d.fields).filter((f) => f.kind?.stringValue === 'r' && f.from?.stringValue === from.uid)
    .sort((x, y) => Date.parse(x.at.timestampValue!) - Date.parse(y.at.timestampValue!))
    .map((f) => ({ keys: Object.keys(f).sort().join(','), re: f.re?.stringValue, e: f.e?.stringValue ?? (f.e && 'nullValue' in f.e ? null : undefined) }));
}
/** The bubble whose own words these are (not a reply quoting them). */
const bubble = (sheet: ReturnType<Page['getByRole']>, text: string) => sheet.locator('li.bubble').filter({ has: sheet.page().locator('.bubble-text', { hasText: text }) });
const layer = (sheet: ReturnType<Page['getByRole']>) => sheet.getByRole('dialog', { name: 'React or reply' });

test('a held bubble opens its reactions and menu; a reaction shows on both phones, swaps and goes, with no unread dot', async ({ browser, request }) => {
  test.setTimeout(120_000);
  const [a, b] = await Promise.all([account(request), account(request)]);
  await befriend(request, a, b);
  const now = Date.now();
  const chalk = await say(request, b, a, now - 60_000, { t: 'Bring chalk tonight, rows first' });
  await say(request, a, b, now - 120_000, { t: 'Earlier note from A' });
  const pa = await phone(browser, a);
  let sheet = await thread(pa, b);
  const msg = bubble(sheet, 'Bring chalk tonight');

  // Held 0.6 s: the rest of the sheet dims, the bubble shows lifted, six reactions above it, Reply and Copy below.
  expect(await hold(msg, await mid(msg))).toBe(true);
  const menu = layer(sheet);
  await expect(menu).toBeVisible();
  const reactions = menu.getByRole('group', { name: 'Reactions' }).getByRole('button');
  await expect(reactions).toHaveCount(6);
  for (const r of await reactions.all()) {
    const box = (await r.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(375);
  }
  await expect(menu.getByRole('group', { name: 'Actions', exact: true }).getByRole('button')).toHaveText(['Reply', 'Copy']);
  await expect(msg).toHaveAttribute('data-lifted', 'true');
  await pa.screenshot({ path: `${SHOTS}/held.png` });
  // A tap on the dimmed sheet closes it, and nothing else happens.
  await menu.locator('.bm-scrim').click({ position: { x: 20, y: 20 } });
  await expect(menu).toHaveCount(0);
  await expect(sheet).toBeVisible();

  // A finger that moves first is a scroll, not a hold.
  await drag(msg, await mid(msg), 0, 30, 3);
  await expect(menu).toHaveCount(0);

  // 🔥: it shows on the bubble's corner at once, on the accent (yours).
  await hold(msg, await mid(msg));
  await menu.getByRole('button', { name: '🔥 Fire' }).click();
  await expect(menu).toHaveCount(0);
  await expect(msg.locator('.rx.me')).toHaveText('🔥');
  await expect(msg.locator('span.sr-only')).toHaveText('You reacted 🔥');
  // Stored as its own document in B's inbox, exactly the shape the rules take.
  const shape = 'at,e,from,kind,re';
  await expect.poll(() => stored(request, a, b)).toEqual([{ keys: shape, re: chalk, e: 'fire' }]);

  // B: the reaction adds nothing to the unread count, the row's newest or the Today line (A's earlier note is all they show);
  // in the thread, A's 🔥 on B's bubble (theirs, on the fill).
  const pb = await phone(browser, b);
  await expect(crewRow(pb, a).getByRole('button', { name: `Message @${a.name}, 1 unread`, exact: true })).toBeVisible();
  await expect(crewRow(pb, a).locator('.msg-latest')).toContainText('Earlier note from A');
  await goto(pb, 'Today');
  await expect(pb.locator('.today-news')).toContainText('Earlier note from A');
  await goto(pb, 'Friends');
  let bSheet = await thread(pb, a);
  const mine = bubble(bSheet, 'Bring chalk tonight');
  await expect(mine.locator('.rx')).toHaveText('🔥');
  await expect(mine.locator('.rx.me')).toHaveCount(0);

  // A swaps it for 👏 (the menu shows 🔥 as theirs now), then takes 👏 off.
  await hold(msg, await mid(msg));
  await expect(menu.getByRole('button', { name: '🔥 Fire' })).toHaveAttribute('aria-pressed', 'true');
  await menu.getByRole('button', { name: '👏 Clap' }).click();
  await expect(msg.locator('.rx.me')).toHaveText('👏');
  await expect.poll(() => stored(request, a, b)).toEqual([{ keys: shape, re: chalk, e: 'fire' }, { keys: shape, re: chalk, e: 'clap' }]);
  // Kept across a reload: the newest of A's wins.
  await pa.reload();
  await goto(pa, 'Friends');
  sheet = await thread(pa, b);
  const again = bubble(sheet, 'Bring chalk tonight');
  await expect(again.locator('.rx.me')).toHaveText('👏');
  await hold(again, await mid(again));
  await expect(layer(sheet).getByRole('button', { name: '👏 Clap' })).toHaveAttribute('aria-pressed', 'true');
  await layer(sheet).getByRole('button', { name: '👏 Clap' }).click();
  await expect(again.locator('.bubble-reactions')).toHaveCount(0);
  await expect.poll(async () => (await stored(request, a, b)).map((r) => r.e)).toEqual(['fire', 'clap', null]);

  // B, read again: nothing on it.
  await pb.reload();
  await goto(pb, 'Friends');
  bSheet = await thread(pb, a);
  await expect(bubble(bSheet, 'Bring chalk tonight')).toBeVisible();
  await expect(bubble(bSheet, 'Bring chalk tonight').locator('.bubble-reactions')).toHaveCount(0);
  await expect(crewRow(pb, a).locator('.unread-dot')).toHaveCount(0);

  // Without a finger: the bubble's own button (shown on focus) opens the same menu, the first reaction focused; Escape closes it
  // and focus goes back.
  const more = again.getByRole('button', { name: 'React or reply' });
  await more.focus();
  await pa.keyboard.press('Enter');
  await expect(layer(sheet)).toBeVisible();
  await expect(layer(sheet).getByRole('button', { name: '💪 Strong' })).toBeFocused();
  await pa.keyboard.press('Escape');
  await expect(layer(sheet)).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await expect(more).toBeFocused();
});

test('a swipe right sets the reply line; the reply shows its quote on both phones, and a tapped quote goes to the original', async ({ browser, request }) => {
  test.setTimeout(120_000);
  const [a, b] = await Promise.all([account(request), account(request)]);
  await befriend(request, a, b);
  const now = Date.now();
  const first = 'Original question: rows or pulldowns first?';
  await say(request, b, a, now - 3_600_000, { t: first });
  for (let k = 0; k < 14; k++) await say(request, k % 2 ? a : b, k % 2 ? b : a, now - 3_000_000 + k * 60_000, { t: `Filler line ${k + 1} about the session` });
  await say(request, b, a, now - 60_000, { t: 'Last one, see you there' });
  const pa = await phone(browser, a);
  const sheet = await thread(pa, b);
  const list = sheet.getByRole('list', { name: 'Messages' });
  const last = bubble(sheet, 'Last one, see you there');
  await expect(last).toBeInViewport();

  // Down the bubble is still the list's scroll (nothing refused), across to the right it's the bubble's.
  expect(await drag(last, await mid(last), 0, 100)).toEqual(Array(6).fill(false));
  expect(await drag(last, await mid(last), 90, 4)).toEqual(Array(6).fill(true));
  const bar = sheet.getByRole('group', { name: /^Replying to / });
  await expect(bar).toBeVisible();
  await expect(bar).toContainText('Last one, see you there');
  const field = sheet.getByRole('textbox', { name: /^Message / });
  await expect(field).toBeFocused();
  // Short of the threshold it springs back and nothing changes; ✕ drops the reply.
  await bar.getByRole('button', { name: 'Cancel the reply' }).click();
  await expect(bar).toHaveCount(0);
  await drag(last, await mid(last), 30, 0, 3);
  await expect(bar).toHaveCount(0);

  // The menu's Reply on the first message, then a reply sent.
  const orig = bubble(sheet, first);
  await orig.scrollIntoViewIfNeeded();
  await hold(orig, await mid(orig));
  await layer(sheet).getByRole('button', { name: 'Reply' }).click();
  await expect(bar).toContainText(first);
  await expect(field).toBeFocused();
  await field.fill('Rows, then pulldowns');
  await sheet.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(bar).toHaveCount(0);
  const sent = bubble(sheet, 'Rows, then pulldowns');
  const quote = sent.getByRole('button', { name: /^In reply to / });
  // Named as the app names them: no tag or display name here, so their @username.
  await expect(quote).toHaveText(`@${b.name}: ${first}`);
  await expect(sent).toHaveClass(/replied/);
  await pa.screenshot({ path: `${SHOTS}/reply-sent.png` });

  // The quote tapped: the original back in view, lit for a moment.
  await list.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(orig).not.toBeInViewport();
  await quote.click();
  await expect(orig).toHaveClass(/flash/);
  await expect(orig).toBeInViewport();

  // B: the reply quotes B's own message (no name before it).
  const pb = await phone(browser, b);
  const bSheet = await thread(pb, a);
  const got = bubble(bSheet, 'Rows, then pulldowns');
  await expect(got.getByRole('button', { name: /^In reply to / })).toHaveText(first);
  await expect(got.getByRole('button', { name: /^In reply to / })).toHaveAttribute('aria-label', `In reply to you: ${first}`);
});

test('with the keyboard up (iOS 26: innerHeight short with it), a held bubble’s reactions and menu stay on the part of the screen left', async ({ browser, request }) => {
  test.setTimeout(120_000);
  const [a, b] = await Promise.all([account(request), account(request)]);
  await befriend(request, a, b);
  const now = Date.now();
  // The newest at the longest a message can be (140), so under it there's no room for the menu above the keyboard.
  const t = (k: number) => (k < 9 ? `Line ${k + 1} about the session tonight` : `Line 10 about ${'the heavy rows by the window rack if it is free, chalk in the bag, see you at six '.repeat(2)}`.slice(0, 140));
  for (let k = 0; k < 10; k++) await say(request, k % 2 ? a : b, k % 2 ? b : a, now - 900_000 + k * 60_000, { t: t(k) });
  const pa = await phone(browser, a, fakeViewport);
  const sheet = await thread(pa, b);
  const list = sheet.getByRole('list', { name: 'Messages' });
  const field = sheet.getByRole('textbox', { name: /^Message / });
  const menu = layer(sheet);
  const H = 812, KB = 328;
  const rect = (l: Locator) => l.evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; });
  await field.focus();
  // Both ways the phone shows it (e2e/viewport.spec): the screen at the top of the layout, and panned down by the keyboard.
  for (const offsetTop of [0, KB]) {
    await vv(pa, { offsetTop, height: H - KB, inner: true });
    expect(await pa.evaluate(() => [innerHeight, document.documentElement.clientHeight]), 'iOS 26: innerHeight short, the layout not').toEqual([H - KB, H]);
    const foot = offsetTop + H - KB;
    await expect.poll(() => rect(sheet).then((r) => r.bottom), 'the sheet’s foot on the keyboard').toBe(foot);
    // The newest bubble (by the box, the menu's foot side) and the oldest (scrolled to, at the sheet's top).
    for (const [end, text] of [['foot', 'Line 10 about'], ['top', 'Line 1 about']] as const) {
      await list.evaluate((el, end) => { el.scrollTop = end === 'top' ? 0 : el.scrollHeight; }, end);
      const msg = bubble(sheet, text);
      await expect(msg).toBeInViewport();
      expect(await hold(msg, await mid(msg))).toBe(true);
      await expect(menu).toBeVisible();
      const top = Math.max(offsetTop, (await rect(sheet)).top);
      for (const part of [menu.locator('.bm-lift'), menu.getByRole('group', { name: 'Reactions' }), menu.getByRole('group', { name: 'Actions', exact: true })]) {
        const r = await rect(part);
        const what = `${await part.evaluate((el) => el.className)}, ${end} bubble, screen at ${offsetTop}`;
        expect(r.top, `${what}: under the sheet’s top, on the screen`).toBeGreaterThanOrEqual(top);
        expect(r.bottom, `${what}: above the keyboard`).toBeLessThanOrEqual(foot);
        expect(r.left, what).toBeGreaterThanOrEqual(0);
        expect(r.right, what).toBeLessThanOrEqual(375);
      }
      await pa.screenshot({ path: `${SHOTS}/keyboard-${offsetTop}-${end}.png` });
      // Escape closes the menu (not the sheet), and the box still has the keyboard.
      await pa.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
      await expect(sheet).toBeVisible();
      await expect(field).toBeFocused();
    }
  }
});

test('a contextmenu (a right click, or what a long press sends) opens the same menu, and no menu of the browser’s', async ({ browser, request }) => {
  test.setTimeout(120_000);
  const [a, b] = await Promise.all([account(request), account(request)]);
  await befriend(request, a, b);
  await say(request, b, a, Date.now() - 60_000, { t: 'Rows first tonight?' });
  const pa = await phone(browser, a);
  const sheet = await thread(pa, b);
  const msg = bubble(sheet, 'Rows first tonight?');
  const menu = layer(sheet);
  // The event itself, as the browser sends it: taken (its default prevented), and the menu up over the lifted bubble.
  const prevented = await msg.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 });
    el.querySelector('.bubble-text')!.dispatchEvent(e);
    return e.defaultPrevented;
  });
  expect(prevented).toBe(true);
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('group', { name: 'Reactions' }).getByRole('button')).toHaveCount(6);
  await expect(menu.getByRole('group', { name: 'Actions', exact: true }).getByRole('button')).toHaveText(['Reply', 'Copy']);
  await expect(msg).toHaveAttribute('data-lifted', 'true');
  // Not from the keyboard: nothing in it takes focus.
  await expect(menu.getByRole('button', { name: '💪 Strong' })).not.toBeFocused();
  await pa.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  // A right click: the same, and a reaction from it lands on the bubble.
  await msg.locator('.bubble-text').click({ button: 'right' });
  await expect(menu).toBeVisible();
  await menu.getByRole('button', { name: '🔥 Fire' }).click();
  await expect(menu).toHaveCount(0);
  await expect(msg.locator('.rx.me')).toHaveText('🔥');
});

test('layout: quotes and reactions both sides, the menu near the top and the foot, the reply line, at their longest', async ({ browser, request }, info) => {
  test.setTimeout(180_000);
  // 20-character handles (the most a username can be), shown as @handle (no display name: the longest a name shows).
  const handle = () => `u${rand()}${rand()}${rand()}`.slice(0, 20);
  const [a, b] = await Promise.all([account(request, handle()), account(request, handle())]);
  await befriend(request, a, b);
  const now = Date.now();
  const long = (s: string) => `${s} ${'and then the heavy rows by the window rack if it is free, chalk in the bag, see you at six sharp '.repeat(3)}`.slice(0, 140);
  const q = (s: string) => `${s.slice(0, 59)}…`;
  const t1 = long('Their first, the longest a message can be:'), t2 = long('Mine back at the same length:');
  const m1 = await say(request, b, a, now - 3_600_000, { t: t1 });
  const m2 = await say(request, a, b, now - 3_500_000, { t: t2 });
  for (let k = 0; k < 6; k++) await say(request, k % 2 ? a : b, k % 2 ? b : a, now - 3_000_000 + k * 60_000, { t: `Filler ${k + 1}` });
  // A sticker from them (a 240px disc on clear, drawn here): held, its menu offers Favourite in Copy's place.
  const disc = await browser.newPage().then(async (p) => {
    const url = await p.evaluate(() => {
      const c = document.createElement('canvas'); c.width = c.height = 240;
      const g = c.getContext('2d')!; g.fillStyle = '#c4956a'; g.beginPath(); g.arc(120, 120, 110, 0, 7); g.fill();
      g.fillStyle = '#efe9e1'; g.beginPath(); g.arc(120, 120, 62, 0, 7); g.fill();
      return c.toDataURL('image/png');
    });
    await p.close();
    return url;
  });
  await say(request, b, a, now - 2_000_000, { kind: 's', sticker: disc });
  const r1 = await say(request, b, a, now - 120_000, { t: long('Their reply quoting mine:'), re: m2, q: q(t2) });
  const r2 = await say(request, a, b, now - 60_000, { t: long('My reply quoting theirs:'), re: m1, q: q(t1) });
  // Both of them on their first, and one each on the replies.
  await say(request, a, b, now - 50_000, { kind: 'r', re: m1, e: 'heart' });
  await say(request, b, a, now - 50_000, { kind: 'r', re: m1, e: 'laugh' });
  await say(request, a, b, now - 40_000, { kind: 'r', re: r1, e: 'fire' });
  await say(request, b, a, now - 40_000, { kind: 'r', re: r2, e: 'bang' });

  const page = await phone(browser, a);
  const sheet = await thread(page, b);
  const list = sheet.getByRole('list', { name: 'Messages' });
  const found: string[] = [];
  const allow: Allow[] = [
    { kind: 'overlap', a: '.bubble-reactions, .bubble-reactions *', b: 'li.bubble', why: 'a reaction is a badge on its bubble’s top corner, ringed in the sheet’s colour (as iMessage shows them); never on its words' },
    { kind: 'overlap', a: '.rx', b: '.rx', why: 'two reactions side by side: each one’s 2px ring in the sheet’s colour parts it from the next' },
    { kind: 'overlap', a: '.bm-scrim', b: '.thread-sheet *', why: 'a held bubble’s menu dims the whole sheet under it' },
    { kind: 'overlap', a: '.bm-lift, .bm-lift *, .bm-bar, .bm-bar *, .bm-menu, .bm-menu *', b: '.thread-sheet > :not(.bm-layer), .thread-sheet > :not(.bm-layer) *', why: 'the lifted bubble, its reactions and menu sit over the dimmed sheet' },
    { kind: 'touch', a: '.bm-lift, .bm-bar, .bm-menu', b: '.thread-sheet > :not(.bm-layer) *', why: 'the lifted bubble, its reactions and menu sit over the dimmed sheet, whatever they come up against under it' },
    { kind: 'target', a: '.thread-sheet:has(.bm-layer) .bubble-quote', why: 'under a held bubble’s scrim nothing in the thread is tapped (the scrim takes it); out from under it, the quote’s hit area is checked' },
  ];
  await expect(sheet.locator('li.bubble.replied')).toHaveCount(2);
  await expect(sheet.locator('.rx')).toHaveCount(4);
  await check(page, info, found, 'reactions-thread-foot', allow);
  await list.evaluate((el) => { el.scrollTop = 0; });
  // The audit scrolls to each target it probes, so these two are shot as they are first.
  await page.screenshot({ path: `${SHOTS}/badges.png` });
  await check(page, info, found, 'reactions-thread-top', allow);
  await list.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await page.screenshot({ path: `${SHOTS}/quotes.png` });

  // The menu on the topmost bubble (both reactions on it), then on the last (a reply, with its quote and a reaction).
  const top = bubble(sheet, 'Their first');
  await list.evaluate((el) => { el.scrollTop = 0; });
  await hold(top, await mid(top));
  await expect(layer(sheet)).toBeVisible();
  await check(page, info, found, 'reactions-menu-top', allow);
  await page.keyboard.press('Escape');
  await expect(layer(sheet)).toHaveCount(0);
  await list.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  const foot = bubble(sheet, 'My reply quoting theirs');
  await hold(foot, await mid(foot));
  await expect(layer(sheet)).toBeVisible();
  await check(page, info, found, 'reactions-menu-foot', allow);
  await page.keyboard.press('Escape');
  await expect(layer(sheet)).toHaveCount(0);

  // A sticker held: lifted as it shows, Reply and Favourite.
  const st = sheet.locator('li.bubble.sticker');
  await st.scrollIntoViewIfNeeded();
  await st.screenshot({ path: `${SHOTS}/sticker-thread.png` });
  await hold(st, await mid(st.locator('img')));
  await expect(layer(sheet).getByRole('group', { name: 'Actions', exact: true }).getByRole('button')).toHaveText(['Reply', 'Favourite']);
  await check(page, info, found, 'reactions-menu-sticker', allow);
  await page.screenshot({ path: `${SHOTS}/menu-sticker.png` });
  await layer(sheet).locator('.bm-lift').screenshot({ path: `${SHOTS}/sticker-lifted.png` });
  // Its time reads as it does in the thread: on the scrim, a grey as far from it (5.2:1) as --text-3 is from the sheet.
  const contrast = (l: Locator) => l.evaluate((el) => {
    const lum = (c: string) => { const [r, g, b] = c.match(/[\d.]+/g)!.slice(0, 3).map((v) => { const s = Number(v) / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    // The sheet's colour, and over it the scrim when it's the lifted copy's (rgb(9 10 12 / 0.78)).
    const sheet = getComputedStyle(el.closest('.thread-sheet')!).backgroundColor.match(/[\d.]+/g)!.map(Number);
    const bg = el.closest('.bm-layer') ? sheet.slice(0, 3).map((c, i) => 0.78 * [9, 10, 12][i] + 0.22 * c) : sheet.slice(0, 3);
    const t = lum(getComputedStyle(el).color), u = lum(`rgb(${bg.join(',')})`);
    return (Math.max(t, u) + 0.05) / (Math.min(t, u) + 0.05);
  });
  const inThread = await contrast(st.locator('time')), lifted = await contrast(layer(sheet).locator('.bm-lift time'));
  expect(Math.abs(lifted - inThread), `the lifted time ${lifted.toFixed(2)}:1, in the thread ${inThread.toFixed(2)}:1`).toBeLessThan(0.1);
  await page.keyboard.press('Escape');
  await expect(layer(sheet)).toHaveCount(0);

  // Back on the last: Reply from its menu.
  await list.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await hold(foot, await mid(foot));
  await expect(layer(sheet)).toBeVisible();

  // Reply from there: the line above the pings, both lines cut with an ellipsis.
  await layer(sheet).getByRole('button', { name: 'Reply' }).click();
  await expect(sheet.getByRole('group', { name: /^Replying to / })).toBeVisible();
  await check(page, info, found, 'reactions-reply-bar', allow);
  const lines = await sheet.locator('.rb-text > *').evaluateAll((els) => els.map((e) => e.scrollWidth > e.clientWidth));
  expect(lines).toEqual([false, true]);
  clean(found);
});

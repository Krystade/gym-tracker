import { expect, test, type Page } from '@playwright/test';
import { goto } from './nav';
import { account, befriend, PASSWORD, put, rand, Ts } from './seed';

// Opening the app clears its icon's count, read or not, and says once what it was for (ui/IconNote). What the service worker
// keeps is written straight to its store; the Badging API is stubbed (WebKit here has none). Synthetic accounts, no sound.
test.use({ serviceWorkers: 'block', viewport: { width: 375, height: 812 } });

const SHOTS = process.env.SHOTS;
const icon = (page: Page) => page.evaluate(() => (window as unknown as { badges: number[] }).badges);
const note = (page: Page) => page.getByRole('status', { name: 'New since you were last here' });
async function stub(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { badges: number[] };
    w.badges = [];
    Object.defineProperty(Navigator.prototype, 'setAppBadge', { configurable: true, value: async (n?: number) => { w.badges.push(n ?? 0); } });
    Object.defineProperty(Navigator.prototype, 'clearAppBadge', { configurable: true, value: async () => { w.badges.push(0); } });
  });
}
/** Pushes that came while the app was away, as the service worker keeps them. */
const waits = (page: Page, w: object) => page.evaluate((v) => new Promise<void>((ok, no) => {
  const r = indexedDB.open('gym-tracker-push');
  r.onerror = () => no(r.error);
  r.onsuccess = () => {
    const tx = r.result.transaction('kv', 'readwrite');
    tx.objectStore('kv').put({ at: Date.now(), ...v }, 'waiting');
    tx.oncomplete = () => { r.result.close(); ok(); };
  };
}), w);
const two = { n: 1, gym: true, title: 'jake', body: 'Rows first tonight?', route: 'friends', from: ['jake', 'Gym today'] };
const ready = (page: Page) => expect(page.getByRole('group', { name: 'Energy' })).toBeVisible();

test('opening clears the icon and says once what it was for; closed, timed out or left, it doesn’t come back', async ({ page }) => {
  await stub(page);
  await page.goto('/');
  await ready(page);
  await expect(note(page)).toHaveCount(0);

  await waits(page, two);
  await page.reload();
  await expect(note(page)).toContainText('While you were away');
  await expect(note(page)).toContainText('jake · Gym today');
  expect((await icon(page)).at(-1)).toBe(0);
  if (SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/two.png` }); }
  // Left with the note still up.
  await page.reload();
  await ready(page);
  await page.waitForTimeout(700);
  await expect(note(page)).toHaveCount(0);

  // One thing: itself. × puts it away.
  await waits(page, { ...two, gym: false, body: 'Rows first tonight, then curls if the cable station is free by the time we get there and nobody is on it?' });
  await page.reload();
  await expect(note(page)).toContainText('Rows first tonight');
  if (SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/one.png` }); }
  await note(page).getByRole('button', { name: 'Dismiss' }).click();
  await expect(note(page)).toHaveCount(0);

  // By itself, and by a tap, which opens it.
  await waits(page, two);
  await page.reload();
  await expect(note(page)).toBeVisible();
  await expect(note(page)).toHaveCount(0, { timeout: 9_000 });
  await waits(page, two);
  await page.reload();
  await note(page).getByRole('button', { name: /While you were away/ }).click();
  await expect(note(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Friends' })).toHaveAttribute('aria-current', 'page');
});

test('an unread message leaves the icon clear once the app is open, and keeps its dot in Friends', async ({ page, request }) => {
  test.setTimeout(120_000);
  const [a, b] = await Promise.all([account(request), account(request)]);
  await befriend(request, a, b);
  await put(request, `users/${a.uid}/inbox/m${rand()}`, { from: b.uid, kind: 'm', at: new Ts(Date.now()), t: 'Rows first tonight' });
  await stub(page);
  await page.goto('/');
  await goto(page, 'Friends');
  await page.getByRole('button', { name: 'Sign in or create an account' }).click();
  const acct = page.getByRole('region', { name: 'Account' });
  await acct.getByRole('textbox', { name: 'Email' }).fill(a.email);
  await acct.getByLabel('Password').fill(PASSWORD);
  await acct.getByRole('button', { name: 'Sign in' }).click();
  await expect(acct.getByRole('status')).toHaveText(/^Synced/, { timeout: 20_000 });
  await expect(page.locator('.tab-dot')).toBeVisible();
  const seen = await icon(page);
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.every((n) => n === 0)).toBe(true);
});

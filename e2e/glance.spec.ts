import { expect, test, type Page } from '@playwright/test';
import { DOCS } from './emu';
import { goto } from './nav';

// The widget stand-ins (More › Notifications › Badge and calendar): both off by default; the icon badge asks for notification
// permission from the tap and is kept for the service worker (what it counts: badge-clear.spec); the calendar feed is published under a token, Reset kills the old one and off
// deletes it. Synthetic account only; the Badging API and Notification are stubbed (WebKit here has neither), no sound.

const card = (page: Page) => page.getByRole('region', { name: 'Badge and calendar' });
const badgeBox = (page: Page) => card(page).getByRole('checkbox', { name: /^Icon badge/ });
const calBox = (page: Page) => card(page).getByRole('checkbox', { name: /^Calendar feed/ });
const addLink = (page: Page) => card(page).getByRole('link', { name: 'Add to Calendar' });
const FEED = /^webcal:\/\/[^/]+\/cal\/([A-Za-z0-9_-]{32})\.ics$/;

/** The switch as the service worker reads it (push/store). */
const gymBadge = (page: Page) => page.evaluate(() => new Promise<unknown>((ok, no) => {
  const r = indexedDB.open('gym-tracker-push');
  r.onerror = () => no(r.error);
  r.onsuccess = () => { const g = r.result.transaction('kv').objectStore('kv').get('gymBadge'); g.onsuccess = () => { r.result.close(); ok(g.result); }; };
}));

async function tokenOf(page: Page): Promise<string> {
  const href = await addLink(page).getAttribute('href');
  const m = FEED.exec(href ?? '');
  expect(m, `feed link ${href}`).not.toBeNull();
  return m![1];
}
const feedDoc = (page: Page, token: string) => page.request.get(`${DOCS}/calendars/${token}`);

test('icon badge and calendar feed: off by default, on, reset and off again', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { badges: number[]; asked: number };
    w.badges = []; w.asked = 0;
    Object.defineProperty(Navigator.prototype, 'setAppBadge', { configurable: true, value: async (n?: number) => { w.badges.push(n ?? 0); } });
    Object.defineProperty(Navigator.prototype, 'clearAppBadge', { configurable: true, value: async () => { w.badges.push(0); } });
    let perm: NotificationPermission = 'default';
    Object.defineProperty(window, 'Notification', {
      configurable: true,
      value: class { static get permission() { return perm; } static async requestPermission() { w.asked++; perm = 'granted'; return perm; } },
    });
  });
  await page.goto('/');
  await expect(page.getByRole('group', { name: 'Energy' })).toBeVisible();

  await goto(page, 'Notifications');
  await expect(badgeBox(page)).not.toBeChecked();
  await expect(calBox(page)).not.toBeChecked();
  await expect(calBox(page)).toBeDisabled();
  await expect(card(page)).toContainText('The calendar feed needs an account.');

  // The badge: permission asked from the tap, then on for the service worker, the icon itself left clear: the app is open.
  await badgeBox(page).check();
  await expect(badgeBox(page)).toBeChecked();
  expect(await page.evaluate(() => (window as unknown as { asked: number }).asked)).toBe(1);
  await expect.poll(() => gymBadge(page)).toBe(true);
  expect(await page.evaluate(() => (window as unknown as { badges: number[] }).badges.every((n) => n === 0))).toBe(true);
  await badgeBox(page).uncheck();
  await expect(badgeBox(page)).not.toBeChecked();
  await expect.poll(() => gymBadge(page)).toBe(false);

  // Signed in, the calendar feed.
  await goto(page, 'Account');
  const account = page.getByRole('region', { name: 'Account' });
  await account.getByRole('textbox', { name: 'Email' }).fill(`cal${Math.random().toString(36).slice(2, 10)}@test.local`);
  await account.getByLabel('Password').fill('synthetic-pass-1');
  await account.getByRole('button', { name: 'Create account' }).click();
  await expect(account.getByText(/^Signed in as/)).toBeVisible();
  await goto(page, 'Notifications');
  await expect(calBox(page)).toBeEnabled();
  await expect(addLink(page)).toHaveCount(0);

  await calBox(page).check();
  await expect(calBox(page)).toBeChecked();
  await expect(addLink(page)).toBeVisible();
  await expect(card(page)).toContainText('iPhone refreshes subscribed calendars on its own schedule');
  const t1 = await tokenOf(page);
  const d1 = await feedDoc(page, t1);
  expect(d1.status()).toBe(200);
  const fields = (await d1.json()).fields as Record<string, { stringValue?: string }>;
  expect(Object.keys(fields).sort()).toEqual(['at', 'events', 'o', 'v']);
  const events = JSON.parse(fields.events.stringValue!) as { kind: string; title: string; at: string }[];
  expect(events.length).toBeGreaterThan(0);
  for (const e of events) { expect(['gym', 'photo']).toContain(e.kind); expect(e.at).toMatch(/^\d{2}:\d{2}$/); }

  // Reset: a new link, and the old one gone.
  await card(page).getByRole('button', { name: 'Reset link' }).click();
  await expect(card(page).getByRole('status')).toContainText('New link made');
  const t2 = await tokenOf(page);
  expect(t2).not.toBe(t1);
  expect((await feedDoc(page, t1)).status()).toBe(404);
  expect((await feedDoc(page, t2)).status()).toBe(200);

  // Off: the feed goes.
  await calBox(page).uncheck();
  await expect(calBox(page)).not.toBeChecked();
  await expect(addLink(page)).toHaveCount(0);
  await expect(card(page).getByRole('status')).toContainText('Its link no longer works');
  expect((await feedDoc(page, t2)).status()).toBe(404);

  // Both stay off after a reload.
  await page.reload();
  await goto(page, 'Notifications');
  await expect(calBox(page)).toBeEnabled();
  await expect(badgeBox(page)).not.toBeChecked();
  await expect(calBox(page)).not.toBeChecked();
});

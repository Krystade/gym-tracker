import { expect, test, type Page } from '@playwright/test';
import { goto } from './nav';
import { account, befriend, PASSWORD, put, rand, Ts } from './seed';

// The app icon's count goes when what it counted is read, and when the account it was for signs out. Synthetic accounts on the
// emulators; the Badging API is stubbed (WebKit here has none), no sound.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

const icon = (page: Page) => page.evaluate(() => (window as unknown as { badges: number[] }).badges.at(-1));

test('the icon count clears on opening the thread, and on signing out with something unread', async ({ page, request }) => {
  test.setTimeout(120_000);
  const [a, b] = await Promise.all([account(request), account(request)]);
  await befriend(request, a, b);
  const say = (t: string) => put(request, `users/${a.uid}/inbox/m${rand()}`, { from: b.uid, kind: 'm', at: new Ts(Date.now()), t });
  await say('Rows first tonight');
  await page.addInitScript(() => {
    const w = window as unknown as { badges: number[] };
    w.badges = [];
    Object.defineProperty(Navigator.prototype, 'setAppBadge', { configurable: true, value: async (n?: number) => { w.badges.push(n ?? 0); } });
    Object.defineProperty(Navigator.prototype, 'clearAppBadge', { configurable: true, value: async () => { w.badges.push(0); } });
  });
  await page.goto('/');
  await goto(page, 'Friends');
  await page.getByRole('button', { name: 'Sign in or create an account' }).click();
  const acct = page.getByRole('region', { name: 'Account' });
  await acct.getByRole('textbox', { name: 'Email' }).fill(a.email);
  await acct.getByLabel('Password').fill(PASSWORD);
  await acct.getByRole('button', { name: 'Sign in' }).click();
  await expect(acct.getByRole('status')).toHaveText(/^Synced/, { timeout: 20_000 });
  await expect.poll(() => icon(page)).toBe(1);

  await goto(page, 'Friends');
  await page.getByRole('region', { name: 'Crew' }).getByTestId(`crew-${b.name}`).getByRole('button', { name: new RegExp(`^Message @${b.name}`) }).click();
  await expect(page.getByRole('dialog', { name: /^Messages with / }).getByText('Rows first tonight')).toBeVisible();
  await expect.poll(() => icon(page)).toBe(0);

  // Something new, seen by the news but not opened; then signed out: nothing left to open it with, so nothing on the icon.
  await page.keyboard.press('Escape');
  await say('And curls');
  await page.reload();
  await expect.poll(() => icon(page), { timeout: 20_000 }).toBe(1);
  await goto(page, 'Account');
  await acct.getByRole('button', { name: 'Sign out' }).click();
  await expect.poll(() => icon(page)).toBe(0);
});

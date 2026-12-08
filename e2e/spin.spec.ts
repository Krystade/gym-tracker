import { expect, test, type Page } from '@playwright/test';
import { goto } from './nav';
import { account, iso, log, session, signedIn, type Seeded } from './seed';
import { tapAndSync } from './synced';

// The daily spin on Today (ui/DailySpin, domain/buddies/spin), against the local Auth and Firestore emulators: it spins, lands
// on the slice drawn, pays into the Buddies wallet, stays spun after a reload, opens again the next day, and a second phone of
// the same account finds the day spun. Synthetic accounts and sets only. Never a sound: the sounds go to a stand-in
// AudioContext that writes down what it was asked to play (as e2e/capture does).
test.use({ serviceWorkers: 'block' });

const T = new Date(new Date().setHours(18, 0, 0, 0));
const ago = (d: number, h = 17) => { const t = new Date(T.getTime() - d * 864e5); t.setHours(h, 0, 0, 0); return t; };

async function silent(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { audio: { made: number; started: string[] } };
    w.audio = { made: 0, started: [] };
    class Param { value = 0; setValueAtTime() {} exponentialRampToValueAtTime() {} }
    const node = <T extends object>(x: T) => Object.assign(x, { connect: (n: unknown) => n });
    class Audio {
      state = 'running'; currentTime = 0; sampleRate = 44100; destination = {};
      constructor() { w.audio.made++; }
      resume() { return Promise.resolve(); } suspend() { return Promise.resolve(); }
      createOscillator() { const o = node({ type: '', frequency: new Param(), start: () => w.audio.started.push(`tone ${o.frequency.value}`), stop() {} }); return o; }
      createGain() { return node({ gain: new Param() }); }
      createBuffer() { return { getChannelData: () => new Float32Array(16) }; }
      createBiquadFilter() { return node({ type: '', frequency: new Param(), Q: new Param() }); }
      createBufferSource() { return node({ buffer: null, start: () => w.audio.started.push('noise') }); }
    }
    Object.assign(window, { AudioContext: Audio });
  });
}
const heard = (page: Page) => page.evaluate(() => (window as unknown as { audio: { started: string[] } }).audio.started.slice());

/** An account with four sessions in the last two weeks (so the wheel's worth is learned from them). */
async function lifter(request: Parameters<typeof account>[0]): Promise<Seeded> {
  const who = await account(request);
  const day = (d: number) => session(ago(d), [['Cable Curl', [[40, 12], [40, 12], [40, 10]]], ['Skullcrusher', [[60, 10], [60, 10], [60, 9]]]]);
  await log(request, who, [...day(3), ...day(6), ...day(10), ...day(13)]);
  return who;
}
const card = (page: Page) => page.getByRole('region', { name: 'Daily spin' });
const slim = (page: Page) => page.getByRole('group', { name: 'Daily spin' });
const points = async (page: Page) => Number((await page.locator('.bu-wallet').textContent())!.match(/^[\d,]+/)![0].replace(/,/g, ''));
const tickets = async (page: Page) => {
  const l = await page.getByRole('region', { name: 'Get more' }).getByRole('group').first().getAttribute('aria-label');
  return l === 'No tickets yet' ? 0 : Number(l!.match(/^[\d,]+/)![0].replace(/,/g, ''));
};
async function wallet(page: Page) {
  await goto(page, 'Buddies');
  await expect(page.locator('.bu-wallet')).toHaveText(/^\d/);
  return { points: await points(page), tickets: await tickets(page) };
}
async function pickFirst(page: Page) {
  await goto(page, 'Buddies');
  const offer = page.getByRole('group', { name: 'Your first buddy' }).getByRole('button');
  const first = (await offer.first().locator('b').textContent())!;
  await offer.first().click();
  await page.getByRole('button', { name: `Pick ${first}` }).click();
  await expect(page.getByRole('region', { name: `${first}’s card` })).toBeVisible();
}
async function syncNow(page: Page) {
  await goto(page, 'Account');
  const acct = page.getByRole('region', { name: 'Account' });
  await tapAndSync(page, acct, acct.getByRole('button', { name: 'Sync now' }));
}
/** Where the pointer sits on the wheel, in degrees from the middle of the slice it landed on (±22.5 is inside it). */
const offCentre = (page: Page) => page.evaluate(() => {
  const i = Number(document.querySelector('.spin-stage')!.getAttribute('data-landed'));
  const deg = Number(/rotate\(([-\d.e]+)/.exec(document.querySelector('.spin-wheel > g')!.getAttribute('transform')!)![1]);
  const a = (((deg + i * 45) % 360) + 360) % 360;
  return a > 180 ? a - 360 : a;
});

test('the daily spin: lands on its slice and pays it, stays spun after a reload and on a second phone, and opens again the next day', async ({ browser, request }) => {
  test.setTimeout(150_000);
  const who = await lifter(request);
  const a = await signedIn(browser, who, T, silent);
  await pickFirst(a);
  const before = await wallet(a);

  await goto(a, 'Today');
  await expect(card(a)).toBeVisible();
  await expect(card(a).getByRole('heading', { name: 'Daily spin' })).toBeVisible();
  // The numbers in the app's sans, not a serif.
  expect(await a.locator('.spin-wheel text').first().evaluate((t) => getComputedStyle(t).fontFamily)).toMatch(/system-ui|-apple-system|BlinkMacSystemFont|SF Pro/);
  const t0 = Date.now();
  await card(a).getByRole('button', { name: 'Spin', exact: true }).click();
  await expect(card(a).getByRole('button', { name: 'Spinning…' })).toBeDisabled();
  const won = card(a).locator('.spin-won');
  await expect(won).toBeVisible({ timeout: 10_000 });
  // About 3 s of easing out, then it rests on the slice drawn.
  expect(Date.now() - t0).toBeGreaterThan(2_000);
  expect(Math.abs(await offCentre(a))).toBeLessThan(22.5);
  const text = (await won.textContent())!;
  expect(text).toMatch(/^\+\d+ points?$|^(Buddy|Chest) ticket!$/);
  await expect(card(a).locator('.spin-foot')).toContainText('Next spin tomorrow');
  // A peg's click as slices passed the pointer (to the stand-in: nothing was played); a burst only on a ticket.
  const sounds = await heard(a);
  expect(sounds.filter((s) => s === 'noise').length).toBeGreaterThan(8);
  expect(sounds.includes('tone 2093')).toBe(/ticket/.test(text));
  await card(a).getByRole('button', { name: 'Nice' }).click();
  const row = text.startsWith('+') ? text : text.replace('!', '');
  await expect(slim(a)).toHaveText(`Today’s spin${row}`);
  await expect(card(a)).toHaveCount(0);

  // The prize is in the wallet: points, or a ticket for its own banner.
  const after = await wallet(a);
  const pts = text.startsWith('+') ? Number(text.match(/\d+/)![0]) : 0;
  expect(after).toEqual({ points: before.points + pts, tickets: before.tickets + (pts ? 0 : 1) });

  // A reload: still spun.
  await a.reload();
  await goto(a, 'Today');
  await expect(slim(a)).toHaveText(`Today’s spin${row}`);
  await expect(a.getByRole('button', { name: 'Spin', exact: true })).toHaveCount(0);

  // Phone B, same account, after A's sync: the day is spun there too, and the wallet counts it once.
  await syncNow(a);
  const b = await signedIn(browser, who, T, silent);
  await goto(b, 'Today');
  await expect(slim(b)).toHaveText(`Today’s spin${row}`);
  await expect(b.getByRole('button', { name: 'Spin', exact: true })).toHaveCount(0);
  expect(await wallet(b)).toEqual(after);

  // The next day on A it spins again; with reduced motion it lands at once, on its slice.
  await a.emulateMedia({ reducedMotion: 'reduce' });
  await a.clock.setSystemTime(new Date(T.getTime() + 864e5));
  await a.reload();
  await goto(a, 'Today');
  await expect(card(a).getByRole('button', { name: 'Spin', exact: true })).toBeEnabled();
  await card(a).getByRole('button', { name: 'Spin', exact: true }).click();
  await expect(card(a).locator('.spin-won')).toBeVisible({ timeout: 1_000 });
  expect(Math.abs(await offCentre(a))).toBeLessThan(22.5);
  await a.context().close();
  await b.context().close();
});

test('hidden before it’s spun: one slim row for the rest of the day, a tap opens the wheel again, and the next day it’s out again', async ({ page }) => {
  await silent(page);
  await page.clock.install({ time: T });
  await page.goto('/');
  await goto(page, 'Today');
  await expect(card(page).getByRole('button', { name: 'Spin', exact: true })).toBeEnabled();
  const hide = card(page).getByRole('button', { name: 'Hide daily spin' });
  await expect(hide).toHaveAttribute('aria-expanded', 'true');
  const box = (await hide.boundingBox())!;
  expect(Math.min(box.width, box.height), 'a 44 px target').toBeGreaterThanOrEqual(44);
  // Hidden: the slim row the spun day shows, its words "Daily spin ready" and Spin ›; no wheel.
  await hide.click();
  const ready = page.getByRole('button', { name: /^Daily spin ready/ });
  await expect(ready).toHaveText('Daily spin readySpin');
  await expect(ready).toHaveAttribute('aria-expanded', 'false');
  await expect(card(page)).toHaveCount(0);
  expect((await ready.boundingBox())!.height).toBe(44);
  // Still hidden after a reload, the same day.
  await page.reload();
  await goto(page, 'Today');
  await expect(ready).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  // A tap on the row: the wheel again, to spin; and it stays out after a reload.
  await ready.click();
  await expect(card(page).getByRole('button', { name: 'Spin', exact: true })).toBeEnabled();
  await page.reload();
  await goto(page, 'Today');
  await expect(card(page).getByRole('button', { name: 'Spin', exact: true })).toBeEnabled();
  // Hidden again, then the next day: out again, unasked.
  await card(page).getByRole('button', { name: 'Hide daily spin' }).click();
  await expect(ready).toBeVisible();
  await page.clock.setSystemTime(new Date(T.getTime() + 864e5));
  await page.reload();
  await goto(page, 'Today');
  await expect(card(page).getByRole('button', { name: 'Spin', exact: true })).toBeEnabled();
  await expect(ready).toHaveCount(0);
  // Nothing was played.
  expect(await heard(page)).toEqual([]);
});

test('a second phone that spins before it syncs: the account keeps one result for the day, the same draw on both', async ({ browser, request }) => {
  test.setTimeout(150_000);
  const who = await lifter(request);
  const a = await signedIn(browser, who, T, silent), b = await signedIn(browser, who, T, silent);
  for (const p of [a, b]) {
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await goto(p, 'Today');
    await card(p).getByRole('button', { name: 'Spin', exact: true }).click();
    await expect(card(p).locator('.spin-won')).toBeVisible();
  }
  // The draw is the account's and the day's: both phones landed the same.
  const wonA = await card(a).locator('.spin-won').textContent(), wonB = await card(b).locator('.spin-won').textContent();
  expect(wonB).toBe(wonA);
  await syncNow(a);
  await syncNow(b);
  await syncNow(a);
  // One spin for the day in the account, the first spun.
  const kept = await a.evaluate(() => new Promise<Record<string, unknown>>((ok, no) => {
    const r = indexedDB.open('gym-tracker');
    r.onerror = () => no(r.error);
    r.onsuccess = () => { const g = r.result.transaction('config').objectStore('config').get('spins'); g.onsuccess = () => ok((g.result as { map: Record<string, unknown> }).map); g.onerror = () => no(g.error); };
  }));
  expect(Object.keys(kept)).toEqual([iso(T)]);
  for (const p of [a, b]) {
    await p.reload();
    await goto(p, 'Today');
    await expect(slim(p)).toContainText('Today’s spin');
  }
  expect(await slim(b).textContent()).toBe(await slim(a).textContent());
  await a.context().close();
  await b.context().close();
});

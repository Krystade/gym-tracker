import { afterEach, describe, expect, it, vi } from 'vitest';

// Closing and reopening the Home Screen app (owner, 2026-12-16): module memory is gone, local storage isn't.
const store = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k) };
};
vi.mock('../push/client', () => ({ restPush: () => {}, restAlertState: () => null, subscribeRestAlert: () => () => {} }));
afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); vi.useRealTimers(); });

describe('timers survive a reopen', () => {
  it('a set clock comes back running from when it started; a stopped one stays stopped', async () => {
    vi.stubGlobal('localStorage', store());
    (await import('./setClock')).startClock('Bench Press|2026-12-16', Date.now() - 40_000);
    vi.resetModules();
    const after = await import('./setClock');
    expect(after.currentClock()).toMatchObject({ key: 'Bench Press|2026-12-16' });
    after.stopClock('Bench Press|2026-12-16');
    vi.resetModules();
    expect((await import('./setClock')).currentClock()).toBeNull();
  });
  it('a set clock from hours ago is not brought back', async () => {
    vi.stubGlobal('localStorage', store());
    (await import('./setClock')).startClock('Row|2026-12-16', Date.now() - 3 * 3600e3);
    vi.resetModules();
    expect((await import('./setClock')).currentClock()).toBeNull();
  });
  it('a rest still running comes back with its end; one long done does not', async () => {
    vi.stubGlobal('localStorage', store());
    const keep = vi.fn();
    (await import('../ui/RestTimer')).startRest(120, 'Bench Press', 'Bench Press · set 3 next', undefined, keep);
    const until = (await import('../ui/RestTimer')).currentRest()!.until;
    vi.resetModules();
    expect((await import('../ui/RestTimer')).currentRest()).toMatchObject({ until, card: 'Bench Press', label: 'Bench Press · set 3 next' });
    vi.useFakeTimers({ now: until + 60_000 });
    vi.resetModules();
    expect((await import('../ui/RestTimer')).currentRest()).toBeNull();
  });
});

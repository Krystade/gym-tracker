import { describe, expect, it } from 'vitest';
import { env } from 'cloudflare:workers';
import worker from '../src/index';
import { uidKey } from '../src/cal';
import { fakeNet, signer, World } from './helpers';

// GET /cal/<token>.ics: the calendar feed, read from calendars/{token} as nobody and formatted (src/domain/ics). Synthetic only.

const TOKEN = 'Abc_def-0123456789xyzABCDEFGHIJKL'; // 33 base64url characters
const AT = Date.UTC(2026, 11, 7, 17, 30, 0);
const EVENTS = [
  { kind: 'photo', date: '2026-12-08', at: '18:15', mins: 15, title: 'Progress photo due', alarm: true },
  { kind: 'gym', date: '2026-12-09', at: '18:00', mins: 55, title: 'Gym · biceps, triceps behind' },
];
const get = (path: string, init: RequestInit = {}) => worker.fetch(new Request(`https://push.example.workers.dev${path}`, init), env);

async function world(events: unknown = JSON.stringify(EVENTS)) {
  const w = new World().put(`calendars/${TOKEN}`, { v: 1, events, at: new Date(AT) });
  fakeNet((await signer()).jwks, () => 201, w);
  return w;
}

describe('the calendar feed', () => {
  it('serves the events as text/calendar, read from Firestore as nobody', async () => {
    const w = await world();
    const r = await get(`/cal/${TOKEN}.ics`);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('text/calendar; charset=utf-8');
    const ics = await r.text();
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics).toContain('X-WR-CALNAME:Gym\r\n');
    expect(ics).toContain('REFRESH-INTERVAL;VALUE=DURATION:PT1H\r\n');
    expect(ics).toContain('X-PUBLISHED-TTL:PT1H\r\n');
    expect(ics).toContain('DTSTAMP:20261207T173000Z\r\n');
    expect(ics).toContain('DTSTART:20261209T180000\r\nDTEND:20261209T185500\r\n');
    expect(ics).toContain('SUMMARY:Gym · biceps\\, triceps behind\r\n');
    expect(ics).toContain(`UID:photo-20261208-${await uidKey(TOKEN)}@gym-tracker\r\n`);
    expect(ics).toContain('TRIGGER;RELATED=START:PT0S\r\n');
    // The token itself never shows in the feed.
    expect(ics).not.toContain(TOKEN);
    expect(w.reads).toEqual([{ path: `calendars/${TOKEN}`, uid: '' }]);
    // The same feed fetched again: the same UIDs and DTSTAMP.
    expect(await (await get(`/cal/${TOKEN}.ics`)).text()).toBe(ics);
  });

  it('an unknown token, a malformed one or another path is 404, and reads nothing for a malformed one', async () => {
    const w = await world();
    expect((await get(`/cal/${TOKEN.slice(0, -1)}X.ics`)).status).toBe(404);
    expect(w.reads).toHaveLength(1);
    expect((await get('/cal/short.ics')).status).toBe(404);
    expect((await get('/cal/has%20space-0123456789abcdef.ics')).status).toBe(404);
    expect((await get(`/cal/${TOKEN}`)).status).toBe(401); // not the feed's path: the app's routes, which want a sign-in
    expect(w.reads).toHaveLength(1);
  });

  it('drops events not in shape, and an empty or broken list is still a valid empty calendar', async () => {
    await world(JSON.stringify([...EVENTS, { kind: 'gym', date: 'soon', at: '18:00', mins: 60, title: 'x' }, { kind: 'weights', date: '2026-12-10', at: '18:00', mins: 60, title: '100 lb' }]));
    const ics = await (await get(`/cal/${TOKEN}.ics`)).text();
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(ics).not.toContain('100 lb');
    await world('not json');
    const empty = await get(`/cal/${TOKEN}.ics`);
    expect(empty.status).toBe(200);
    expect(await empty.text()).not.toContain('BEGIN:VEVENT');
  });

  it('a Firestore that refuses is 404; one that fails is 502, never a 500', async () => {
    const w = await world();
    w.get = () => Response.json({ error: { code: 403 } }, { status: 403 });
    expect((await get(`/cal/${TOKEN}.ics`)).status).toBe(404);
    w.get = () => new Response('down', { status: 503 });
    expect((await get(`/cal/${TOKEN}.ics`)).status).toBe(502);
  });

  it('HEAD answers like GET without a body; the app’s routes still want a sign-in', async () => {
    await world();
    const h = await get(`/cal/${TOKEN}.ics`, { method: 'HEAD' });
    expect(h.status).toBe(200);
    expect(h.headers.get('content-type')).toBe('text/calendar; charset=utf-8');
    expect((await h.text())).toBe('');
    expect((await get('/status')).status).toBe(401);
    expect((await get(`/cal/${TOKEN}.ics`, { method: 'POST' })).status).toBe(401);
  });
});

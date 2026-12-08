import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { Profile } from '../domain/profile';
import type { SetEntry } from '../domain/types';
import { PULL } from '../domain/buddies/gacha';
import { draw, ORDER, SLICES, spinOf, wheelOf, FALLBACK_SESSION, MIN_SESSIONS, WINDOW_DAYS, type PrizeKind, type Spin, type Spins, type Wheel } from '../domain/buddies/spin';
import { playSound, soundOn, wakeSound } from './captureSound';
import { StatsSheet } from './StatsSheet';
import { Icon } from './icons';
import { PARTS, pxClass } from './buddies/PullShow';
import { activeProfileDb } from '../db/db';
import { getPref, setPref } from '../state/prefs';
import './spin.css';

// The daily spin on Today (owner 2026-12-07: A's place, B's wheel): a card near the top with the 8-slice wheel, a white pointer,
// a SPIN hub and the Spin button; once spun, the result under the wheel ("+7 points", "Next spin tomorrow", Nice), then a slim
// one-line row for the rest of the day (what it paid; one line, so the plan's first lift stays on the first screen). The draw
// is made first (domain/buddies/spin draw: seeded by the account and the day) and kept at once; the wheel then turns about 3 s, easing out, onto the slice drawn. A peg's click as each slice passes the pointer and a
// burst on a ticket, through capture's sounds and their on/off choice (ui/captureSound). Reduced motion: it lands at once.
// Before it's spun the card can be hidden (its head's chevron, as Ready folds): the same slim row, "Daily spin ready" and
// Spin ›, which a tap opens again. Hidden for the day on this phone (HIDDEN holds the date); the next day it's out again.

/** This phone's pref: the day the unspun card was hidden. */
const HIDDEN = 'spin:hidden';

const DURATION = 3000;
const TURNS = 5;
const SLICE = 360 / SLICES.length;
const PEG_GAP = 35; // ms: a fast wheel's pegs would run into a buzz
const easeOut = (t: number) => 1 - (1 - t) ** 4;
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const n = (x: number) => x.toLocaleString('en-US');

export const PRIZE_NAME: Record<'buddy' | 'acc', string> = { buddy: 'Buddy ticket', acc: 'Chest ticket' };
const pointsText = (p: number) => `+${n(p)} ${p === 1 ? 'point' : 'points'}`;
/** What a spin paid, in words: "+7 points", "Buddy ticket". */
export const wonText = (s: Pick<Spin, 'won' | 'pts'>) => (s.won === 'points' ? pointsText(s.pts) : PRIZE_NAME[s.won]);

/** The wheel turned to `deg`, its slices labelled from `w` (8 equal slices; the odds are on the Odds sheet). */
function WheelArt({ w, turn, landed }: { w: Wheel; turn: RefObject<SVGGElement | null>; landed: number | null }) {
  const R = 100, r = 97;
  const arc = (i: number) => {
    const a0 = ((i - 0.5) * SLICE - 90) * (Math.PI / 180), a1 = a0 + SLICE * (Math.PI / 180);
    return { a0, a1, d: `M${R},${R} L${R + r * Math.cos(a0)},${R + r * Math.sin(a0)} A${r},${r} 0 0 1 ${R + r * Math.cos(a1)},${R + r * Math.sin(a1)} Z` };
  };
  return (
    <svg className="spin-wheel" viewBox="-4 -16 208 220" aria-hidden="true">
      <circle cx={R} cy={R} r={R + 2} className="spin-rim" />
      <g ref={turn}>
        {SLICES.map((k, i) => {
          const { a0, a1, d } = arc(i), am = (a0 + a1) / 2, tx = R + r * 0.66 * Math.cos(am), ty = R + r * 0.66 * Math.sin(am);
          const rot = (am * 180) / Math.PI + 90;
          return (
            <g key={i} className={`spin-slice ${k}${i % 2 ? ' alt' : ''}${landed === i ? ' won' : ''}`}>
              <path d={d} />
              {k === 'buddy' || k === 'acc'
                ? <g transform={`translate(${tx} ${ty}) rotate(${rot})`}><Glyph kind={k} /></g>
                : <text x={tx} y={ty} transform={`rotate(${rot} ${tx} ${ty})`} textAnchor="middle" dominantBaseline="central"
                  fontSize={w.prizes[k].points >= 100 ? 16 : w.prizes[k].points >= 10 ? 19 : 21}>{n(w.prizes[k].points)}</text>}
            </g>
          );
        })}
        {landed != null && <path className="spin-hl" d={arc(landed).d} />}
      </g>
      <circle cx={R} cy={R} r={27} className="spin-hub" />
      <text x={R} y={R + 0.5} className="spin-hub-text" textAnchor="middle" dominantBaseline="central">SPIN</text>
      <path className="spin-pointer" d={`M${R - 11} -13 h22 L${R} 13 Z`} />
    </svg>
  );
}

/** A slice's ticket, drawn as what it opens (Buddies' pull reveal, ui/buddies/PullShow): the mystery egg for a buddy pull,
 *  the treasure chest for an accessory pull. Its 16 x 16 pixels, one path a colour (no seams inside a colour once turned),
 *  about 27 units across, centred. */
const VESSEL_PATHS = Object.fromEntries((['egg', 'chest'] as const).map((v) => {
  const by = new Map<string, string>();
  for (const [x, y, w, k] of PARTS[v].flat()) by.set(k, `${by.get(k) ?? ''}M${x} ${y}h${w}v1h${-w}z`);
  return [v, [...by].map(([k, d]) => ({ cls: pxClass(k), d }))];
})) as Record<'egg' | 'chest', { cls: string; d: string }[]>;
function Glyph({ kind }: { kind: 'buddy' | 'acc' }) {
  return (
    <g className="spin-glyph" transform="scale(1.7) translate(-8 -8.5)">
      {VESSEL_PATHS[kind === 'buddy' ? 'egg' : 'chest'].map((x) => <path key={x.cls} className={x.cls} d={x.d} />)}
    </g>
  );
}

interface Live { spin: Spin; slice: number; phase: 'spinning' | 'result' }

export function DailySpin({ entries, profile, today, spins, seedKey, onSpin }: {
  entries: readonly SetEntry[]; profile: Profile; today: string;
  /** The kept spins (state/useBuddies); none until read. */ spins: Spins | null;
  /** Whose draw: the account's uid, so every phone of it draws the same; null with no account (a fresh draw); undefined until known. */
  seedKey: string | null | undefined;
  onSpin: (s: Spin) => Promise<boolean>;
}) {
  const [live, setLive] = useState<Live | null>(null);
  const [odds, setOdds] = useState(false);
  const [owner] = useState(activeProfileDb);
  const [hiddenOn, setHiddenOn] = useState(() => getPref<string>(owner, HIDDEN));
  const turn = useRef<SVGGElement | null>(null);
  const raf = useRef(0);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  const kept = spins?.[today];
  const full = !!spins && (!!live || !kept);
  const hidden = full && !live && hiddenOn === today;
  // Learned from the 8 weeks before today: the same all day, so only read while the wheel or its odds are out.
  const learned = useMemo(() => ((full && !hidden) || odds ? wheelOf(entries, profile, today) : null), [full, hidden, odds, entries, profile, today]);
  if (!spins) return null;
  const hide = (on: boolean) => { const v = on ? today : undefined; setHiddenOn(v); setPref(owner, HIDDEN, v); };

  if (hidden) {
    return (
      <button type="button" className="card spin-slim spin-ready" aria-expanded={false} aria-label="Daily spin ready: show the wheel" onClick={() => hide(false)}>
        <span className="spin-mini" aria-hidden="true" />
        <span className="spin-slim-label">Daily spin ready</span>
        <span className="spin-slim-go" aria-hidden="true">Spin<Icon name="chev-right" size={16} sw={2.25} /></span>
      </button>
    );
  }

  const spin = () => {
    if (live || kept || seedKey === undefined || !learned) return;
    const sound = soundOn();
    if (sound) wakeSound(); // in the tap: iOS starts Web Audio only in one
    const d = draw(learned.wheel, seedKey ?? `local:${crypto.getRandomValues(new Uint32Array(1))[0]}`, today), s = spinOf(d, learned.wheel, today, Date.now());
    const end = 360 * TURNS + (((-(d.slice + d.offset) * SLICE) % 360) + 360) % 360;
    const ticket = s.won !== 'points';
    const land = () => {
      setLive({ spin: s, slice: d.slice, phase: 'result' });
      if (ticket) { if (sound) playSound('burst'); try { navigator.vibrate?.([30, 40, 60]); } catch { /* not here */ } }
    };
    setLive({ spin: s, slice: d.slice, phase: 'spinning' });
    void onSpin(s).catch(() => { cancelAnimationFrame(raf.current); setLive(null); });
    const set = (deg: number) => turn.current?.setAttribute('transform', `rotate(${deg} 100 100)`);
    if (reduced()) { set(end); land(); return; }
    const t0 = performance.now();
    let peg = Math.floor((0 + SLICE / 2) / SLICE), pegAt = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / DURATION), deg = end * easeOut(t);
      set(deg);
      const k = Math.floor((deg + SLICE / 2) / SLICE);
      if (k !== peg) { peg = k; if (sound && now - pegAt >= PEG_GAP) { pegAt = now; playSound('peg'); } }
      if (t < 1) raf.current = requestAnimationFrame(step); else land();
    };
    raf.current = requestAnimationFrame(step);
  };

  if (!full) {
    return (
      <div className="card spin-slim" role="group" aria-label="Daily spin">
        <span className="spin-mini" aria-hidden="true" />
        <span className="spin-slim-label">Today’s spin</span>
        <b className={`spin-slim-won ${kept!.won}`}>{wonText(kept!)}</b>
      </div>
    );
  }
  const shown = live?.spin;
  const result = live?.phase === 'result' && shown;
  return (
    <section className="card spin-card" aria-label="Daily spin">
      <div className="spin-head">
        <div>
          <h2>Daily spin</h2>
          <span className="small muted spin-sub">Points or a ticket, once a day</span>
        </div>
        <span className="spin-acts">
          {!live && <button type="button" className="spin-hide" aria-expanded={true} aria-label="Hide daily spin" onClick={() => hide(true)}><Icon name="chev-down" size={18} sw={2} className="flip" /></button>}
          <button type="button" className="spin-odds-btn" onClick={() => setOdds(true)}>Odds<Icon name="chev-right" size={16} sw={2.25} /></button>
        </span>
      </div>
      <div className={`spin-stage${live ? '' : ' ready'}`} data-landed={result ? live.slice : undefined} onClick={live ? undefined : spin}>
        {learned && <WheelArt w={learned.wheel} turn={turn} landed={result ? live.slice : null} />}
      </div>
      <div className="spin-foot" aria-live="polite">
        {result ? (
          <>
            <b className={`spin-won ${shown.won}`}>{shown.won === 'points' ? pointsText(shown.pts) : `${PRIZE_NAME[shown.won]}!`}</b>
            <span className="small muted">Next spin tomorrow</span>
          </>
        ) : null}
      </div>
      {result
        ? <button type="button" className="primary wide spin-go" onClick={() => setLive(null)}>Nice</button>
        : <button type="button" className="primary wide spin-go" disabled={!!live || seedKey === undefined || !learned} onClick={spin}>{live ? 'Spinning…' : 'Spin'}</button>}
      {odds && learned && <OddsSheet wheel={learned.wheel} target={learned.target} onClose={() => setOdds(false)} />}
    </section>
  );
}

const pct = (p: number) => (p > 0 && p < 0.001 ? '<0.1%' : `${(p * 100).toFixed(1)}%`);
const LABEL: Record<PrizeKind, (w: Wheel) => string> = {
  lo: (w) => pointsText(w.prizes.lo.points), one: (w) => pointsText(w.prizes.one.points), mid: (w) => pointsText(w.prizes.mid.points),
  top: (w) => pointsText(w.prizes.top.points), buddy: () => PRIZE_NAME.buddy, acc: () => PRIZE_NAME.acc,
};
const NOTE: Partial<Record<PrizeKind, string>> = { buddy: `A free Buddies pull, worth ${PULL.buddy} points`, acc: `A free Accessories pull, worth ${PULL.acc} points` };

/** Each prize and its chance, and where the average comes from. */
function OddsSheet({ wheel, target, onClose }: { wheel: Wheel; target: ReturnType<typeof wheelOf>['target']; onClose: () => void }) {
  const one = (x: number) => x.toLocaleString('en-US', { maximumFractionDigits: 1 });
  return (
    <StatsSheet title="Daily spin odds" onClose={onClose}>
      <p className="st-sub">A spin averages <b>{one(wheel.ev)} points</b></p>
      <ul className="spin-odds" aria-label="Prizes">
        {ORDER.map((k) => {
          const slices = SLICES.filter((s) => s === k).length;
          return (
            <li key={k}>
              <i className={`spin-swatch ${k}`} aria-hidden="true" />
              <span className="spin-odds-what"><b>{LABEL[k](wheel)}</b>{(NOTE[k] || slices > 1) && <span className="small muted">{NOTE[k] ?? `${slices} slices`}</span>}</span>
              <b className="spin-odds-p">{pct(wheel.prizes[k].p)}</b>
            </li>
          );
        })}
      </ul>
      <p className="small muted">
        {target.learned
          ? <>That’s a seventh of your average session over the last {WINDOW_DAYS / 7} weeks ({one(target.perSession)} points, {n(target.sessions)} sessions), so a week of spins is worth about one more session.</>
          : <>That’s a seventh of a 15-set session ({FALLBACK_SESSION} points) until you’ve logged {MIN_SESSIONS} sessions in {WINDOW_DAYS / 7} weeks; then it’s learned from yours.</>}
        {' '}Tickets count at their pull’s price. The slices are all one size; these are the real odds.
      </p>
      <p className="small muted">One spin a day. A missed day doesn’t carry over.</p>
    </StatsSheet>
  );
}

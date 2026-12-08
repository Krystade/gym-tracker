import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { REACTION_KEYS, REACTIONS, type ReactionKey } from '../domain/messages';
import { placeMenu, type Placed } from './bubbleLayout';
import { Icon, type IconName } from './icons';

/** How much a held bubble has grown (styles.css .bubble[data-pressing] and .bm-lift); none under reduced motion. */
const LIFT = 1.04;
const still = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export interface MenuAction { label: string; icon: IconName; onClick: () => void; pressed?: boolean }

/**
 * A bubble held down (owner's mockup A, 2026-12-07, as iMessage does it): the rest of the sheet dims under an opaque-ish scrim
 * (no blur: it doesn't render reliably), the bubble shows lifted above it where it was, the six reactions on a pill above it
 * (yours on the accent) and its actions below (Reply, then Copy or Favourite), each with its icon on the right. Near the top or the
 * foot of the sheet the bar and menu go the other way round it, and a bubble with no room is moved (ui/bubbleLayout placeMenu),
 * always inside the sheet's part of the screen, which the keyboard already shortens. A tap on the scrim, Escape, or any choice
 * closes it. Opened from the keyboard (`focus`), the first reaction (or yours) takes focus, and it goes back on close.
 */
export function BubbleMenu({ sheet, li, mine, bubbleClass, body, current, actions, focus, onReact, onClose }: {
  sheet: HTMLElement; li: HTMLElement; mine: boolean; bubbleClass: string; body: ReactNode; current: string | undefined;
  actions: MenuAction[]; focus: boolean; onReact: (k: ReactionKey) => void; onClose: () => void;
}) {
  const [at, setAt] = useState<(Placed & { clone: CSSProperties }) | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const s = sheet.getBoundingClientRect(), cs = getComputedStyle(sheet), r = li.getBoundingClientRect();
    // The bubble's box as laid out (its computed size: a hold may have it part way grown, about its outer side's middle, which
    // stays put; and unrounded, as offsetWidth isn't, so the copy's words wrap as the bubble's do), and as it shows lifted: grown
    // by `lift` about the same point. Placed by the lifted box, in the sheet's coordinates.
    const ls = getComputedStyle(li), w = parseFloat(ls.width), h = parseFloat(ls.height), cy = (r.top + r.bottom) / 2 - s.top;
    const lift = still() ? 1 : LIFT, vw = w * lift, vh = h * lift;
    const area = { top: 8, bottom: s.height - parseFloat(cs.paddingBottom), left: parseFloat(cs.paddingLeft), right: s.width - parseFloat(cs.paddingRight) };
    const p = placeMenu(area, { top: cy - vh / 2, left: mine ? r.right - s.left - vw : r.left - s.left, width: vw, height: vh }, mine, actions.length);
    // The lifted copy: laid out at its own size (cut to the room left, when there's none), grown about its outer side's middle.
    const shown = p.bubble.height / lift;
    setAt({ ...p, clone: {
      top: p.bubble.top + (p.bubble.height - shown) / 2, width: w, maxHeight: shown, scale: String(lift),
      ...(mine ? { right: s.width - (p.bubble.left + vw) } : { left: p.bubble.left }),
    } });
  }, [sheet, li, mine, actions.length]);
  useEffect(() => {
    if (!focus || !at) return;
    const back = document.activeElement as HTMLElement | null;
    (bar.current?.querySelector<HTMLElement>('[aria-pressed=true]') ?? bar.current?.querySelector<HTMLElement>('button'))?.focus();
    return () => { back?.focus?.(); };
  }, [focus, !!at]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="bm-layer" role="dialog" aria-label="React or reply" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <div className="bm-scrim" aria-hidden="true" onClick={onClose} />
      {at && (<>
        {/* The bubble itself, lifted: its box as laid out, grown about its outer side, cut short only when there's no room. */}
        <div className={`${bubbleClass} bm-lift`} aria-hidden="true" style={at.clone}>{body}</div>
        <div ref={bar} className={`bm-bar${mine ? ' mine' : ''}`} role="group" aria-label="Reactions" style={{ top: at.bar.top, left: at.bar.left }}>
          {REACTION_KEYS.map((k) => (
            <button key={k} type="button" className="bm-react" aria-pressed={current === k} aria-label={`${REACTIONS[k].emoji} ${REACTIONS[k].label}`} onClick={() => onReact(k)}>
              <span aria-hidden="true">{REACTIONS[k].emoji}</span>
            </button>
          ))}
        </div>
        <div className={`bm-menu${mine ? ' mine' : ''}`} role="group" aria-label="Actions" style={{ top: at.menu.top, left: at.menu.left }}>
          {actions.map((a) => (
            <button key={a.label} type="button" className="bm-item" aria-pressed={a.pressed} onClick={a.onClick}>
              <span>{a.label}</span><Icon name={a.icon} size={20} />
            </button>
          ))}
        </div>
      </>)}
    </div>
  );
}

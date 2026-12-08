import { useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { testBannerText, type TestResult } from '../domain/testResult';
import { Icon } from './icons';

// A test set's result (owner, 2026-12-07, the mockup's option B): a banner at the top, under the notch, for about 6 s, then it
// slides away; a tap keeps it until its × puts it away. "+1 · Test done · Incline DB Curl · e1RM 43 lb (was 40) · next time
// 30 × 8+": the set's points, the test's reading against the recent best, and next time's target (domain/testResult). It takes
// taps on itself only; under reduced motion it comes and goes without sliding, its bar still.

/** How long it stays unless tapped. */
export const TEST_BANNER_FOR = 6_000;

let shown: { r: TestResult; id: number } | null = null;
let ids = 0;
const subs = new Set<() => void>();
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const set = (v: typeof shown) => { shown = v; for (const f of subs) f(); };

/** A test set just logged: its banner, in place of any still up. */
export const showTestBanner = (r: TestResult) => set({ r, id: ++ids });

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function TestBanner() {
  const s = useSyncExternalStore(subscribe, () => shown);
  return s ? createPortal(<Banner key={s.id} r={s.r} />, document.body) : null;
}

function Banner({ r }: { r: TestResult }) {
  const [pinned, setPinned] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const close = () => set(null);
  const leave = () => (reduced() ? close() : setLeaving(true));
  useEffect(() => {
    if (pinned) return;
    const t = window.setTimeout(leave, TEST_BANNER_FOR);
    return () => clearTimeout(t);
  }, [pinned]);
  const t = testBannerText(r);
  const body = (
    <>
      {t.big && <span className={`tb-big ${t.tone}`} aria-label={t.tone === 'same' ? 'e1RM unchanged' : `e1RM ${t.tone === 'up' ? 'up' : 'down'} ${t.big.slice(1)} lb`}>{t.big}</span>}
      <span className="tb-words">
        <b>{t.title}</b>
        {t.detail && <span className="tb-detail">{t.detail}</span>}
        {!pinned && <span className="tb-bar" aria-hidden="true"><i style={{ animationDuration: `${TEST_BANNER_FOR}ms` }} /></span>}
      </span>
    </>
  );
  return (
    <div className={`test-banner${leaving ? ' leaving' : ''}${pinned ? ' pinned' : ''}`} role="status" aria-label="Test result"
      onAnimationEnd={(e) => { if (leaving && e.target === e.currentTarget) close(); }}>
      {pinned ? (
        <>
          <div className="tb-body">{body}</div>
          <button type="button" className="tb-close" aria-label="Dismiss test result" onClick={close}><Icon name="close" size={20} sw={2.25} /></button>
        </>
      ) : (
        <button type="button" className="tb-body" aria-label={`${t.title}${t.detail ? ` · ${t.detail}` : ''}: keep it`} onClick={() => { setLeaving(false); setPinned(true); }}>{body}</button>
      )}
    </div>
  );
}

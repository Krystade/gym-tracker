import { addDays } from '../domain/analytics';
import { FRAMINGS, PHOTO_EVERY, PHOTO_EVERY_DEFAULT, PHOTO_SNOOZE, type Framing, type PhotoEvery } from '../domain/photos';
import { getPref, setPref } from './prefs';

// The photo-day line on Today (plan S6, domain/photos photoDayDue), kept per profile on this phone (state/prefs): how often, picked
// on Photos, and "Not now". No push: it's a line he sees when he opens the app.

const EVERY = 'photos:every', SNOOZE = 'photos:snooze';

/** Told when "Not now" or how often changes, so the icon badge's count goes with the line (state/useGlance). */
const subs = new Set<() => void>();
const changed = () => { for (const f of subs) f(); };
export const onPhotoDay = (f: () => void): (() => void) => { subs.add(f); return () => { subs.delete(f); }; };

export function photoEvery(owner: string): PhotoEvery {
  const v = getPref<number>(owner, EVERY);
  return (PHOTO_EVERY as readonly number[]).includes(v ?? -1) ? (v as PhotoEvery) : PHOTO_EVERY_DEFAULT;
}
export const setPhotoEvery = (owner: string, every: PhotoEvery) => { setPref(owner, EVERY, every === PHOTO_EVERY_DEFAULT ? undefined : every); changed(); };
/** "Not now": the line stays away PHOTO_SNOOZE days, or till today's photos are in (then it's not due anyway). */
export const snoozePhotoDay = (owner: string, today: string) => { setPref(owner, SNOOZE, addDays(today, PHOTO_SNOOZE)); changed(); };
export const photoDaySnoozed = (owner: string): string | undefined => getPref<string>(owner, SNOOZE);

/** Full body or Upper body (domain/photos FRAMINGS), as he last recorded: per profile, as each one's mirror is its own. */
const FRAMING = 'photos:framing';
export function photoFraming(owner: string): Framing {
  const v = getPref<string>(owner, FRAMING);
  return FRAMINGS.find((f) => f === v) ?? 'full';
}
export const setPhotoFraming = (owner: string, f: Framing) => setPref(owner, FRAMING, f === 'full' ? undefined : f);

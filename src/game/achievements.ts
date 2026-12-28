/**
 * Achievements: a read-only badge collection per pet (docs/specs/achievements.md). Badges are
 * awarded from existing save data and grant a one-off Pawprints reward when first earned. IDs are permanent:
 * once earned they are never removed, even if progress later falls.
 */
import type { SaveState } from './state';
import { levelFromXp } from './bond';
import { dayIndex } from '../platform/clock';

export interface AchievementDef {
  id: string;
  title: string;
  description: string;
  target: number;
  value: (save: Readonly<SaveState>) => number;
  tier?: 'bronze' | 'silver' | 'gold';
  /** Pawprints granted once, when the badge is first earned (never removed again). */
  reward: number;
}

/**
 * Largest number of distinct ritual-stamped days within any one Mon–Sun calendar week.
 * Only valid `YYYY-MM-DD` strings count (UTC ISO round-trip rejects impossible dates such as
 * 2026-02-30 or month 13); duplicates collapse; grouping uses UTC Monday arithmetic so DST and
 * timezone shifts cannot split a week. Memoized by `stamps` array identity + length (the writer
 * only appends); week summaries are never persisted.
 */
let weekMemo: { stamps: string[] | null; len: number; best: number } = { stamps: null, len: -1, best: 0 };

function bestCalendarWeek(save: Readonly<SaveState>): number {
  const stamps = Array.isArray(save.stamps) ? save.stamps : [];
  if (weekMemo.stamps === stamps && weekMemo.len === stamps.length) return weekMemo.best;
  const seen = new Set<number>();
  for (const s of stamps) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) continue;
    const idx = dayIndex(s);
    if (!Number.isFinite(idx)) continue;
    if (new Date(idx * 86400000).toISOString().slice(0, 10) !== s) continue;
    seen.add(idx);
  }
  const groups = new Map<number, number>();
  for (const idx of seen) {
    const monday = idx - ((new Date(idx * 86400000).getUTCDay() + 6) % 7);
    groups.set(monday, (groups.get(monday) ?? 0) + 1);
  }
  let best = 0;
  for (const n of groups.values()) if (n > best) best = n;
  weekMemo = { stamps, len: stamps.length, best };
  return best;
}

/** A celebrated date counts only when it is a 4-digit year string (Christmas never counts). */
const isYear = (s: string): boolean => /^\d{4}$/.test(s);

/** One ordered catalog. Order is the display order and the award-pass order. */
export const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'first-feed', title: 'First Bite', description: 'Finish feeding your pet once.', target: 1, tier: 'bronze', reward: 10, value: (s) => s.stats.feeds },
  { id: 'feeds-50', title: 'Well Fed', description: 'Finish feeding 50 times.', target: 50, tier: 'gold', reward: 50, value: (s) => s.stats.feeds },
  { id: 'first-nap', title: 'Tucked In', description: 'Tuck your pet in for a nap.', target: 1, reward: 10, value: (s) => s.stats.naps },
  { id: 'cuddle-60', title: 'Cuddle Time', description: '60 seconds cuddling total.', target: 60, reward: 15, value: (s) => s.stats.cuddleSec },
  { id: 'first-snap', title: 'Picture Perfect', description: 'Take and save your first Moment.', target: 1, reward: 15, value: (s) => s.stats.snaps },
  { id: 'laser-10', title: 'Dot Chaser', description: 'Score 60 in Firefly Chase.', target: 60, reward: 20, value: (s) => s.stats.laserBest },
  { id: 'streak-7', title: 'Warm Welcome', description: 'Reach a 7-day visit streak.', target: 7, reward: 25, value: (s) => s.streak.best },
  { id: 'ritual-full-week', title: 'Full Calendar', description: 'A Daily Ritual stamp on every day of one Mon–Sun week.', target: 7, reward: 30, value: bestCalendarWeek },
  { id: 'bond-5', title: 'Growing Close', description: 'Bond level 5.', target: 5, tier: 'bronze', reward: 25, value: (s) => levelFromXp(s.bondXp) },
  { id: 'bond-10', title: 'Best Friends', description: 'Bond level 10.', target: 10, tier: 'silver', reward: 40, value: (s) => levelFromXp(s.bondXp) },
  { id: 'bond-20', title: 'Kindred Spirits', description: 'Bond level 20.', target: 20, tier: 'gold', reward: 75, value: (s) => levelFromXp(s.bondXp) },
  { id: 'first-celebration', title: 'Special Day', description: 'Celebrate a Birthday or Gotcha Day.', target: 1, reward: 20, value: (s) => (isYear(s.celebrated.birthday) || isYear(s.celebrated.gotcha) ? 1 : 0) },
];

/** Toast text for one award pass: a single badge names it, a batch only counts. */
export function unlockToastText(defs: AchievementDef[]): string {
  const paws = defs.reduce((sum, d) => sum + d.reward, 0);
  const bonus = paws > 0 ? ` · +${paws} Pawprints` : '';
  return (defs.length === 1 ? `Achievement unlocked: ${defs[0].title}` : `${defs.length} achievements unlocked`) + bonus;
}
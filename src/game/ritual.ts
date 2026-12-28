import { dayIndex, weekKey } from '../platform/clock';

export type RitualKind = 'feedFav' | 'feedAny' | 'snap' | 'play' | 'cuddle' | 'nap' | 'laser';

export interface RitualTask {
  id: RitualKind;
  progress: number;
  target: number;
  done: boolean;
}

export interface RitualState {
  day: string;
  tasks: RitualTask[];
  bonusClaimed: boolean;
}

export interface StreakState {
  count: number;
  lastDay: string | null;
  graceWeek: string;
  graceLeft: number;
  best: number;
}

export const GRACE_PER_WEEK = 2;

interface PoolEntry {
  id: RitualKind;
  target: number;
  label: (name: string, food: string) => string;
  unit?: string;
}

export const POOL: PoolEntry[] = [
  { id: 'feedFav', target: 1, label: (n, f) => `Feed ${n} her favourite: ${f}` },
  { id: 'feedAny', target: 1, label: (n) => `Give ${n} a meal` },
  { id: 'snap', target: 1, label: () => 'Snap a Moment' },
  { id: 'play', target: 30, label: () => 'Play for 30 seconds', unit: 's' },
  { id: 'cuddle', target: 10, label: () => 'Cuddle for 10 seconds', unit: 's' },
  { id: 'nap', target: 1, label: (n) => `Tuck ${n} in for a nap` },
  { id: 'laser', target: 1, label: () => 'Play a round with the laser pointer' },
];

export function labelFor(id: RitualKind, name: string, food: string, possessive = 'her'): string {
  const e = POOL.find((p) => p.id === id);
  return (e ? e.label(name, food) : id).replace(' her favourite', ` ${possessive} favourite`);
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tasks that need a toy are not handed out: a toy can run out. */
const needsToy = (id: RitualKind): boolean => id === 'play' || id === 'laser';
/** Swap a task that was handed out before toys were tickets and can no longer be done. */
export function swapToyTasks(r: RitualState, can: (id: RitualKind) => boolean): void {
  for (const t of r.tasks) {
    if (t.done || !needsToy(t.id) || can(t.id)) continue;
    const next = POOL.find((p) => !needsToy(p.id) && !r.tasks.some((o) => o.id === p.id) && !(p.id.startsWith('feed') && r.tasks.some((o) => o.id.startsWith('feed'))));
    if (next) Object.assign(t, { id: next.id, progress: 0, target: next.target });
  }
}

export function generateRitual(day: string, petId: string): RitualState {
  const rand = rng(hash(`${day}:${petId}`));
  // always at least one "cheap" task so a 60-second visit completes the ritual
  const pool = POOL.filter((p) => !needsToy(p.id));
  const picked: PoolEntry[] = [];
  while (picked.length < 3 && pool.length) {
    const i = Math.floor(rand() * pool.length);
    const e = pool.splice(i, 1)[0]!;
    // feedAny and feedFav are mutually exclusive
    if (e.id === 'feedAny' && picked.some((p) => p.id === 'feedFav')) continue;
    if (e.id === 'feedFav' && picked.some((p) => p.id === 'feedAny')) continue;
    picked.push(e);
  }
  return {
    day,
    tasks: picked.map((p) => ({ id: p.id, progress: 0, target: p.target, done: false })),
    bonusClaimed: false,
  };
}

export const newStreak = (): StreakState => ({ count: 0, lastDay: null, graceWeek: '', graceLeft: GRACE_PER_WEEK, best: 0 });

/** Register a "present today" day in the streak. Returns the grace days used (0 if none). */
export function touchStreak(s: StreakState, day: string, date: Date): { changed: boolean; graceUsed: number; softened: boolean } {
  const wk = weekKey(date);
  if (s.graceWeek !== wk) {
    s.graceWeek = wk;
    s.graceLeft = GRACE_PER_WEEK;
  }
  if (s.lastDay === day) return { changed: false, graceUsed: 0, softened: false };
  if (!s.lastDay) {
    s.count = 1;
    s.lastDay = day;
    s.best = Math.max(s.best, 1);
    return { changed: true, graceUsed: 0, softened: false };
  }
  const gap = dayIndex(day) - dayIndex(s.lastDay);
  let graceUsed = 0;
  let softened = false;
  if (gap <= 1) {
    s.count += 1;
  } else {
    const missed = gap - 1;
    if (missed <= s.graceLeft) {
      s.graceLeft -= missed;
      graceUsed = missed;
      s.count += 1;
    } else {
      // never a harsh reset: the flame halves rather than going out
      s.count = Math.max(1, Math.floor(s.count / 2));
      softened = true;
    }
  }
  s.lastDay = day;
  s.best = Math.max(s.best, s.count);
  return { changed: true, graceUsed, softened };
}

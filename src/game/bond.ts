export const MAX_LEVEL = 20;
const BASE = 80;

/** Cumulative XP needed to *reach* a level (level 1 = 0). Soft curve. */
export function xpForLevel(level: number): number {
  if (level <= 1) return 0;
  return Math.round(BASE * Math.pow(level - 1, 1.42));
}

export function levelFromXp(xp: number): number {
  let l = 1;
  while (l < MAX_LEVEL && xp >= xpForLevel(l + 1)) l++;
  return l;
}

export function levelProgress(xp: number): { level: number; frac: number; into: number; need: number } {
  const level = levelFromXp(xp);
  if (level >= MAX_LEVEL) return { level, frac: 1, into: 0, need: 0 };
  const a = xpForLevel(level);
  const b = xpForLevel(level + 1);
  return { level, frac: (xp - a) / (b - a), into: xp - a, need: b - a };
}

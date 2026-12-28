import { queryFlag } from '../platform/clock';
import type { PetData } from '../types';

export interface SeasonInfo {
  christmas: boolean;
  /** Dec 24-26: the big greeting */
  christmasDays: boolean;
  birthday: boolean;
  gotcha: boolean;
  age: number | null;
  gotchaYears: number | null;
}

function parseMD(s: string | undefined): { y: number; m: number; d: number } | null {
  if (!s) return null;
  const [y, m, d] = s.split('-').map(Number);
  if (!y || !m || !d) return null;
  return { y, m, d };
}

/** True only for a real calendar date (rejects e.g. 2020-02-30). Celebration parsing keeps using parseMD alone. */
function isValidYMD(y: number, m: number, d: number): boolean {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d) || m < 1 || m > 12 || d < 1) return false;
  const days = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (m === 2 && ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0)) days[1] = 29;
  return d <= days[m - 1]!;
}

export function seasonOf(date: Date, pet?: PetData): SeasonInfo {
  const m = date.getMonth() + 1;
  const d = date.getDate();
  const flag = queryFlag('season');
  let christmas = (m === 12 && d >= 1) || (m === 1 && d <= 5);
  if (flag === 'xmas') christmas = true;
  if (flag === 'none') christmas = false;
  const christmasDays = christmas && m === 12 && d >= 24 && d <= 26;
  const b = parseMD(pet?.birthday);
  const g = parseMD(pet?.gotchaDay);
  const birthday = !!b && b.m === m && b.d === d;
  const gotcha = !!g && g.m === m && g.d === d;
  return {
    christmas,
    christmasDays: christmasDays || (flag === 'xmas' && !christmasDays && false),
    birthday,
    gotcha,
    age: b ? date.getFullYear() - b.y : null,
    gotchaYears: g ? date.getFullYear() - g.y : null,
  };
}

export function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] ?? s[v] ?? s[0]!);
}

/** Completed years since `pet.birthday`; null for missing/invalid/future birthdays. Never inferred from gotchaDay. */
export function ageYearsFromBirthday(pet: PetData, now: Date): number | null {
  const b = parseMD(pet.birthday);
  if (!b || !isValidYMD(b.y, b.m, b.d)) return null;
  let years = now.getFullYear() - b.y;
  if (now.getMonth() + 1 < b.m || (now.getMonth() + 1 === b.m && now.getDate() < b.d)) years -= 1;
  return years >= 0 ? years : null;
}

export function ageText(pet: PetData, now: Date): string | null {
  const years = ageYearsFromBirthday(pet, now);
  if (years === null) return null;
  return years >= 1 ? `${years} year${years === 1 ? '' : 's'} old` : 'a kitten';
}

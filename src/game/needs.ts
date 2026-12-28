import { NEED_KEYS, type NeedKey, type Needs, type PetTraits } from '../types';

export const BASE_RATES: Record<NeedKey, number> = {
  hunger: 6,
  energy: 4,
  fun: 5,
  affection: 4,
};

export const MAX_CATCHUP_HOURS = 24;
const FLOOR = 4; // she never hits absolute zero: only mopey

export function ratesFor(traits: PetTraits): Record<NeedKey, number> {
  const k = (v: number): number => v / 100;
  return {
    hunger: BASE_RATES.hunger * (0.7 + k(traits.appetite) * 0.65),
    energy: BASE_RATES.energy * (0.75 + k(traits.energy) * 0.6),
    fun: BASE_RATES.fun * (0.75 + k(traits.curiosity) * 0.5),
    affection: BASE_RATES.affection * (0.7 + k(traits.affection) * 0.7),
  };
}

export const fullNeeds = (): Needs => ({ hunger: 80, energy: 85, fun: 75, affection: 70 });

export const clamp = (v: number, lo = 0, hi = 100): number => Math.min(hi, Math.max(lo, v));

export interface AdvanceOpts {
  napping?: boolean;
  playing?: boolean;
}

/** Advance needs by dtHours of decay. Mutates and returns `needs`. */
export function advanceNeeds(needs: Needs, traits: PetTraits, dtHours: number, opts: AdvanceOpts = {}): Needs {
  const dt = Math.min(Math.max(dtHours, 0), MAX_CATCHUP_HOURS);
  if (dt <= 0) return needs;
  const r = ratesFor(traits);
  for (const k of NEED_KEYS) {
    let rate = r[k];
    if (k === 'energy') {
      if (opts.napping) rate = 0;
      else if (opts.playing) rate *= 2.2;
    }
    if (opts.napping && k !== 'energy') rate *= 0.4;
    needs[k] = clamp(needs[k] - rate * dt, FLOOR, 100);
  }
  return needs;
}

export function lowestNeed(n: Needs): { key: NeedKey; value: number } {
  let best: NeedKey = 'hunger';
  for (const k of NEED_KEYS) if (n[k] < n[best]) best = k;
  return { key: best, value: n[best] };
}

export function averageNeeds(n: Needs): number {
  return NEED_KEYS.reduce((s, k) => s + n[k], 0) / NEED_KEYS.length;
}

export type MoodKind = 'blissful' | 'content' | 'peckish' | 'bored' | 'clingy' | 'sleepy' | 'mopey' | 'dreaming' | 'zoomies';

export function moodOf(n: Needs, napping: boolean): { kind: MoodKind; word: string } {
  if (napping) return { kind: 'dreaming', word: 'Dreaming' };
  const avg = averageNeeds(n);
  const low = lowestNeed(n);
  if (avg < 32) return { kind: 'mopey', word: 'Mopey' };
  if (low.value < 30) {
    switch (low.key) {
      case 'hunger':
        return { kind: 'peckish', word: 'Peckish' };
      case 'fun':
        return { kind: 'bored', word: 'Bored' };
      case 'affection':
        return { kind: 'clingy', word: 'Clingy' };
      case 'energy':
        return { kind: 'sleepy', word: 'Sleepy' };
    }
  }
  if (avg > 86) return { kind: 'blissful', word: 'Blissful' };
  return { kind: 'content', word: 'Content' };
}

/** 0 (miserable) .. 1 (ecstatic): drives tail height etc. */
export function happiness(n: Needs): number {
  return clamp(averageNeeds(n) / 100, 0, 1);
}

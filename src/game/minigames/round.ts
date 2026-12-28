import type { ToyDef } from '../toys';
import type { CatActor, Pt, Stage, View } from './stage';

/** Points and playing time of one round. Every success has a key and counts once. */
export class Score {
  points = 0; hits = 0; engaged = 0;
  private keys = new Set<string>();
  private until = 0;
  hit(key: string, points: number): boolean {
    if (this.keys.has(key)) return false;
    this.keys.add(key); this.points += points; if (points > 0) this.hits++; return true;
  }
  /** the player did something on purpose: the next three seconds count as playing */
  act(): void { this.until = 180; }
  tick(): void { if (this.until > 0) { this.until--; this.engaged++; } }
}

export interface Cue { soft(): void; good(): void; great(): void; miss(): void; note(n: number): void; thud(): void }
export interface Env {
  stage: Stage; cat: CatActor; toy: ToyDef; score: Score; cue: Cue;
  /** repeatable random numbers for this round */
  rnd: () => number;
  /** layer for a game's own buttons and markers; empty and tap-through at first */
  ui: HTMLElement; low: HTMLElement;
  /** calmer pictures were asked for in the phone's settings */
  calm: boolean;
  /** the short instruction above the thumb */
  say(text: string, hot?: boolean): void;
  pause(on: boolean, sheet?: boolean): void;
}
/** One game. The host owns the clock, the toy, the pay and the screen; a round only plays. */
export interface Round {
  readonly ticks: number;
  /** one sixtieth of a second */
  step(n: number): void;
  /** per picture */
  draw(dt: number, t: number): void;
  hud(n: number): { main: string; sub: string; bar: number };
  down?(p: Pt, n: number): void;
  move?(p: Pt, n: number): void;
  up?(p: Pt, tap: boolean, n: number): void;
  /** the finger was lost, or the round was paused */
  drop?(): void;
  /** 0-100 */
  raw(): number;
  won(): boolean;
  lines(): [string, string][];
  dispose?(): void;
}
export interface GameModule { view: View; night?: boolean; mat?: { w: number; d: number }; how(toy: ToyDef): [string, string][]; make(env: Env): Round }

export function seeded(seed: number): () => number {
  let a = seed | 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const shuffle = <T>(l: readonly T[], r: () => number): T[] => { const o = [...l]; for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [o[i], o[j]] = [o[j]!, o[i]!]; } return o; };

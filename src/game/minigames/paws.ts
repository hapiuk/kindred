import { Vector3 } from 'three';
import { Joinery } from '../../scene/dressing';
import { h, sprite } from '../../ui/dom';
import { shuffle, type Env, type GameModule, type Round } from './round';

const TURN = 540, TURNS = 6, SIZES = [2, 2, 3, 3, 4, 4], SHOW = 36, SLOT = 42, COVER = 204, ASK = 240, CHECK = 480;
type Kind = 'bell' | 'lids' | 'star';
interface Turn { /** the answer, pads 0-8 */ want: number[]; /** lids: what is seen first, and the pair that trades places */ seen?: number[]; swap?: [number, number]; moon?: boolean }

/** Six turns for a toy, all decided before the round starts. */
export function deal(kind: Kind, r: () => number): Turn[] {
  const pick = (n: number): number => Math.floor(r() * n);
  if (kind === 'bell') {
    const phrase: number[] = []; while (phrase.length < 4) { const p = pick(9); if (p !== phrase.at(-1)) phrase.push(p); }
    return SIZES.map((n) => ({ want: phrase.slice(0, n) }));
  }
  if (kind === 'lids') {
    let last = '';
    return SIZES.map((n) => {
      for (let tries = 0; ; tries++) {
        const seen = shuffle([0, 1, 2, 3, 4, 5, 6, 7, 8], r).slice(0, n).sort(), edges: [number, number][] = [];
        for (let p = 0; p < 9; p++) if (p % 3 < 2 && seen.includes(p) !== seen.includes(p + 1)) edges.push([p, p + 1]);
        if (!edges.length) continue;
        const swap = edges[pick(edges.length)]!, want = seen.map((p) => p === swap[0] ? swap[1] : p === swap[1] ? swap[0] : p).sort(), key = want.join();
        if (key === last && tries < 50) continue;
        last = key; return { seen, swap, want };
      }
    });
  }
  const walks = (diagonal: boolean): number[][] => {
    const out: number[][] = [], near = (a: number, b: number): boolean => { const x = Math.abs(a % 3 - b % 3), y = Math.abs(Math.floor(a / 3) - Math.floor(b / 3)); return diagonal ? x === 1 && y === 1 : x + y === 1; };
    const grow = (w: number[]): void => { if (w.length === 4) { out.push(w); return; } for (let p = 0; p < 9; p++) if (!w.includes(p) && near(w.at(-1)!, p)) grow([...w, p]); };
    for (let p = 0; p < 9; p++) grow([p]); return out;
  };
  const a = walks(false), star = a[pick(a.length)]!, b = walks(true).filter((w) => w[0] !== star[0]), moon = b[pick(b.length)]!;
  return SIZES.map((n, i) => ({ want: (i % 2 ? moon : star).slice(0, n), moon: i % 2 === 1 }));
}

/** Paw Prints: the cat shows a pattern on nine felt pads, then you copy it. */
class Paws implements Round {
  readonly ticks = TURN * TURNS;
  private kind: Kind; private turns: Turn[]; private i = 0; private k = 0;
  private pads: HTMLButtonElement[]; private pips = h('div', { class: 'pads-pips' }); private tray: HTMLElement; private swapNote = h('small', { class: 'pads-swap' });
  private got: { pad: number; ok: boolean }[] = []; private right = 0; private perfect = 0; private gaze: number | null = null; private lit = '';

  constructor(private e: Env) {
    this.kind = e.toy.id === 'treat-puzzle' ? 'lids' : e.toy.id === 'star-chime' ? 'star' : 'bell'; this.turns = deal(this.kind, e.rnd);
    this.pads = Array.from({ length: 9 }, (_, p) => {
      const b = h('button', { type: 'button', class: `pad ${this.kind}`, 'aria-label': `Pad ${p + 1}` }, h('span', { class: 'pad-art' }), h('i', null, String(p + 1))) as HTMLButtonElement;
      let held = false; const go = (): void => this.tap(p);
      b.addEventListener('pointerdown', (ev) => { ev.preventDefault(); held = this.asking; }); b.addEventListener('pointerleave', () => { held = false; }); b.addEventListener('pointerup', () => { if (held) go(); held = false; });
      b.addEventListener('keydown', (ev) => { if ((ev.key === 'Enter' || ev.key === ' ') && !ev.repeat) { ev.preventDefault(); go(); } }); return b;
    });
    this.tray = h('div', { class: 'pads' }, this.pips, h('div', { class: 'pads-grid' }, this.pads), this.swapNote); e.low.append(this.tray); e.low.classList.add('tall');
    const j = new Joinery(); // a low toy shelf the cat leans over
    j.box('#a9714a', 0, 0.05, 0.52, 1.7, 0.1, 0.2).box('#c08a5c', 0, 0.108, 0.52, 1.76, 0.022, 0.24); for (const [x, c] of [[-0.62, '#e79aa8'], [-0.3, '#f2c14e'], [0.34, '#8fb7c9'], [0.66, '#a9a3ff']] as const) j.blob(c, x, 0.155, 0.52, 0.09, 0.09, 0.09, 14);
    const m = j.mesh()!; m.castShadow = true; e.stage.props.add(m); e.cat.place(0, 0, 0); this.deal();
  }
  private get turn(): Turn { return this.turns[this.i]!; }
  private get asking(): boolean { return this.k >= ASK && this.k < CHECK && this.got.length < this.turn.want.length; }
  private deal(): void { this.got = []; this.lit = ''; this.gaze = null; this.draw9(); this.pipsUp(); this.swapNote.textContent = ''; }
  private pipsUp(): void { this.pips.replaceChildren(...this.turn.want.map((_, i) => { const g = this.got[i]; return h('span', { class: g ? g.ok ? 'yes' : 'no' : '' }); })); }

  private tap(p: number): void {
    if (!this.asking) return; const t = this.turn, i = this.got.length;
    if (this.kind === 'lids' && this.got.some((g) => g.pad === p)) return;
    const ok = this.kind === 'lids' ? t.want.includes(p) : t.want[i] === p; this.got.push({ pad: p, ok }); this.e.score.act(); this.gaze = p % 3;
    if (ok) { this.e.score.hit(`${this.i}:${i}`, 1); this.right++; this.e.cue.note(p); this.e.cat.pet.rig.tailBoost = 1; } else this.e.cue.miss();
    if (this.got.length === t.want.length && this.got.every((g) => g.ok)) { this.perfect++; this.e.cue.great(); if (!this.e.calm) this.e.cat.act('bat', 1); }
    this.pipsUp(); this.draw9();
  }
  /** Put the right picture on every pad for this moment. */
  private draw9(): void {
    const { k, kind } = this, t = this.turn, cls: string[][] = this.pads.map(() => []), txt: string[] = this.pads.map(() => ''), set = (p: number, c: string, s = ''): void => { cls[p]!.push(c); if (s) txt[p] = s; };
    const showing = k >= SHOW && k < COVER, slot = Math.floor((k - SHOW) / SLOT), at = slot - (4 - t.want.length), in32 = (k - SHOW) % SLOT < 32;
    if (kind === 'lids') {
      if (showing && k < 120) t.seen!.forEach((p) => set(p, 'open', 'food'));
      if (k >= 120 && k < ASK) t.swap!.forEach((p, i) => { set(p, 'mark'); if (k >= 162 && k < COVER) set(p, i ? 'swap-l' : 'swap-r'); });
    } else if (showing && at >= 0) t.want.forEach((p, i) => { if (kind === 'star' ? i <= at : i === at && in32) set(p, i === at && in32 ? 'on' : 'trail', String(i + 1)); });
    if (k >= ASK) this.got.forEach((g, i) => { if (kind === 'lids') set(g.pad, 'open', g.ok ? 'food' : 'none'); set(g.pad, g.ok ? 'yes' : 'no'); if (kind !== 'lids' && g.ok) txt[g.pad] = String(i + 1); });
    if (k >= CHECK) t.want.forEach((p, i) => { if (!(kind === 'lids' ? this.got.some((g) => g.pad === p) : this.got[i]?.ok)) set(p, 'was', kind === 'lids' ? 'food' : String(i + 1)); });
    const key = JSON.stringify([cls, txt, this.asking, this.i]); if (key === this.lit) return; this.lit = key;
    this.tray.classList.toggle('ask', this.asking); this.tray.classList.toggle('moon', !!t.moon);
    this.pads.forEach((b, p) => { b.className = `pad ${kind} ${cls[p]!.join(' ')}`; const art = b.firstElementChild as HTMLElement, s = txt[p]!; if (s === 'food') art.innerHTML = sprite('lg', 'food-biscuits'); else art.textContent = s === 'none' ? '' : s; });
  }

  step(n: number): void {
    const { cat, cue } = this.e, k = this.k = n % TURN; if (k === 0 && n) { this.i = n / TURN; this.deal(); }
    const t = this.turn, name = this.e.stage.pet.data.name;
    if (this.kind !== 'lids' && k >= SHOW && k < COVER && (k - SHOW) % SLOT === 0) { const at = (k - SHOW) / SLOT - (4 - t.want.length); if (at >= 0) { const p = t.want[at]!; this.gaze = p % 3; cue.note(p); cat.act('bat', 0.6); } }
    if (this.kind === 'lids' && k === 162) { cue.thud(); this.gaze = t.swap![0] % 3; }
    if (k === COVER) { this.gaze = null; cat.pet.rig.twitchEars(); if (this.kind === 'lids') this.swapNote.textContent = `Lids ${t.swap![0] + 1} and ${t.swap![1] + 1} swapped`; }
    if (k === CHECK) { this.gaze = null; if (this.got.length && this.got.every((g) => g.ok) && this.got.length === t.want.length) this.e.stage.effects.sparkle(new Vector3(0, 0.3, 0.4), 6, 0.5, 0.12); }
    this.draw9(); if (n === this.ticks - 1) return;
    const ask = this.kind === 'lids' ? `Your turn: find ${t.want.length} biscuits` : this.kind === 'star' ? `Your turn: the ${t.moon ? 'moon' : 'star'} trail` : 'Your turn: same order';
    this.e.say(k < COVER ? this.kind === 'lids' && k >= 120 ? 'Two lids trade places…' : this.kind === 'star' ? `Watch the ${t.moon ? 'moon' : 'star'} trail` : `Watch ${name}` : k < ASK ? 'Ready…' : k < CHECK ? this.got.length === t.want.length ? this.got.every((g) => g.ok) ? 'Perfect!' : 'Nearly!' : ask : this.got.length === t.want.length && this.got.every((g) => g.ok) ? 'Perfect!' : 'Here is the answer', k >= ASK && k < CHECK);
  }
  draw(): void { this.e.cat.look(this.gaze === null ? LOOK.set(0, 0.5, 2.6) : LOOK.set((this.gaze - 1) * 0.7, 0, 0.9)); }
  hud(n: number): { main: string; sub: string; bar: number } { const k = n % TURN; return { main: `${this.right} right, goal 12`, sub: `Turn ${this.i + 1} of ${TURNS}`, bar: k < ASK ? k / ASK : k < CHECK ? 1 - (k - ASK) / (CHECK - ASK) : 0 }; }
  raw(): number { return Math.floor(100 * this.right / 18); }
  won(): boolean { return this.right >= 12; }
  lines(): [string, string][] { return [[`${this.right} of 18`, 'right'], [`${this.perfect} of 6`, 'perfect turns']]; }
  dispose(): void { this.e.low.classList.remove('tall'); }
}
const LOOK = new Vector3();
export default {
  view: { w: 1.55, d: 0.95, z: 0.16, down: 26, top: 104, bottom: 392, tall: 0.55 }, mat: { w: 2.8, d: 1.9 },
  how: (toy) => toy.id === 'treat-puzzle' ? [[sprite('lg', 'food-biscuits'), 'See where the biscuits are'], ['<b class="play-glyph">⇄</b>', 'Two lids swap, then you find them']] : toy.id === 'star-chime' ? [['<b class="play-glyph">1 2 3</b>', 'Watch each trail grow by one'], ['<b class="play-glyph">★ ☾</b>', 'Star and moon take turns']] : [['<b class="play-glyph">1 2 3</b>', 'Watch and listen to the order'], ['<b class="play-glyph">?</b>', 'Tap the same pads back']],
  make: (e) => new Paws(e),
} satisfies GameModule;

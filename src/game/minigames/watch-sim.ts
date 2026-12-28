/** Night Watch without any pictures: six waves of mice, six patches, one cat. Whole numbers only, so a round plays the same everywhere. */
export type Lane = 0 | 1; // left, right
export type MouseKind = 'M' | 'F' | 'H' | 'C';
export type Tool = 'basket' | 'dish' | 'bell' | 'feather';
export type Call = 'left' | 'right' | 'tin';
export type Variant = 'plain' | 'lure' | 'clockwork';

export const WAVE = 2040, WAVES = 6, BISCUITS = 12, CAST = 60, REST = 480;
/** one step of the 0-100 path is this many units */
const D = 168;
const RESOLVE: Record<MouseKind, number> = { M: 2, F: 2, H: 5, C: 18 }, PACE: Record<MouseKind, number> = { M: 28, F: 40, H: 28, C: 20 };
export const TOOLS: Record<Tool, { name: string; cost: number; up: number; does: string; better: string }> = {
  basket: { name: 'Ball basket', cost: 4, up: 3, does: 'Flicks a ball at one mouse, again and again.', better: 'Flicks half as often again' },
  dish: { name: 'Splash dish', cost: 3, up: 2, does: 'Wet paws: every mouse here slows down.', better: 'They stay slow for longer' },
  bell: { name: 'Doorbell', cost: 5, up: 3, does: 'One ring startles every mouse here.', better: 'Rings more often' },
  feather: { name: 'Feather perch', cost: 6, up: 4, does: 'One big tickle, even under a lid.', better: 'An even bigger tickle' },
};
const EVERY: Record<Tool, [number, number]> = { basket: [45, 30], dish: [90, 90], bell: [120, 84], feather: [150, 150] };
/** which part of which lane a patch reaches: [lane or both, from, up to but not including] */
export const PADS: { name: string; x: number; y: number; lane: Lane | null; from: number; to: number }[] = [
  { name: 'Loft', x: 120, y: 72, lane: null, from: 0, to: 23 }, { name: 'Left window', x: 24, y: 120, lane: 0, from: 18, to: 60 }, { name: 'Right window', x: 216, y: 120, lane: 1, from: 18, to: 60 },
  { name: 'Rug', x: 120, y: 216, lane: null, from: 48, to: 79 }, { name: 'Left hearth', x: 24, y: 264, lane: 0, from: 68, to: 100 }, { name: 'Right hearth', x: 216, y: 264, lane: 1, from: 68, to: 100 },
];
export const CALLS: Record<Call, { lane: Lane | null; from: number; to: number }> = { left: { lane: 0, from: 25, to: 60 }, right: { lane: 1, from: 25, to: 60 }, tin: { lane: null, from: 60, to: 100 } };
/** the middle of the path at 0-100, on the 240 by 336 board */
export function along(lane: Lane, d: number): { x: number; y: number } {
  const x = lane ? 192 : 48; return d < 40 ? { x, y: 24 + d * 3.6 } : d < 60 ? { x: x + (120 - x) * (d - 40) / 20, y: 168 } : { x: 120, y: 168 + (d - 60) * 3.6 };
}

export interface Mouse { id: number; kind: MouseKind; wave: number; at: number; door: Lane; lane: Lane; leaf: boolean; gear: boolean; u: number; resolve: number; lid: number; slow: number; state: 'wait' | 'in' | 'shooed' | 'leaked' }
export interface Pad { tool: Tool; up: boolean; cool: number; strong: boolean }
export type Event = { t: 'shoo' | 'leak' | 'hit' | 'lid'; m: Mouse } | { t: 'fire'; pad: number; at: Mouse } | { t: 'paw'; call: Call; hits: number } | { t: 'wave'; n: number };

const TABLE: { a: string; b: string; side: Lane; gap: number; swap?: boolean }[] = [
  { a: 'MMM', b: 'MMM', side: 0, gap: 120 }, { a: 'MFMF', b: 'FMFM', side: 1, gap: 60 }, { a: 'MMMMM', b: 'MMMMM', side: 0, gap: 30 },
  { a: 'HMMFH', b: 'HFMFM', side: 1, gap: 60 }, { a: 'FFMMHF', b: 'MMHFFM', side: 0, gap: 60, swap: true }, { a: 'CMMHFFM', b: 'FHMFMHF', side: 0, gap: 60, swap: true },
];

export class Watch {
  n = 0; biscuits = BISCUITS; thread = 6; shooed = 0;
  readonly mice: Mouse[] = []; readonly pads: (Pad | null)[] = PADS.map(() => null);
  /** per wave: which window the lure hangs in (lure toy only) */
  readonly lure: Lane[] = [];
  cast: { call: Call; left: number } | null = null; cool = 0; casts = 0;
  points = 0; intercepts = 0; clean = 0; private assisted = new Set<number>(); private inWave: number[] = Array(WAVES).fill(0); private leaks: number[] = Array(WAVES).fill(0); private counted: number[] = Array(WAVES).fill(0);
  events: Event[] = [];

  readonly variant: Variant;

  constructor(variant: Variant, mirror: boolean) {
    this.variant = variant;
    TABLE.forEach((w, i) => {
      const flip = (l: Lane): Lane => (i && mirror ? 1 - l : l) as Lane;
      this.lure.push(flip(w.side)); let scouts = 0;
      [w.a, w.b].forEach((row, g) => [...row].forEach((c, k) => {
        const side = (g ? 1 - w.side : w.side) as Lane; let door = flip((w.swap && k % 2 ? 1 - side : side) as Lane), kind = c as MouseKind, at = i * WAVE + (g ? 720 : 180) + k * w.gap, gear = false;
        if (variant === 'clockwork' && i && !g && kind !== 'C' && scouts < 2) {
          const first = this.mice.find((m) => m.wave === i && m.gear); gear = true; kind = 'M'; scouts++;
          if (first) { door = (i % 2 ? first.door : 1 - first.door) as Lane; at = first.at + (i % 2 ? 30 : 0); } else door = flip(side); // waves 2, 4, 6 come as a pair; 3 and 5 split up
        }
        this.mice.push({ id: this.mice.length, kind, wave: i, at, door, lane: door, leaf: variant === 'lure' && i > 0 && g === 1 && k < 3, gear, u: 0, resolve: RESOLVE[kind], lid: kind === 'H' || kind === 'C' ? 2 : 0, slow: 0, state: 'wait' });
      }));
    });
  }
  get wave(): number { return Math.min(WAVES - 1, Math.floor(this.n / WAVE)); }
  get over(): boolean { return this.n >= WAVE * WAVES; }
  get raw(): number { return Math.max(0, Math.min(100, this.points + (this.intercepts ? Math.floor(10 * this.biscuits / BISCUITS) : 0))); }
  d(m: Mouse): number { return m.u / D; }
  private inside(m: Mouse, a: { lane: Lane | null; from: number; to: number }): boolean { return m.state === 'in' && (a.lane === null || a.lane === m.lane) && m.u >= a.from * D && m.u < Math.min(a.to, 100) * D; }

  // ---- what the player may do
  build(pad: number, tool: Tool): boolean { const c = TOOLS[tool].cost; if (this.pads[pad] || this.thread < c) return false; this.thread -= c; this.pads[pad] = { tool, up: false, cool: 0, strong: false }; return true; }
  upgrade(pad: number): boolean { const p = this.pads[pad]; if (!p || p.up || this.thread < TOOLS[p.tool].up) return false; this.thread -= TOOLS[p.tool].up; p.up = true; return true; }
  /** the lure can be moved until its group sets off */
  canLure(wave: number): boolean { return this.variant === 'lure' && wave > 0 && this.n < wave * WAVE + 720; }
  hang(wave: number, lane: Lane): boolean { if (!this.canLure(wave)) return false; this.lure[wave] = lane; return true; }
  pounce(call: Call): boolean { if (this.cast || this.cool > 0 || this.over) return false; this.cast = { call, left: CAST }; this.cool = REST; this.casts++; return true; }

  private take(m: Mouse, n: number, soft: boolean): void {
    if (soft && m.lid > 0) { if (!--m.lid) this.events.push({ t: 'lid', m }); return; }
    m.resolve -= n; this.events.push({ t: 'hit', m }); if (m.resolve > 0) return;
    m.state = 'shooed'; this.shooed++; this.inWave[m.wave]!++; if (this.shooed % 6 === 0) this.thread = Math.min(36, this.thread + 1); this.events.push({ t: 'shoo', m }); this.tally(m.wave);
  }
  private tally(w: number): void { if (!this.assisted.has(w)) return; this.points += this.inWave[w]! - this.counted[w]!; this.counted[w] = this.inWave[w]!; }

  step(): void {
    const { n } = this; if (this.over) return; this.events = [];
    if (n % WAVE === 0) { if (n) this.thread = Math.min(36, this.thread + 4); this.events.push({ t: 'wave', n: this.wave }); }
    for (const m of this.mice) if (m.state === 'wait' && m.at <= n) m.state = 'in';
    if (this.cool > 0) this.cool--;
    if (this.cast && --this.cast.left <= 0) {
      const { call } = this.cast, hit = this.mice.filter((m) => this.inside(m, CALLS[call])); this.cast = null;
      for (const m of hit) { if (!this.assisted.has(m.wave)) { this.assisted.add(m.wave); this.intercepts++; this.points += 5; this.tally(m.wave); } }
      for (const m of hit) this.take(m, 3, false); this.events.push({ t: 'paw', call, hits: hit.length });
    }
    this.pads.forEach((p, i) => {
      if (!p) return; if (p.cool > 0) { p.cool--; return; }
      const near = this.mice.filter((m) => this.inside(m, PADS[i]!)); if (!near.length || (p.tool === 'dish' && near.every((m) => m.kind === 'C'))) return;
      p.cool = EVERY[p.tool][p.up ? 1 : 0] - 1;
      const at = near.reduce((a, b) => (p.strong && a.resolve !== b.resolve ? b.resolve > a.resolve : b.u > a.u) ? b : a); this.events.push({ t: 'fire', pad: i, at });
      if (p.tool === 'basket') this.take(at, 1, true); else if (p.tool === 'feather') this.take(at, p.up ? 6 : 4, false);
      else for (const m of near) if (p.tool === 'bell') this.take(m, 1, true); else if (m.kind !== 'C') m.slow = p.up ? 180 : 120;
    });
    for (const m of this.mice) {
      if (m.state !== 'in') continue;
      const v = PACE[m.kind]; m.u += m.slow > 0 ? v * 3 / 4 : v; if (m.slow > 0) m.slow--;
      if (m.leaf && m.u >= 18 * D) m.lane = this.lure[m.wave]!;
      if (m.u >= 100 * D) { m.state = 'leaked'; this.leaks[m.wave]!++; this.biscuits = Math.max(0, this.biscuits - (m.kind === 'C' ? 3 : 1)); this.events.push({ t: 'leak', m }); }
    }
    this.n++; if (this.n % WAVE === 0 && !this.leaks[this.n / WAVE - 1]) this.clean++;
  }
}

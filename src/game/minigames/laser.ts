import { Vector3 } from 'three';
import { LaserDot } from '../../scene/props';
import { Mark, markPicture } from './marks';
import { shuffle, type Env, type GameModule, type Round } from './round';
import type { Pt } from './stage';

const HUNT = 216, HUNTS = 10, GATHER = 21, SPRING = 18, HIT = 32;
interface Lead { ax: number; az: number; bx: number; bz: number }

/** Firefly Chase: wake the light on the leaf, lead it to the paw print, and the cat springs on it. Ten hunts of 3.6 seconds. */
class Laser implements Round {
  readonly ticks = HUNT * HUNTS;
  private leads: Lead[];
  private leaf; private paw; private ring; private print: Mark[] = []; private dots: Mark[];
  private dot = new LaserDot();
  private state: 'find' | 'lead' | 'gather' | 'spring' | 'caught' = 'find';
  private since = 0; private settle = 0;
  private bead: Pt | null = null; private light = new Vector3(0, 0, 0.5);
  private from: Pt = { x: 0, y: 0 }; private held = false; private far = 0; private began = false;
  private goal = { x: 0, z: 0 };
  private catches = 0; private chain = 0; private best = 0; private t = 0;

  constructor(private e: Env) {
    const { rnd, stage } = e, side = rnd() < 0.5 ? 1 : -1, depth = shuffle([-0.45, 0.1, 0.55], rnd);
    this.leads = Array.from({ length: HUNTS }, (_, i) => {
      const s = i % 2 ? -side : side, d = i % 4 < 2 ? 1 : -1;
      return i < 3 ? { ax: -s * 0.58, az: depth[i]!, bx: s * 0.58, bz: depth[i]! } : i < 7 ? { ax: -s * 0.68, az: -d * 0.5, bx: s * 0.62, bz: d * 0.55 } : { ax: -s * 0.8, az: -d * 0.8, bx: s * 0.78, bz: d * 0.8 };
    });
    this.dots = Array.from({ length: 7 }, () => new Mark(stage.props, 'dot', '#fff6ec', 0.06));
    this.paw = new Mark(stage.props, 'paw', '#e96e8f', 0.42, 0.01); this.ring = new Mark(stage.props, 'ring', '#fff6ec', 0.6, 0.011); this.leaf = new Mark(stage.props, 'leaf', '#4f9a63', 0.42, 0.012);
    stage.props.add(this.dot.group); this.dot.group.position.copy(this.light);
    e.cat.place(0, -0.15, 0.3); this.next(0);
  }
  private get lead(): Lead { return this.leads[this.hunt]!; }
  private hunt = 0;
  private next(i: number): void {
    if (this.state !== 'caught' && i) this.chain = 0;
    this.hunt = i; this.state = 'find'; this.since = 0; this.settle = 0; this.began = false; this.far = 0; if (this.bead) this.from = this.bead;
    const l = this.lead; this.leaf.at(l.ax, l.az); this.paw.at(l.bx, l.bz, -Math.atan2(l.bx - l.ax, l.az - l.bz)); this.ring.at(l.bx, l.bz);
    this.dots.forEach((m, k) => { const u = 0.17 + k * 0.11; m.at(l.ax + (l.bx - l.ax) * u, l.az + (l.bz - l.az) * u); });
    this.stalk();
  }
  /** Wait a spring's length from the paw print, on the side the cat is already on: a few paces if it is near, a walk if it is not. */
  private stalk(): void {
    const { cat } = this.e, l = this.lead, d = Math.hypot(cat.x - l.bx, cat.z - l.bz) || 1;
    if (d >= 0.7 && d <= 1.2) { cat.stop(); return; }
    const k = 0.9 / d, x = Math.max(-0.85, Math.min(0.85, l.bx + (cat.x - l.bx) * k)), z = Math.max(-0.95, Math.min(0.95, l.bz + (cat.z - l.bz) * k));
    if (Math.hypot(x - cat.x, z - cat.z) < 0.75) cat.pace(x, z, 0.8); else cat.go(x, z, 0.9);
  }
  private on(p: Pt, x: number, z: number): boolean { const c = this.e.stage.project(x, 0, z); return Math.hypot(c.x - p.x, c.y - p.y) <= HIT; }
  private arm(): void { if (this.state !== 'find') return; this.state = 'lead'; this.settle = 0; this.e.score.act(); this.e.cue.soft(); this.e.cat.pet.rig.twitchEars(); }
  private shine(p: Pt): void { const w = this.e.stage.pick(p); if (w && Math.abs(w.x) < 1.5 && Math.abs(w.z) < 1.6) this.light.set(w.x, 0, w.z); this.bead = p; }
  private deliver(x: number, z: number): void {
    if (this.state !== 'lead') return;
    this.state = 'gather'; this.since = 0; this.goal = { x, z }; this.e.score.act(); this.e.cat.stop(); this.e.cat.pet.rig.twitchEars(); this.e.cue.soft();
  }

  down(p: Pt): void {
    this.held = true; this.far = 0; this.from = p; this.began = true; this.shine(p);
    if (this.on(p, this.lead.ax, this.lead.az)) this.arm();
  }
  move(p: Pt): void {
    if (!this.held) return;
    this.far = Math.max(this.far, Math.hypot(p.x - this.from.x, p.y - this.from.y));
    const at = { x: p.x, y: p.y - Math.min(32, Math.max(0, this.far - 9)) }, was = this.bead ?? at; this.shine(at);
    if (this.far >= 12) for (let k = 1; k <= 6; k++) if (this.state === 'find' && this.on({ x: was.x + (at.x - was.x) * k / 6, y: was.y + (at.y - was.y) * k / 6 }, this.lead.ax, this.lead.az)) this.arm();
  }
  up(p: Pt, tap: boolean): void {
    this.held = false; const l = this.lead;
    if (tap && this.on(p, l.bx, l.bz) && this.state === 'lead') { this.light.set(l.bx, 0, l.bz); this.deliver(l.bx, l.bz); }
    else if (tap && this.on(p, l.ax, l.az)) this.light.set(l.ax, 0, l.az);
    else if (!tap && this.bead && this.state === 'lead' && this.on(this.bead, l.bx, l.bz)) this.deliver(this.light.x, this.light.z);
  }
  drop(): void { this.held = false; this.settle = 0; }

  step(n: number): void {
    const { cat, cue, score, stage } = this.e, k = n % HUNT; if (k === 0 && n) this.next(n / HUNT);
    const l = this.lead; this.since++;
    cat.crouch = this.state === 'lead' ? 0.6 : this.state === 'gather' ? 0.95 : 0;
    if (this.state === 'lead') {
      cat.face(l.bx, l.bz);
      const there = this.held && this.far >= 12 && this.bead && this.on(this.bead, l.bx, l.bz);
      this.settle = there ? this.settle + 1 : 0; if (this.settle >= 6) this.deliver(this.light.x, this.light.z);
    } else if (this.state === 'find') { if (!cat.moving) cat.turn(cat.yaw); } // the body waits for the catch; the head follows the light
    else if (this.state === 'gather') {
      const d = Math.hypot(cat.x - this.goal.x, cat.z - this.goal.z);
      if (d > 1.25) cat.go(this.goal.x, this.goal.z, 2.4); else { cat.stop(); cat.face(this.goal.x, this.goal.z); }
      if (this.since >= GATHER && d <= 1.5) { this.state = 'spring'; this.since = 0; cat.spring(this.goal.x, this.goal.z, SPRING); }
    } else if (this.state === 'spring') {
      const p = cat.paw(), near = Math.hypot(p.x - this.light.x, p.z - this.light.z);
      if (this.since > SPRING - 6 && Math.hypot(this.light.x - this.goal.x, this.light.z - this.goal.z) <= 0.14 && (near <= 0.14 || !cat.leaping)) {
        this.state = 'caught'; score.hit(`h${this.hunt}`, 10); this.catches++; this.best = Math.max(this.best, ++this.chain);
        this.print.push(new Mark(stage.props, 'paw', '#ffffff', 0.2, 0.006).at(l.bx, l.bz, k).show(0.4));
        stage.effects.sparkle(new Vector3(this.goal.x, 0.08, this.goal.z), 5, 0.3, 0.12); if (this.chain % 3 === 0) cue.great(); else cue.good(); cat.act('bat', 1);
      } else if (!cat.leaping) { this.state = 'lead'; this.since = 0; this.settle = 0; cue.miss(); this.stalk(); }
    }
    if (n === this.ticks - 1) return;
    const slow = k > 90, s = this.state;
    this.e.say(s === 'find' ? 'Touch the leaf' : s === 'lead' ? 'Lead the light to the paw print' : s === 'caught' ? this.chain > 1 ? `${this.chain} in a row!` : 'Caught!' : 'Hold it there…', (slow && (s === 'find' || s === 'lead')) || s === 'caught');
  }
  draw(dt: number, t: number): void {
    this.t += dt; const { stage, cat, calm } = this.e, s = this.state, beat = calm ? 0 : Math.sin(t * 5) * 0.05, live = s !== 'caught';
    this.dot.group.visible = this.began || s !== 'find'; this.dot.group.position.copy(this.light); this.dot.update(calm ? 0.2 : t);
    this.leaf.show(s === 'find' ? 1 : 0.28, 1 + (s === 'find' ? beat : 0)); this.paw.show(!live ? 0.35 : s === 'find' ? 0.45 : 1, 1 + (s === 'lead' ? beat : 0));
    this.ring.show(live ? 0.9 : 0, s === 'gather' || s === 'spring' ? 0.75 : 1 - this.settle * 0.03);
    this.dots.forEach((m, i) => m.show(!live ? 0 : s === 'find' ? 0.35 : 0.9, 1 + (calm ? 0 : Math.max(0, Math.sin(t * 6 - i * 0.7)) * 0.5)));
    cat.look(s === 'find' && !this.held ? LOOK.set(this.lead.ax, 0.05, this.lead.az) : LOOK.copy(this.light)); void stage;
  }
  hud(n: number): { main: string; sub: string; bar: number } { return { main: `Caught ${this.catches}/6`, sub: `Hunt ${Math.min(HUNTS, this.hunt + 1)} of ${HUNTS}`, bar: 1 - (n % HUNT) / HUNT }; }
  raw(): number { return this.e.score.points; }
  won(): boolean { return this.catches >= 6; }
  lines(): [string, string][] { return [[`${this.catches} of 10`, 'caught'], [String(this.best), 'longest run']]; }
}
const LOOK = new Vector3();
export default {
  view: { w: 2.35, d: 2.35, down: 58, top: 106, bottom: 104, tall: 0.3 }, mat: { w: 2.9, d: 2.9 },
  how: () => [[markPicture('leaf', '#4f9a63'), 'Touch the leaf to wake the light'], [markPicture('paw', '#e96e8f'), 'Drag it to the paw print, or tap the print']],
  make: (e) => new Laser(e),
} satisfies GameModule;

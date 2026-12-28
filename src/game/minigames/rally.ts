import { Group, MathUtils, Mesh, MeshStandardMaterial, IcosahedronGeometry, Vector3 } from 'three';
import { Joinery } from '../../scene/dressing';
import { Mark, markPicture } from './marks';
import { shuffle, type Env, type GameModule, type Round } from './round';
import type { Pt } from './stage';

// The court is 256 wide and 200 deep in its own units; the ball's centre runs from 16 to 240.
const LEFT = 16, RIGHT = 240, DEPTH = 200, REACH = 40, SPEED = 6, S = 1 / 128, FAR = -0.95;
export const wx = (x: number): number => (x - 128) * S * 0.95;
export const wz = (d: number): number => FAR + d / DEPTH * 1.95;

/** Where a ball that leaves `x` with sideways slope `m` ends up after the whole court. `keep` is how much speed a wall gives back. */
export function flight(x: number, m: number, keep: number, depth = DEPTH): { x: number; m: number } {
  let left = depth;
  for (let i = 0; i < 12 && left > 1e-6; i++) {
    const wall = m > 0 ? RIGHT : LEFT, need = Math.abs(m) < 1e-9 ? Infinity : (wall - x) / m;
    if (need >= left) return { x: x + m * left, m };
    x = wall; left -= need; m = -m * keep;
  }
  return { x, m };
}

/** A scrunched ball: a rough sphere, pale for paper and foil-bright for crinkle. */
function ball(paper: boolean): Mesh {
  const g = new IcosahedronGeometry(0.095, 4), p = g.attributes.position!;
  for (let i = 0; i < p.count; i++) { const v = new Vector3().fromBufferAttribute(p, i), n = v.clone().normalize(), k = 1 + (paper ? 0.1 : 0.15) * (Math.abs(Math.sin(n.x * 7 + n.y * 3) + Math.sin(n.y * 8 - n.z * 4) + Math.sin(n.z * 7 + n.x * 5)) / 3 - 0.4); p.setXYZ(i, v.x * k, v.y * k, v.z * k); }
  g.computeVertexNormals();
  const m = new Mesh(g, new MeshStandardMaterial(paper ? { color: '#fbf3e2', roughness: 0.95, flatShading: true } : { color: '#e8a83e', roughness: 0.32, metalness: 0.35, flatShading: true })); m.castShadow = true; return m;
}

/** Cushion Rally: keep the ball going between your cushion and the cat's paw. */
class Rally implements Round {
  readonly ticks = 2880;
  private keep: number; private ball: Mesh; private cushion = new Group(); private target; private guide: Mark[];
  private x = 128; private want = 128; private trail: number[] = Array(7).fill(128);
  private bx = 128; private d = 0; private m = 0; private vd = 0;
  private phase: 'serve' | 'down' | 'up' | 'lost' = 'serve'; private wait = 40; private feed = 0; private call = 128; private side = 1; private bag: number[] = [];
  private returns = 0; private clean = 0; private chain = 0; private best = 0; private charge = 0; private big = false; private armed = false; private land = 128; private squash = 0;
  private held = false; private downX = 0; private moved = 0; private lastX = 0;

  constructor(private e: Env) {
    const { stage, toy, rnd } = e, paper = toy.id === 'paper-ball'; this.keep = paper ? 0.2 : 1; this.ball = ball(paper);
    const j = new Joinery(), rail = paper ? '#8fb7c9' : '#e79aa8'; // soft bolsters down both sides
    for (const s of [-1, 1]) for (let k = 0; k < 9; k++) j.blob(k % 2 ? rail : '#fbeedd', s * (wx(RIGHT) + 0.19), 0.075, wz(k * 25), 0.17, 0.17, 0.3, 16);
    for (let k = 0; k < 15; k++) j.box('#fff6ec', (k - 7) * 0.115, 0.004, wz(100), 0.062, 0.004, 0.02);
    const walls = j.mesh()!; walls.castShadow = true;
    const c = new Joinery().blob('#e96e8f', 0, 0.075, 0, 0.62, 0.17, 0.26, 26).box('#f5d48e', 0, 0.16, 0, 0.3, 0.008, 0.018).blob('#f5d48e', 0, 0.162, 0, 0.05, 0.024, 0.05, 10); for (const s of [-1, 1]) c.blob('#f5d48e', s * 0.3, 0.075, 0, 0.05, 0.05, 0.05, 10);
    const cm = c.mesh()!; cm.castShadow = true; this.cushion.add(cm); stage.props.add(walls, this.ball, this.cushion);
    this.target = new Mark(stage.props, 'star', '#f5d48e', 0.3, 0.01); this.guide = Array.from({ length: 9 }, () => new Mark(stage.props, 'dot', '#fff6ec', 0.045));
    this.side = rnd() < 0.5 ? -1 : 1; e.cat.place(0, FAR - 0.34, 0); this.serve();
  }
  private draw1(): number { if (!this.bag.length) { this.bag = shuffle([56, 128, 200], this.e.rnd); if (this.bag[0] === this.call) this.bag.push(this.bag.shift()!); } return this.bag.shift()!; }
  private serve(): void { this.phase = 'serve'; this.wait = this.feed ? 36 : 40; this.bx = MathUtils.clamp(128 + this.e.cat.x / S / 0.95, 40, 216); this.d = 0; this.announce(); }
  private announce(): void { this.feed++; this.call = this.draw1(); this.side = -this.side; this.armed = false; }
  private pace(): number { return this.big ? 60 : Math.max(40, 60 - 2 * this.chain); }
  private send(): void { this.vd = DEPTH / this.pace(); this.m = (this.call - this.bx) / DEPTH; this.phase = 'down'; this.big = false; this.e.cue.thud(); }

  private aim(p: Pt, fresh: boolean): void {
    const w = this.e.stage.pick(p); if (!w) return; const x = MathUtils.clamp(w.x / S / 0.95 + 128, 40, 216);
    if (fresh) { this.downX = x; this.moved = 0; } else this.moved += Math.abs(p.x - this.lastX); this.lastX = p.x; this.want = x;
    if ((fresh || this.moved >= 8) && Math.abs(x - this.call) <= REACH) this.arm();
  }
  private arm(): void { if (this.armed || this.phase === 'up' || this.phase === 'lost') return; this.armed = true; this.e.score.act(); }
  down(p: Pt): void { this.held = true; this.aim(p, true); }
  move(p: Pt): void { if (this.held) this.aim(p, false); }
  up(): void { this.held = false; }
  drop(): void { this.held = false; this.want = this.x; this.trail.fill(this.x); }

  step(n: number): void {
    const { cat, cue, score, stage } = this.e;
    this.x += MathUtils.clamp(this.want - this.x, -SPEED, SPEED); this.trail.push(this.x); this.trail.shift(); this.squash *= 0.86;
    if (this.phase === 'serve') { cat.crouch = this.wait < 18 ? 0.7 : 0; this.bx += MathUtils.clamp(128 + cat.x / S / 0.95 - this.bx, -4, 4); if (--this.wait <= 0) { cat.crouch = 0; this.send(); cat.act('bat', 0.6); } }
    else if (this.phase === 'down') {
      const f = flight(this.bx, this.m, this.keep, Math.min(this.vd, DEPTH - this.d)); this.bx = f.x; this.m = f.m; this.d += this.vd;
      if (this.d >= DEPTH) {
        this.d = DEPTH; const u = (this.bx - this.x) / REACH;
        if (Math.abs(u) <= 1 && this.armed) {
          const spin = (this.x - this.trail[0]!) / 36; this.m = MathUtils.clamp(1.05 * u + 0.25 * spin, -1.25, 1.25); this.phase = 'up'; this.vd = DEPTH / this.pace(); this.returns++; this.best = Math.max(this.best, ++this.chain); this.squash = 1;
          score.hit(`save${this.feed}`, 4); cue.good(); this.land = flight(this.bx, this.m, this.keep).x; stage.effects.sparkle(new Vector3(wx(this.bx), 0.15, wz(DEPTH)), 3, 0.2, 0.1);
        } else { this.phase = 'lost'; this.wait = 36; this.chain = 0; this.charge = 0; cue.miss(); }
      }
    } else if (this.phase === 'up') {
      const f = flight(this.bx, this.m, this.keep, Math.min(this.vd, this.d)), hit = Math.sign(f.m) !== Math.sign(this.m) && this.m !== 0; if (hit) cue.soft(); this.bx = f.x; this.m = f.m; this.d -= this.vd;
      cat.slide(wx(this.land), 0.04); cat.turn(0); cat.crouch = this.d < 60 ? 0.8 : 0;
      if (this.d <= 0) {
        this.d = 0; cat.crouch = 0; const good = (this.bx < 128) === (this.side < 0);
        if (good) { score.hit(`clean${this.feed}`, 1); this.clean++; this.charge++; cue.note(3 + this.charge); } else this.charge = 0;
        this.big = this.charge >= 3; if (this.big) { this.charge = 0; cue.great(); stage.effects.sparkle(new Vector3(cat.x, 0.4, cat.z + 0.2), 8, 0.4, 0.13); }
        this.announce(); this.phase = 'serve'; this.wait = this.big ? 24 : 12;
      }
    } else if (--this.wait <= 0) this.serve();
    if (this.phase === 'down') { cat.slide(cat.x * 0.99, 0.01); cat.turn(0); }
    if (n === this.ticks - 1) return;
    const where = this.side < 0 ? 'left' : 'right';
    this.e.say(this.phase === 'lost' ? 'Here comes another' : this.big ? 'Big Pat! Nice and slow' : this.phase === 'up' ? `Aiming ${this.land < 128 ? 'left' : 'right'}` : !this.armed ? 'Slide the cushion under the ball' : `Send it to the ${where} star`, this.big);
  }
  draw(dt: number, t: number): void {
    const { cat, calm } = this.e, held = this.phase === 'serve', z = held ? wz(0) + 0.02 : wz(this.d), rise = held ? 0 : Math.sin(this.d / DEPTH * Math.PI) * 0.24;
    this.ball.visible = this.phase !== 'lost' || this.wait > 24; this.ball.position.set(wx(this.bx), 0.095 + rise, z); if (!held) { this.ball.rotation.x += dt * 7 * (this.phase === 'down' ? 1 : -1); this.ball.rotation.z -= dt * this.m * 6; }
    this.cushion.position.set(wx(this.x), 0, wz(DEPTH) + 0.13); this.cushion.scale.set(1 + (calm ? 0 : this.squash * 0.1), 1 - (calm ? 0 : this.squash * 0.3), 1);
    this.target.at(wx(this.side < 0 ? 72 : 184), wz(0) + 0.12, calm ? 0 : Math.sin(t * 2) * 0.12); this.target.show(this.phase === 'lost' ? 0.3 : 0.95);
    // before a save: where the ball will go from the cushion as it stands now
    const coming = this.phase === 'down' || held, land = this.call, u = (land - this.x) / REACH, show = coming && Math.abs(u) <= 1;
    this.guide.forEach((g, i) => { const w = flight(land, MathUtils.clamp(1.05 * u, -1.25, 1.25), this.keep, (i + 1) * 20); g.at(wx(w.x), wz(DEPTH - (i + 1) * 20)); g.show(show ? 0.8 - i * 0.05 : 0); });
    cat.look(LOOK.copy(this.ball.position));
  }
  hud(): { main: string; sub: string; bar: number } { return { main: `Returns ${this.returns}/10`, sub: this.chain > 1 ? `${this.chain} in a row`   : '', bar: this.big ? 1 : this.charge / 3 }; }
  raw(): number { return Math.min(100, 4 * this.returns + this.clean); }
  won(): boolean { return this.returns >= 10; }
  lines(): [string, string][] { return [[String(this.returns), 'returns'], [String(this.clean), 'on the star'], [String(this.best), 'longest rally']]; }
}
const LOOK = new Vector3();
export default {
  view: { w: 2.35, d: 2.95, z: -0.05, down: 52, top: 104, bottom: 84, tall: 0.5 }, mat: { w: 2.7, d: 3.2 },
  how: (toy) => [[markPicture('dot', '#e96e8f'), 'Slide anywhere to move the cushion'], [markPicture('star', '#f5d48e'), toy.id === 'paper-ball' ? 'Catch it off-centre to aim. Walls stop it' : 'Catch it off-centre to aim. Walls bounce it']],
  make: (e) => new Rally(e),
} satisfies GameModule;

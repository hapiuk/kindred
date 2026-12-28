import { CylinderGeometry, Group, MathUtils, Mesh, MeshStandardMaterial, Vector3 } from 'three';
import { Joinery } from '../../scene/dressing';
import { h } from '../../ui/dom';
import { Mark, markPicture } from './marks';
import type { Env, GameModule, Round } from './round';
import type { Pt } from './stage';

const PASS = 300, PASSES = 8, OPEN = 144, SHUT = 216, HIGH = 0.68, LOW = 0.16, FLAG = { x: 0.82, z: 0.2 }, PAW = { x: 0, z: 0.34 };
const smooth = (u: number): number => { u = MathUtils.clamp(u, 0, 1); return u * u * (3 - 2 * u); };
const UP = new Vector3(0, 1, 0);

/** The feather on its rod: a soft plume of many barbs, hung on a string. */
class Plume {
  readonly group = new Group(); private plume: Group; private rod: Mesh; private line: Mesh; private lean = 0; private was = new Vector3();
  constructor(motor: boolean) {
    const mat = (color: string): MeshStandardMaterial => new MeshStandardMaterial({ color, roughness: 0.6 });
    this.rod = new Mesh(new CylinderGeometry(0.009, 0.016, 1, 8), mat(motor ? '#8a86c9' : '#b9793f')); this.line = new Mesh(new CylinderGeometry(0.003, 0.003, 1, 5), mat('#fff6ec'));
    const j = new Joinery(), tones = motor ? ['#a99bff', '#d9d0ff', '#f5d48e'] : ['#f08aa6', '#ffd9e2', '#f5c866'];
    for (let k = 0; k < 13; k++) { const u = k / 12, s = Math.sin(u * 2.6 + 0.35) * 0.062; for (const side of [-1, 1]) j.blob(tones[(k + (side > 0 ? 1 : 0)) % 3]!, side * s * 0.62, 0.02 - u * 0.21, (k % 2 - 0.5) * 0.012, s * 1.5, 0.034, 0.02, 8); }
    for (const side of [-1, 1]) for (let k = 0; k < 4; k++) j.blob(tones[2]!, side * (0.03 + k * 0.012), 0.03 - k * 0.022, 0.014, 0.034, 0.045, 0.018, 8);
    j.blob('#c98a3a', 0, 0.035, 0, 0.034, 0.034, 0.034, 10); const m = j.mesh()!; m.castShadow = true; this.plume = new Group(); this.plume.add(m); this.group.add(this.rod, this.line, this.plume); this.rod.castShadow = true;
  }
  place(p: Vector3, dt: number, calm: boolean): void {
    const v = dt > 0 ? (p.x - this.was.x) / dt : 0; this.was.copy(p); this.lean += (MathUtils.clamp(-v * 0.35, -0.7, 0.7) * (calm ? 0.2 : 1) - this.lean) * Math.min(1, dt * 9);
    this.plume.position.copy(p); this.plume.rotation.z = this.lean;
    const tip = new Vector3(p.x * 0.72, p.y + 0.5, p.z + 0.32), hand = new Vector3(0.75 + p.x * 0.25, 1.35, 1.7);
    const join = (m: Mesh, a: Vector3, b: Vector3): void => { const d = b.clone().sub(a), l = d.length(); m.position.copy(a).addScaledVector(d, 0.5); m.scale.set(1, l, 1); m.quaternion.setFromUnitVectors(UP, d.normalize()); };
    join(this.rod, hand, tip); join(this.line, tip, p.clone().setY(p.y + 0.03));
  }
}

/** Feather Flutter: set up the dip and the cat makes the catch. The wand is led by hand; the motor swings by itself and is braked. */
class Feather implements Round {
  readonly ticks = PASS * PASSES;
  private motor: boolean; private plume: Plume; private side: number;
  private at = new Vector3(0, HIGH, PAW.z); private want = { x: 0, z: PAW.z }; private start = { x: 0, z: PAW.z };
  private flag; private paw; private ring; private stitches: Mark[]; private arrow;
  private armed = false; private cmd = -1; private central = false; private done: '' | 'hit' | 'miss' = ''; private wait = 0;
  private held = false; private dragged = false; private last: Pt = { x: 0, y: 0 }; private presented = false;
  private k = 0; private catches = 0; private half = 0; private chain = 0; private best = 0;
  private btn: HTMLButtonElement;

  constructor(private e: Env) {
    const { stage, rnd } = e; this.motor = e.toy.id === 'auto-feather'; this.side = rnd() < 0.5 ? 1 : -1;
    this.plume = new Plume(this.motor); stage.props.add(this.plume.group);
    this.stitches = Array.from({ length: 11 }, () => new Mark(stage.props, 'dot', '#fff6ec', 0.05));
    this.flag = new Mark(stage.props, 'flag', '#5aa6c4', 0.44, 0.01); this.arrow = new Mark(stage.props, 'arrow', '#fff6ec', 0.24, 0.009);
    this.paw = new Mark(stage.props, 'paw', '#e96e8f', 0.38, 0.01); this.ring = new Mark(stage.props, 'ring', '#fff6ec', 0.56, 0.011); this.paw.at(PAW.x, PAW.z); this.ring.at(PAW.x, PAW.z);
    this.btn = h('button', { type: 'button', class: 'btn primary play-verb', on: { click: () => this.press() } }, '') as HTMLButtonElement; e.low.append(this.btn);
    e.cat.place(this.side * 0.1, -0.12, 0); this.begin();
  }
  private get s(): number { return this.side; }
  private begin(): void {
    this.armed = this.motor; this.cmd = -1; this.central = false; this.done = ''; this.wait = 0; this.presented = false; this.held = false; this.dragged = false; this.start = { x: this.at.x, z: this.at.z };
    this.flag.at(this.s * FLAG.x, FLAG.z); this.arrow.at(this.s * 0.42, 0.27, this.s > 0 ? 0 : Math.PI);
  }
  /** where the motor swings the plume: a glide out and back, or the same with a feint in the middle */
  private swing(k: number): { x: number; z: number } {
    const out = this.s * FLAG.x, twice = this.pass % 2 === 1, key: [number, number][] = twice ? [[0, 0], [30, 0], [60, out * 0.85], [84, out * 0.4], [108, out], [OPEN, 0]] : [[0, 0], [30, 0], [90, out], [OPEN, 0]];
    let x = 0; for (let i = 1; i < key.length; i++) { const [a, xa] = key[i - 1]!, [b, xb] = key[i]!; if (k >= a && k <= b) x = xa + (xb - xa) * smooth((k - a) / (b - a)); }
    if (k > OPEN) x = Math.sin((k - OPEN) * 0.09) * 0.035;
    return { x, z: PAW.z - Math.abs(x) * 0.12 };
  }
  private pass = 0;
  private on(p: Pt, x: number, z: number): boolean { const c = this.e.stage.project(x, 0, z); return Math.hypot(c.x - p.x, c.y - p.y) <= 34; }
  private arm(): void { if (this.armed || this.k > SHUT) return; this.armed = true; this.e.score.act(); this.e.cue.soft(); }
  private dip(): void {
    if (this.cmd >= 0 || !this.armed || this.done) return;
    if (this.k < OPEN) { this.wait = Math.min(40, OPEN - this.k); this.e.cue.miss(); return; }
    if (this.k > SHUT) return;
    this.cmd = this.k; this.central = Math.abs(this.k - 180) <= 12; this.start = { x: this.at.x, z: this.at.z }; this.e.score.act(); this.e.cue.soft(); this.held = false;
  }
  private press(): void { if (this.motor || this.armed) this.dip(); else { this.presented = true; this.want = { x: this.s * FLAG.x, z: FLAG.z }; this.arm(); } }

  down(p: Pt): void { this.held = true; this.dragged = false; this.last = p; if (this.motor) return; }
  move(p: Pt): void {
    if (!this.held || this.motor || this.cmd >= 0) return;
    this.dragged = true; const w = this.e.stage.pick(p); if (w) { this.presented = false; this.want = { x: MathUtils.clamp(w.x, -1.05, 1.05), z: MathUtils.clamp(w.z, -0.5, 1) }; }
    for (let k = 1; k <= 6; k++) if (this.on({ x: this.last.x + (p.x - this.last.x) * k / 6, y: this.last.y + (p.y - this.last.y) * k / 6 }, this.s * FLAG.x, FLAG.z)) this.arm();
    this.last = p;
  }
  up(p: Pt, tap: boolean): void {
    this.held = false;
    if (this.motor) { if (tap) this.dip(); return; }
    if (tap) { if (this.armed && this.on(p, PAW.x, PAW.z)) this.dip(); else if (this.on(p, this.s * FLAG.x, FLAG.z)) this.press(); return; }
    if (this.armed && this.on(p, PAW.x, PAW.z)) this.dip();
  }
  drop(): void { this.held = false; }

  step(n: number): void {
    const { cat, cue, score, stage } = this.e; this.k = n % PASS;
    if (this.k === 0 && n) { if (this.done !== 'hit') this.chain = 0; this.pass = n / PASS; this.side = -this.side; this.begin(); }
    const k = this.k; if (this.wait > 0) this.wait--;
    if (this.cmd >= 0) {
      const u = (k - this.cmd) / 18;
      if (u <= 1) { const e = smooth(u); this.at.set(this.start.x + (PAW.x - this.start.x) * Math.min(1, e * 1.5), HIGH + (LOW - HIGH) * e, this.start.z + (PAW.z - this.start.z) * Math.min(1, e * 1.5)); }
      if (k === this.cmd + 5) cat.spring(PAW.x, PAW.z, 12, 0.36);
      if (k === this.cmd + 18) {
        const p = cat.paw();
        if (Math.hypot(p.x - this.at.x, p.z - this.at.z) <= 0.12) {
          this.done = 'hit'; this.catches++; this.best = Math.max(this.best, ++this.chain); this.half += this.central ? 25 : 20; score.hit(`p${this.pass}`, this.central ? 25 : 20);
          stage.effects.sparkle(this.at.clone(), this.central ? 9 : 5, 0.3, 0.13); if (this.central) cue.great(); else cue.good(); if (!this.e.calm) cat.act('bat', 1);
        } else { this.done = 'miss'; cue.miss(); }
      }
      if (u > 1.5) { const e = smooth((k - this.cmd - 27) / 40); this.at.y = LOW + (HIGH - LOW) * e + (this.done === 'hit' ? Math.sin(k * 0.5) * 0.02 * (1 - e) : 0); }
    } else {
      const to = this.motor ? this.swing(k) : this.want, f = this.motor ? 1 : 0.24; this.at.x += (to.x - this.at.x) * f; this.at.z += (to.z - this.at.z) * f; this.at.y += (HIGH - this.at.y) * 0.1;
      if (k === SHUT + 1) { this.done = 'miss'; cue.miss(); }
    }
    if (!this.motor && this.done && k > SHUT + 20) this.want = { x: 0, z: PAW.z };
    // the cat steps back to its place, then waits facing the paw print
    if (k === 1) cat.pace(this.s * 0.12, -0.2, 0.6);
    if (this.cmd < 0) cat.turn(0);
    cat.crouch = this.cmd < 0 && k >= OPEN && k <= SHUT ? 0.95 : 0; if (k === OPEN) { cat.pet.rig.twitchEars(); if (this.armed) cue.note(4); }
    const now = k >= OPEN && k <= SHUT && this.cmd < 0, verb = this.motor ? 'Brake' : this.armed ? 'Dip' : this.s > 0 ? 'Sweep right' : 'Sweep left';
    if (this.btn.textContent !== verb) this.btn.textContent = verb; this.btn.classList.toggle('danger', now && this.armed); this.btn.classList.toggle('primary', !(now && this.armed));
    if (n === this.ticks - 1) return;
    this.e.say(this.done === 'hit' ? this.central ? 'Perfect catch!' : 'Caught!' : this.done === 'miss' ? 'Next pass…' : this.cmd >= 0 ? 'Pounce!' : this.wait ? 'Wait for the ears' : now ? this.armed ? `${verb} now!` : 'Through the flag first!' : !this.armed ? `Sweep ${this.s > 0 ? 'right' : 'left'} through the flag` : this.motor ? this.pass % 2 ? 'It feints, then comes back' : 'Watch it swing' : 'Back to the paw print, and wait', now || this.done === 'hit');
  }
  draw(dt: number, t: number): void {
    const { calm, cat } = this.e, k = this.k, now = k >= OPEN && k <= SHUT && this.cmd < 0, beat = calm ? 0 : Math.sin(t * 9) * 0.06;
    this.plume.place(this.at, dt, calm); cat.look(LOOK.copy(this.at));
    this.flag.show(this.motor ? 0 : this.armed ? 0.3 : 1, 1 + (this.armed ? 0 : beat)); this.arrow.show(!this.motor && !this.armed ? 0.9 : 0);
    this.paw.show(this.done === 'hit' ? 0.5 : now ? 1 : 0.55, 1 + (now ? beat : 0)); this.ring.show(0.95, now ? 1.25 - 0.5 * Math.abs(k - 180) / 36 * (k < 180 ? 1 : 0.4) : 1.25);
    this.stitches.forEach((m, i) => { const u = (i + 0.5) / 11, p = this.motor ? this.swing(30 + u * 114) : { x: this.s * (0.12 + u * 0.55), z: PAW.z - 0.1 }; m.at(p.x, p.z); m.show(this.motor && this.cmd < 0 && k < OPEN ? 0.75 : 0); });
  }
  hud(n: number): { main: string; sub: string; bar: number } { return { main: `Caught ${this.catches}/4`, sub: `Pass ${this.pass + 1} of ${PASSES}`, bar: Math.min(1, (n % PASS) / 180) }; }
  raw(): number { return Math.floor(100 * Math.min(200, this.half) / 200); }
  won(): boolean { return this.catches >= 4; }
  lines(): [string, string][] { return [[`${this.catches} of 8`, 'caught'], [String(this.best), 'longest run']]; }
}
const LOOK = new Vector3();
export default {
  view: { w: 2.3, d: 1.75, z: 0.12, down: 40, top: 106, bottom: 140, tall: 1.0 }, mat: { w: 2.9, d: 2.5 },
  how: (toy) => toy.id === 'auto-feather' ? [[markPicture('dot', '#a99bff'), 'Watch the motor swing the feather'], [markPicture('paw', '#e96e8f'), 'Tap Brake when the ears perk']] : [[markPicture('flag', '#5aa6c4'), 'Drag the feather through the flag'], [markPicture('paw', '#e96e8f'), 'Bring it back, let go when the ears perk']],
  make: (e) => new Feather(e),
} satisfies GameModule;

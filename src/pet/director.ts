import { AnimationAction, AnimationClip, AnimationMixer, LoopOnce, LoopRepeat, MathUtils } from 'three';

/** What a baked movement says about itself (glTF extras written by pipeline/motion/bake.mjs). speed is in body heights per second. */
interface Info { kindred?: number; /** needs a set piece round it: never chosen by the cat */ scene?: number; /** distance covered at every frame, body heights */ travel?: number[]; rim?: number; rimHeight?: number; loop: boolean; from: string; to: string; speed: number }
interface Step { clip: string; secs?: number; scale?: number }
interface Feel { happy: number; energy: number; pounce: number }

const GAITS: [string, number][] = [['stroll', 0.5], ['walk', 1.0], ['trot', 1.9], ['run', Infinity]];
/** older names the game uses → movements */
const ALIAS: Record<string, string[]> = { cute: ['greet', 'greet', 'rub'], getup: ['wake'] };
const REST: Record<string, string> = { stand: 'idle', sit: 'sit_idle', loaf: 'loaf_idle', sphinx: 'sphinx_idle', side: 'side_idle', back: 'back_idle', curl: 'sleep' };
/** how far the head may still follow things while a movement plays */
const LOOK: Record<string, number> = { idle: 0.8, sit_idle: 0.8, sphinx_idle: 0.7, loaf_idle: 0.55, stroll: 0.5, walk: 0.5, walk_happy: 0.5, trot: 0.35, run: 0.25, prowl: 0.6, stalk_wait: 0.7, meow: 0.5, bat: 0.3, reach: 0.3, side_idle: 0.2 };
const pick = <T>(l: T[]): T => l[Math.floor(Math.random() * l.length)]!;

/**
 * Plays the shared movement library. Every movement names the pose it starts and ends in, so getting from
 * one to another is a search through them: a cat asleep in a curl wakes and stretches before it walks.
 */
export class Director {
  static handles(clips: AnimationClip[]): boolean { return clips.some((c) => (c.userData as Partial<Info>).kindred === 1 && c.name === 'idle'); }

  name = '';
  posture = 'stand';
  base: 'idle' | 'sleep' = 'idle';
  idleAllowed = true;
  private acts = new Map<string, { action: AnimationAction; info: Info; dur: number }>();
  private cur: AnimationAction | null = null;
  private queue: Step[] = [];
  private left = Infinity;
  private busy = 0;
  private done: { in: number; fn: () => void } | null = null;
  private restIn = 6 + Math.random() * 6;
  private speed = 0;
  private lastYaw: number | null = null;
  private yawRate = 0;
  private rising = false;
  private fading = 0;
  /** two movements are being mixed, so neither one's floor contact can be trusted */
  get blending(): boolean { return this.fading > 0; }

  constructor(private mixer: AnimationMixer, clips: AnimationClip[], private bodyHeight: number, private feel: Feel) {
    for (const c of clips) this.acts.set(c.name, { action: mixer.clipAction(c), info: { loop: false, from: 'stand', to: 'stand', speed: 0, ...(c.userData as Partial<Info>) }, dur: c.duration });
    this.play({ clip: 'idle' }, 0);
  }

  has(name: string): boolean { return name === 'sit' || this.acts.has(ALIAS[name]?.[0] ?? name); }
  get action(): AnimationAction | null { return this.cur; }
  get duration(): number { return this.acts.get(this.name)?.dur ?? 1; }
  get busyOnce(): boolean { return this.busy > 0; }
  get look(): number { return this.base === 'sleep' ? 0 : LOOK[this.name] ?? 0.12; }
  /** the tail is free to show its mood only while the cat is on its feet */
  get tailFree(): number { return ['idle', 'stroll', 'walk'].includes(this.name) ? 0.35 : 0; }

  private play(s: Step, fade = 0.3): void {
    const a = this.acts.get(s.clip);
    if (!a) { this.advance(); return; }
    const prev = this.cur, same = prev === a.action, was = this.acts.get(this.name), phase = was?.info.speed && a.info.speed ? prev!.time / was.dur : 0;
    if (!same || !a.info.loop) {
      a.action.reset();
      a.action.setLoop(a.info.loop ? LoopRepeat : LoopOnce, a.info.loop ? Infinity : 1);
      a.action.clampWhenFinished = true;
      a.action.setEffectiveWeight(1).play();
      a.action.time = phase * a.dur; // changing gait keeps the paws in step
      if (prev && !same) this.fading = fade;
      if (prev && !same) { if (fade > 0) a.action.crossFadeFrom(prev, fade, false); else prev.stop(); }
    }
    a.action.setEffectiveTimeScale(s.scale ?? 1);
    if (a.info.from === 'stand') this.rising = false;
    this.cur = a.action; this.name = s.clip; this.posture = a.info.to;
    this.left = s.secs ?? (a.info.loop ? Infinity : a.dur / (s.scale ?? 1) - 0.22);
  }

  /** shortest way between two poses, through movements that change pose */
  path(from: string, to: string): Step[] {
    if (from === to) return [];
    const best = new Map<string, { cost: number; steps: Step[] }>([[from, { cost: 0, steps: [] }]]), open = [from];
    while (open.length) {
      open.sort((a, b) => best.get(a)!.cost - best.get(b)!.cost);
      const at = open.shift()!, here = best.get(at)!;
      if (at === to) return here.steps;
      for (const [clip, { info, dur }] of this.acts) {
        if (info.loop || info.scene || info.from !== at || info.to === at) continue;
        const cost = here.cost + dur;
        if (cost < (best.get(info.to)?.cost ?? Infinity)) { best.set(info.to, { cost, steps: [...here.steps, { clip }] }); if (!open.includes(info.to)) open.push(info.to); }
      }
    }
    return [];
  }

  private run(steps: Step[], fade = 0.3): void { this.queue = steps.filter((s) => this.acts.has(s.clip)); this.advance(fade); }

  private advance(fade = 0.25): void {
    const next = this.queue.shift();
    if (next) { this.play(next, fade); return; }
    this.busy = 0;
    if (this.base === 'sleep') { this.play({ clip: this.posture === 'side' ? 'side_sleep' : 'sleep' }, this.posture === 'side' || this.posture === 'curl' ? 0.3 : 1); return; }
    this.play({ clip: REST[this.posture] ?? 'idle' }, fade);
  }

  setBase(name: 'idle' | 'sleep', fade: number, onFloor = false): void {
    if (this.base === name && fade > 0) return;
    this.base = name; this.busy = 0;
    if (name === 'sleep') {
      if (fade <= 0) { this.queue = []; this.play({ clip: 'sleep' }, 0); return; }
      // stretched out on open floor now and then; always curled on furniture, where there is less room
      this.run(this.path(this.posture, onFloor && Math.random() < 0.3 ? 'side' : 'curl'), 0.35);
    } else this.run(this.path(this.posture, 'stand'), 0.4);
  }

  playOnce(name: string, max: number | undefined, fn?: () => void): boolean {
    if (!this.has(name)) return false;
    if (name === 'getup') { // setBase('idle') has already started getting the cat up
      const { queue } = this;
      this.busy = (Number.isFinite(this.left) ? this.left : 0) + queue.reduce((t, q) => t + this.acts.get(q.clip)!.dur - 0.22, 0) + 0.05;
      this.done = fn ? { in: this.busy, fn } : null;
      return true;
    }
    if (name === 'sit') {
      const total = Math.max(3.2, max ?? 6), hold = total - 2.6;
      this.run([...(this.posture === 'sit' ? [] : this.path(this.posture, 'sit').map((s) => ({ ...s, scale: 1.1 }))), hold > 4 ? { clip: 'sit_look' } : { clip: 'sit_idle', secs: hold }, ...this.path('sit', 'stand')]);
      this.busy = total;
    } else {
      const clip = pick((ALIAS[name] ?? [name]).filter((c) => this.acts.has(c))), a = this.acts.get(clip)!;
      const scale = max ? MathUtils.clamp(a.dur / max, 1, 1.3) : 1;
      const before = this.path(this.posture, a.info.from).reduce((t, s) => t + this.acts.get(s.clip)!.dur - 0.22, 0); // getting into place comes first
      this.run([...this.path(this.posture, a.info.from), a.info.loop ? { clip, secs: max ?? a.dur } : { clip, scale }, ...(a.info.to === 'stand' ? [] : this.path(a.info.to, 'stand'))]);
      this.busy = before + Math.min(max ?? Infinity, a.info.loop ? max ?? a.dur : a.dur / scale);
    }
    this.done = fn ? { in: this.busy, fn } : null;
    return true;
  }

  /** Asleep in its crate, up for a look, and out over the edge. Null if this cat was made before the movement existed. */
  get crate(): { rim: number; height: number } | null { const i = this.acts.get('climb_out')?.info; return i?.travel && this.acts.has('peek') ? { rim: i.rim! * this.bodyHeight, height: i.rimHeight! * this.bodyHeight } : null; }
  standNow(): void { this.done = null; this.queue = []; this.busy = 0; this.base = 'idle'; this.play({ clip: 'idle' }, 0); }
  curlUp(): void { this.done = null; this.queue = []; this.busy = 0; this.base = 'idle'; this.play({ clip: 'sleep' }, 0); }
  climbOut(fn: () => void): void { this.base = 'idle'; this.run([{ clip: 'peek' }, { clip: 'climb_out' }]); this.busy = this.acts.get('peek')!.dur + this.acts.get('climb_out')!.dur - 0.44; this.done = { in: this.busy, fn }; }
  /** how far the movement itself has carried the cat, scene units */
  get travelled(): number { const t = this.name === 'climb_out' ? this.acts.get('climb_out')!.info.travel : undefined; if (!t) return 0; const f = Math.min(t.length - 1, this.cur!.time * 30), i = Math.floor(f); return MathUtils.lerp(t[i]!, t[Math.min(t.length - 1, i + 1)]!, f - i) * this.bodyHeight; }

  cancel(): void { this.done = null; if (this.busy > 0) { this.busy = 0; this.run(this.path(this.posture, 'stand')); } }

  locomote(speed: number): void {
    const was = this.speed; this.speed = speed;
    if (this.base === 'sleep') return;
    if (speed <= 0.08) {
      if (this.feel.pounce > 0.5 && !this.busy) { if (this.name !== 'stalk_wait') { this.queue = []; this.play({ clip: 'stalk_wait' }, 0.2); } }
      else if (was > 0.08 || this.name === 'stalk_wait') { this.queue = []; this.play({ clip: 'idle' }, 0.3); }
      return;
    }
    const at = GAITS.findIndex(([g]) => g === this.name.replace('_happy', ''));
    let i = GAITS.findIndex(([, top]) => speed < top);
    if (at >= 0 && Math.abs(at - i) === 1 && Math.abs(speed - GAITS[Math.min(at, i)]![1]) < 0.08) i = at; // no dithering at the boundary
    let clip = GAITS[i]![0];
    if (this.feel.pounce > 0.45 && speed < 1.1) clip = 'prowl';
    else if (clip === 'walk' && this.feel.happy > 0.78) clip = 'walk_happy';
    const natural = this.acts.get(clip)!.info.speed * this.bodyHeight, scale = MathUtils.clamp(speed / Math.max(0.05, natural), 0.6, 1.9);
    if (this.name === clip) { this.cur!.setEffectiveTimeScale(scale); return; }
    this.queue = []; this.busy = 0;
    this.play({ clip, scale }, this.posture === 'stand' ? 0.22 : 0.5);
  }

  /** True once the cat is on its feet. Until then it gets up, a little briskly, and the caller should wait. */
  ready(): boolean {
    if (this.base === 'sleep') return true; // the game wakes it first
    const cur = this.acts.get(this.name), rising = cur && !cur.info.loop && cur.info.from !== 'stand' && cur.info.to === 'stand';
    if (rising) { this.queue = []; return this.left <= 0.05; }
    if (this.posture === 'stand' && (!cur || cur.info.from === 'stand')) return true;
    if (!this.rising) { this.rising = true; this.busy = 0; this.done = null; this.run(this.path(this.posture, 'stand').map((s) => ({ ...s, scale: 1.35 })), 0.25); }
    return false;
  }

  /** gather, then the body leaves the floor; returns the delay before the hop itself */
  leap(): number { if (this.busy > 0 || this.speed > 0.08 || this.base === 'sleep' || this.posture !== 'stand') return 0; this.run([{ clip: 'leap' }], 0.12); this.busy = 1.3; return 0.46; }

  /** What a cat does when nothing is asked of it: potter, sit and wash, or lie down for a while. */
  private potter(): void {
    const e = this.feel.energy, r = Math.random(), idle = (s: number, c: string): Step => ({ clip: c, secs: s + Math.random() * s });
    if (r < 0.34) this.run([{ clip: pick(['look_around', 'look_around', 'sniff', 'stretch', 'shake', 'meow']) }]);
    else if (r < 0.34 + 0.4 * (0.6 + e * 0.6)) {
      const acts = ['groom_face', 'groom_face', 'groom_side', 'scratch_ear', 'sit_look', 'yawn', 'beg'], first = pick(acts), then = first === 'groom_face' && Math.random() < 0.6 ? 'groom_side' : pick(acts.filter((a) => a !== first)); // washing runs head to flank
      this.run([...this.path(this.posture, 'sit'), idle(3, 'sit_idle'), { clip: first }, idle(2.5, 'sit_idle'), ...(Math.random() < 0.6 ? [{ clip: then }, idle(2, 'sit_idle')] : []), ...this.path('sit', 'stand')]);
    } else {
      const way = pick(['loaf', 'nod', 'sphinx', 'knead', 'side', 'side', 'back']), down = this.path(this.posture, 'loaf');
      const mid: Step[] = way === 'loaf' ? [idle(9, 'loaf_idle')] : way === 'nod' ? [idle(4, 'loaf_idle'), { clip: 'loaf_nod' }, idle(3, 'loaf_idle')] : way === 'sphinx' || way === 'knead' ? [{ clip: 'paws_out' }, idle(5, way === 'knead' ? 'knead' : 'sphinx_idle'), { clip: 'paws_in' }, idle(3, 'loaf_idle')]
        : [{ clip: 'flop' }, idle(5, 'side_idle'), ...(way === 'back' ? [{ clip: 'side_to_back' }, idle(3, e > 0.5 ? 'back_play' : 'back_idle'), { clip: 'back_to_side' }] : [{ clip: 'roll' }]), idle(3, 'side_idle')];
      this.run([...down, ...mid, ...this.path(way === 'side' || way === 'back' ? 'side' : 'loaf', 'stand'), ...(Math.random() < 0.4 ? [{ clip: 'stretch' }] : [])]);
    }
  }

  update(dt: number, yaw: number): void {
    this.fading = Math.max(0, this.fading - dt);
    if (this.done && (this.done.in -= dt) <= 0) { const { fn } = this.done; this.done = null; fn(); }
    if (this.busy > 0) this.busy = Math.max(0, this.busy - dt);
    const d = this.lastYaw === null || dt <= 0 ? 0 : (MathUtils.euclideanModulo(yaw - this.lastYaw + Math.PI, Math.PI * 2) - Math.PI) / dt;
    this.lastYaw = yaw; this.yawRate += (d - this.yawRate) * (1 - Math.exp(-14 * dt));
    if ((this.left -= dt) <= 0) this.advance();
    if (this.speed > 0.08 || this.base === 'sleep') return;
    // turning on the spot: step round instead of spinning like a turntable
    if (this.name === 'idle' && Math.abs(this.yawRate) > 0.9) this.run([{ clip: this.yawRate > 0 ? 'turn_left' : 'turn_right', scale: MathUtils.clamp(Math.abs(this.yawRate) / 1.6, 0.9, 1.7) }], 0.15);
    if (this.name === 'idle' && this.idleAllowed && !this.busy && !this.queue.length && (this.restIn -= dt) <= 0) { this.restIn = 7 + Math.random() * 12; this.potter(); }
  }
}

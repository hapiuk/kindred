import { Bone, Euler, MathUtils, Object3D, Quaternion, Vector3 } from 'three';
import type { PetData } from '../types';
import type { LoadedModel } from './loader';

const _e = new Euler();
const _q = new Quaternion();
const _v = new Vector3();
const _v2 = new Vector3();

/** Smooth exponential approach. */
const damp = (cur: number, target: number, rate: number, dt: number): number =>
  cur + (target - cur) * (1 - Math.exp(-rate * dt));

interface Tracked {
  bone: Bone;
  base: Quaternion;
  baseScale: Vector3;
  restPos: Vector3;
}

/**
 * Procedural ADDITIVE layer. It multiplies small offsets onto whatever pose the
 * base layer produced this frame (baked clip via AnimationMixer, or the rest pose
 * when a pet has no clips), so it works for any pet with a similarly named rig.
 *
 * Every effect silently skips when its bone is missing.
 */
export class ProcRig {
  // ---- inputs (set by game / pet) ----
  happy = 0.6; // 0 sad .. 1 ecstatic
  energy = 0.5; // 0 sleepy .. 1 zoomies
  sleep = 0; // 0..1 blend (procedural pose, only used when no sleep clip)
  eat = 0; // 0..1 blend (procedural pose, only used when no eat clip)
  excite = 0; // 0..1 envelope: happy wiggle
  pounce = 0; // 0..1 lean
  turnAway = 0; // -1..1 head turn
  stroke = 0; // 0..1 being petted
  /** world-space point to look at, or null to look ahead */
  lookTarget: Vector3 | null = null;
  /** how much look-at to apply (clips like sleep/eat reduce it) */
  lookStrength = 1;
  /** multiplier for procedural body "pose" effects (set to 0 when a clip supplies the pose) */
  proceduralPose = 1;
  /** true when a mixer drives the bones (offset-on-top). false => start each frame from rest. */
  onMixer = false;
  /** extra tail lift from the game (e.g. excitement) */
  tailBoost = 0;
  /** The base clip already breathes and holds its own tail (shared movement library). */
  baked = false;
  /** 0..1 how much mood shows in the tail on top of a baked movement. */
  tailMix = 1;
  private tailW = 1;
  /** Scale for additive spine/head motion on top of a baked clip. */
  additiveMotion = 1;
  /** 0..1 target: layer the held lying-down pose (per-bone offsets from pet.json model.sleepPose) on the base clip. */
  poseTarget = 0;
  /** 0..1 calm weight: tail/ears/breath settle while resting or asleep (no clip required). */
  rest = 0;
  /** head-down pitch for eating (the dog eat clip assumes a snout, so the cat needs a little more). */
  eatHeadDown = 0;
  private eatHeadDownW = 0;
  /** extra breathing depth multiplier (sleep pose uses a slow, deeper breath). */
  private poseW = 0;
  private restW = 0;
  private pose: { bone: Bone; rotation: Quaternion }[] = [];
  private modelBones: Map<string, Bone>;

  private bones = new Map<Bone, Tracked>();
  private head?: Bone;
  private chest?: Bone;
  private neck?: Bone;
  private spine: Bone[] = [];
  private hips?: Bone;
  private tail: Bone[] = [];
  private earL: Bone[] = [];
  private earR: Bone[] = [];
  private rootBone?: Bone;
  private frontLegs: Bone[] = [];
  private rearLegs: Bone[] = [];

  private lookYaw = 0;
  private lookPitch = 0;
  private twitchL = 0;
  private twitchR = 0;
  private nextTwitch = 2;
  private nextFlick = 6;
  private flick = 0;
  private breathPhase = Math.random() * 6;
  readonly found: string[] = [];
  readonly missing: string[] = [];
  private petRoot: Object3D;

  constructor(model: LoadedModel, data: PetData, petRoot: Object3D) {
    this.petRoot = petRoot;
    this.modelBones = model.bones;
    const m = model.bones;
    const map = data.model.bones;
    const get = (name?: string): Bone | undefined => {
      if (!name) return undefined;
      const b = m.get(name) ?? m.get(name.replace(/[\[\]./:]/g, '').replace(/\s/g, '_'));
      if (b) this.found.push(name);
      else this.missing.push(name);
      return b;
    };
    const getAll = (names?: string[]): Bone[] =>
      (names ?? []).map((n) => get(n)).filter((b): b is Bone => !!b);
    const find = (re: RegExp): Bone | undefined => [...m.values()].find((b) => re.test(b.name));

    this.head = get(map.head) ?? find(/^head$/i);
    this.chest = get(map.chest) ?? find(/chest/i);
    const neck = get(map.neck);
    // pet.json may point "neck" at a bone that is not on the spine chain: only use it if it is a direct head ancestor
    if (neck && this.head && this.isAncestor(neck, this.head)) this.neck = neck;
    this.spine = getAll(map.spine);
    this.tail = getAll(map.tail);
    this.earL = getAll(map.earL);
    this.earR = getAll(map.earR);
    this.hips = find(/^hips?$/i);
    this.rootBone = find(/^root$/i);
    this.frontLegs = [...m.values()].filter((b) => /^front(?:Upr|Leg)/i.test(b.name));
    this.rearLegs = [...m.values()].filter((b) => /^rear(?:Upr|Leg)/i.test(b.name));

    const track = (b?: Bone): void => {
      if (b && !this.bones.has(b))
        this.bones.set(b, { bone: b, base: b.quaternion.clone(), baseScale: b.scale.clone(), restPos: b.position.clone() });
    };
    [this.head, this.chest, this.neck, this.hips, this.rootBone].forEach(track);
    [...this.spine, ...this.tail, ...this.earL, ...this.earR, ...this.frontLegs, ...this.rearLegs].forEach(track);
    // Held poses and paw levelling may target bones outside the mapped chains.
    m.forEach(track);
  }

  /** Replace the held pose: bone name -> Euler offset (radians, YXZ) multiplied onto whatever the base layer outputs. */
  setPose(bones: Record<string, [number, number, number]> | undefined): void {
    this.pose = [];
    for (const [name, e] of Object.entries(bones ?? {})) {
      const bone = this.modelBones.get(name);
      if (bone) this.pose.push({ bone, rotation: new Quaternion().setFromEuler(_e.set(...e, 'YXZ')) });
    }
  }

  get poseWeight(): number {
    return this.poseW;
  }

  private isAncestor(a: Object3D, of: Object3D): boolean {
    let p: Object3D | null = of.parent;
    while (p) {
      if (p === a) return true;
      p = p.parent;
    }
    return false;
  }

  /** Three skips identical samples. Undo the previous additive pass even on paused/constant tracks. */
  restoreBase(): void {
    for (const t of this.bones.values()) {
      t.bone.quaternion.copy(t.base);
      t.bone.scale.copy(t.baseScale);
    }
  }

  snapPose(weight: number): void {
    this.poseW = this.restW = weight;
  }

  private add(b: Bone | undefined, x: number, y: number, z: number): void {
    if (!b) return;
    if (x === 0 && y === 0 && z === 0) return;
    _e.set(x, y, z, 'YXZ');
    _q.setFromEuler(_e);
    b.quaternion.multiply(_q);
  }

  /** Brief ear flick / quick tail tip flick */
  twitchEars(): void {
    if (Math.random() < 0.5) this.twitchL = 1;
    if (Math.random() < 0.5) this.twitchR = 1;
    if (this.twitchL === 0 && this.twitchR === 0) this.twitchL = 1;
  }

  update(dt: number, time: number): void {
    for (const t of this.bones.values()) {
      t.base.copy(t.bone.quaternion);
      t.baseScale.copy(t.bone.scale);
    }
    const happy = this.happy;
    const sad = 1 - happy;
    const pp = this.proceduralPose;
    this.poseW = damp(this.poseW, this.poseTarget, 2.6, dt);
    this.restW = damp(this.restW, Math.max(this.rest, this.poseTarget), 2.2, dt);
    if (this.poseW > 0.002) for (const { bone, rotation } of this.pose) bone.quaternion.multiply(_q.identity().slerp(rotation, this.poseW));
    const calm = this.restW;

    // ------------------------------------------------ breathing (spine scale + chest tilt)
    const calmBreath = Math.max(this.sleep, calm);
    const breathRate = MathUtils.lerp(1.15, 0.62, calmBreath) * (0.9 + this.energy * 0.2);
    this.breathPhase += dt * breathRate * Math.PI * 2 * 0.45;
    // a slightly uneven breath (second harmonic) so it never reads as a metronome
    const br = Math.sin(this.breathPhase) + 0.18 * Math.sin(this.breathPhase * 2.3 + 1.1);
    const breathAmt = MathUtils.lerp(0.009 * this.additiveMotion, 0.012, calmBreath);
    if (!this.baked) for (const s of this.spine.slice(0, 2)) {
      const tr = this.bones.get(s);
      if (!tr) continue;
      const k = 1 + br * breathAmt;
      s.scale.set(tr.baseScale.x * k, tr.baseScale.y, tr.baseScale.z * k);
    }
    if (!this.baked) this.add(this.chest, -br * breathAmt, 0, 0);

    // ------------------------------------------------ whole-body procedural pose blends (fallback when no clip)
    if (pp > 0) {
      const sl = this.sleep * pp;
      const ea = this.eat * pp;
      // sleeping: curl down, head lowered
      if (sl > 0) {
        this.add(this.rootBone, 0.0, 0, 0);
        this.add(this.chest, 0.18 * sl, 0, 0);
        this.add(this.head, 0.55 * sl, 0, 0.25 * sl);
        for (const l of this.frontLegs) this.add(l, -0.7 * sl, 0, 0);
        for (const l of this.rearLegs) this.add(l, 0.7 * sl, 0, 0);
        if (this.rootBone) {
          const tr = this.bones.get(this.rootBone)!;
          this.rootBone.position.y = tr.restPos.y - 0.16 * sl;
        }
      } else if (this.rootBone && !this.onMixer) {
        const tr = this.bones.get(this.rootBone)!;
        this.rootBone.position.y = tr.restPos.y;
      }
      if (ea > 0) {
        const nom = Math.sin(time * 9) * 0.06;
        this.add(this.chest, 0.22 * ea, 0, 0);
        this.add(this.head, (0.55 + nom) * ea, 0, 0);
      }
    }

    // ------------------------------------------------ tail: mood-driven chain
    const awake = 1 - Math.max(this.sleep * pp, calm);
    const tailSpeed = 1.2 + this.energy * 1.4 + this.excite * 7 + happy * 0.7;
    const tailAmp = (0.06 + happy * 0.1 + this.energy * 0.06 + this.excite * 0.3) * awake + this.sleep * 0.015;
    // happy = tail up (positive X lifts the Meshy quadruped tail), sad = low and slow
    const lift = (happy - 0.45) * 0.9 * awake + this.tailBoost + this.excite * 0.35;
    this.tailW = damp(this.tailW, this.tailMix, 4, dt);
    const n = this.tail.length;
    for (let i = 0; i < n; i++) {
      const w = n === 1 ? 1 : 0.6 + (i / (n - 1)) * 0.5;
      const phase = time * tailSpeed - i * 0.75;
      const sway = Math.sin(phase) * tailAmp * w;
      const flick = i >= n - 2 ? this.flick * Math.sin(time * 28) * 0.25 : 0;
      this.add(this.tail[i], (lift / n) * 1.25 * this.tailW, (sway + flick * awake) * (this.onMixer ? 0.45 : 1) * this.tailW, 0);
    }

    // ------------------------------------------------ ears: twitches + mood
    this.nextTwitch -= dt;
    if (this.nextTwitch <= 0) {
      this.twitchEars();
      this.nextTwitch = 1.8 + Math.random() * 4.5;
    }
    this.nextFlick -= dt;
    if (this.nextFlick <= 0) {
      this.flick = 1;
      this.nextFlick = 5 + Math.random() * 9;
    }
    this.flick = Math.max(0, this.flick - dt * 1.4);
    this.twitchL = Math.max(0, this.twitchL - dt * 4.5);
    this.twitchR = Math.max(0, this.twitchR - dt * 4.5);
    const droop = sad * 0.18 + this.stroke * 0.1 + Math.max(this.sleep * pp, calm) * 0.12;
    const tl = Math.sin(this.twitchL * Math.PI) * 0.34;
    const trr = Math.sin(this.twitchR * Math.PI) * 0.34;
    // the base ear bone is the *middle* entry of the chain in Meshy rigs ("ear.L_01"); rotate every bone gently
    this.earL.forEach((b, i) => this.add(b, -tl * (i === 1 ? 0.8 : 0.2), 0, -(droop + tl * 0.5) * (i === 1 ? 1 : 0.3)));
    this.earR.forEach((b, i) => this.add(b, -trr * (i === 1 ? 0.8 : 0.2), 0, (droop + trr * 0.5) * (i === 1 ? 1 : 0.3)));

    // ------------------------------------------------ head look-at (clamped, damped)
    let wantYaw = 0;
    let wantPitch = 0;
    if (this.head && this.lookTarget && this.lookStrength > 0.01) {
      this.head.getWorldPosition(_v);
      this.petRoot.worldToLocal(_v);
      _v2.copy(this.lookTarget);
      this.petRoot.worldToLocal(_v2);
      _v2.sub(_v);
      const hd = Math.hypot(_v2.x, _v2.z);
      let yaw = Math.atan2(_v2.x, _v2.z);
      let pitch = Math.atan2(_v2.y, Math.max(hd, 0.001));
      // can't look behind: fade the look as the target goes behind the shoulders
      const behind = Math.abs(yaw) > 2.2 ? 0 : 1;
      yaw = MathUtils.clamp(yaw, -1.05, 1.05) * behind;
      pitch = MathUtils.clamp(pitch, -0.55, 0.55);
      wantYaw = yaw * this.lookStrength;
      wantPitch = pitch * this.lookStrength;
    }
    wantYaw += this.turnAway * 0.95;
    this.lookYaw = damp(this.lookYaw, wantYaw, 7, dt);
    this.eatHeadDownW = damp(this.eatHeadDownW, this.eatHeadDown, 8, dt);
    this.lookPitch = damp(this.lookPitch, wantPitch, 7, dt);
    const strokeTilt = this.stroke * (0.12 + Math.sin(time * 2.4) * 0.04);
    const motion = this.additiveMotion;
    this.add(this.chest, 0, this.lookYaw * 0.18 * motion, 0);
    for (const s of this.spine.slice(2)) this.add(s, 0, 0, 0);
    this.add(this.neck, -this.lookPitch * 0.25 * motion, this.lookYaw * 0.2 * motion, 0);
    this.add(this.head, -this.lookPitch * 0.7 * motion + this.eatHeadDownW * 0.24, this.lookYaw * 0.7 * motion, strokeTilt * motion);

    // ------------------------------------------------ happy wiggle
    if (this.excite > 0.01) {
      const w = Math.sin(time * 15) * 0.14 * this.excite * motion;
      this.add(this.hips, 0, -w, 0);
      this.spine.forEach((s, i) => this.add(s, 0, w * (0.5 + i * 0.1), 0));
      this.add(this.chest, 0, w * 0.6, Math.sin(time * 15 + 1) * 0.04 * this.excite * motion);
    }

    // ------------------------------------------------ pounce lean
    if (this.pounce > 0.01 && !this.baked) {
      const p = this.pounce * motion;
      this.add(this.chest, 0.28 * p, 0, 0);
      this.add(this.hips, -0.3 * p, Math.sin(time * 22) * 0.1 * p, 0);
      this.add(this.head, 0.15 * p, 0, 0);
      for (const l of this.frontLegs) this.add(l, -0.25 * p, 0, 0);
    }
  }
}

import {
  AnimationAction,
  AnimationClip,
  AnimationMixer,
  Box3,
  Bone,
  Group,
  LoopOnce,
  LoopRepeat,
  MathUtils,
  Quaternion,
  Raycaster,
  Vector3,
  type Intersection,
  type Object3D,
} from 'three';
import type { PetData } from '../types';
import { FurShells } from './fur';
import { Eyes } from './eyes';
import { petMouth } from './mouth';
import { Director } from './director';
import type { LoadedModel } from './loader';
import { ProcRig } from './rig';

export type BaseAnim = 'idle' | 'sleep' | 'walk' | 'run';
export type OneShot = 'eat' | 'sit' | 'cute' | 'sniff' | 'getup';

interface ClipDef {
  action: AnimationAction;
  loop: boolean;
  duration: number;
}

const _v = new Vector3();
const _v2 = new Vector3();
const _q = new Quaternion();
const _identity = new Quaternion();
const _up = new Vector3(0, 1, 0);
const _box = new Box3();

/**
 * One pet in the scene: world transform + baked animation base layer (AnimationMixer)
 * + procedural additive layer (ProcRig). If a clip is missing the pet falls back to
 * fully procedural poses.
 */
export class Pet {
  readonly root = new Group(); // world position / yaw (game-driven)
  readonly rig: ProcRig;
  readonly mixer: AnimationMixer | null;
  readonly hasClips: boolean;
  private clips = new Map<string, ClipDef>();
  /** Every baked clip under its REAL name (state keys like 'sleep' -> 'rabbitlie' must never shadow it in QA/review). */
  private rawClips = new Map<string, ClipDef>();
  private current: ClipDef | null = null;
  private currentName = '';
  private base: BaseAnim = 'idle';
  private once: { name: string; left: number; scale: number; onDone?: () => void } | null = null;
  private head?: Bone;
  private pawBones: { toe: Bone; normal: Vector3; height: number }[] = [];
  private clipFloor = new Map<string, number>();
  private clipRestFloor = 0.5;
  private rootOffset = 0;
  private qaFreeze = false;
  private holdingPose = false;
  /** QA viewer: keep the requested clip even though the game loop asks for idle. */
  qaHold = false;
  private fur: FurShells;
  private mouth?: ReturnType<typeof petMouth>;
  /** Living eyes, on cats built with them. */
  readonly eyes: Eyes | null;
  /** 0 dark .. 1 bright day, for the pupils (set by the game) */
  light = 0.8;
  /** 0..1 a toy, food or a person has its attention (set by the game) */
  interest = 0;
  /** Plays the shared movement library. Null for a cat packed before the library existed: those keep the older clip handling below. */
  private lib: Director | null = null;
  private climb: { x: number; z: number; gone: number } | null = null;
  private hopIn = 0;
  private hopNext = 0;
  private personalityIn = 18 + Math.random() * 12;
  /** speed-based locomotion */
  speed = 0;
  /** extra root hop (world y) used for happy hops / pounces */
  hopY = 0;
  private hopV = 0;
  private hopping = false;
  /** pet is allowed to do random personality idles */
  private idles = true;
  get idleAllowed(): boolean { return this.idles; }
  set idleAllowed(on: boolean) { this.idles = on; if (this.lib) this.lib.idleAllowed = on; }

  constructor(readonly data: PetData, readonly model: LoadedModel) {
    this.root.name = `pet-${data.id}`;
    this.root.add(model.pivot);
    this.fur = new FurShells(model.skinned, model.pivot, data.model.fur);
    this.rig = new ProcRig(model, data, this.root);
    this.rig.setPose(data.model.sleepPose?.bones);
    this.head = model.bones.get(data.model.bones.head ?? 'head');
    this.mouth = petMouth(model, data);
    this.eyes = Eyes.from(model.eyes);
    model.pivot.updateWorldMatrix(true, true);
    for (const side of ['L', 'R']) {
      for (const prefix of ['front', 'rear']) {
        // GLTFLoader strips dots from node names, including the .L/.R suffix.
        const toe = model.bones.get(`${prefix}Foot${side}`) ?? model.bones.get(`${prefix}Toe${side}`) ?? model.bones.get(`${prefix}Toe.${side}`);
        if (toe) {
          const normal = _up.clone().applyQuaternion(toe.getWorldQuaternion(_q).invert());
          this.pawBones.push({ toe, normal, height: toe.getWorldPosition(_v).y });
        }
      }
    }

    // ---- bind baked clips (pet.json animations map, falling back to clip names) ----
    this.mixer = model.clips.length ? new AnimationMixer(model.rootObject) : null;
    if (this.mixer) {
      const byName = new Map<string, AnimationClip>(model.clips.map((c) => [c.name, c]));
      const keys = new Set<string>([...Object.keys(data.model.animations), ...model.clips.map((c) => c.name)]);
      for (const key of keys) {
        const def = data.model.animations[key];
        const clip = byName.get(def?.clip ?? key);
        if (!clip) continue;
        const loop = def ? def.loop : /idle|walk|run|sleep/.test(key);
        const action = this.mixer.clipAction(clip);
        action.setLoop(loop ? LoopRepeat : LoopOnce, loop ? Infinity : 1);
        action.clampWhenFinished = !loop;
        this.clips.set(key, { action, loop, duration: clip.duration });
      }
      for (const c of model.clips) {
        this.rawClips.set(c.name, { action: this.mixer.clipAction(c), loop: /idle|walk|run|sleep/.test(c.name), duration: c.duration });
      }
    }
    this.hasClips = this.clips.size > 0;
    this.rig.onMixer = this.hasClips;
    if (this.mixer && Director.handles(model.clips)) {
      this.lib = new Director(this.mixer, model.clips, model.height, this.rig);
      this.rig.baked = true;
      this.applyLib();
      return;
    }
    this.sampleClipFloors();
    // A separate action lets us crossfade into a fixed frame of idle without
    // pausing the actual idle action. The exported getup is a scratch: unfold
    // the procedural pose over a gentle idle instead.
    const pose = data.model.sleepPose;
    const source = pose && this.clips.get(pose.clip);
    if (source && this.mixer) {
      const action = this.mixer.clipAction(source.action.getClip().clone());
      this.clips.set('sleep', { ...source, action, loop: true });
      const idle = this.clips.get('idle');
      if (idle) this.clips.set('getup', { ...idle, action: this.mixer.clipAction(idle.action.getClip().clone()), loop: false });
    }
    if (this.clips.has('idle')) this.fadeTo('idle', 0);
  }

  /** False while a lying or sitting cat is still getting to its feet; the first call starts it. */
  readyToWalk(): boolean { return !this.lib || this.qaHold || this.lib.ready(); }

  /** true when this cat has the shared movement library */
  get library(): boolean { return !!this.lib; }

  /** Library movements already include the body, breath and paws; the live layer only adds looks, ears and a little tail. */
  private applyLib(): void {
    if (!this.lib || this.qaHold) return;
    this.currentName = this.lib.name;
    this.current = this.clips.get(this.lib.name) ?? null;
    this.rig.proceduralPose = 0;
    this.rig.lookStrength = this.lib.look;
    this.rig.additiveMotion = 0.8;
    this.rig.tailMix = this.lib.tailFree;
    this.rig.rest = this.lib.base === 'sleep' ? 1 : 0;
  }

  has(name: string): boolean {
    if (this.lib?.has(name)) return true;
    return this.clips.has(name) || this.rawClips.has(name);
  }

  /** currently playing clip name (or '' when procedural) */
  get playing(): string {
    return this.currentName;
  }

  /** QA-only: hold a specific mixer time while still rendering the pose. */
  setQaTime(seconds: number | null): void {
    this.qaFreeze = seconds !== null;
    if (seconds !== null && this.current && !this.holdingPose) {
      this.current.action.time = seconds % this.current.duration;
    }
  }

  playQaClip(name: string, seconds: number | null = null): boolean {
    const pose = this.lib ? undefined : this.data.model.sleepPose;
    if (this.lib) this.rig.tailMix = 0;
    const clip = pose && (name === 'sleep' || name === 'getup') ? this.clips.get(name) : this.rawClips.get(name) ?? this.clips.get(name);
    if (!clip) return false;
    this.idleAllowed = false;
    this.once = null;
    this.rig.restoreBase();
    this.mixer?.stopAllAction();
    this.current = null;
    this.fadeTo(name, 0, 1, clip);
    clip.action.setLoop(LoopRepeat, Infinity);
    this.holdingPose = !!pose && name === 'sleep';
    this.rig.poseTarget = this.rig.rest = this.holdingPose ? 1 : 0;
    this.rig.snapPose(this.holdingPose || name === 'getup' ? 1 : 0);
    if (this.holdingPose) { clip.action.time = pose!.time; clip.action.paused = true; }
    this.setQaTime(seconds);
    this.applyProcMode();
    return true;
  }

  private fadeTo(name: string, fade: number, timeScale = 1, def?: ClipDef): void {
    const next = def ?? this.clips.get(name);
    if (!next) return;
    if (this.current === next && next.loop) return;
    const prev = this.current;
    next.action.reset();
    next.action.enabled = true;
    next.action.setEffectiveTimeScale(timeScale);
    next.action.setEffectiveWeight(1);
    next.action.play();
    if (prev && prev.action !== next.action && fade > 0) next.action.crossFadeFrom(prev.action, fade, false);
    else if (prev && prev.action !== next.action) prev.action.stop();
    else if (fade > 0) next.action.fadeIn(fade);
    this.current = next;
    this.currentName = name;
  }

  /** Looping base layer. Ignored (procedural fallback) if the clip isn't there. */
  setBase(name: BaseAnim, fade = 0.45, timeScale = 1): void {
    if (this.qaHold) return;
    this.base = name;
    if (this.lib) {
      if (name === 'idle' || name === 'sleep') this.lib.setBase(name, fade, this.root.position.y < 0.01);
      return this.applyLib();
    }
    if (this.once) return; // returns here when the one-shot ends
    const sp = this.data.model.sleepPose;
    const hold = name === 'sleep' && !!sp && this.clips.has(sp.clip);
    const key = this.clips.has(name) ? name : name === 'run' && this.clips.has('walk') ? 'walk' : this.clips.has('idle') ? 'idle' : '';
    if (key) {
      if (this.currentName === key) this.current?.action.setEffectiveTimeScale(timeScale);
      else this.fadeTo(key, fade, timeScale);
    }
    if (hold && this.current) {
      // freeze the chosen frame of the lying clip; the held pose offsets + breathing are layered on top
      this.current.action.time = sp!.time;
      this.current.action.paused = true;
      if (!fade) this.rig.snapPose(1);
    }
    this.holdingPose = hold;
    this.rig.poseTarget = hold ? 1 : 0;
    this.rig.rest = name === 'sleep' ? 1 : 0;
    this.rig.sleep = name === 'sleep' && !this.clips.has('sleep') && !hold ? 1 : 0;
    this.applyProcMode();
  }

  get baseName(): BaseAnim {
    return this.base;
  }

  /** Play a clip once, then return to the base layer. Returns false if the clip is unavailable. */
  playOnce(name: string, opts: { fade?: number; timeScale?: number; onDone?: () => void; maxSeconds?: number } = {}): boolean {
    if (this.lib) { const ok = !this.qaHold && this.lib.playOnce(name, opts.maxSeconds, opts.onDone); if (ok) this.applyLib(); return ok; }
    const c = this.clips.get(name);
    if (!c) return false;
    const fade = opts.fade ?? 0.4;
    const scale = opts.timeScale ?? 1;
    let len = c.duration / scale;
    if (opts.maxSeconds) len = Math.min(len, opts.maxSeconds);
    this.once = { name, left: len - fade, scale, onDone: opts.onDone };
    this.holdingPose = false;
    this.rig.poseTarget = this.rig.rest = 0;
    this.fadeTo(name, fade, scale);
    if (c.loop) c.action.setLoop(LoopRepeat, Infinity);
    this.applyProcMode();
    return true;
  }

  cancelOnce(fade = 0.3): void {
    if (this.lib) { this.lib.cancel(); return this.applyLib(); }
    if (!this.once) return;
    this.once = null;
    this.setBase(this.base, fade);
  }

  get busyOnce(): boolean {
    return this.lib ? this.lib.busyOnce : !!this.once;
  }

  /** Whether a baked clip currently supplies the body pose (procedural pose effects are muted). */
  private applyProcMode(): void {
    const poseClip = this.currentName === 'sleep' || this.currentName === 'eat' || this.currentName === 'getup' || this.currentName === 'sit' || this.currentName === 'sniff';
    this.rig.proceduralPose = this.hasClips ? 0 : 1;
    // look-at is muted while a pose clip is dominant
    const lookMute: Record<string, number> = { sleep: 0, eat: 0.1, getup: 0, sit: 0.2, sniff: 0.05, cute: 0.5, idle: 0.85, walk: 0.5, run: 0.3, run2: 0.3, foxrun: 0.3 };
    this.rig.lookStrength = this.base === 'sleep' && !this.once ? 0 : this.currentName ? lookMute[this.currentName] ?? 1 : 1;
    this.rig.additiveMotion = !this.current ? 1 : poseClip ? 0.12 : this.currentName === 'idle' ? 0.55 : 0.25;
  }

  /** Pick walk/run/idle from a world-space speed (units/s). */
  setLocomotion(speed: number): void {
    this.speed = speed;
    if (this.lib) { if (!this.qaHold) { this.lib.locomote(speed); this.applyLib(); } return; }
    if (this.once || this.base === 'sleep') return;
    if (speed > 0.9) this.setBase('run', 0.25, Math.min(1.6, 0.8 + speed * 0.35));
    else if (speed > 0.08) this.setBase('walk', 0.3, Math.min(1.5, 0.7 + speed * 1.1));
    else this.setBase('idle', 0.35);
  }

  /** A little vertical hop of the whole body. */
  hop(strength = 1): void {
    if (this.hopping || this.hopIn > 0) return;
    const wait = this.lib && !this.qaHold && strength >= 0.45 ? this.lib.leap() : 0;
    if (wait) { this.hopIn = wait; this.hopNext = strength; return this.applyLib(); }
    this.hopping = true;
    this.hopV = 2.6 * strength;
  }

  private sampleClipFloors(): void {
    if (!this.mixer || !this.clips.size) return;
    for (const candidate of this.clips.values()) candidate.action.stop();
    const restBox = new Box3();
    this.model.pivot.updateWorldMatrix(true, true);
    for (const sm of this.model.skinned) {
      sm.computeBoundingBox();
      if (sm.boundingBox) restBox.union(sm.boundingBox.clone().applyMatrix4(sm.matrixWorld));
    }
    if (!restBox.isEmpty()) this.clipRestFloor = restBox.min.y;
    const saved = this.current;
    const savedTime = saved?.action.time ?? 0;
    const savedEnabled = saved?.action.enabled;
    const root = this.model.pivot.parent;
    const savedRootPosition = root?.position.clone();
    for (const [name, def] of this.clips) {
      const action = def.action;
      for (const candidate of this.clips.values()) candidate.action.stop();
      action.reset(); action.enabled = true; action.setEffectiveWeight(1); action.play();
      let min = Infinity;
      for (let i = 0; i < 24; i++) {
        action.time = def.duration * (i / 24);
        this.mixer.update(0);
        this.model.pivot.updateWorldMatrix(true, true);
        for (const sm of this.model.skinned) {
          sm.computeBoundingBox();
          if (sm.boundingBox) {
            _box.copy(sm.boundingBox).applyMatrix4(sm.matrixWorld);
            min = Math.min(min, _box.min.y);
          }
        }
      }
      if (Number.isFinite(min)) this.clipFloor.set(name, min);
      action.stop();
    }
    if (saved) {
      saved.action.reset(); saved.action.enabled = savedEnabled ?? true;
      saved.action.time = savedTime; saved.action.play();
      this.mixer.update(0);
    }
    if (root && savedRootPosition) root.position.copy(savedRootPosition);
  }
  /** What a crate has to match for this cat to climb out of it, or null if it was made before it could. */
  get crate(): { rim: number; height: number } | null { return this.lib?.crate ?? null; }
  /** Put the cat to sleep in a crate whose front edge is at z. */
  curlUpIn(x: number, z: number): void { this.climb = { x, z: z - this.crate!.rim, gone: 0 }; this.lib!.curlUp(); this.applyLib(); }
  climbOut(done: () => void): void { this.lib!.climbOut(() => { this.climb = null; done(); }); }
  /** Stop half way (the intro was skipped): on its feet at once. */
  leaveCrate(): void { if (!this.climb) return; this.climb = null; this.lib!.standNow(); this.applyLib(); }

  setFur(on: boolean): void {
    this.fur.setEnabled(on);
  }

  /** QA / perf checks: pin the number of fur shells (null = adaptive by frame time). */
  lockFurShells(count: number | null): void {
    this.fur.lockShells(count);
  }

  update(dt: number, time: number): void {
    // --- base layer ---
    this.rig.restoreBase();
    this.eyes?.restore();
    if (this.mixer) this.mixer.update(this.qaFreeze ? 0 : dt);
    if (this.qaHold && this.currentName === 'getup' && this.current && this.data.model.sleepPose) {
      // Match the game wake-up decay even when the viewer is paused or scrubbed.
      this.rig.poseTarget = Math.exp(-2.6 * this.current.action.time);
      this.rig.snapPose(this.rig.poseTarget);
    }

    if (this.lib) {
      if (this.climb) { this.climb.gone = Math.max(this.climb.gone, this.lib.travelled); this.root.position.set(this.climb.x, 0, this.climb.z + this.climb.gone); this.root.rotation.y = 0; }
      if (!this.qaHold) { this.lib.update(dt, this.root.rotation.y); this.applyLib(); }
      if (this.hopIn > 0 && (this.hopIn -= dt) <= 0) { this.hopping = true; this.hopV = 2.6 * this.hopNext; }
    } else if (this.once) {
      this.once.left -= dt;
      if (this.once.left <= 0) {
        const done = this.once.onDone;
        this.once = null;
        this.currentName = '';
        this.setBase(this.base, 0.4);
        done?.();
      }
    } else if (this.idleAllowed && this.base === 'idle' && this.hasClips) {
      this.personalityIn -= dt;
      if (this.personalityIn <= 0) {
        this.personalityIn = 22 + Math.random() * 25;
        const pick: OneShot[] = ['sit', 'sniff', 'cute'].filter((n) => this.has(n)) as OneShot[];
        if (pick.length) this.playOnce(pick[Math.floor(Math.random() * pick.length)]!, { maxSeconds: 4 });
      }
    }

    // --- hop physics ---
    if (this.hopping) {
      this.hopV -= 9.8 * dt;
      this.hopY += this.hopV * dt;
      if (this.hopY <= 0) {
        this.hopY = 0;
        this.hopping = false;
        this.hopV = 0;
      }
    }
    const pivot = this.model.pivot;
    pivot.position.y = 0;
    if (this.lib) {
      const blending = this.lib.blending;
      this.rig.update(dt, time);
      pivot.position.y = this.hopY;
      if (blending) { // halfway between two poses a paw can dip through the floor: rest the cat on its lowest joint
        pivot.updateWorldMatrix(true, true);
        let low = Infinity;
        for (const bone of this.model.skinned[0]!.skeleton.bones) low = Math.min(low, bone.matrixWorld.elements[13]!);
        pivot.position.y += Math.max(0, this.root.position.y + this.hopY - low);
      }
      this.mouth?.(this.qaFreeze ? 0 : dt, this.speed <= 0.08 && ['idle', 'sit_idle', 'loaf_idle', 'sphinx_idle', 'sit_look'].includes(this.currentName));
      const r = this.rig, asleep = /sleep$/.test(this.currentName);
      this.eyes?.update(this.qaFreeze ? 0 : dt, { target: r.lookStrength > 0.2 ? r.lookTarget : null, happy: r.happy, stroke: r.stroke, excite: r.excite, light: this.light, interest: this.interest, asleep,
        calm: this.speed <= 0.08 && !r.lookTarget && /idle|look|loaf|knead/.test(this.currentName) });
      this.fur.update(dt);
      return;
    }
    // In the retargeted walk the front pads are ~25 mm higher over a 34 cm
    // stance. Pitch about the pet's local X, never the room/world axes.
    const settle = this.qaHold ? 1 : 1 - Math.exp(-12 * dt);
    const pitch = this.pawBones.length !== 4 ? 0 : this.currentName === 'walk' ? 0.05
      : this.currentName === 'sit' ? 0.125 : this.currentName === 'sniff' ? 0.12 : this.currentName === 'idle' ? 0.055 : 0;
    pivot.rotation.x += (pitch - pivot.rotation.x) * settle;
    const moving = this.speed > 0.08 && !this.once;
    this.rig.eatHeadDown = this.currentName === 'eat' ? 1 : 0;
    this.rig.update(dt, time);
    this.plantPaws(settle);
    this.mouth?.(this.qaFreeze ? 0 : dt, !moving && !this.holdingPose && ['idle', 'sit', 'cute'].includes(this.currentName));
    this.fur.update(dt);
  }

  private plantPaws(settle: number): void {
    const pivot = this.model.pivot;
    const floor = this.clipFloor.get(this.currentName);
    let desired = floor === undefined ? 0 : this.clipRestFloor - floor;
    // Use the lowest pad for supported poses, but preserve the flight phase
    // of a gallop. No second procedural bob on top of the baked gait.
    if (this.pawBones.length === 4 && ['walk', 'idle', 'sit', 'sniff', 'eat', 'sleep', 'getup'].includes(this.currentName)) {
      desired = -Infinity;
      for (const { toe, height } of this.pawBones) {
        desired = Math.max(desired, height - this.root.worldToLocal(toe.getWorldPosition(_v)).y);
      }
    }
    const sp = this.data.model.sleepPose;
    // Mid-fold the extended limbs still need their full ground clearance.
    if (sp) desired = MathUtils.lerp(desired, -sp.drop, MathUtils.smoothstep(this.rig.poseWeight, 0.8, 1));
    this.rootOffset += (MathUtils.clamp(desired, -0.25, 0.2) - this.rootOffset) * settle;
    pivot.position.y = this.hopY + this.rootOffset;
    for (const { toe, normal, height } of this.pawBones) {
      const gap = this.root.worldToLocal(toe.getWorldPosition(_v)).y - height;
      const weight = 1 - MathUtils.smoothstep(gap, 0.005, 0.055);
      if (!weight) continue;
      // Bring world up into toe space: cancel ankle pitch/roll but keep yaw.
      _v2.copy(_up).applyQuaternion(toe.getWorldQuaternion(_q).invert());
      _q.setFromUnitVectors(normal, _v2);
      _q.slerp(_identity, 1 - weight);
      toe.quaternion.multiply(_q);
    }
  }

  headWorld(out = new Vector3()): Vector3 {
    if (this.head) return this.head.getWorldPosition(out).add(_v.set(0, 0.1, 0));
    return this.root.getWorldPosition(out).add(_v.set(0, 1, 0));
  }

  centreWorld(out = new Vector3()): Vector3 {
    _box.setFromObject(this.model.pivot);
    return _box.getCenter(out);
  }

  /** Raycast the skinned mesh; returns the hit or null. */
  hit(ray: Raycaster): Intersection | null {
    // cheap reject with a loose box around the pet
    this.root.getWorldPosition(_v);
    _box.min.set(_v.x - 0.7, _v.y - 0.05, _v.z - 0.9);
    _box.max.set(_v.x + 0.7, _v.y + 1.4, _v.z + 0.9);
    if (!ray.ray.intersectsBox(_box)) return null;
    const hits = ray.intersectObjects(this.model.skinned as Object3D[], false);
    return hits[0] ?? null;
  }
}

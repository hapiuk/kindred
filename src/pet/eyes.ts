import { MathUtils, Matrix4, Quaternion, type SkinnedMesh, Vector3 } from 'three';

/** What the rest of the app knows that shows in a cat's eyes. */
export interface EyeMood {
  /** something being watched, in world space */
  target: Vector3 | null;
  happy: number; stroke: number; excite: number;
  /** 0..1 a toy, food or a person has its attention */
  interest: number;
  /** 0 dark .. 1 bright day */
  light: number;
  asleep: boolean;
  /** resting, not walking or busy: the only time a cat slow-blinks */
  calm: boolean;
}

const rnd = (a: number, b: number): number => a + Math.random() * (b - a);
const ease = (x: number): number => MathUtils.smoothstep(x, 0, 1);

/**
 * Living eyes for cats built with them (pipeline/motion/eyes.mjs). The movements already carry eyelids (shut asleep, screwed up in a yawn);
 * this adds what is never the same twice: blinks, slow blinks, small shifts of gaze, and pupils that answer to light and excitement.
 *
 * From life: cats blink about 4 times a minute, far less than people, and the lid drops faster than it lifts. A slow blink is a few
 * half blinks, then the eyes narrow or close and stay so for a moment. Pupils are slits in bright light and round in the dark or when keyed up.
 */
export class Eyes {
  static from(meshes: SkinnedMesh[]): Eyes | null { return meshes.some((m) => m.morphTargetDictionary && 'closedL' in m.morphTargetDictionary) ? new Eyes(meshes) : null; }

  /** pins for checks and previews: any value set here wins */
  hold: { lids?: number; dilate?: number; x?: number; y?: number } = {};
  private readonly baked: number[];
  private lid = 0;
  private pupil = 0.45;
  private x = 0; private y = 0; private gx = 0; private gy = 0;
  private gazeIn = 1;
  private blinkIn = rnd(2, 8);
  private blinkT = -1; private depth = 1; private lead = 0;
  private slowT = -1; private slowIn = rnd(12, 30);
  private lastStroke = 0;
  private readonly d = new Vector3(); private readonly q = new Quaternion(); private readonly m = new Matrix4();

  private constructor(private readonly meshes: SkinnedMesh[]) { this.baked = [...(meshes[0]!.morphTargetInfluences ?? [])]; }

  /** Call before the animation mixer: puts back what the movement last set, because the mixer skips values it thinks are unchanged. */
  restore(): void { for (const m of this.meshes) this.baked.forEach((v, i) => { m.morphTargetInfluences![i] = v; }); }

  /** a full blink, or a half one */
  blink(depth = 1): void { if (this.blinkT < 0) { this.blinkT = 0; this.depth = depth; this.lead = rnd(-0.012, 0.012); } }
  slowBlink(): void { if (this.slowT < 0) this.slowT = 0; }

  /** lid drop 80 ms, a moment shut, then about 220 ms to lift */
  private blinkAt(t: number): number { return t < 0 ? 0 : t < 0.08 ? ease(t / 0.08) : t < 0.13 ? 1 : t < 0.35 ? 1 - ease((t - 0.13) / 0.22) : 0; }
  /** two half blinks, then narrowed almost shut for a moment, then a slow opening: about 4.5 s */
  private slowAt(t: number): number {
    if (t < 0) return 0;
    const bump = (a: number, b: number): number => Math.sin(Math.PI * MathUtils.clamp((t - a) / (b - a), 0, 1));
    return Math.max(0.5 * bump(0, 0.8), 0.55 * bump(0.9, 1.7), 0.92 * ease((t - 1.6) / 0.7) * (1 - ease((t - 3.4) / 1.1)));
  }

  update(dt: number, mood: EyeMood): void {
    const first = this.meshes[0]!, dict = first.morphTargetDictionary!, inf = first.morphTargetInfluences!, at = (n: string): number => dict[n]!;
    inf.forEach((v, i) => { this.baked[i] = v; });
    const shutBy = (inf[at('halfL')]! + inf[at('closedL')]!) / 2 + (inf[at('closedL')]! > 0 ? inf[at('closedL')]! / 2 : 0); // half then closed, back to 0..1
    const away = mood.asleep || shutBy > 0.7;

    // --- eyelids
    this.blinkIn -= dt; this.slowIn -= dt;
    if (mood.stroke > 0.4 && this.lastStroke <= 0.4) this.slowIn = Math.min(this.slowIn, rnd(0.6, 2)); // being petted is when it happens most
    this.lastStroke = mood.stroke;
    if (away) { this.slowT = -1; this.blinkIn = Math.max(this.blinkIn, 1.5); } else {
      if (this.blinkIn <= 0) { this.blink(Math.random() < 0.35 ? rnd(0.45, 0.6) : 1); this.blinkIn = rnd(5, 24); }
      if (this.slowIn <= 0) { if (mood.calm && mood.happy > 0.55 && mood.excite < 0.3) this.slowBlink(); this.slowIn = mood.stroke > 0.4 ? rnd(6, 12) : rnd(20, 50); }
    }
    if (!mood.calm && mood.stroke < 0.2) this.slowT = this.slowT > 0 && this.slowT < 3.4 ? 3.4 : this.slowT; // open up when something happens
    if (this.blinkT >= 0 && (this.blinkT += dt) > 0.4) this.blinkT = -1;
    if (this.slowT >= 0 && (this.slowT += dt) > 4.5) this.slowT = -1;
    // heavy lids sink slowly and lift a little quicker; excitement opens them wide
    const want = away ? Math.max(shutBy, mood.asleep ? 1 : 0) : MathUtils.clamp(Math.max(shutBy, 0.32 * mood.stroke) - 0.25 * mood.excite, 0, 1);
    this.lid += MathUtils.clamp(want - this.lid, -2.6 * dt, (mood.asleep ? 0.9 : 3.2) * dt);
    const slow = this.slowAt(this.slowT);
    const lids = [this.lead, -this.lead].map((l) => this.hold.lids ?? Math.max(this.lid, slow, this.depth * this.blinkAt(this.blinkT < 0 ? -1 : Math.max(0, this.blinkT + l))));

    // --- gaze: on whatever it is watching, otherwise resting on one spot and then flicking to another
    let speed = 30;
    if (mood.target && !away) {
      const head = first.skeleton.bones.find((b) => /^head$/i.test(b.name)) ?? first.skeleton.bones[0]!, i = first.skeleton.bones.indexOf(head);
      this.d.copy(mood.target).sub(head.getWorldPosition(new Vector3()));
      this.q.setFromRotationMatrix(this.m.extractRotation(this.m.multiplyMatrices(head.matrixWorld, first.skeleton.boneInverses[i]!))).invert();
      this.d.applyQuaternion(this.q);
      this.gx = MathUtils.clamp(Math.atan2(this.d.x, Math.max(0.05, this.d.z)) / 0.5, -1, 1);
      this.gy = MathUtils.clamp(Math.atan2(this.d.y, Math.hypot(this.d.x, this.d.z)) / 0.5, -1, 1);
      speed = 18; this.gazeIn = 0.4;
    } else if ((this.gazeIn -= dt) <= 0) {
      const wide = Math.random() < 0.2;
      this.gx = rnd(-1, 1) * (wide ? 0.8 : 0.3); this.gy = rnd(-0.6, 0.5) * (wide ? 0.6 : 0.25); this.gazeIn = rnd(0.7, 3.6);
      if (wide && Math.random() < 0.4 && !away) this.blink(); // big shifts of gaze are often hidden by a blink
    }
    const k = 1 - Math.exp(-speed * dt);
    this.x += (this.gx - this.x) * k; this.y += (this.gy - this.y) * k;

    // --- pupils: quick to close down, slower to open up
    // a soft oval by day, never the hard slit of full sun; toys, food and company open it up
    const arousal = Math.max(mood.excite, mood.interest, 0.45 * mood.stroke);
    const open = MathUtils.clamp(MathUtils.lerp(0.78, 0.42, mood.light) + 0.42 * arousal + (inf[at('dilate')]! - 0.45), 0.3, 1);
    this.pupil += (open - this.pupil) * (1 - Math.exp(-(open < this.pupil ? 5 : 2.2) * dt));
    const wide = this.hold.dilate ?? this.pupil, room = 1 - 0.65 * wide;

    const set = (n: string, v: number): void => { for (const m of this.meshes) m.morphTargetInfluences![at(n)] = v; };
    (['L', 'R'] as const).forEach((s, i) => { const c = MathUtils.clamp(lids[i]!, 0, 1); set(`half${s}`, c < 0.5 ? 2 * c : 2 - 2 * c); set(`closed${s}`, c < 0.5 ? 0 : 2 * c - 1); });
    set('lookX', (this.hold.x ?? this.x) * room); set('lookY', (this.hold.y ?? this.y) * room); set('dilate', wide);
  }
}

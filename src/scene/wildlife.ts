import {
  AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, Color, DoubleSide, Group, InstancedMesh,
  Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, Points, PointsMaterial, Quaternion, SRGBColorSpace, Vector3, type IUniform,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { BACK, DX, DZ, ROWS, plotRadius } from '../game/house';
import { GROUND, HOLLOW, LANE_HALF, PLOT_FRONT, laneZ, pondDistance } from './ground';
import { textures } from './effects';

/**
 * Wildlife (owner: "maybe add some simple wildlife that rarely appears moving through the forest and off scene").
 *
 * - A deer, a fox, a rabbit and a pair of songbirds (public/room/wild_*.glb, assets/blender/garden_wildlife.py): ONE mesh and ONE
 *   material each, no skeleton. Legs swing, heads bob or dip to graze, the fox's brush wags and wings flap in the vertex shader from
 *   the vertex position (see RIGS), driven by 4 uniforms; the walk itself is a few vector ops per frame. One draw call (+ a shadow
 *   blob) while an animal is out, nothing at all while none is.
 * - Rare: one visitor at a time, the next one 35-95 s after the last left (first one 18-40 s in). Paths start and end beyond the fog
 *   (|x| or |z| > 16 m), follow corridors through the forest, along the lane or high overhead, are relaxed around tree trunks and
 *   never enter the plot (with a margin), the pond or the house.
 * - Butterflies by day around the verge and the forest edge, fireflies through the forest at night: one instanced draw and one
 *   points draw, both hidden when out of season for the hour.
 * - `onWildlife` is called twice a second while an animal is out, with where it is and whether it is on screen, so the cat can
 *   react later (watch, chatter at birds, run to the window). Updates stop while the page is hidden and dt is clamped by the caller.
 */
export type WildKind = 'deer' | 'fox' | 'rabbit' | 'birds';
export interface WildlifeEvent { kind: WildKind; pos: Vector3; heading: number; onScreen: boolean; leaving: boolean }

/** Geometry-space rig landmarks (glTF frame: +Z forward, +Y up), as exported by garden_wildlife.py. */
const RIGS: Record<WildKind, { hip: number; mid: number; neckZ: number; neckY: number; tailZ: number; scale: number; speed: number; stride: number }> = {
  deer: { hip: .5, mid: 0, neckZ: .3, neckY: .76, tailZ: -.36, scale: .85, speed: .8, stride: .42 },
  fox: { hip: .16, mid: 0, neckZ: .18, neckY: .23, tailZ: -.19, scale: 1, speed: 1.5, stride: .55 },
  rabbit: { hip: .08, mid: 0, neckZ: .06, neckY: .16, tailZ: -.12, scale: 1.05, speed: 1.25, stride: 0 },
  birds: { hip: 0, mid: 0, neckZ: 1, neckY: 1, tailZ: -1, scale: 1.1, speed: 3.4, stride: 0 },
};

const RIG_VERT = /* glsl */`
uniform vec4 uRig;      // hip y, body mid z, neck z, neck y
uniform vec4 uGait;     // phase, stride (rad), head dip 0..1, flap phase
uniform vec2 uTail;     // tail z, wag
uniform float uWing;    // wing flap amplitude (birds)
`;
const RIG_BEGIN = /* glsl */`
#include <begin_vertex>
{
  vec3 p = transformed;
  // legs: four quadrants swing about the hip in a diagonal (trot) pairing; the swing fades in below the hip
  float legW = smoothstep(uRig.x, uRig.x - 0.14 * max(uRig.x, 0.12) - 0.04, p.y);
  if (uGait.y > 0.0 && legW > 0.0) {
    float front = step(uRig.y, p.z), left = step(0.0, p.x);
    float ph = uGait.x + 3.14159 * abs(front - left);
    float a = uGait.y * sin(ph) * legW;
    float pz = front > 0.5 ? max(p.z, uRig.y + 0.01) : min(p.z, uRig.y - 0.01);
    vec2 d = vec2(p.z - pz, p.y - uRig.x);
    float c = cos(a), s = sin(a);
    p.z = pz + d.x * c - d.y * s;
    p.y = uRig.x + d.x * s + d.y * c;
    p.y += max(0.0, -sin(ph)) * 0.025 * legW * uRig.x * 3.0; // lift the foot on the forward swing
  }
  // head and neck: a nod with the gait, or a dip to graze (negative angle = nose down)
  float headW = smoothstep(uRig.z, uRig.z + 0.12, p.z) * step(uRig.w * 0.85, p.y);
  if (headW > 0.0) {
    float a = -(uGait.z * 1.05 + 0.05 * sin(uGait.x * 2.0) * step(0.001, uGait.y)) * headW;
    vec2 d = vec2(p.z - uRig.z, p.y - uRig.w);
    float c = cos(a), s = sin(a);
    p.z = uRig.z + d.x * c - d.y * s;
    p.y = uRig.w + d.x * s + d.y * c;
  }
  // tail wag
  float tailW = smoothstep(uTail.x, uTail.x - 0.18, p.z);
  p.x += tailW * uTail.y * sin(uGait.x * 0.5 + 1.0) * (uTail.x - p.z) * 1.6;
  // wings: span beyond the body flaps up and down, tips most
  float span = max(abs(p.x) - 0.03, 0.0);
  p.y += uWing * span * sin(uGait.w) * 1.6;
  p.x -= sign(p.x) * uWing * span * span * 2.0 * abs(sin(uGait.w));
  transformed = p;
}
`;

type Rigged = { mesh: Mesh; shadow: Mesh; uRig: IUniform<number[]>; uGait: IUniform<number[]>; uTail: IUniform<number[]>; uWing: IUniform<number> };

/** One visitor in progress. */
interface Walk { kind: WildKind; path: Vector3[]; at: number; seg: number; t: number; phase: number; pause: number; graze: number; pauses: number[]; flyY: number; extra?: Vector3 }

const rand = (a: number, b: number) => a + Math.random() * (b - a);

export class Wildlife {
  readonly group = new Group();
  onWildlife: ((e: WildlifeEvent) => void) | null = null;
  enabled = true;
  private rigs: Partial<Record<WildKind, Rigged>> = {};
  private partner: Rigged | null = null; // the second bird
  private walk: Walk | null = null;
  private timer = rand(18, 40);
  private notify = 0;
  private obstacles: [number, number][] = [];
  private level = 0;
  private flutter = new Flutter();
  private tmp = new Vector3();
  private dir = new Vector3();

  constructor() {
    this.group.name = 'wildlife';
    this.group.add(this.flutter.group);
  }

  /** Load the four animals; a failure just leaves that kind out (it is decoration). */
  async load(base: string): Promise<void> {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const shadeMat = new MeshBasicMaterial({ map: textures.shadow(), transparent: true, depthWrite: false, opacity: .45 });
    await Promise.all((Object.keys(RIGS) as WildKind[]).map(async (kind) => {
      const name = kind === 'birds' ? 'bird' : kind;
      try {
        const scene = (await loader.loadAsync(`${base}room/wild_${name}.glb`)).scene;
        let src: Mesh | null = null;
        scene.traverse(o => { if (!src && (o as Mesh).isMesh) src = o as Mesh; });
        if (!src) return;
        const make = (): Rigged => {
          const m = src as unknown as Mesh;
          const mat = (m.material as MeshStandardMaterial).clone();
          mat.roughness = .85; mat.metalness = 0;
          const r = RIGS[kind];
          const u = { uRig: { value: [r.hip, r.mid, r.neckZ, r.neckY] }, uGait: { value: [0, 0, 0, 0] }, uTail: { value: [r.tailZ, 0] }, uWing: { value: 0 } };
          mat.onBeforeCompile = (s) => {
            Object.assign(s.uniforms, u);
            s.vertexShader = RIG_VERT + s.vertexShader.replace('#include <begin_vertex>', RIG_BEGIN);
          };
          mat.customProgramCacheKey = () => 'wild-rig';
          const mesh = new Mesh(m.geometry, mat);
          mesh.scale.setScalar(r.scale); mesh.visible = false; mesh.name = `wild:${kind}`;
          mesh.castShadow = false; mesh.receiveShadow = false;
          const shadow = new Mesh(new PlaneGeometry(1, 1), shadeMat);
          shadow.rotation.x = -Math.PI / 2; shadow.visible = false; shadow.renderOrder = 1;
          this.group.add(mesh, shadow);
          return { mesh, shadow, ...u };
        };
        this.rigs[kind] = make();
        if (kind === 'birds') this.partner = make();
      } catch { /* decoration: skip */ }
    }));
  }

  /** Tree trunk positions to steer around, and the plot level (its extent is kept clear). */
  setWorld(trees: [number, number][], level: number) { this.obstacles = trees; this.level = level; }

  /** Inside the plot (plus a margin), the pond or the house area: never walk there. */
  private blocked(x: number, z: number, margin = 1.1) {
    const half = plotRadius(this.level) * DX;
    if (x > -half - margin && x < half + margin && z > BACK - margin && z < BACK + ROWS * DZ + margin * .35) return true;
    return pondDistance(x, z) < 1.55;
  }

  /** Build a path for a kind: a corridor, randomly oriented, relaxed around trunks and out of the plot. */
  private plan(kind: WildKind): Vector3[] {
    const half = plotRadius(this.level) * DX, E = 17.5;
    const pts: [number, number][] = [];
    const pick = Math.random();
    if (kind === 'birds') {
      // high overhead, across the back forest or along the lane, diagonally
      const z0 = pick < .6 ? rand(-14, -6) : rand(12, 16), z1 = z0 + rand(-4, 4);
      for (let k = 0; k <= 8; k++) pts.push([-E - 4 + k * (2 * E + 8) / 8, z0 + (z1 - z0) * k / 8 + Math.sin(k) * .6]);
    } else if (pick < .4 || kind === 'deer' && pick < .5) {
      // through the back forest, east-west, wandering between the pond and the hollow
      const zc = rand(-10.8, -7.2);
      for (let k = 0; k <= 16; k++) { const x = -E + k * 2 * E / 16; pts.push([x, zc + Math.sin(x * .27 + zc) * 1.1 + rand(-.3, .3)]); }
    } else if (pick < .72) {
      // along the lane past the garden (fox and rabbit love it), stepping off into the forest at one end
      for (let k = 0; k <= 16; k++) { const x = -E + k * 2 * E / 16; pts.push([x, laneZ(x) + (Math.abs(x) > 9 ? (x > 0 ? 1 : -1) * 0 + (Math.abs(x) - 9) * .45 : 0) + rand(-.15, .15) * LANE_HALF]); }
    } else {
      // down one flank, from the back forest to the lane and off into the woods beyond
      const side = Math.random() < .5 ? -1 : 1, x0 = side * (half + rand(2.6, 4.2));
      for (let k = 0; k <= 16; k++) { const z = -E + k * 2 * E / 16; pts.push([x0 + Math.sin(z * .3) * .7 + (z > PLOT_FRONT + 3 ? side * (z - PLOT_FRONT - 3) * .6 : 0), z]); }
    }
    if (Math.random() < .5) pts.reverse();
    // relax: away from trunks, out of the plot and the pond
    if (kind !== 'birds') for (let it = 0; it < 6; it++) for (const p of pts) {
      for (const [tx, tz] of this.obstacles) {
        const dx = p[0] - tx, dz = p[1] - tz, d = Math.hypot(dx, dz);
        if (d < .62 && d > 1e-4) { p[0] += dx / d * (.62 - d) * .8; p[1] += dz / d * (.62 - d) * .8; }
      }
      let guard = 0;
      while (this.blocked(p[0], p[1]) && guard++ < 40) { const half2 = half + 1.2; p[0] += Math.abs(p[0]) < half2 ? Math.sign(p[0] || 1) * .25 : 0; p[1] += p[1] < (BACK + PLOT_FRONT) / 2 ? -.25 : .25; }
    }
    // densify for smooth travel (Catmull-Rom)
    const out: Vector3[] = [];
    for (let i = 0; i < pts.length - 1; i++) for (let k = 0; k < 6; k++) {
      const t = k / 6, a = pts[Math.max(0, i - 1)], b = pts[i], c = pts[i + 1], d = pts[Math.min(pts.length - 1, i + 2)];
      const cr = (j: 0 | 1) => .5 * (2 * b[j] + (-a[j] + c[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t + (-a[j] + 3 * b[j] - 3 * c[j] + d[j]) * t * t * t);
      out.push(new Vector3(cr(0), GROUND, cr(1)));
    }
    out.push(new Vector3(pts[pts.length - 1][0], GROUND, pts[pts.length - 1][1]));
    return out;
  }

  /** Send a visitor now (debug / tests). Picks a kind at random when none is given. */
  spawn(kind?: WildKind): boolean {
    const kinds = (Object.keys(this.rigs) as WildKind[]);
    if (!kinds.length) return false;
    const k = kind && this.rigs[kind] ? kind : kinds[Math.floor(Math.random() * kinds.length)];
    this.end();
    const path = this.plan(k);
    const pauses = k === 'birds' ? [] : Array.from({ length: k === 'deer' ? 2 : 1 + Math.floor(Math.random() * 2) }, () => rand(.25, .75));
    this.walk = { kind: k, path, at: 0, seg: 0, t: 0, phase: 0, pause: 0, graze: 0, pauses, flyY: rand(4.6, 6.4) };
    return true;
  }
  private end() {
    for (const r of [...Object.values(this.rigs), this.partner]) if (r) { r.mesh.visible = false; r.shadow.visible = false; }
    if (this.walk) this.onWildlife?.({ kind: this.walk.kind, pos: this.tmp.clone(), heading: 0, onScreen: false, leaving: true });
    this.walk = null;
  }
  get active(): WildKind | null { return this.walk?.kind ?? null; }

  /**
   * @param night 0..1 (fireflies), day visibility for butterflies
   * @param onScreen projects a world point, for the cat hook
   */
  update(dt: number, time: number, night: number, reducedMotion: boolean, onScreen: (p: Vector3) => boolean) {
    if (typeof document !== 'undefined' && document.hidden) return;
    this.flutter.update(dt, time, night, reducedMotion, this.level);
    if (!this.enabled) { if (this.walk) this.end(); return; }
    if (!this.walk) {
      this.timer -= dt;
      if (this.timer <= 0) { this.timer = rand(35, 95); this.spawn(); }
      return;
    }
    const w = this.walk, r = RIGS[w.kind], rig = this.rigs[w.kind]!;
    // pauses: graze / sit up and look around
    if (w.pause > 0) {
      w.pause -= dt;
      w.graze = Math.min(1, w.graze + dt * 1.6);
    } else {
      w.graze = Math.max(0, w.graze - dt * 2.2);
      if (w.graze < .05) {
        let move = r.speed * dt * (w.kind === 'rabbit' ? (Math.sin(w.phase) > 0 ? 1.7 : .25) : 1);
        while (move > 0 && w.seg < w.path.length - 1) {
          const a = w.path[w.seg], b = w.path[w.seg + 1], len = a.distanceTo(b) || 1e-3;
          const left = (1 - w.t) * len;
          if (move < left) { w.t += move / len; move = 0; } else { move -= left; w.seg++; w.t = 0; }
        }
        w.phase += dt * (w.kind === 'rabbit' ? 9 : w.kind === 'fox' ? 10 : w.kind === 'birds' ? 0 : 6.5);
        const prog = (w.seg + w.t) / (w.path.length - 1);
        if (w.pauses.length && prog > w.pauses[0]) { w.pauses.shift(); w.pause = rand(2.5, 5); }
      }
    }
    if (w.seg >= w.path.length - 1) { this.end(); return; }
    const a = w.path[w.seg], b = w.path[w.seg + 1];
    const pos = this.tmp.copy(a).lerp(b, w.t);
    this.dir.copy(b).sub(a); const heading = Math.atan2(this.dir.x, this.dir.z);
    const m = rig.mesh;
    m.visible = true; rig.shadow.visible = w.kind !== 'birds';
    if (w.kind === 'birds') {
      const flap = time * 13;
      pos.y = GROUND + w.flyY + Math.sin(time * 1.3) * .25;
      rig.uWing.value = .9 + .3 * Math.sin(time * .7); rig.uGait.value[3] = flap;
      const p2 = this.partner!;
      p2.mesh.visible = true;
      p2.mesh.position.set(pos.x - Math.sin(heading) * 1.1 + Math.cos(heading) * .7, pos.y + .35 + Math.sin(time * 1.7) * .2, pos.z - Math.cos(heading) * 1.1 - Math.sin(heading) * .7);
      p2.mesh.rotation.set(0, heading, Math.sin(time * 1.1) * .15);
      p2.uWing.value = rig.uWing.value; p2.uGait.value[3] = flap + 1.3;
      m.rotation.set(0, heading, Math.sin(time * .9) * .12);
    } else {
      const bob = w.kind === 'rabbit' ? Math.max(0, Math.sin(w.phase)) * .14 * (w.graze < .05 ? 1 : 0) : Math.abs(Math.sin(w.phase)) * .012;
      pos.y = GROUND + bob;
      m.rotation.set(w.kind === 'rabbit' ? -Math.cos(w.phase) * .18 * (w.graze < .05 ? 1 : 0) : 0, heading, 0);
      const moving = w.graze < .05 ? 1 : 0;
      rig.uGait.value[0] = reducedMotion ? 0 : w.phase; rig.uGait.value[1] = r.stride * moving;
      rig.uGait.value[2] = w.kind === 'rabbit' ? 0 : w.graze;
      rig.uTail.value[1] = w.kind === 'fox' ? .35 : w.kind === 'deer' ? .15 : 0;
      rig.shadow.position.set(pos.x, GROUND + .006, pos.z);
      const s = (w.kind === 'deer' ? 1.15 : w.kind === 'fox' ? .7 : .42) * (1 - bob * 1.5);
      rig.shadow.scale.set(s * .6, s, 1); rig.shadow.rotation.z = -heading;
    }
    m.position.copy(pos);
    this.notify -= dt;
    if (this.notify <= 0 && this.onWildlife) {
      this.notify = .5;
      this.onWildlife({ kind: w.kind, pos: pos.clone(), heading, onScreen: onScreen(pos), leaving: false });
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------- butterflies, fireflies
const FLIES = 36, BUTTERFLIES = 6;
class Flutter {
  readonly group = new Group();
  private wings: InstancedMesh;
  private bPos: Vector3[] = [];
  private bGoal: Vector3[] = [];
  private bHeading: number[] = [];
  private flies: Points;
  private fBase = new Float32Array(FLIES * 3);
  private fPos = new Float32Array(FLIES * 3);
  private m = new Matrix4();
  private q = new Quaternion();
  private s = new Vector3(1, 1, 1);
  private up = new Vector3(0, 1, 0);
  private level = -1;
  private uTime = { value: 0 };
  constructor() {
    // a butterfly: two wings hinged on x = 0, flapped in the vertex shader (per-instance phase from gl_InstanceID)
    const cv = document.createElement('canvas'); cv.width = 64; cv.height = 32;
    const c = cv.getContext('2d')!;
    for (const sgn of [-1, 1]) {
      c.save(); c.translate(32, 16); c.scale(sgn, 1);
      c.fillStyle = '#ffffff'; c.beginPath(); c.ellipse(13, -5, 13, 9, -.35, 0, 6.283); c.fill(); c.beginPath(); c.ellipse(10, 8, 8, 6, .4, 0, 6.283); c.fill();
      c.fillStyle = 'rgba(40,30,30,.55)'; c.beginPath(); c.ellipse(20, -9, 4, 3, 0, 0, 6.283); c.fill();
      c.restore();
    }
    c.fillStyle = '#3a2e28'; c.fillRect(31, 6, 2, 20);
    const tex = new CanvasTexture(cv); tex.colorSpace = SRGBColorSpace;
    const g = new PlaneGeometry(.16, .08, 2, 1); g.rotateX(-Math.PI / 2);
    const mat = new MeshBasicMaterial({ map: tex, alphaTest: .4, side: DoubleSide });
    mat.onBeforeCompile = (s) => {
      s.uniforms.uTime = this.uTime;
      s.vertexShader = 'uniform float uTime;\n' + s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        { float a = (0.35 + 0.85 * abs(sin(uTime * 15.0 + float(gl_InstanceID) * 2.1))) ; float sx = sign(transformed.x), r = abs(transformed.x);
          transformed.x = sx * r * cos(a); transformed.y += r * sin(a); }`);
    };
    mat.customProgramCacheKey = () => 'butterfly';
    this.wings = new InstancedMesh(g, mat, BUTTERFLIES);
    this.wings.name = 'butterflies'; this.wings.frustumCulled = false;
    const cols = ['#f2c14e', '#ffffff', '#9fc4f0', '#f4a7b9', '#f2c14e', '#e8eef8'];
    for (let i = 0; i < BUTTERFLIES; i++) { this.wings.setColorAt(i, new Color(cols[i])); this.bPos.push(new Vector3()); this.bGoal.push(new Vector3()); this.bHeading.push(0); }
    const fg = new BufferGeometry(); fg.setAttribute('position', new BufferAttribute(this.fPos, 3));
    const glow = document.createElement('canvas'); glow.width = glow.height = 32;
    const gc = glow.getContext('2d')!, gr = gc.createRadialGradient(16, 16, 0, 16, 16, 16);
    gr.addColorStop(0, '#fffbd0'); gr.addColorStop(.25, 'rgba(255,236,140,.85)'); gr.addColorStop(1, 'rgba(255,220,120,0)'); gc.fillStyle = gr; gc.fillRect(0, 0, 32, 32);
    const gt = new CanvasTexture(glow); gt.colorSpace = SRGBColorSpace;
    this.flies = new Points(fg, new PointsMaterial({ map: gt, size: .15, transparent: true, depthWrite: false, blending: AdditiveBlending, opacity: 0, fog: false, sizeAttenuation: true }));
    this.flies.frustumCulled = false; this.flies.name = 'forest-fireflies';
    this.group.add(this.wings, this.flies);
  }
  /** A spot near flowers outside the house: the verge, the plot's side margins, the forest edge. */
  private goal(v: Vector3, level: number) {
    const half = plotRadius(level) * DX, k = Math.random();
    if (k < .45) v.set(rand(-half - 1.5, half + 1.5), 0, PLOT_FRONT + rand(.4, 1.4));
    else if (k < .8) v.set((Math.random() < .5 ? -1 : 1) * (half + rand(.4, 1.8)), 0, rand(BACK, PLOT_FRONT));
    else v.set(HOLLOW[0] + rand(-2, 2), 0, HOLLOW[1] + rand(-1.5, 1.5));
    v.y = GROUND + rand(.25, 1.1);
    return v;
  }
  private seed(level: number) {
    this.level = level;
    for (let i = 0; i < BUTTERFLIES; i++) { this.goal(this.bPos[i], level); this.goal(this.bGoal[i], level); }
    const half = plotRadius(level) * DX;
    for (let i = 0; i < FLIES; i++) {
      let x = 0, z = 0;
      for (let tries = 0; tries < 20; tries++) {
        x = rand(-12, 12); z = rand(-13, 15);
        const inPlot = x > -half - .5 && x < half + .5 && z > BACK - .5 && z < PLOT_FRONT + .3;
        if (!inPlot && pondDistance(x, z) > 1.2) break;
      }
      this.fBase.set([x, GROUND + rand(.25, 1.5), z], i * 3);
    }
    this.fPos.set(this.fBase);
  }
  update(dt: number, time: number, night: number, reducedMotion: boolean, level: number) {
    if (level !== this.level) this.seed(level);
    this.uTime.value = reducedMotion ? 0 : time;
    const day = Math.max(0, 1 - night * 2);
    this.wings.visible = day > .3;
    if (this.wings.visible && !reducedMotion) {
      for (let i = 0; i < BUTTERFLIES; i++) {
        const p = this.bPos[i], g = this.bGoal[i];
        if (p.distanceTo(g) < .25) this.goal(g, level);
        const d = g.clone().sub(p).normalize();
        const wob = Math.sin(time * 3 + i * 1.3);
        p.x += (d.x * .55 + Math.cos(time * 2.1 + i) * .35) * dt;
        p.z += (d.z * .55 + Math.sin(time * 1.7 + i * 2) * .35) * dt;
        p.y += (d.y * .4 + wob * .5) * dt;
        p.y = Math.max(GROUND + .15, p.y);
        this.bHeading[i] = Math.atan2(d.x, d.z);
        this.q.setFromAxisAngle(this.up, this.bHeading[i]);
        this.wings.setMatrixAt(i, this.m.compose(p, this.q, this.s));
      }
      this.wings.instanceMatrix.needsUpdate = true;
    }
    const fm = this.flies.material as PointsMaterial;
    fm.opacity = Math.max(0, night - .35) * 1.25;
    this.flies.visible = fm.opacity > .01;
    if (this.flies.visible && !reducedMotion) {
      for (let i = 0; i < FLIES; i++) {
        const k = i * 3, t = time * (.3 + (i % 7) * .05) + i * 1.7;
        this.fPos[k] = this.fBase[k] + Math.sin(t) * .4; this.fPos[k + 1] = this.fBase[k + 1] + Math.sin(t * 1.6) * .2; this.fPos[k + 2] = this.fBase[k + 2] + Math.cos(t * .8) * .35;
      }
      (this.flies.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
      // blink
      fm.size = .13 + .04 * Math.sin(time * 2.3);
    }
  }
}

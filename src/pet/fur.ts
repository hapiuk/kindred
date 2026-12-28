import {
  BufferGeometry,
  CustomBlending,
  OneFactor,
  ZeroFactor,
  DataTexture,
  DoubleSide,
  Float32BufferAttribute,
  Uint16BufferAttribute,
  LinearFilter,
  LinearMipmapLinearFilter,
  RGBAFormat,
  RepeatWrapping,
  SkinnedMesh,
  Vector3,
  type MeshPhysicalMaterial,
  type Object3D,
} from 'three';
import type { FurConfig } from '../types';
import { applyCoatSheen } from './coat';

/** Shell layers built per mesh; the adaptive quality tiers show an evenly spaced subset. */
const SHELLS = 10;
const TIERS = [10, 6, 4];

type Region = 'body' | 'head' | 'cheek' | 'ear' | 'neck' | 'chest' | 'belly' | 'thigh' | 'leg' | 'paw' | 'tail';

/** Shared defaults — a short, tidy coat. Pets override any of it in pet.json `model.fur`. */
const DEFAULTS = {
  length: 0.016,
  strandScale: 5.5,
  droop: 0.55,
  sway: 0.5,
  rootDark: 0.5,
  clump: 0.5,
  finDensity: 1,
  /** How far the coat lies down along the body: 0 stands straight out, 1 lies almost flat. */
  lay: 0.6,
  /** How strongly the coat parts into locks, each its own shade. This is what still reads as fur from across the room. */
  locks: 0.6,
  eyeClear: 0.075,
  /** Coat (model units) below which a vertex gets no shells at all: the painted face detail shows untouched. */
  bareBelow: 0.0016,
  /** Coat (model units) a silhouette fin needs: fins only stand on real fluff (cheek ruff, chest, tail), never on the face. */
  finMinLength: 0.004,
  /** Coat (model units) on the face: about half a millimetre of velvet on a real cat. Eyes, nose and lips stay bare. */
  face: 0.0034,
};
const DEFAULT_REGIONS: Record<Region, number> = {
  body: 1, head: 0.2, cheek: 0.55, ear: 0.3, neck: 1, chest: 1, belly: 1, thigh: 1, leg: 0.85, paw: 0.12, tail: 1.1,
};

/**
 * Runtime shell-fur overlay. Base meshes stay crisp and independently shadow-casting.
 *
 * What the shells do (all in the vertex/fragment patch below):
 *  - strands come from a cone-profile cell-noise texture sampled triplanar in bind-pose object space,
 *    so density and direction are uniform on every limb — no UV-island stripes, no seams;
 *  - shells displace along a *welded* (seam-free) normal by a per-vertex length (region lengths from
 *    bone weights + calibrated head regions), so the coat is longer on chest/tail/cheeks and bare
 *    over the eyes;
 *  - tips bend with gravity and sway with a small wind plus the pet's own motion (drag);
 *  - strands taper to a point, darken toward the roots (ambient occlusion in depth), and are
 *    antialiased with alpha-to-coverage for a soft fuzzy silhouette instead of hard stair-steps.
 */
export class FurShells {
  readonly shells: SkinnedMesh[] = [];
  readonly fins: SkinnedMesh[] = [];
  private enabled = true;
  private tier = 0;
  private lockedTier: number | null = null;
  private frameEma = 16;
  private tierClock = 0;
  private time = 0;
  private readonly layerUniforms: { value: number }[] = [];
  private readonly shared: Record<string, { value: unknown }>;
  private readonly lastPos = new Vector3();
  private readonly wind = new Vector3();
  private readonly velocity = new Vector3();
  private readonly tmp = new Vector3();
  private haveLast = false;
  private readonly sway: number;

  constructor(meshes: SkinnedMesh[], private readonly parent: Object3D, config: FurConfig = {}) {
    const cfg = { ...DEFAULTS, ...config };
    this.sway = cfg.sway;
    const strand = makeStrandTexture();
    this.shared = {
      uStrands: { value: strand },
      uLen: { value: cfg.length },
      uDroop: { value: cfg.droop },
      uSway: { value: cfg.sway },
      uWind: { value: this.wind },
      uTime: { value: 0 },
      uStrandScale: { value: cfg.strandScale },
      uRootDark: { value: cfg.rootDark },
      uClump: { value: cfg.clump },
      uLay: { value: cfg.lay },
      uLocks: { value: cfg.locks },
      uFinStrands: { value: makeFinTexture() },
    };
    for (const mesh of meshes) {
      const source = mesh.material as MeshPhysicalMaterial;
      buildFurAttributes(mesh, { ...DEFAULT_REGIONS, ...config.regions }, cfg.eyeClear, config.eyeUV, cfg.length, cfg.bareBelow, cfg.face);
      for (let i = 1; i <= SHELLS; i++) {
        const layer = { value: i / SHELLS };
        this.layerUniforms.push(layer);
        const shell = mesh.clone() as SkinnedMesh;
        shell.name = `${mesh.name || 'pet'}-fur-${i}`;
        shell.material = makeMaterial(source, layer, this.shared);
        shell.castShadow = false;
        shell.receiveShadow = true;
        shell.frustumCulled = false;
        shell.renderOrder = 1;
        parent.add(shell);
        this.shells.push(shell);
      }
      if (cfg.finDensity > 0) {
        const fin = buildFins(mesh, source, this.shared, cfg.finDensity, cfg.finMinLength / cfg.length);
        if (fin) { parent.add(fin); this.fins.push(fin); }
      }
    }
    this.refreshVisibility();
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    this.refreshVisibility();
  }

  /** Pin the shell count (QA / screenshots) or pass null to return to the adaptive tiers. */
  lockShells(count: number | null): void {
    this.lockedTier = count === null ? null : Math.max(0, TIERS.findIndex((t) => t <= count));
    if (this.lockedTier !== null) this.tier = this.lockedTier;
    this.refreshVisibility();
  }

  get shellCount(): number {
    return TIERS[this.tier]!;
  }

  update(dt: number): void {
    const ms = Math.max(0.1, dt * 1000);
    this.frameEma += (ms - this.frameEma) * (1 - Math.exp(-dt * 2));
    this.time += dt;
    this.tierClock += dt;
    if (this.lockedTier === null && this.tierClock > 1.5) {
      // Step down fast when slow, step back up only after sustained headroom.
      let next = this.tier;
      if (this.frameEma > 22 && next < TIERS.length - 1) next++;
      else if (this.frameEma < 14 && this.tierClock > 4 && next > 0) next--;
      if (next !== this.tier) {
        this.tier = next;
        this.tierClock = 0;
        this.refreshVisibility();
      }
    }
    this.updateWind(dt);
    (this.shared.uTime as { value: number }).value = this.time;
  }

  /** Ambient breeze plus drag from the pet's own movement, as a unit-ish world vector. */
  private updateWind(dt: number): void {
    this.parent.getWorldPosition(this.tmp);
    if (this.haveLast && dt > 1e-4) {
      this.velocity.lerp(this.tmp.clone().sub(this.lastPos).divideScalar(dt), 1 - Math.exp(-dt * 8));
    }
    this.lastPos.copy(this.tmp);
    this.haveLast = true;
    const t = this.time;
    this.wind.set(
      0.45 * Math.sin(t * 1.3) + 0.25 * Math.sin(t * 2.9 + 1.7),
      0.18 * Math.sin(t * 2.1 + 0.6),
      0.40 * Math.cos(t * 1.1 + 0.4) + 0.2 * Math.sin(t * 3.3),
    ).multiplyScalar(0.55 * this.sway);
    // Fur trails behind motion: opposite the velocity, capped.
    const drag = this.tmp.copy(this.velocity).multiplyScalar(-1.1);
    const m = drag.length();
    if (m > 1.2) drag.multiplyScalar(1.2 / m);
    this.wind.add(drag);
  }

  private refreshVisibility(): void {
    const n = TIERS[this.tier]!;
    for (let i = 0; i < this.shells.length; i++) {
      const layer = i % SHELLS;
      // Evenly spaced subset; renormalise the visible layers to span the whole coat depth.
      const rank = Math.floor(((layer + 1) * n) / SHELLS);
      const show = this.enabled && rank > Math.floor((layer * n) / SHELLS);
      this.shells[i]!.visible = show;
      if (show) this.layerUniforms[i]!.value = rank / n;
    }
    // Silhouette fins cost one extra draw call: drop them on the lowest quality tier.
    for (const fin of this.fins) fin.visible = this.enabled && this.tier < TIERS.length - 1;
  }
}

/** Strand alpha only thins the coverage. Written to the canvas as well, it would let the page behind the canvas show through the cat. */
function keepOpaque(m: MeshPhysicalMaterial): void {
  m.blending = CustomBlending;
  m.blendSrc = OneFactor; m.blendDst = ZeroFactor;
  m.blendSrcAlpha = ZeroFactor; m.blendDstAlpha = OneFactor;
}

function makeMaterial(
  source: MeshPhysicalMaterial,
  layer: { value: number },
  shared: Record<string, { value: unknown }>,
): MeshPhysicalMaterial {
  const m = source.clone();
  m.transparent = false;
  m.depthWrite = true;
  m.alphaTest = 0;
  // Soft, antialiased strand edges via the MSAA sample mask (falls back to a hard edge without MSAA).
  m.alphaToCoverage = true;
  keepOpaque(m);
  m.side = source.side;
  m.onBeforeCompile = (shader) => {
    applyCoatSheen(shader);
    shader.uniforms.uShell = layer;
    for (const [k, v] of Object.entries(shared)) shader.uniforms[k] = v;
    shader.vertexShader = `
attribute vec4 furA;
attribute vec3 furNormal;
attribute vec4 furComb;
varying float vFace;
uniform float uShell, uLen, uDroop, uSway, uTime, uLay;
uniform vec3 uWind;
varying vec3 vFurP;
varying vec3 vFurN;
varying float vFurX;
varying float vShell;
varying float vFurL;
${shader.vertexShader}`
      // Shell offset along the welded normal, applied to the bind pose before skinning.
      .replace('#include <begin_vertex>', `#include <begin_vertex>
float furLen = uLen * furA.y;
// rooted upright, then bending over to lie the way the coat grows
transformed += furNormal * (furLen * uShell * mix(1.0 - 0.45 * uLay * length(furComb.xyz), 1.0, furComb.w)) + furComb.xyz * (furLen * mix(1.5 * uLay, 1.6, furComb.w) * pow(uShell, 1.5));
vFace = furComb.w;
vFurP = position; vFurN = normal; vFurX = furA.x; vFurL = furA.y; vShell = uShell;`)
      // Gravity and wind act in world space, so convert to the mesh's local frame after skinning.
      .replace('#include <skinning_vertex>', `#include <skinning_vertex>
{
  float s2 = uShell * uShell;
  vec3 downL = normalize((vec4(0.0, -1.0, 0.0, 0.0) * modelMatrix).xyz);
  vec3 wl = (vec4(uWind, 0.0) * modelMatrix).xyz;
  vec3 windL = wl * (length(uWind) / max(length(wl), 1e-5));
  float ph = sin(uTime * 2.3 + position.x * 11.0 + position.y * 7.0 + position.z * 5.0);
  transformed += (downL * (uDroop * furA.z) + windL * (uSway * (0.65 + 0.35 * ph) * furA.w)) * (furLen * s2);
}`);
    shader.fragmentShader = `
varying vec3 vFurP;
varying vec3 vFurN;
varying float vFurX;
varying float vShell;
varying float vFurL;
varying float vFace;
uniform sampler2D uStrands;
uniform float uStrandScale, uRootDark, uClump, uLocks;
vec4 furField(vec3 p, vec3 bw, vec3 dx, vec3 dy) {
  vec4 c = vec4(0.0);
  if (bw.x > 0.03) c += textureGrad(uStrands, p.yz, dx.yz, dy.yz) * bw.x;
  if (bw.y > 0.03) c += textureGrad(uStrands, p.zx, dx.zx, dy.zx) * bw.y;
  if (bw.z > 0.03) c += textureGrad(uStrands, p.xy, dx.xy, dy.xy) * bw.z;
  return c / max(0.001, (bw.x > 0.03 ? bw.x : 0.0) + (bw.y > 0.03 ? bw.y : 0.0) + (bw.z > 0.03 ? bw.z : 0.0));
}
${shader.fragmentShader}`.replace('#include <map_fragment>', `#include <map_fragment>
if (vFurX < 0.04) discard;
vec3 bw = pow(abs(vFurN), vec3(5.0));
bw /= (bw.x + bw.y + bw.z + 1e-5);
// face fur is finer as well as shorter
vec3 sp = vFurP * (vFace > 0.5 ? max(uStrandScale * 1.7, 24.0) : uStrandScale);
vec3 gx = dFdx(sp), gy = dFdy(sp);
vec4 st = furField(sp, bw, gx, gy);
// locks: the same field much larger, bent a little by itself so the pattern never lines up in rows
float locks = uLocks * (1.0 - vFace) * smoothstep(0.3, 1.0, vFurL);
vec3 lp = vFurP * uStrandScale * 0.21 + 0.37;
vec4 lk = locks > 0.01 ? furField(lp + (st.g - 0.5) * 0.02, bw, gx * 0.21, gy * 0.21) : vec4(0.7, 0.5, 0.5, 1.0);
float lockH = smoothstep(0.12, 0.8, lk.r);
// r: cone-profile strand height (tapers to a tip), g: low-frequency tuft noise, b: per-strand tint
// Far away (hero/home scale) a pixel spans several strands: the strand cut-out and the dithered
// alpha-to-coverage then turn into per-pixel grain, which sparkles on white and pink coats. Fade the
// upper shells out and flatten the per-strand shading as strands go sub-pixel, so the coat resolves to
// its painted colour with only the soft lower shells (no grain), and keep full strands up close.
float strandsPerPx = max(length(gx), length(gy)) * 16.0;
float far = smoothstep(0.3, 1.1, strandsPerPx);
if (vShell > 1.0 - 0.8 * far * (1.0 - locks)) discard;
float strandH = mix(st.r, 0.62, far * locks) * vFurX * mix(1.0, 0.45 + 0.75 * lockH, locks) + (st.g - 0.5) * uClump * 0.55 * (1.0 - 0.7 * locks);
float edge = 0.07 + 0.25 * far;
float furA2 = smoothstep(0.0, edge, strandH - vShell);
if (furA2 < 0.02) discard;
diffuseColor.a = mix(furA2 * (1.0 - 0.35 * vShell), 1.0, far * 0.6);
float coatLumaF = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
float rootAO = mix(1.0, mix(uRootDark, 1.0, pow(vShell, 0.65)), smoothstep(0.15, 0.7, vFurL));
// light coats: less root darkening and per-strand tint (both read as speckle on white/pink)
float calm = max(far, smoothstep(0.25, 0.75, coatLumaF) * 0.7);
rootAO = mix(rootAO, 1.0, calm);
diffuseColor.rgb *= rootAO * mix(0.9 + 0.2 * st.b, 1.0, calm);
// each lock its own shade: deep between the locks, lifted along their backs, some cooler and some warmer
float depthL = locks * mix(1.0, 0.3, smoothstep(0.04, 0.5, coatLumaF));
float ridge = lockH * (0.35 + 0.65 * vShell);
diffuseColor.rgb *= mix(1.0, mix(0.38, 2.1, ridge), depthL);
diffuseColor.rgb *= mix(vec3(1.0), mix(vec3(0.8, 0.94, 1.14), vec3(1.2, 1.0, 0.84), lk.b), depthL * 0.8 * (1.0 - smoothstep(0.1, 0.4, coatLumaF)));
diffuseColor.rgb += vec3(0.0085, 0.0072, 0.0066) * (depthL * ridge * ridge * (1.0 - smoothstep(0.02, 0.12, coatLumaF)));
// lighter tips in proportion to the coat, so a black cat stays black, with the warm brown real black fur shows in the light
diffuseColor.rgb *= 1.0 + vShell * vShell * 0.5 * (1.0 - calm);
diffuseColor.rgb += vec3(0.0065, 0.0042, 0.0028) * (vShell * vShell * (1.0 - calm));`);
  };
  m.customProgramCacheKey = () => 'kindred-shell-fur-v5';
  m.needsUpdate = true;
  return m;
}

/**
 * Cone-profile strand field, tileable. R: strand height (per-strand random 0.55..1, falling off
 * radially, so a shell at height s cuts a disc that shrinks to a tip), G: smooth tuft noise,
 * B: per-strand random. Data texture: no colour space, mipmapped.
 */
function makeStrandTexture(): DataTexture {
  const size = 128, cells = 16, cell = size / cells;
  const data = new Uint8Array(size * size * 4);
  let seed = 0x49a2;
  const rand = (): number => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0xffffffff; };
  const cx: number[] = [], cy: number[] = [], ch: number[] = [], cr: number[] = [];
  for (let i = 0; i < cells * cells; i++) {
    cx.push((0.2 + 0.6 * rand()) * cell);
    cy.push((0.2 + 0.6 * rand()) * cell);
    ch.push(0.55 + 0.45 * rand());
    cr.push(rand());
  }
  const grid = 4;
  const noise: number[] = [];
  for (let i = 0; i < grid * grid; i++) noise.push(rand());
  const smooth = (t: number): number => t * t * (3 - 2 * t);
  const tuft = (u: number, v: number): number => {
    const x = u * grid, y = v * grid, x0 = Math.floor(x), y0 = Math.floor(y);
    const fx = smooth(x - x0), fy = smooth(y - y0);
    const n = (i: number, j: number): number => noise[(((j % grid) + grid) % grid) * grid + (((i % grid) + grid) % grid)]!;
    return (n(x0, y0) * (1 - fx) + n(x0 + 1, y0) * fx) * (1 - fy) + (n(x0, y0 + 1) * (1 - fx) + n(x0 + 1, y0 + 1) * fx) * fy;
  };
  const radius = cell * 0.78;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const gx = Math.floor(x / cell), gy = Math.floor(y / cell);
    let best = 0, tint = 0;
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      const ix = (gx + ox + cells) % cells, iy = (gy + oy + cells) % cells, id = iy * cells + ix;
      const dx = x + 0.5 - ((gx + ox) * cell + cx[id]!), dy = y + 0.5 - ((gy + oy) * cell + cy[id]!);
      const d = Math.sqrt(dx * dx + dy * dy) / radius;
      const h = d >= 1 ? 0 : ch[id]! * (1 - Math.pow(d, 1.4));
      if (h > best) { best = h; tint = cr[id]!; }
    }
    const i = (y * size + x) * 4;
    data[i] = Math.round(best * 255);
    data[i + 1] = Math.round(tuft(x / size, y / size) * 255);
    data[i + 2] = Math.round(tint * 255);
    data[i + 3] = 255;
  }
  const tex = new DataTexture(data, size, size, RGBAFormat);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function boneRegion(bone: Object3D): Region {
  const n = bone.name;
  if (/ear/i.test(n)) return 'ear';
  if (/toe|foot/i.test(n)) return 'paw';
  if (/jaw|head/i.test(n)) return 'head';
  if (/neck/i.test(n)) return 'neck';
  if (/tail/i.test(n)) return 'tail';
  if (/rearUpr/i.test(n)) return 'thigh';
  if (/clavicle|chest/i.test(n)) return 'chest';
  if (/Upr|Lwr|Horselink|frontLeg/i.test(n)) return 'leg';
  // fall back on ancestry so unfamiliar head sub-bones still count as head
  for (let p = bone.parent; p; p = p.parent) {
    if (/ear/i.test(p.name)) return 'ear';
    if (/^head$|jaw/i.test(p.name)) return 'head';
  }
  return 'body';
}

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Per-vertex fur data on the shared geometry:
 *  furA = (presence, length multiplier, droop weight, sway weight)
 *  furNormal = normal welded across UV seams / split normals, so shells never crack open at seams.
 */
function buildFurAttributes(
  mesh: SkinnedMesh,
  regions: Record<Region, number>,
  eyeClear: number,
  eyeUV?: [number, number, number, number][],
  baseLen = DEFAULTS.length,
  bareBelow = DEFAULTS.bareBelow,
  face = DEFAULTS.face,
): void {
  const g: BufferGeometry = mesh.geometry;
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const uv = g.getAttribute('uv');
  const skinIndex = g.getAttribute('skinIndex');
  const skinWeight = g.getAttribute('skinWeight');
  const count = pos.count;

  // --- weld vertices that share a position (UV seams, split normals, whisker-cap clones)
  const keys = new Map<string, number>();
  const group = new Int32Array(count);
  let groups = 0;
  for (let i = 0; i < count; i++) {
    const k = `${Math.round(pos.getX(i) * 4000)},${Math.round(pos.getY(i) * 4000)},${Math.round(pos.getZ(i) * 4000)}`;
    let id = keys.get(k);
    if (id === undefined) { id = groups++; keys.set(k, id); }
    group[i] = id;
  }
  const gn = new Float32Array(groups * 3);
  for (let i = 0; i < count; i++) {
    gn[group[i]! * 3] += nor.getX(i); gn[group[i]! * 3 + 1] += nor.getY(i); gn[group[i]! * 3 + 2] += nor.getZ(i);
  }
  for (let k = 0; k < groups; k++) {
    const l = Math.hypot(gn[k * 3]!, gn[k * 3 + 1]!, gn[k * 3 + 2]!) || 1;
    gn[k * 3] /= l; gn[k * 3 + 1] /= l; gn[k * 3 + 2] /= l;
  }

  // --- region multipliers from bone weights
  const boneRegions = mesh.skeleton ? mesh.skeleton.bones.map(boneRegion) : [];
  const regionLen = (r: Region): number => regions[r] ?? 1;
  const len = new Float32Array(count);
  const headW = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    let total = 0, sum = 0, hw = 0;
    if (skinIndex && skinWeight && boneRegions.length) {
      for (let j = 0; j < 4; j++) {
        const w = skinWeight.getComponent(i, j);
        if (w <= 0) continue;
        const region = boneRegions[skinIndex.getComponent(i, j)] ?? 'body';
        sum += w * regionLen(region);
        total += w;
        if (region === 'head' || region === 'ear') hw += w;
      }
    }
    len[i] = total > 0 ? sum / total : 1;
    headW[i] = total > 0 ? hw / total : 0;
  }

  // --- belly: undersides of the torso
  for (let i = 0; i < count; i++) {
    const under = smoothstep(-0.2, -0.7, gn[group[i]! * 3 + 1]!) * (1 - headW[i]!);
    len[i] = len[i]! * (1 + (regionLen('belly') - 1) * under);
  }

  // --- eyes (EYES.md Q2): clear fur around vertices whose UV sits on a painted eye; calibrate cheeks from them
  const presence = new Float32Array(count).fill(1);
  const eyePts: number[] = [];
  if (uv && eyeUV?.length) {
    for (let i = 0; i < count; i++) {
      const u = uv.getX(i), v = uv.getY(i);
      if (eyeUV.some((r) => u >= r[0] && u <= r[2] && v >= r[1] && v <= r[3])) eyePts.push(pos.getX(i), pos.getY(i), pos.getZ(i));
    }
  }
  if (eyePts.length) {
    let ex = 0, ey = 0;
    const n = eyePts.length / 3;
    for (let k = 0; k < n; k++) { ex += Math.abs(eyePts[k * 3]!); ey += eyePts[k * 3 + 1]!; }
    ex /= n; ey /= n;
    for (let i = 0; i < count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      let d2 = Infinity;
      for (let k = 0; k < n; k++) {
        const dx = x - eyePts[k * 3]!, dy = y - eyePts[k * 3 + 1]!, dz = z - eyePts[k * 3 + 2]!;
        d2 = Math.min(d2, dx * dx + dy * dy + dz * dz);
      }
      const clear = 1 - smoothstep(eyeClear * 0.6, eyeClear * 1.5, Math.sqrt(d2));
      presence[i] = 1 - clear;
      len[i] = len[i]! * (1 - clear);
      // cheek / ruff: lateral and below the eyes, on head vertices
      const lateral = smoothstep(ex * 0.8, ex * 1.8, Math.abs(x));
      const below = smoothstep(ey + 0.01, ey - 0.06, y);
      const cheek = lateral * below * headW[i]! * (1 - clear);
      len[i] = len[i]! * (1 - cheek) + regionLen('cheek') * cheek;
    }
  }

  // --- smooth lengths across welded groups, then a couple of neighbour passes so region borders blend
  const index = g.getIndex();
  const gl = new Float32Array(groups), gc = new Float32Array(groups);
  const smoothPass = (): void => {
    gl.fill(0); gc.fill(0);
    for (let i = 0; i < count; i++) { gl[group[i]!] += len[i]!; gc[group[i]!]++; }
    for (let k = 0; k < groups; k++) gl[k] /= gc[k] || 1;
    if (index) {
      const nl = new Float32Array(groups), nc = new Float32Array(groups);
      for (let t = 0; t < index.count; t += 3) {
        const a = group[index.getX(t)!]!, b = group[index.getX(t + 1)!]!, c = group[index.getX(t + 2)!]!;
        const m = (gl[a]! + gl[b]! + gl[c]!) / 3;
        nl[a] += m; nl[b] += m; nl[c] += m; nc[a]++; nc[b]++; nc[c]++;
      }
      for (let k = 0; k < groups; k++) if (nc[k]) gl[k] = gl[k]! * 0.4 + (nl[k]! / nc[k]!) * 0.6;
    }
    for (let i = 0; i < count; i++) len[i] = gl[group[i]!]!;
  };
  // short socks: the coat thins toward the paws, so no tufts stick out at the floor
  let low = Infinity, high = -Infinity;
  for (let i = 0; i < count; i++) { low = Math.min(low, pos.getY(i)); high = Math.max(high, pos.getY(i)); }
  for (let i = 0; i < count; i++) len[i] = len[i]! * (0.2 + 0.8 * smoothstep(0.06, 0.24, (pos.getY(i) - low) / (high - low)));
  // four passes: the coat thins out gradually from neck/ruff onto the bare face instead of ending in a hard band
  smoothPass(); smoothPass(); smoothPass(); smoothPass();
  // eye clearing must survive smoothing
  for (let i = 0; i < count; i++) len[i] = len[i]! * presence[i]!;
  // Very short coat (the face: muzzle, brow, around the eyes, nose and mouth) gets no shells at all.
  // Even a millimetre of shells re-draws the painted face through a strand mask, which fuzzes the
  // tuxedo markings and the eye/nose definition into a uniform felt; the painted fur already reads.
  const comb = new Float32Array(count * 4), flow = coatFlow(mesh, boneRegions, group, groups, gn);
  const velvet = face > 0 && eyePts.length ? faceVelvet(g, headW, boneRegions, eyePts) : null;
  for (let i = 0; i < count; i++) {
    const long = presence[i]! * smoothstep(bareBelow, bareBelow * 1.8, len[i]! * baseLen);
    const v = velvet ? velvet.cover[i]! : 0, own = len[i]! * baseLen * long, short = face * v;
    // the face takes over only where the ordinary coat has thinned out, so the ruff still grows out of it
    comb[i * 4 + 3] = v * (1 - smoothstep(face * 0.8, face * 2, own));
    len[i] = Math.max(own, short) / baseLen;
    presence[i] = Math.max(long, v);
    const f = comb[i * 4 + 3]!;
    for (let k = 0; k < 3; k++) comb[i * 4 + k] = flow[i * 3 + k]! * (1 - f) + (velvet ? velvet.lay[i * 3 + k]! * Math.max(f, headW[i]! * 0.8) : 0);
  }

  const furA = new Float32Array(count * 4);
  const furNormal = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const head = headW[i]!;
    furA[i * 4] = presence[i]!;
    furA[i * 4 + 1] = len[i]!;
    furA[i * 4 + 2] = 1 - 0.7 * head; // short head fur barely droops
    furA[i * 4 + 3] = 1 - 0.5 * head;
    const k = group[i]! * 3;
    furNormal[i * 3] = gn[k]!; furNormal[i * 3 + 1] = gn[k + 1]!; furNormal[i * 3 + 2] = gn[k + 2]!;
  }
  g.deleteAttribute('furMask');
  g.setAttribute('furA', new Float32BufferAttribute(furA, 4));
  g.setAttribute('furNormal', new Float32BufferAttribute(furNormal, 3));
  g.setAttribute('furComb', new Float32BufferAttribute(comb, 4));
}

/** Which way the coat grows at every vertex: back and down the body, down the legs, out along the tail. Lies in the surface, length 0..1. */
function coatFlow(mesh: SkinnedMesh, regions: Region[], group: Int32Array, groups: number, gn: Float32Array): Float32Array {
  const g = mesh.geometry, si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight'), count = group.length, out = new Float32Array(count * 3);
  if (!si || !sw || !mesh.skeleton) return out;
  const bones = mesh.skeleton.bones, at = bones.map((_, i) => new Vector3().setFromMatrixPosition(mesh.skeleton.boneInverses[i]!.clone().invert()));
  const way: Partial<Record<Region, [number, number, number]>> = { body: [0, -0.4, -1], neck: [0, -0.75, -0.75], chest: [0, -0.9, -0.55], thigh: [0, -1, -0.45], leg: [0, -1, -0.25], paw: [0, -0.3, 0.3], ear: [0, 0, 0], head: [0, 0, 0] };
  const dir = bones.map((b, i) => {
    const w = way[regions[i] ?? 'body'];
    if (w) return new Vector3(...w).clampLength(0, 1);
    const child = bones.findIndex((c) => c.parent === b), from = child >= 0 ? i : bones.indexOf(b.parent as never), to = child >= 0 ? child : i;
    return from >= 0 ? at[to]!.clone().sub(at[from]!).normalize() : new Vector3(0, 0, -1);
  });
  const sum = new Float32Array(groups * 3);
  for (let i = 0; i < count; i++) for (let j = 0; j < 4; j++) {
    const w = sw.getComponent(i, j), d = dir[si.getComponent(i, j)];
    if (w > 0 && d) { sum[group[i]! * 3] += d.x * w; sum[group[i]! * 3 + 1] += d.y * w; sum[group[i]! * 3 + 2] += d.z * w; }
  }
  const seen = new Float32Array(groups), v = new Vector3(), n = new Vector3();
  for (let i = 0; i < count; i++) seen[group[i]!]++;
  for (let i = 0; i < count; i++) {
    const k = group[i]! * 3;
    v.set(sum[k]!, sum[k + 1]!, sum[k + 2]!).divideScalar(seen[group[i]!] || 1); n.set(gn[k]!, gn[k + 1]!, gn[k + 2]!);
    v.addScaledVector(n, -v.dot(n));
    out[i * 3] = v.x; out[i * 3 + 1] = v.y; out[i * 3 + 2] = v.z;
  }
  return out;
}

/** Tip of the nose: the foremost point near the middle of the face, below the eyes (packed units, cat facing +Z). */
export function noseTip(pos: { count: number; getX(i: number): number; getY(i: number): number; getZ(i: number): number }, below = Infinity): [number, number, number] {
  let n = -1;
  for (let i = 0; i < pos.count; i++) if (Math.abs(pos.getX(i)) < 0.035 && pos.getY(i) < below && (n < 0 || pos.getZ(i) > pos.getZ(n))) n = i;
  return n < 0 ? [0, 0, 0] : [pos.getX(n), pos.getY(n), pos.getZ(n)];
}

/** Where the very short face fur grows (0..1) and which way it lies: back from the nose, as on a real cat. */
function faceVelvet(g: BufferGeometry, headW: Float32Array, regions: Region[], eyePts: number[]): { cover: Float32Array; lay: Float32Array } {
  const pos = g.getAttribute('position'), nor = g.getAttribute('normal'), si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
  let ex = 0, ey = 0;
  const e = eyePts.length / 3;
  for (let k = 0; k < e; k++) { ex += Math.abs(eyePts[k * 3]!) / e; ey += eyePts[k * 3 + 1]! / e; }
  const [nx, ny, nz] = noseTip(pos, ey), unit = ex / 0.1; // everything below scales with how far apart the eyes are
  const cover = new Float32Array(pos.count), lay = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    let ear = 0;
    for (let j = 0; j < 4; j++) if (regions[si.getComponent(i, j)] === 'ear') ear += sw.getComponent(i, j);
    let d2 = Infinity;
    for (let k = 0; k < e; k++) d2 = Math.min(d2, (x - eyePts[k * 3]!) ** 2 + (y - eyePts[k * 3 + 1]!) ** 2 + (z - eyePts[k * 3 + 2]!) ** 2);
    const eye = smoothstep(0.012 * unit, 0.03 * unit, Math.sqrt(d2));
    const front = z > nz - 0.09 * unit;
    const nose = front ? smoothstep(0.8, 1.35, Math.hypot((x - nx) / (0.034 * unit), (y - ny) / (0.026 * unit))) : 1;
    // the split under the nose and the lips either side of it
    const lips = front ? smoothstep(0.7, 1.3, Math.hypot((x - nx) / (0.05 * unit), (y - (ny - 0.052 * unit)) / (0.017 * unit))) : 1;
    cover[i] = smoothstep(0.5, 0.9, headW[i]!) * (1 - smoothstep(0.1, 0.5, ear)) * eye * nose * lips;
    let dx = x - nx, dy = (y - ny) * 0.8 + 0.01, dz = z - nz - 0.05;
    const a = nor.getX(i), b = nor.getY(i), c = nor.getZ(i), dot = dx * a + dy * b + dz * c;
    dx -= a * dot; dy -= b * dot; dz -= c * dot;
    const l = Math.hypot(dx, dy, dz) || 1;
    lay[i * 3] = dx / l; lay[i * 3 + 1] = dy / l; lay[i * 3 + 2] = dz / l;
  }
  return { cover, lay };
}


/** 1D strand profile for the fins: random-height pulses (triangular, so strands taper to tips). */
function makeFinTexture(): DataTexture {
  const size = 256;
  const data = new Uint8Array(size * 4);
  let seed = 0x7f31;
  const rand = (): number => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0xffffffff; };
  const h = new Float32Array(size);
  for (let x = 0; x < size;) {
    const w = 2 + Math.floor(rand() * 4), top = 0.4 + 0.6 * rand();
    for (let k = 0; k < w && x < size; k++, x++) h[x] = top * (1 - Math.abs((k + 0.5) / w * 2 - 1) * 0.55);
    if (rand() < 0.35 && x < size) h[x++] = 0;
  }
  for (let x = 0; x < size; x++) { data[x * 4] = Math.round(h[x]! * 255); data[x * 4 + 3] = 255; }
  const tex = new DataTexture(data, size, 1, RGBAFormat);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.magFilter = tex.minFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Silhouette fins. Shells alone thin out at grazing angles (you see between the layers). Fins add
 * fuzzy strands exactly there: one quad per eligible mesh edge, standing on the surface along the
 * smoothed normal, skinned like the base mesh. WebGL has no geometry shader, so the quads are
 * precomputed; the vertex shader collapses every fin whose two adjacent faces both face the camera
 * (height scales with how close to the silhouette the edge is) and the fragment shader cuts a tapered
 * strand profile along the edge, darkening toward the root like the shells.
 */
function buildFins(
  mesh: SkinnedMesh,
  source: MeshPhysicalMaterial,
  shared: Record<string, { value: unknown }>,
  density: number,
  minLen = 0.3,
): SkinnedMesh | null {
  const g = mesh.geometry;
  const index = g.getIndex();
  const pos = g.getAttribute('position'), uv = g.getAttribute('uv');
  const fa = g.getAttribute('furA'), fn = g.getAttribute('furNormal'), fc = g.getAttribute('furComb');
  const skinIndex = g.getAttribute('skinIndex'), skinWeight = g.getAttribute('skinWeight');
  if (!index || !fa || !fn || !skinIndex || !skinWeight) return null;
  // weld by position so edges match across UV seams
  const keys = new Map<string, number>();
  const weld = (v: number): number => {
    const k = `${Math.round(pos.getX(v) * 4000)},${Math.round(pos.getY(v) * 4000)},${Math.round(pos.getZ(v) * 4000)}`;
    let id = keys.get(k);
    if (id === undefined) { id = keys.size; keys.set(k, id); }
    return id;
  };
  const faceNormal = (a: number, b: number, c: number): [number, number, number] => {
    const ux = pos.getX(b) - pos.getX(a), uy = pos.getY(b) - pos.getY(a), uz = pos.getZ(b) - pos.getZ(a);
    const vx = pos.getX(c) - pos.getX(a), vy = pos.getY(c) - pos.getY(a), vz = pos.getZ(c) - pos.getZ(a);
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z) || 1;
    return [x / l, y / l, z / l];
  };
  const quads: { va: number; vb: number; n1: [number, number, number]; n2: [number, number, number] }[] = [];
  const first = new Map<number, { va: number; vb: number; n: [number, number, number] }>();
  for (let t = 0; t < index.count; t += 3) {
    const tri = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
    const n = faceNormal(tri[0]!, tri[1]!, tri[2]!);
    for (let e = 0; e < 3; e++) {
      const va = tri[e]!, vb = tri[(e + 1) % 3]!;
      const wa = weld(va), wb = weld(vb);
      if (wa === wb) continue;
      const key = Math.min(wa, wb) * 100003 + Math.max(wa, wb);
      const prev = first.get(key);
      if (!prev) first.set(key, { va, vb, n });
      else {
        first.delete(key);
        quads.push({ va: prev.va, vb: prev.vb, n1: prev.n, n2: n });
      }
    }
  }
  const pick: { va: number; vb: number; n1: [number, number, number]; n2: [number, number, number]; u: number; len: number }[] = [];
  for (let q0 = 0; q0 < quads.length; q0++) {
    const { va, vb } = quads[q0]!;
    const lenA = fa.getY(va), lenB = fa.getY(vb);
    if (Math.max(lenA, lenB) < minLen || Math.min(fa.getX(va), fa.getX(vb)) < 0.5) continue;
    // deterministic pseudo-random thinning
    const h = Math.sin(q0 * 12.9898 + 78.233) * 43758.5453;
    if (h - Math.floor(h) > density) continue;
    const edge = Math.hypot(pos.getX(va) - pos.getX(vb), pos.getY(va) - pos.getY(vb), pos.getZ(va) - pos.getZ(vb));
    if (edge > 0.12 || edge < 1e-4) continue;
    // creases and seams make poor fins (the two faces disagree on the strand direction and colour)
    const q = quads[q0]!;
    if (q.n1[0] * q.n2[0] + q.n1[1] * q.n2[1] + q.n1[2] * q.n2[2] < 0.5) continue;
    pick.push({ ...quads[q0]!, u: (h - Math.floor(h)) * 97, len: edge });
  }
  if (!pick.length) return null;
  const n = pick.length * 4;
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), UV = new Float32Array(n * 2);
  const SI = new Uint16Array(n * 4), SW = new Float32Array(n * 4), FA = new Float32Array(n * 4), FN = new Float32Array(n * 3), FC = new Float32Array(n * 4);
  const FD = new Float32Array(n * 4), N1 = new Float32Array(n * 3), N2 = new Float32Array(n * 3);
  const idx: number[] = [];
  const stripsPerUnit = 1800;
  pick.forEach((e, k) => {
    const corners = [e.va, e.vb, e.va, e.vb];
    for (let c = 0; c < 4; c++) {
      const v = corners[c]!, o = k * 4 + c, tip = c >= 2 ? 1 : 0, along = c & 1;
      P[o * 3] = pos.getX(v); P[o * 3 + 1] = pos.getY(v); P[o * 3 + 2] = pos.getZ(v);
      N[o * 3] = fn.getX(v); N[o * 3 + 1] = fn.getY(v); N[o * 3 + 2] = fn.getZ(v);
      FN[o * 3] = fn.getX(v); FN[o * 3 + 1] = fn.getY(v); FN[o * 3 + 2] = fn.getZ(v);
      if (uv) { UV[o * 2] = uv.getX(v); UV[o * 2 + 1] = uv.getY(v); }
      for (let j = 0; j < 4; j++) { SI[o * 4 + j] = skinIndex.getComponent(v, j); SW[o * 4 + j] = skinWeight.getComponent(v, j); FC[o * 4 + j] = fc.getComponent(v, j); FA[o * 4 + j] = fa.getComponent(v, j); }
      FD[o * 4] = tip; FD[o * 4 + 1] = e.u + along * e.len * stripsPerUnit; FD[o * 4 + 2] = 0; FD[o * 4 + 3] = k;
      N1.set(e.n1, o * 3); N2.set(e.n2, o * 3);
    }
    const b = k * 4;
    idx.push(b, b + 1, b + 3, b, b + 3, b + 2);
  });
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(P, 3));
  geo.setAttribute('normal', new Float32BufferAttribute(N, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(UV, 2));
  geo.setAttribute('skinIndex', new Uint16BufferAttribute(SI, 4));
  geo.setAttribute('skinWeight', new Float32BufferAttribute(SW, 4));
  geo.setAttribute('furA', new Float32BufferAttribute(FA, 4));
  geo.setAttribute('furNormal', new Float32BufferAttribute(FN, 3));
  geo.setAttribute('furComb', new Float32BufferAttribute(FC, 4));
  geo.setAttribute('finData', new Float32BufferAttribute(FD, 4));
  geo.setAttribute('finN1', new Float32BufferAttribute(N1, 3));
  geo.setAttribute('finN2', new Float32BufferAttribute(N2, 3));
  geo.setIndex(idx);
  const fin = new SkinnedMesh(geo, makeFinMaterial(source, shared, minLen));
  fin.name = `${mesh.name || 'pet'}-fur-fins`;
  fin.castShadow = false;
  fin.receiveShadow = true;
  fin.frustumCulled = false;
  fin.renderOrder = 2;
  fin.bind(mesh.skeleton, mesh.bindMatrix);
  return fin;
}

function makeFinMaterial(source: MeshPhysicalMaterial, shared: Record<string, { value: unknown }>, finMin: number): MeshPhysicalMaterial {
  const m = source.clone();
  m.transparent = false;
  m.depthWrite = true;
  m.alphaTest = 0;
  m.alphaToCoverage = true;
  keepOpaque(m);
  m.side = DoubleSide;
  m.normalMap = null;
  m.aoMap = null;
  // fins live at grazing angles, where the sheen lobe peaks: keep it faint so they don't glint
  m.sheen = 0.2;
  m.onBeforeCompile = (shader) => {
    applyCoatSheen(shader);
    for (const [k, v] of Object.entries(shared)) shader.uniforms[k] = v;
    shader.uniforms.uFinMin = { value: finMin };
    shader.vertexShader = `
attribute vec4 furA;
attribute vec3 furNormal;
attribute vec4 furComb;
attribute vec4 finData;
attribute vec3 finN1;
attribute vec3 finN2;
uniform float uLen, uDroop, uSway, uTime, uLay, uFinMin;
uniform vec3 uWind;
varying float vFinV;
varying float vFinU;
varying float vFinS;
${shader.vertexShader}`.replace('#include <skinning_vertex>', `#include <skinning_vertex>
{
  float tip = finData.x;
  vec3 fnS = normalize(mat3(skinMatrix) * furNormal);
  vec3 n1 = normalize(mat3(modelMatrix) * (mat3(skinMatrix) * finN1));
  vec3 n2 = normalize(mat3(modelMatrix) * (mat3(skinMatrix) * finN2));
  vec3 worldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vec3 V = normalize(cameraPosition - worldPos);
  float d1 = dot(n1, V), d2 = dot(n2, V);
  float sil = d1 * d2 < 0.0 ? 1.0 : 1.0 - smoothstep(0.0, 0.4, min(abs(d1), abs(d2)));
  float furLen = uLen * furA.y;
  vec3 downL = normalize((vec4(0.0, -1.0, 0.0, 0.0) * modelMatrix).xyz);
  vec3 wl = (vec4(uWind, 0.0) * modelMatrix).xyz;
  vec3 windL = wl * (length(uWind) / max(length(wl), 1e-5));
  float ph = sin(uTime * 2.3 + position.x * 11.0 + position.y * 7.0 + position.z * 5.0);
  // short coat has short edge fur, fading to none, so the outline never breaks into separate tufts
  sil *= smoothstep(uFinMin, uFinMin * 2.5, furA.y);
  vec3 combS = mat3(skinMatrix) * furComb.xyz;
  vec3 lift = (fnS * (-0.12 + (0.92 - 0.35 * uLay) * tip) + combS * (1.2 * uLay * tip)) * furLen * sil;
  vec3 bend = (downL * (uDroop * furA.z) + windL * (uSway * (0.65 + 0.35 * ph) * furA.w)) * furLen * tip * sil;
  transformed += lift + bend;
  vFinV = tip; vFinU = finData.y; vFinS = sil;
}`);
    shader.fragmentShader = `
varying float vFinV;
varying float vFinU;
varying float vFinS;
uniform sampler2D uFinStrands;
uniform float uRootDark;
${shader.fragmentShader}`
      // light edge fur by the skin it grows from, not by whichever side of the strip faces the camera: otherwise the belly fringe glows
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);\nnonPerturbedNormal = normal;')
      .replace('#include <map_fragment>', `#include <map_fragment>
float finH = texture2D(uFinStrands, vec2(vFinU / 256.0, 0.5)).r;
float finCover = smoothstep(vFinV, vFinV + 0.1, finH) * smoothstep(0.02, 0.35, vFinS);
if (finCover < 0.02) discard;
diffuseColor.a = finCover * (1.0 - 0.45 * vFinV);
diffuseColor.rgb *= mix(uRootDark, 1.0, pow(vFinV, 0.65));
float finDark = 1.0 - smoothstep(0.02, 0.3, dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)));
diffuseColor.rgb += mix(vec3(0.03), vec3(0.0065, 0.0042, 0.0028), finDark) * (vFinV * vFinV);`);
  };
  m.customProgramCacheKey = () => 'kindred-fur-fins-v4';
  m.needsUpdate = true;
  return m;
}

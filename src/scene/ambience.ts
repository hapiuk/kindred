import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Material,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  Points,
  PointsMaterial,
  RepeatWrapping,
  ShaderChunk,
  Vector2,
  SRGBColorSpace,
  type IUniform,
} from 'three';
import { edgeCells, roomCells, runCentre, segment, windowGroups, type House } from '../game/house';
import { FLOOR_Y } from './house';
import { windowInward } from './curtains';

/**
 * Scene ambience that costs next to nothing per frame: canopy sway (all in the vertex shader), warm window light pools on the interior floor,
 * and a handful of falling leaves in ONE Points draw. Nothing here does work proportional to the number of trees.
 */

// ------------------------------------------------------------------ wind + foliage texture (vertex/fragment shader, shared uniforms)
/**
 * Shared by every patched material: a few numbers written per frame, however many trees there are.
 * uWind = overall strength (1 calm breeze), uGust = slow global gust envelope (0..1, diorama drives it), uWindDir = xz direction.
 */
export const swayUniforms: { uTime: IUniform<number>; uWind: IUniform<number>; uGust: IUniform<number>; uWindDir: IUniform<Vector2> } = {
  uTime: { value: 0 }, uWind: { value: 1 }, uGust: { value: .4 }, uWindDir: { value: new Vector2(.86, .5) },
};
/** Material roles. tree: trunk stays put, crown flexes (height squared). leaf: tree + per-vertex leaf flutter and canopy texture.
 *  bark: tree motion + bark texture with relief. plant: short stems/blades, bend from the root (grass, flowers, ferns). */
export type SwayRole = 'tree' | 'leaf' | 'bark' | 'plant';

const SWAY_GLSL = /* glsl */`
{
  // Height above the plant's base, and a per-plant phase from its (deterministic) placement: same trick as the placement hash, no attribute needed.
  #ifdef USE_INSTANCING
    vec3 swBase = instanceMatrix[3].xyz;
    float swH = max(mvPosition.y - swBase.y, 0.0);
    vec2 swP = swBase.xz;
  #else
    float swH = max(mvPosition.y, 0.0) * length(modelMatrix[1].xyz);
    vec2 swP = modelMatrix[3].xz;
  #endif
  float swPh = fract(sin(dot(swP, vec2(12.9898, 78.233))) * 43758.5453) * 6.2831853;
  // A gust front rolls across the forest along the wind direction; each plant adds its own phase.
  float swFront = dot(swP, uWindDir);
  float swG = uWind * (0.45 + 0.55 * uGust) * (0.75 + 0.25 * sin(uTime * 0.37 - swFront * 0.21));
  float swT = uTime * 0.9 + swPh + swFront * 0.18;
  float swS = sin(swT) * 0.7 + sin(swT * 2.3 + 1.7) * 0.3;
  vec2 swSide = vec2(-uWindDir.y, uWindDir.x);
  #ifdef SWAY_PLANT
    // short stems: bend from the root, quicker, more lively
    float swK = swG * 0.9 * swH * swH * (1.0 + 0.6 * sin(uTime * 1.9 + swPh * 1.3));
    vec2 swD = uWindDir * (0.55 + 0.45 * swS) + swSide * 0.35 * sin(swT * 1.6 + 0.4);
    mvPosition.xz += swD * swK * 2.2;
  #else
    // trunk stiff, crown flexes: a lean down-wind with the gust plus a sway around it (about 1-3 degrees at the crown)
    float swK = swG * 0.016 * swH * swH;
    vec2 swD = uWindDir * (0.45 + 0.55 * swS) + swSide * 0.3 * cos(swT * 0.8 + 0.6);
    mvPosition.xz += swD * swK;
    #ifdef SWAY_LEAF
      // leaf flutter: small per-vertex shimmer in the crown only
      float swF = sin(uTime * 3.3 + dot(position, vec3(7.1, 5.3, 6.7)) * uFolScale * 6.0 + swPh);
      mvPosition.xyz += vec3(0.6, 0.35, 0.5) * swF * 0.012 * swG * smoothstep(0.35, 1.0, swH);
    #endif
  #endif
}
`;

/** Canopy clumps / bark fissures: tiny seamless canvases painted once. */
let leafNoise: CanvasTexture | null = null, barkNoise: CanvasTexture | null = null;
function folTex(kind: 'leaf' | 'bark'): CanvasTexture {
  const S = 128, cv = document.createElement('canvas'); cv.width = cv.height = S;
  const c = cv.getContext('2d')!;
  let seed = kind === 'leaf' ? 4242 : 777;
  const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  if (kind === 'leaf') {
    // overlapping leaf clusters: each a soft blob lit from above, darker gaps between
    c.fillStyle = '#3a3a3a'; c.fillRect(0, 0, S, S);
    for (let n = 0; n < 230; n++) {
      const x = r() * S, y = r() * S, rad = 5 + r() * 9, a = r() * 3;
      for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
        if (x + ox < -20 || x + ox > S + 20 || y + oy < -20 || y + oy > S + 20) continue;
        const g = c.createRadialGradient(x + ox - rad * .3, y + oy - rad * .35, rad * .1, x + ox, y + oy, rad);
        g.addColorStop(0, `rgba(255,255,255,${.55 + r() * .3})`); g.addColorStop(.7, 'rgba(150,150,150,.5)'); g.addColorStop(1, 'rgba(60,60,60,0)');
        c.fillStyle = g; c.beginPath(); c.ellipse(x + ox, y + oy, rad, rad * .78, a, 0, 6.283); c.fill();
      }
    }
  } else {
    // vertical bark plates and fissures (u around the trunk, v up it)
    c.fillStyle = '#9a9a9a'; c.fillRect(0, 0, S, S);
    for (let n = 0; n < 70; n++) {
      const x = r() * S, w = 1 + r() * 2.5, y0 = r() * S, len = 20 + r() * 70, wob = (r() - .5) * 6;
      c.strokeStyle = `rgba(20,20,20,${.45 + r() * .35})`; c.lineWidth = w;
      for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
        c.beginPath(); c.moveTo(x + ox, y0 + oy); c.bezierCurveTo(x + ox + wob, y0 + oy + len * .3, x + ox - wob, y0 + oy + len * .7, x + ox + wob * .5, y0 + oy + len); c.stroke();
      }
    }
    for (let n = 0; n < 500; n++) { c.fillStyle = r() < .5 ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.12)'; c.fillRect(r() * S, r() * S, 1 + r() * 3, 2 + r() * 6); }
  }
  const t = new CanvasTexture(cv); t.wrapS = t.wrapT = RepeatWrapping; return t; // linear data
}

const FOL_FRAG_PARS = /* glsl */`
uniform sampler2D uFolTex;
uniform float uFolScale;
varying vec3 vFolPos;
varying vec3 vFolNrm;
float folH = 0.5;
vec3 folPerturb(vec3 surf_pos, vec3 surf_norm, vec2 dHdxy, float faceDir) {
  vec3 sx = dFdx(surf_pos), sy = dFdy(surf_pos);
  vec3 r1 = cross(sy, surf_norm), r2 = cross(surf_norm, sx);
  float det = dot(sx, r1) * faceDir;
  vec3 grad = sign(det) * (dHdxy.x * r1 + dHdxy.y * r2);
  return normalize(abs(det) * surf_norm - grad);
}
`;
const FOL_COLOR = /* glsl */`
#include <color_fragment>
{
  vec3 fp = vFolPos * uFolScale;
  #ifdef FOL_BARK
    float fa = atan(fp.x, fp.z) * 0.95;               // around the trunk
    folH = texture2D(uFolTex, vec2(fa, fp.y * 2.2)).r;
    diffuseColor.rgb *= 0.72 + 0.5 * folH;
  #else
    vec3 fn = abs(normalize(vFolNrm));
    float a = texture2D(uFolTex, fp.xy * 3.1).r, b = texture2D(uFolTex, fp.zy * 3.1 + 0.31).r;
    folH = mix(a, b, smoothstep(0.3, 0.7, fn.x / (fn.x + fn.z + 1e-3)));
    diffuseColor.rgb *= 0.76 + 0.44 * folH;
    diffuseColor.rgb += (folH - 0.5) * vec3(0.035, 0.045, -0.01) * diffuseColor.g; // sunlit clumps lean yellow
  #endif
}
`;
const FOL_NORMAL = /* glsl */`
#include <normal_fragment_maps>
#ifdef FOL_BARK
  normal = folPerturb(-vViewPosition, normal, vec2(dFdx(folH), dFdy(folH)) * 0.9, faceDirection);
#else
  normal = folPerturb(-vViewPosition, normal, vec2(dFdx(folH), dFdy(folH)) * 0.35, faceDirection);
#endif
`;

const patched = new WeakSet<Material>();
/**
 * Adds wind (and, for leaf/bark, the procedural foliage texture with relief) to a MeshStandard/Physical material. Idempotent.
 * `scale` maps the geometry's own units to roughly "one per tree height" for the texture (from its bounding box).
 */
export function patchSway(m: Material, role: SwayRole = 'tree', scale = 1): void {
  if (patched.has(m)) return;
  patched.add(m);
  const prev = m.onBeforeCompile;
  const textured = role === 'leaf' || role === 'bark';
  const tex = role === 'bark' ? (barkNoise ??= folTex('bark')) : (leafNoise ??= folTex('leaf'));
  m.onBeforeCompile = (shader, renderer) => {
    prev?.call(m, shader, renderer);
    Object.assign(shader.uniforms, swayUniforms, { uFolTex: { value: tex }, uFolScale: { value: scale } });
    const defs = role === 'plant' ? '#define SWAY_PLANT\n' : role === 'leaf' ? '#define SWAY_LEAF\n' : '';
    let vs = 'uniform float uTime;\nuniform float uWind;\nuniform float uGust;\nuniform vec2 uWindDir;\nuniform float uFolScale;\n' + defs + shader.vertexShader.replace(
      '#include <project_vertex>',
      ShaderChunk.project_vertex.replace('mvPosition = modelViewMatrix * mvPosition;', SWAY_GLSL + '\nmvPosition = modelViewMatrix * mvPosition;'),
    );
    if (textured) {
      vs = 'varying vec3 vFolPos;\nvarying vec3 vFolNrm;\n' + vs.replace('#include <begin_vertex>', '#include <begin_vertex>\nvFolPos = position;\nvFolNrm = normal;');
      shader.fragmentShader = (role === 'bark' ? '#define FOL_BARK\n' : '') + FOL_FRAG_PARS + shader.fragmentShader
        .replace('#include <color_fragment>', FOL_COLOR)
        .replace('#include <normal_fragment_maps>', FOL_NORMAL);
    }
    shader.vertexShader = vs;
  };
  const key = m.customProgramCacheKey.bind(m);
  m.customProgramCacheKey = () => key() + '|sway-' + role;
  m.needsUpdate = true;
}

/** Stones, decals and stepping stones do not move. */
const STILL = /^(scenery|garden):(shade|trailstone|trailchip|rock|woodland_stone|gardenstone)$/;
const PLANTS = /:(turf|sedge|flower_\w+|woodland_fern|woodland_spire|mush)$/;
const roleOf = (mesh: string, m: Material): SwayRole => {
  if (m.name === 'GrassBlade' || PLANTS.test(mesh)) return 'plant';
  if (/bark/i.test(m.name)) return 'bark';
  return 'leaf';
};
/**
 * Finds every material an InstancedMesh under `root` uses (the forest, hedge, flowers, tufts share them with the GLB clones) and patches
 * it. Cheap enough to call twice a second: it walks the (few hundred) scene nodes, not the instances.
 */
export function patchScenerySway(root: Object3D): void {
  root.traverse((o) => {
    const im = o as Mesh & { isInstancedMesh?: boolean };
    if (!im.isInstancedMesh || STILL.test(im.name)) return;
    for (const m of Array.isArray(im.material) ? im.material : [im.material]) {
      if (patched.has(m)) continue;
      const geo = im.geometry; geo.computeBoundingBox();
      const h = geo.boundingBox ? Math.max(1e-3, geo.boundingBox.max.y - geo.boundingBox.min.y) : 1;
      patchSway(m, roleOf(im.name, m), 1 / h);
    }
  });
}

// ------------------------------------------------------------------ window light pools
/**
 * Soft window-shaped light with the glazing bars of a window `cells` wide (see HouseView.mullions): u across the window, v from the
 * wall (0) into the room (1). One texture per width, shared.
 */
const pools = new Map<number, CanvasTexture>();
function poolTexture(cells = 1): CanvasTexture {
  const hit = pools.get(cells);
  if (hit) return hit;
  const bars = cells === 1 ? [.5] : cells === 2 ? [1 / 3, 2 / 3] : [.19, .81], transom = cells === 1 ? .42 : cells === 2 ? .2 : -1;
  const W = 64, H = 64;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const c = cv.getContext('2d')!;
  const img = c.createImageData(W, H);
  const sm = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = (x + .5) / W, v = (y + .5) / H;
    const edge = sm(0, .18, u) * sm(0, .18, 1 - u) * sm(0, .1, v) * sm(0, .5, 1 - v);
    let bar = 1 - (transom < 0 ? 0 : .45 * Math.exp(-(((v - transom) / .02) ** 2)));
    for (const b of bars) bar -= .55 * Math.exp(-(((u - b) / (.018 / Math.sqrt(cells))) ** 2));
    bar = Math.max(0, bar);
    const fall = .55 + .45 * (1 - v * .6); // brightest where the light first lands
    const a = Math.round(255 * edge * bar * fall);
    const i = (y * W + x) * 4;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = a; img.data[i + 3] = 255;
  }
  c.putImageData(img, 0, 0);
  const t = new CanvasTexture(cv);
  t.colorSpace = SRGBColorSpace;
  pools.set(cells, t);
  return t;
}

const sunDay = new Color('#fff0cf'), moonCool = new Color('#9db2ff'), tmpCol = new Color();

export class WindowLight {
  readonly group = new Group();
  /** One pool per window (a wide window casts one wide pool). `tx,tz`: the wall's local +x in world space (curtain panel 0 is at -x). */
  private pools: { key:string; mesh: Mesh<BufferGeometry,MeshBasicMaterial>; inx: number; inz: number; vertical: boolean; width:number; x:number; z:number; tx:number; tz:number }[] = [];
  private geo: BufferGeometry;
  private mat: MeshBasicMaterial;
  private sig = '';
  private lastPlan: House | null = null;

  constructor() {
    this.group.name = 'window-light';
    // Quad lying on the floor: x in [-.5,.5] across the window, z in [0,1] into the room (so rotation.y aims it inward).
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute([-.5, 0, 0, .5, 0, 0, .5, 0, 1, -.5, 0, 1], 3));
    g.setAttribute('uv', new Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    g.setIndex(new BufferAttribute(new Uint16Array([0, 3, 2, 0, 2, 1]), 1));
    this.geo = g;
    this.mat = new MeshBasicMaterial({
      map: poolTexture(), color: 0x000000, transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide,
      fog: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    });
    this.group.visible = false;
  }

  /** Rebuild only when a new floor plan changes the windows. */
  private sync(plan: House): void {
    const rooms=new Set(roomCells(plan));
    const list: { key: string; x: number; z: number; w: number; inx: number; inz: number; vertical: boolean; cells: number }[] = [];
    for (const g of windowGroups(plan)) {
      const key = g.key;
      const s = segment(key);
      const [before,after]=edgeCells(key);
      if (!s.vertical && rooms.has(before) && !rooms.has(after)) continue; // south-facing exterior walls are cut away
      const inward=windowInward(plan,key);
      if (!inward) continue;
      const c = runCentre(g.keys);
      list.push({ key, x: c.x, z: c.z, w: s.width * g.w, inx: inward.x, inz: inward.z, vertical: s.vertical, cells: g.w });
    }
    const sig = list.map((l) => `${l.key},${l.cells},${l.inx},${l.inz}`).join('|');
    if (sig === this.sig) return;
    this.sig = sig;
    for (const p of this.pools) { p.mesh.removeFromParent(); p.mesh.material.dispose(); }
    this.pools = list.map((l) => {
      const mesh = new Mesh(this.geo, this.mat.clone());
      mesh.material.map = poolTexture(l.cells);
      mesh.position.set(l.x + l.inx * .06, FLOOR_Y + .016, l.z + l.inz * .06);
      mesh.renderOrder = 3;
      mesh.frustumCulled = false;
      mesh.castShadow = false; mesh.receiveShadow = false;
      this.group.add(mesh);
      return { key:l.key, mesh, inx:l.inx, inz:l.inz, vertical:l.vertical, width:l.w-.3, x:l.x + l.inx * .06, z:l.z + l.inz * .06, tx:l.vertical ? 0 : 1, tz:l.vertical ? -1 : 0 };
    });
  }

  /**
   * @param hour   clock hour 0..24 (sun low => longer, swung pools)
   * @param key    the sky's key-light colour
   * @param night  0..1 from the sky system
   * @param dim    0..1 nap dimming
   * @param show   false in the build/edit/preview/portrait views where the walls are cut away
   */
  update(time: number, plan: House, hour: number, key: Color, night: number, dim: number, show: boolean, panels:(key:string)=>[number,number]|null): void {
    if (!show) { this.group.visible = false; return; }
    if (plan !== this.lastPlan) { this.lastPlan = plan; this.sync(plan); }
    // Daylight pool plus a faint cool moon pool; the two blend through dusk.
    const sun = Math.max(0, 1 - night * 1.25) * (1 - dim * .75);
    const moon = Math.max(0, night - .35) * .5 * (1 - dim * .5);
    const k = sun + moon;
    this.group.visible = k > .01 && this.pools.length > 0;
    if (!this.group.visible) return;
    const low = Math.min(1, Math.abs(hour - 12.5) / 5.2);
    tmpCol.copy(sunDay).lerp(key, .55).lerp(moonCool, moon / Math.max(.001, k));
    const flicker = 1 + .05 * Math.sin(time * .7) + .03 * Math.sin(time * 1.9 + 1.3); // leaf shadow drifting over the glass
    // Short midday pools used to clip nearly white on pale floors. Keep the
    // longer morning/evening light, moonlight and the curtain response intact.
    const noon = Math.max(0, 1 - Math.abs(hour - 12.5) / 3.1);
    const warm = tmpCol.multiplyScalar(.21 * (sun * (1 - .27 * noon) + moon) * flicker);
    const len = (1.25 + low * 1.1) * (1 - moon * .15), swing = Math.max(-1, Math.min(1, (hour - 12.5) / 5)) * .42;
    for (const p of this.pools) {
      const m = p.mesh;
      // The light comes through the gap the two curtain panels leave: u from a/2 to 1-b/2 across the window.
      const [a, b] = panels(p.key) ?? [0, 0], open = 1 - (a + b) / 2, shift = (a - b) / 4 * (p.width + .3);
      m.visible=open>.015;
      m.material.color.copy(warm).multiplyScalar(Math.sqrt(open));
      m.scale.set(p.width*Math.max(.02,open), 1, len);
      m.position.set(p.x + p.tx * shift, m.position.y, p.z + p.tz * shift);
      m.rotation.y = Math.atan2(p.inx, p.inz) + swing * (p.vertical ? p.inx : -1) * (moon > sun ? .3 : 1);
    }
  }
}

// ------------------------------------------------------------------ falling leaves
const LEAVES = 22;
export class FallingLeaves {
  readonly points: Points;
  private pos: Float32Array;
  private vel: Float32Array; // per leaf: fall speed, drift phase, drift speed, spin (unused by Points, kept for variety of paths)
  private col: Float32Array;

  constructor() {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 32;
    const c = cv.getContext('2d')!;
    c.fillStyle = '#fff';
    c.beginPath(); c.ellipse(16, 16, 12, 6.5, -.6, 0, Math.PI * 2); c.fill();
    c.strokeStyle = 'rgba(0,0,0,.35)'; c.lineWidth = 1.4;
    c.beginPath(); c.moveTo(6, 23); c.lineTo(26, 9); c.stroke();
    const tex = new CanvasTexture(cv);
    tex.colorSpace = SRGBColorSpace;
    this.pos = new Float32Array(LEAVES * 3);
    this.vel = new Float32Array(LEAVES * 4);
    this.col = new Float32Array(LEAVES * 3);
    const palette = ['#9bc16a', '#7fae5c', '#e2b84d', '#e79ab8', '#c98a4b'];
    const cc = new Color();
    for (let i = 0; i < LEAVES; i++) {
      this.respawn(i, true);
      cc.set(palette[i % palette.length]!);
      this.col.set([cc.r, cc.g, cc.b], i * 3);
      this.vel[i * 4] = .16 + Math.random() * .14;
      this.vel[i * 4 + 1] = Math.random() * 6.28;
      this.vel[i * 4 + 2] = .6 + Math.random() * .8;
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(this.pos, 3));
    g.setAttribute('color', new BufferAttribute(this.col, 3));
    this.points = new Points(g, new PointsMaterial({ size: .17, map: tex, vertexColors: true, transparent: true, alphaTest: .3, depthWrite: false, sizeAttenuation: true }));
    this.points.frustumCulled = false;
    this.points.name = 'falling-leaves';
  }

  private respawn(i: number, scatter: boolean): void {
    // Back forest and the two flanks of the plot: never inside the house footprint.
    const zone = Math.random();
    let x: number, z: number;
    if (zone < .6) { x = (Math.random() - .5) * 14; z = -4.4 - Math.random() * 7; }
    else { x = (Math.random() < .5 ? -1 : 1) * (4.4 + Math.random() * 3.2); z = -3.5 + Math.random() * 7; }
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = scatter ? Math.random() * 4.6 : 4.2 + Math.random() * .8;
    this.pos[i * 3 + 2] = z;
  }

  setVisible(v: boolean): void { this.points.visible = v; }

  update(dt: number, time: number): void {
    if (!this.points.visible) return;
    for (let i = 0; i < LEAVES; i++) {
      const fall = this.vel[i * 4]!, ph = this.vel[i * 4 + 1]!, sp = this.vel[i * 4 + 2]!;
      this.pos[i * 3] = this.pos[i * 3]! + (Math.sin(time * sp + ph) * .32 + .12) * dt;
      this.pos[i * 3 + 1] = this.pos[i * 3 + 1]! - fall * dt;
      this.pos[i * 3 + 2] = this.pos[i * 3 + 2]! + Math.cos(time * sp * .8 + ph) * .14 * dt;
      if (this.pos[i * 3 + 1]! < -.1) this.respawn(i, false);
    }
    (this.points.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
  }
}

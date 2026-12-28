import {
  BufferAttribute, BufferGeometry, Color, CylinderGeometry, DoubleSide, Group, InstancedMesh, MathUtils, Matrix4, Mesh,
  MeshStandardMaterial, Plane, ShaderChunk, Sphere, SphereGeometry, TorusGeometry, Vector3, type Material, type Object3D, type Raycaster,
} from 'three';
import { tileKey, type House } from '../game/house';
import type { Diorama } from './diorama';

/** An exterior window has a room tile on exactly one side; yard tiles don't count. */
export function windowInward(plan: House, key: string): { x: number; z: number } | null {
  const [i,j,v]=key.split(',').map(Number);
  const a=tileKey(v ? i-1 : i, v ? j : j-1), b=tileKey(i,j);
  const negative=!!plan.tiles[a] && !plan.yard?.[a], positive=!!plan.tiles[b] && !plan.yard?.[b];
  return negative===positive ? null : { x:v ? (negative?-1:1) : 0, z:v ? 0 : (negative?-1:1) };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Curtains: one pair per window (a wide window gets ONE wide pair), hung from rings on a brass rail. Each panel is a small verlet
// cloth - vertical strands hanging from the rings, with gravity, damping, a pleat spring, a draught, and collision with the wall and
// sill. The player drags a panel's leading edge anywhere along the rail (0 = gathered at its end, 1 = meeting the other at the
// centre); a double tap opens or closes the pair. The simulation runs only while the curtain is visible and moving, then sleeps.
// ---------------------------------------------------------------------------------------------------------------------------------
const INSET = .135;            // rail plane, in front of the wall centre on the room side
const DROP = 1.53;             // rail to hem
const ROWS = 9;                // points per strand
const SILL_Y = 1.03 - 2.415;   // sill top in rail space: the hem hangs past it and drapes over its front edge
const STEP = 1 / 60;
const cloth = new MeshStandardMaterial({side:DoubleSide,vertexColors:true,roughness:.93});
cloth.name='curtain-linen';
const brass = new MeshStandardMaterial({color:'#a57b4c',roughness:.52,metalness:.15});
const rodGeo = new CylinderGeometry(.022,.022,1,8);
const finialGeo = new SphereGeometry(.038,10,8);
const ringGeo = new TorusGeometry(.03,.007,5,12);
const shade=new Color('#9a665a'), lit=new Color('#d7a190'), hem=new Color('#bc8171');
const tmp=new Vector3(), tmpM=new Matrix4(), plane=new Plane(), hitP=new Vector3();

/** Running cost of every curtain simulation (perf readout: scratch/curtain-drag.cjs). */
export const curtainStats = { steps: 0, ms: 0, awake: 0 };

/** One panel's cloth: K strands x ROWS points, simulated in rail space (x along the rail, y up from it, z into the room). */
class Panel {
  readonly mesh: Mesh<BufferGeometry, MeshStandardMaterial>;
  readonly rings: InstancedMesh;
  private pos: Float32Array; private prev: Float32Array;
  private pin: Float32Array;            // ring x and pleat z per strand
  private col: Float32Array;
  readonly K: number;
  private seg: number;                  // fabric between neighbouring strands when flat
  private h = DROP / (ROWS - 1);
  constructor(readonly end: number, readonly inward: number, readonly fabric: number, readonly minW: number, readonly maxW: number, strands: number, private sillFront: number) {
    const K = this.K = strands, n = K * ROWS;
    this.seg = fabric / (K - 1);
    this.pos = new Float32Array(n * 3); this.prev = new Float32Array(n * 3); this.pin = new Float32Array(K * 2);
    this.col = new Float32Array(n * 3);
    const geo = new BufferGeometry(), idx: number[] = [];
    for (let k = 0; k < K - 1; k++) for (let r = 0; r < ROWS - 1; r++) {
      const a = k * ROWS + r, b = a + ROWS;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
    geo.setIndex(idx);
    geo.setAttribute('position', new BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new BufferAttribute(this.col, 3));
    geo.boundingSphere = new Sphere(new Vector3(end + inward * maxW / 2, -DROP / 2, 0), Math.hypot(maxW / 2 + .2, DROP / 2 + .1));
    this.mesh = new Mesh(geo, cloth);
    this.mesh.receiveShadow = true;
    this.rings = new InstancedMesh(ringGeo, brass, K);
    this.rings.boundingSphere = new Sphere(new Vector3(end + inward * maxW / 2, 0, 0), maxW / 2 + .1);
  }
  width(c: number) { return MathUtils.lerp(this.minW, this.maxW, c); }
  lead(c: number) { return this.end + this.inward * this.width(c); }
  /** Ring positions for closure c: evenly spread from the fixed end to the leading edge; the fabric between them folds into pleats. */
  private pins(c: number) {
    const K = this.K, w = this.width(c), dx = w / (K - 1);
    const depth = Math.min(.055, .5 * Math.sqrt(Math.max(0, this.seg * this.seg - dx * dx)));
    for (let k = 0; k < K; k++) {
      this.pin[k * 2] = this.end + this.inward * dx * k;
      this.pin[k * 2 + 1] = k === K - 1 ? 0 : (k % 2 ? depth : -depth) + .012;
    }
  }
  /** Snap the cloth to its rest shape for closure c (first show, or a window rebuilt). */
  rest(c: number) {
    this.pins(c);
    for (let k = 0; k < this.K; k++) for (let r = 0; r < ROWS; r++) {
      const o = (k * ROWS + r) * 3;
      this.pos[o] = this.pin[k * 2]; this.pos[o + 1] = -r * this.h; this.pos[o + 2] = this.pin[k * 2 + 1] * (1 - .25 * r / ROWS);
    }
    this.prev.set(this.pos);
    this.draw();
  }
  /** One fixed step. Returns the largest point movement (m), used to decide when to sleep. */
  step(c: number, wind: number, t: number): number {
    this.pins(c);
    const K = this.K, p = this.pos, q = this.prev, h = this.h, g = -9.8 * STEP * STEP, damp = .965;
    let moved = 0;
    for (let k = 0; k < K; k++) {
      const top = k * ROWS * 3;
      p[top] = this.pin[k * 2]; p[top + 1] = 0; p[top + 2] = this.pin[k * 2 + 1];
      for (let r = 1; r < ROWS; r++) {
        const o = top + r * 3, f = r / (ROWS - 1);
        const gust = wind * f ** 1.3 * (.65 + .35 * Math.sin(t * 2.7 + k * .9 + r * .4)) * STEP * STEP;
        for (let a = 0; a < 3; a++) {
          const v = (p[o + a] - q[o + a]) * damp;
          q[o + a] = p[o + a];
          p[o + a] += v + (a === 1 ? g * (r === ROWS - 1 ? 1.6 : 1) : a === 2 ? gust : 0);
        }
      }
    }
    for (let it = 0; it < 4; it++) {
      for (let k = 0; k < K; k++) for (let r = 0; r < ROWS - 1; r++) { // strands: inextensible
        const a = (k * ROWS + r) * 3, b = a + 3;
        const dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2], d = Math.hypot(dx, dy, dz) || 1e-6;
        const s = (d - h) / d, wa = r === 0 ? 0 : .5, wb = r === 0 ? 1 : .5;
        p[a] += dx * s * wa; p[a + 1] += dy * s * wa; p[a + 2] += dz * s * wa;
        p[b] -= dx * s * wb; p[b + 1] -= dy * s * wb; p[b + 2] -= dz * s * wb;
      }
      for (let k = 0; k < K - 1; k++) for (let r = 1; r < ROWS; r++) { // weft: the fabric cannot stretch wider than it is
        const a = (k * ROWS + r) * 3, b = a + ROWS * 3;
        const dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2], d = Math.hypot(dx, dy, dz) || 1e-6;
        if (d <= this.seg) continue;
        const s = (d - this.seg) / d * .5;
        p[a] += dx * s; p[a + 1] += dy * s; p[a + 2] += dz * s;
        p[b] -= dx * s; p[b + 1] -= dy * s; p[b + 2] -= dz * s;
      }
      for (let k = 0; k < K; k++) {
        const px = this.pin[k * 2], pz = this.pin[k * 2 + 1];
        for (let r = 1; r < ROWS; r++) {
          const o = (k * ROWS + r) * 3, f = r / ROWS;
          p[o] += (px - p[o]) * .03;                                  // hangs under its ring (lag = sway while dragging)
          p[o + 2] += (pz * (1 - .25 * f) - p[o + 2]) * .1;           // pleats keep their fold down the drop
          // the wall face; near and below the sill top, its front edge (a row band, so no cloth quad dips behind the sill)
          const wall = p[o + 1] < SILL_Y + h * 1.05 ? this.sillFront : -.07;
          if (p[o + 2] < wall) p[o + 2] = wall;
        }
      }
    }
    for (let o = 0; o < p.length; o++) { const d = Math.abs(p[o] - q[o]); if (d > moved) moved = d; }
    return moved;
  }
  /** Upload positions, pleat shading (troughs darker) and the ring matrices. */
  draw() {
    const K = this.K, p = this.pos, c = this.col;
    for (let k = 0; k < K; k++) for (let r = 0; r < ROWS; r++) {
      const i = k * ROWS + r, o = i * 3, crest = MathUtils.clamp((p[o + 2] + .05) / .1, 0, 1);
      tmpC.copy(shade).lerp(lit, .5 + .38 * crest).lerp(hem, r === ROWS - 1 ? .55 : r === ROWS - 2 ? .2 : 0);
      c[o] = tmpC.r; c[o + 1] = tmpC.g; c[o + 2] = tmpC.b;
    }
    const geo = this.mesh.geometry;
    geo.attributes.position.needsUpdate = true; geo.attributes.color.needsUpdate = true;
    geo.computeVertexNormals();
    for (let k = 0; k < K; k++) {
      tmpM.makeRotationY(Math.PI / 2).setPosition(p[k * ROWS * 3], .012, p[k * ROWS * 3 + 2]);
      this.rings.setMatrixAt(k, tmpM);
    }
    this.rings.instanceMatrix.needsUpdate = true;
  }
  dispose() { this.mesh.geometry.dispose(); this.rings.dispose(); }
}
const tmpC = new Color();

/** A curtain pair on its rail. `closed` = where each panel's leading edge is now, [left (-x), right (+x)], 0..1. */
export class WindowCurtain {
  readonly group = new Group();
  readonly parent: Group;
  /** Usable rail length (between the finials). */
  readonly span: number;
  readonly interiorSide: number;
  readonly lightsRoom: boolean;
  readonly closed: [number, number] = [0, 0];
  readonly target: [number, number] = [0, 0];
  private panels: Panel[] | null = null;
  private fold = new Group();
  private asleep = false;
  private still = 0;
  private acc = 0;
  private wind = 0;
  private nextGust = 3 + Math.random() * 5;
  private time = 0;
  /** True while a finger holds a panel: its rings follow the finger exactly. */
  held = false;
  /** `sill`: depth of the window sill (centred on the wall), which the hem must drape over. */
  constructor(readonly key: string, wall: Group, readonly width: number, inside: number, lightsRoom: boolean, readonly cells = 1, private sill = .22) {
    this.parent = wall;
    this.span = width - .09;
    this.interiorSide = inside;
    this.lightsRoom = lightsRoom;
    this.group.name = `curtain:${key}`;
    this.group.position.set(0, 2.415, INSET * inside);
    const rail = new Mesh(rodGeo, brass);
    rail.rotation.z = Math.PI / 2; rail.scale.y = width - .02; rail.position.y = .02; rail.name = 'curtain-rail';
    this.group.add(rail);
    for (const side of [-1, 1]) {
      const end = new Mesh(finialGeo, brass);
      end.position.set(side * (width / 2 - .005), .02, 0); this.group.add(end);
    }
    this.fold.scale.z = inside; // simulation z is "into the room"
    this.group.add(this.fold);
    wall.add(this.group);
  }
  /** How much of the window the pair covers, 0..1 (drives the daylight and the light pool). */
  get coverage() { return (this.closed[0] + this.closed[1]) / 2; }
  /** Built on first sight: a window that is never seen (Blueprint previews rebuild the house many times) never allocates cloth. */
  private ensure(): Panel[] {
    if (this.panels) return this.panels;
    const half = this.span / 2, maxW = half + .014, fabric = maxW * 1.4, strands = 6 + 3 * this.cells;
    const sillFront = this.sill / 2 - INSET + .018;
    this.panels = [-1, 1].map(side => new Panel(side * half, -side, fabric, Math.max(.11, fabric * .16), maxW, strands, sillFront));
    this.panels.forEach((p, i) => { p.mesh.position.z = i ? 0 : .006; p.rest(this.closed[i]); this.fold.add(p.mesh, p.rings); });
    return this.panels;
  }
  /** Jump straight to a state (load, rebuild). */
  set(state: [number, number]) {
    for (const i of [0, 1]) this.closed[i] = this.target[i] = MathUtils.clamp(Number(state[i]) || 0, 0, 1);
    this.panels?.forEach((p, i) => p.rest(this.closed[i]));
    this.wake();
  }
  /** A finger moved one panel's leading edge: the rings follow at once, the cloth catches up. */
  drag(side: number, value: number) {
    this.closed[side] = this.target[side] = MathUtils.clamp(value, 0, 1);
    this.wake();
  }
  /** Double tap: draw the pair closed if it is mostly open, otherwise open it (animated). */
  toggle() {
    const v = this.coverage > .5 ? 0 : 1;
    this.target[0] = this.target[1] = v;
    this.wake();
  }
  wake() { this.asleep = false; this.still = 0; }
  get sleeping() { return this.asleep; }
  /** Leading-edge x (rail space) of a panel. */
  leadX(side: number) { const p = this.ensure()[side]; return p.lead(this.closed[side]); }
  /** Closure that puts a panel's leading edge at rail x. */
  closureAt(side: number, x: number) {
    const p = this.ensure()[side], w = (x - p.end) * p.inward;
    return MathUtils.clamp((w - p.minW) / (p.maxW - p.minW), 0, 1);
  }
  update(dt: number, visible: boolean) {
    // The rings ease to a double-tap target; a held panel is already there.
    for (const i of [0, 1]) if (this.closed[i] !== this.target[i]) {
      const v = MathUtils.damp(this.closed[i], this.target[i], 6, dt);
      this.closed[i] = Math.abs(v - this.target[i]) < .002 ? this.target[i] : v;
      this.asleep = false; this.still = 0;
    }
    if (!visible) return;
    this.time += dt;
    // A soft draught every few seconds: wakes a sleeping curtain for a short sway.
    this.nextGust -= dt;
    if (this.nextGust <= 0) { this.nextGust = 6 + Math.random() * 8; this.wind = .55 + Math.random() * .5; this.wake(); }
    this.wind *= Math.exp(-dt * 1.1);
    const panels = this.ensure();
    if (this.asleep) return;
    const t0 = performance.now();
    this.acc = Math.min(this.acc + dt, STEP * 3);
    let moved = 0;
    while (this.acc >= STEP) {
      this.acc -= STEP;
      for (let i = 0; i < 2; i++) moved = Math.max(moved, panels[i].step(this.closed[i], this.wind, this.time));
      curtainStats.steps++;
    }
    for (const p of panels) p.draw();
    curtainStats.ms += performance.now() - t0;
    curtainStats.awake++;
    this.still = moved < 2e-5 && !this.held && this.wind < .05 ? this.still + 1 : 0;
    if (this.still > 30) this.asleep = true;
  }
  /** Rail-space x where a ray crosses the curtain plane, or null (edge-on view, behind the camera). */
  railX(ray: Raycaster): number | null {
    this.group.updateWorldMatrix(true, false);
    const n = tmp.set(0, 0, 1).transformDirection(this.group.matrixWorld);
    plane.setFromNormalAndCoplanarPoint(n, this.group.getWorldPosition(hitP));
    if (Math.abs(n.dot(ray.ray.direction)) < .12) return null;
    const p = ray.ray.intersectPlane(plane, hitP);
    return p ? this.group.worldToLocal(p).x : null;
  }
  /**
   * The panel a touch grabs: on the cloth, within reach of its leading edge (a wide closed curtain only answers near its edges, so
   * a finger elsewhere on the window still orbits the camera). Null when the touch misses the cloth.
   */
  pick(ray: Raycaster): { distance: number; side: number; grab: number } | null {
    if (!this.group.visible || this.parent.scale.y < .5) return null;
    this.group.updateWorldMatrix(true, false);
    const n = tmp.set(0, 0, 1).transformDirection(this.group.matrixWorld);
    plane.setFromNormalAndCoplanarPoint(n, this.group.getWorldPosition(hitP));
    if (Math.abs(n.dot(ray.ray.direction)) < .14) return null;
    const p = ray.ray.intersectPlane(plane, hitP);
    if (!p) return null;
    const distance = p.distanceTo(ray.ray.origin), local = this.group.worldToLocal(p);
    if (local.y < -DROP - .06 || local.y > .1) return null;
    let best: { distance: number; side: number; grab: number } | null = null, gap = Infinity;
    this.ensure().forEach((panel, side) => {
      const lead = panel.lead(this.closed[side]), along = (local.x - panel.end) * panel.inward, w = panel.width(this.closed[side]);
      const fromLead = (lead - local.x) * panel.inward; // >0: on the cloth behind the leading edge
      if (along < -.06 || along > w + .07 || fromLead > Math.max(.42, w * .45)) return;
      // Where the panels overlap at the centre, the one whose cloth is actually under the finger wins over one just past its edge.
      const score = fromLead >= 0 ? fromLead : 1 - fromLead;
      if (score < gap) { gap = score; best = { distance, side, grab: lead - local.x }; }
    });
    return best;
  }
  dispose() { this.panels?.forEach(p => p.dispose()); this.panels = null; }
}

/**
 * Curtain gestures. A touch that lands on a panel near its leading edge owns the gesture (the camera does not orbit, the pet is not
 * petted); dragging slides that edge along the rail to wherever the finger stops. A plain tap does nothing (no more snapping shut);
 * a double tap opens or closes the pair. Every other canvas gesture reaches the normal pet input.
 */
export function bindCurtainInput(dio: Diorama, enabled: () => boolean, changed: () => void = () => {}): void {
  const cv = dio.canvas;
  let drag: { id: number; curtain: WindowCurtain; side: number; grab: number; x: number; y: number; start: [number, number]; moved: boolean } | null = null;
  let lastTap: { curtain: WindowCurtain; t: number; x: number; y: number } | null = null;
  const stop = (event: Event) => { event.stopImmediatePropagation(); event.preventDefault(); };
  cv.addEventListener('pointerdown', (event) => {
    if (drag) { stop(event); return; }
    if (!enabled() || !event.isPrimary || event.button !== 0) return;
    const hit = dio.room.house.pickCurtain(dio.rayFromClient(event.clientX, event.clientY));
    if (!hit) return;
    const { curtain, side, grab } = hit;
    drag = { id: event.pointerId, curtain, side, grab, x: event.clientX, y: event.clientY, start: [...curtain.closed] as [number, number], moved: false };
    curtain.held = true; curtain.wake();
    try { cv.setPointerCapture(event.pointerId); } catch { /* synthetic pointer */ }
    stop(event);
  }, true);
  cv.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    stop(event);
    if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return;
    drag.moved = true;
    if (!enabled()) return;
    const x = drag.curtain.railX(dio.rayFromClient(event.clientX, event.clientY));
    if (x !== null) drag.curtain.drag(drag.side, drag.curtain.closureAt(drag.side, x + drag.grab));
  }, true);
  function end(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.id) return;
    const { curtain, start, moved } = drag;
    drag = null; curtain.held = false;
    if (event.type === 'pointerup' && enabled()) {
      if (moved) changed();
      else {
        const now = performance.now();
        if (lastTap && lastTap.curtain === curtain && now - lastTap.t < 380 && Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) < 40) {
          curtain.toggle(); changed(); lastTap = null;
        } else lastTap = { curtain, t: now, x: event.clientX, y: event.clientY };
      }
    } else if (moved) { curtain.drag(0, start[0]); curtain.drag(1, start[1]); } // cancelled: put it back
    if (cv.hasPointerCapture(event.pointerId)) cv.releasePointerCapture(event.pointerId);
    stop(event);
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) cv.addEventListener(type, end, true);
}

/** Shade only the interior's sun/sky contributions; garden, emissives, room lamps and the outside wall finish are unaffected. */
export class InteriorDaylight {
  readonly factor={value:1};
  private seen=new WeakSet<Material>();
  scan(root:Object3D) {
    if(root.name==='house-garden' || root.name.endsWith('-yard')) return;
    if(root instanceof Mesh) for(const m of Array.isArray(root.material)?root.material:[root.material]) this.patch(m);
    for(const child of root.children) this.scan(child);
  }
  private patch(m:Material) {
    if(!(m instanceof MeshStandardMaterial) || this.seen.has(m) || m.userData.noCurtainDaylight) return;
    this.seen.add(m);
    const prev=m.onBeforeCompile;
    const key=m.customProgramCacheKey.bind(m), factor=this.factor;
    m.onBeforeCompile=(shader,renderer)=>{
      prev.call(m,shader,renderer);
      shader.uniforms.uCurtainDaylight=factor;
      shader.fragmentShader='uniform float uCurtainDaylight;\n'+shader.fragmentShader.replace('#include <lights_fragment_begin>',
        ShaderChunk.lights_fragment_begin.replace('getDirectionalLightInfo( directionalLight, directLight );',
          'getDirectionalLightInfo( directionalLight, directLight );\n directLight.color *= mix(uCurtainDaylight, 1.0, 0.27);'))
        .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n reflectedLight.indirectDiffuse *= uCurtainDaylight;');
    };
    m.customProgramCacheKey=()=>key()+'|curtain-daylight';
    m.needsUpdate=true;
  }
}

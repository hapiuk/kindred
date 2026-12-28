import {
  AmbientLight, CanvasTexture, Color, DirectionalLight, Group, HemisphereLight, MathUtils, Mesh, MeshBasicMaterial, MeshStandardMaterial, PCFShadowMap,
  PerspectiveCamera, Plane, PlaneGeometry, PointLight, Raycaster, Scene, SRGBColorSpace, Vector2, Vector3, type Material, type Object3D, type WebGLRenderer,
} from 'three';
import type { Pet } from '../../pet/pet';
import type { Diorama } from '../../scene/diorama';
import { Joinery } from '../../scene/dressing';
import { Effects, textures } from '../../scene/effects';
import { rnd } from '../../scene/ground';
import { steer, turnTo } from '../walk';

export interface Pt { x: number; y: number }
export interface View { /** the piece of floor that must always be visible, metres */ w: number; d: number; z?: number; /** how far down the camera looks, degrees */ down: number; /** screen kept free for text and thumbs, CSS px */ top: number; bottom: number; tall?: number }

const PALETTE = {
  day: { grass: '#7fa75e', sky: '#bfe0ea', key: '#ffedcf', keyI: 2.1, hemi: '#e6f1ff', ground: '#94a878', hemiI: 0.95, amb: 0.16 },
  night: { grass: '#5b7268', sky: '#2c3560', key: '#cfd6ff', keyI: 1.5, hemi: '#c2caf0', ground: '#5a5f74', hemiI: 1.25, amb: 0.4 },
};

/** A quilt: patchwork squares, a stitched border and a felt paw in the middle. */
function quilt(w: number, d: number, tones: string[], edge: string): CanvasTexture {
  const k = 150, cv = document.createElement('canvas'); cv.width = Math.round(w * k); cv.height = Math.round(d * k);
  const c = cv.getContext('2d')!, W = cv.width, H = cv.height, rim = 26, nx = Math.max(3, Math.round(w / 0.52)), ny = Math.max(3, Math.round(d / 0.52)), sx = (W - rim * 2) / nx, sy = (H - rim * 2) / ny;
  c.fillStyle = edge; c.fillRect(0, 0, W, H);
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const x = rim + i * sx, y = rim + j * sy;
    c.fillStyle = tones[(i + j * 2) % tones.length]!; c.fillRect(x, y, sx + 1, sy + 1);
    const g = c.createRadialGradient(x + sx / 2, y + sy / 2, sx * 0.15, x + sx / 2, y + sy / 2, sx * 0.75);
    g.addColorStop(0, 'rgba(255,255,255,.13)'); g.addColorStop(1, 'rgba(70,45,60,.12)'); c.fillStyle = g; c.fillRect(x, y, sx, sy);
    c.strokeStyle = 'rgba(255,250,240,.6)'; c.lineWidth = 2; c.setLineDash([7, 6]); c.strokeRect(x + 7, y + 7, sx - 14, sy - 14);
  }
  c.setLineDash([12, 9]); c.lineWidth = 3; c.strokeStyle = 'rgba(255,246,236,.85)'; c.strokeRect(rim / 2, rim / 2, W - rim, H - rim); c.setLineDash([]);
  for (let i = 0; i < W * H / 260; i++) { c.fillStyle = i % 2 ? 'rgba(255,255,255,.05)' : 'rgba(60,40,60,.05)'; c.fillRect(rnd(i, 1) * W, rnd(i, 2) * H, 2, 2); }
  const t = new CanvasTexture(cv); t.colorSpace = SRGBColorSpace; t.anisotropy = 8; return t;
}

/**
 * The play mat: its own little place in the garden, with its own light and camera. The house is not in it at all, so no wall or roof
 * can ever get between the player and the game, and there is nothing for the cat to walk into.
 */
export class Stage {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(40, 1, 0.1, 60);
  readonly effects = new Effects();
  readonly props = new Group();
  readonly cat: CatActor;
  private readonly renderer: WebGLRenderer;
  private ray = new Raycaster();
  private floor = new Plane(new Vector3(0, 1, 0), 0);
  private shadow: Mesh;
  private key: DirectionalLight;
  private own: { dispose(): void }[] = [];
  private home: { parent: Object3D | null; at: Vector3; yaw: number };
  private at = new Vector3();
  width = 1; height = 1;

  constructor(readonly dio: Diorama, readonly pet: Pet, readonly view: View, readonly night = false, mat: { w: number; d: number } = { w: view.w + 0.5, d: view.d + 0.5 }) {
    this.renderer = dio.renderer;
    const P = night ? PALETTE.night : PALETTE.day;
    this.scene.background = new Color(P.sky);
    this.key = new DirectionalLight(P.key, P.keyI); this.key.position.set(-2.6, 5.2, 2.6); this.key.castShadow = true;
    const s = this.key.shadow, r = Math.max(mat.w, mat.d) * 0.62; s.mapSize.set(1024, 1024); s.camera.left = s.camera.bottom = -r; s.camera.right = s.camera.top = r; s.camera.near = 1; s.camera.far = 12; s.bias = -0.0006; s.normalBias = 0.02; s.radius = 4;
    this.renderer.shadowMap.type = PCFShadowMap;
    const z = view.z ?? 0; this.key.position.z += z; this.key.target.position.set(0, 0, z);
    this.scene.add(this.key, this.key.target, new HemisphereLight(P.hemi, P.ground, P.hemiI), new AmbientLight('#ffffff', P.amb), this.props, this.effects.group);
    this.effects.setSnow(false);
    if (night) { const lamp = new PointLight('#ffc27a', 3.2, 3.4, 1.6); lamp.position.set(0.5, 0.9, z + 1.1); this.scene.add(lamp); }

    const grass = this.keep(new MeshStandardMaterial({ color: P.grass, roughness: 1 })), lawn = new Mesh(this.keep(new PlaneGeometry(40, 40)), grass);
    lawn.rotation.x = -Math.PI / 2; lawn.position.set(0, -0.035, z); lawn.receiveShadow = true; this.scene.add(lawn);
    const cloth = this.keep(quilt(mat.w, mat.d, night ? ['#767a9c', '#8a8aa8', '#6d8494', '#8b7f9e'] : ['#e9aeb4', '#f3dfc4', '#b3d0b4', '#efcf8d'], night ? '#4b4f74' : '#c9737f'));
    const top = this.keep(new MeshStandardMaterial({ map: cloth, roughness: 0.95 })), side = this.keep(new MeshStandardMaterial({ color: night ? '#343a68' : '#b96a78', roughness: 1 }));
    const pad = new Joinery().box('#ffffff', 0, -0.018, z, mat.w, 0.036, mat.d).mesh()!; pad.material = side; this.scene.add(pad);
    const face = new Mesh(this.keep(new PlaneGeometry(mat.w - 0.03, mat.d - 0.03)), top); face.rotation.x = -Math.PI / 2; face.position.set(0, 0.001, z); face.receiveShadow = true; this.scene.add(face);
    this.garden(mat, z, night);

    this.shadow = new Mesh(this.keep(new PlaneGeometry(1.05, 1.05)), this.keep(new MeshBasicMaterial({ map: textures.shadow(), transparent: true, depthWrite: false, opacity: 0.5 })));
    this.shadow.rotation.x = -Math.PI / 2; this.shadow.position.y = 0.004; this.scene.add(this.shadow);
    this.home = { parent: pet.root.parent, at: pet.root.position.clone(), yaw: pet.root.rotation.y };
    this.scene.add(pet.root); pet.root.scale.setScalar(1); pet.light = night ? 0.45 : 0.85; pet.interest = 1; pet.idleAllowed = false;
    dio.petInOpen();
    this.cat = new CatActor(pet);
    this.resize();
  }

  /** Hedges, flowers and tufts round the mat. One mesh. */
  private garden(mat: { w: number; d: number }, z: number, night: boolean): void {
    const j = new Joinery(), dim = (c: string): string => night ? '#' + new Color(c).lerp(new Color('#33406e'), 0.55).getHexString() : c;
    const green = ['#6f9a58', '#7fa963', '#5f8b52', '#8db46f'], bloom = ['#e46a8a', '#f2c14e', '#fff4dc', '#b57edc'];
    for (let i = 0; i < 90; i++) {
      const a = (i / 90) * Math.PI * 2, x = Math.sin(a), y = Math.cos(a), far = 1 + rnd(i, 1) * 0.35, px = x * (mat.w / 2 + 1.5) * far, pz = z + y * (mat.d / 2 + 1.5) * far, s = 0.7 + rnd(i, 2) * 0.55;
      if (y < 0.75) j.blob(dim(green[i % 4]!), px, s * 0.25, pz, s, s * 0.85, s, 18);
    }
    for (let i = 0; i < 70; i++) {
      const a = rnd(i, 3) * Math.PI * 2, out = 0.22 + rnd(i, 4) * 0.7, k = Math.max(Math.abs(Math.sin(a)), Math.abs(Math.cos(a)));
      const px = Math.sin(a) / k * (mat.w / 2 + out), pz = z + Math.cos(a) / k * (mat.d / 2 + out);
      j.blob(dim(green[i % 4]!), px, 0, pz, 0.13, 0.15, 0.13, 12);
      if (i % 2) j.blob(dim(bloom[i % 8 >> 1]!), px + 0.02, 0.09, pz, 0.075, 0.06, 0.075, 8).blob(dim('#f6d77c'), px + 0.02, 0.115, pz, 0.03, 0.03, 0.03, 6);
    }
    for (const sx of [-1, 1]) { // cushions on the far corners
      const x = sx * (mat.w / 2 - 0.06), far = z - mat.d / 2 - 0.02;
      j.blob(dim(sx < 0 ? '#e79aa8' : '#8fb7c9'), x, 0.1, far, 0.52, 0.24, 0.44, 20).blob(dim('#f6e3c4'), x, 0.21, far, 0.06, 0.03, 0.06, 8);
    }
    const m = j.mesh()!; m.castShadow = true; this.scene.add(m); this.own.push(m.geometry);
  }

  keep<T extends { dispose(): void }>(x: T): T { this.own.push(x); return x; }

  /** Fit the wanted piece of floor into the free part of the screen. */
  resize(): void {
    const el = this.dio.canvas.parentElement!, W = this.width = Math.max(1, el.clientWidth), H = this.height = Math.max(1, el.clientHeight), v = this.view, c = this.camera, z = v.z ?? 0;
    c.fov = 38; c.aspect = W / H; c.clearViewOffset(); c.updateProjectionMatrix();
    const probe = document.createElement('div'); probe.style.cssText = 'position:fixed;visibility:hidden;padding:var(--sat) 0 var(--sab)'; document.body.append(probe);
    const css = getComputedStyle(probe), top = v.top + (parseFloat(css.paddingTop) || 0), bottom = v.bottom + (parseFloat(css.paddingBottom) || 0); probe.remove();
    const a = MathUtils.degToRad(v.down), mid = new Vector3(0, 0, z), p = new Vector3();
    const box = (dist: number): { l: number; r: number; t: number; b: number } => {
      c.position.set(0, Math.sin(a) * dist, z + Math.cos(a) * dist); c.lookAt(mid); c.updateMatrixWorld();
      const o = { l: 1e9, r: -1e9, t: 1e9, b: -1e9 };
      for (const x of [-v.w / 2, v.w / 2]) for (const [y, d] of [[0, -v.d / 2], [v.tall ?? 0, -v.d / 2], [0, v.d / 2]] as const) {
        p.set(x, y, z + d).project(c); const sx = (p.x + 1) / 2 * W, sy = (1 - p.y) / 2 * H;
        o.l = Math.min(o.l, sx); o.r = Math.max(o.r, sx); o.t = Math.min(o.t, sy); o.b = Math.max(o.b, sy);
      }
      return o;
    };
    let lo = 1, hi = 30;
    for (let i = 0; i < 26; i++) { const m = (lo + hi) / 2, b = box(m); if (b.r - b.l < W - 20 && b.b - b.t < H - top - bottom) hi = m; else lo = m; }
    const b = box(hi), dy = top + (H - top - bottom) / 2 - (b.t + b.b) / 2;
    c.setViewOffset(W, H, 0, -dy, W, H); c.updateMatrixWorld();
  }

  /** where a screen point meets the floor */
  pick(at: Pt, y = 0): Vector3 | null {
    this.ray.setFromCamera(new Vector2(at.x / this.width * 2 - 1, 1 - at.y / this.height * 2), this.camera);
    this.floor.constant = -y; const out = new Vector3(); return this.ray.ray.intersectPlane(this.floor, out) ? out : null;
  }
  project(x: number, y: number, z: number): Pt { this.at.set(x, y, z).project(this.camera); return { x: (this.at.x + 1) / 2 * this.width, y: (1 - this.at.y) / 2 * this.height }; }

  draw(dt: number): void {
    const p = this.pet.root.position, h = Math.min(0.6, this.pet.hopY * 1.5);
    this.shadow.position.set(p.x, 0.004, p.z); this.shadow.scale.setScalar(1 - h * 0.5); (this.shadow.material as MeshBasicMaterial).opacity = 0.5 * (1 - h);
    this.effects.update(dt, this.camera.position);
  }
  render(): void { this.renderer.render(this.scene, this.camera); }
  /** build every shader before the countdown, so the first second does not stutter */
  warm(): void { this.renderer.compile(this.scene, this.camera); this.render(); }

  dispose(): void {
    const { pet, home } = this;
    pet.cancelOnce(0); pet.rig.lookTarget = null; pet.rig.pounce = 0; pet.setLocomotion(0); pet.idleAllowed = true; pet.interest = 0;
    this.scene.remove(pet.root); home.parent?.add(pet.root); pet.root.position.copy(home.at); pet.root.rotation.y = home.yaw;
    for (const o of this.own) o.dispose();
    this.props.traverse((o) => { if (o instanceof Mesh) { o.geometry.dispose(); for (const m of [o.material].flat() as Material[]) if (!m.userData.shared) m.dispose(); } });
    this.key.shadow.map?.dispose(); this.effects.clear(); this.scene.clear();
  }
}

/** The cat on the mat. Moved in fixed ticks, so a round plays the same on every phone. */
export class CatActor {
  private to: { x: number; z: number; speed: number; pace?: boolean } | null = null;
  private want: number | null = null;
  private jump: { x0: number; z0: number; x1: number; z1: number; n: number; of: number } | null = null;
  private speed = 0;
  /** 0..1 crouched, ready to spring */
  crouch = 0;
  constructor(readonly pet: Pet) {}
  get x(): number { return this.pet.root.position.x; }
  get z(): number { return this.pet.root.position.z; }
  get yaw(): number { return this.pet.root.rotation.y; }
  get moving(): boolean { return !!this.to || !!this.jump; }
  get leaping(): boolean { return !!this.jump; }
  place(x: number, z: number, yaw: number): void { this.pet.root.position.set(x, 0, z); this.pet.root.rotation.y = yaw; this.to = this.jump = null; this.want = yaw; this.speed = 0; }
  go(x: number, z: number, speed: number): void { if (Math.hypot(x - this.x, z - this.z) < 0.05) { this.to = null; return; } this.to = { x, z, speed }; }
  /** A few steps backwards or sideways without turning away from what it is watching. */
  pace(x: number, z: number, speed: number): void { this.to = Math.hypot(x - this.x, z - this.z) < 0.04 ? null : { x, z, speed, pace: true }; }
  stop(): void { this.to = null; }
  face(x: number, z: number): void { this.want = Math.atan2(x - this.x, z - this.z); }
  turn(yaw: number): void { this.want = yaw; }
  /** Spring so that a forepaw (0.3 m ahead of the body) comes down on the point. */
  spring(x: number, z: number, ticks: number, hop = 0.44): void {
    const d = Math.hypot(x - this.x, z - this.z) || 1, k = Math.max(0, d - 0.3) / d;
    this.to = null; this.want = Math.atan2(x - this.x, z - this.z);
    this.jump = { x0: this.x, z0: this.z, x1: this.x + (x - this.x) * k, z1: this.z + (z - this.z) * k, n: 0, of: ticks };
    this.pet.hop(Math.min(0.44, hop));
  }
  /** where the leading paw is */
  paw(): { x: number; z: number } { return { x: this.x + Math.sin(this.yaw) * 0.3, z: this.z + Math.cos(this.yaw) * 0.3 }; }

  step(): void {
    const dt = 1 / 60, r = this.pet.root;
    if (this.jump) {
      const j = this.jump, u = ++j.n / j.of, e = u * u * (3 - 2 * u), x = MathUtils.lerp(j.x0, j.x1, e), z = MathUtils.lerp(j.z0, j.z1, e);
      this.speed = Math.max(1.1, Math.hypot(x - this.x, z - this.z) / dt); r.position.x = x; r.position.z = z;
      if (this.want !== null) r.rotation.y += turnTo(r.rotation.y, this.want) * 0.3;
      if (j.n >= j.of) { this.jump = null; this.speed = 0; }
      return;
    }
    this.speed = 0;
    if (this.to) {
      const dx = this.to.x - this.x, dz = this.to.z - this.z, d = Math.hypot(dx, dz);
      if (d < 0.04) { this.to = null; return; }
      if (this.to.pace) { const v = Math.min(this.to.speed, 0.25 + d * 3); r.position.x += dx / d * v * dt; r.position.z += dz / d * v * dt; this.speed = v; this.wheel(1.6 * dt); return; }
      const s = steer(this.yaw, Math.atan2(dx, dz), Math.min(this.to.speed, 0.3 + d * 2.6), dt, d);
      r.rotation.y = s.yaw; this.speed = s.speed;
      // near the end the last bit is a straight step, so the cat never circles a point it cannot quite turn onto
      const k = d < 0.3 ? 1 : 0.25, a = s.yaw; r.position.x += (Math.sin(a) * (1 - k) + dx / d * k) * s.speed * dt; r.position.z += (Math.cos(a) * (1 - k) + dz / d * k) * s.speed * dt;
      return;
    }
    this.wheel(2.3 * dt);
  }
  private wheel(most: number): void { if (this.want === null) return; const e = turnTo(this.yaw, this.want); if (Math.abs(e) > 0.03) this.pet.root.rotation.y += Math.sign(e) * Math.min(Math.abs(e), most); }
  /** side-step without turning away (used behind the net and at the biscuit tin) */
  slide(x: number, max: number): void { const d = MathUtils.clamp(x - this.x, -max, max); this.pet.root.position.x += d; this.speed = Math.abs(d) * 60; }
  draw(): void { this.pet.rig.pounce += (this.crouch - this.pet.rig.pounce) * 0.35; this.pet.setLocomotion(this.speed); this.pet.rig.tailBoost = 0.4; }
  act(name: string, max?: number): void { if (!this.moving) this.pet.playOnce(name, max ? { maxSeconds: max } : {}); }
  look(at: Vector3 | null): void { this.pet.rig.lookTarget = at; }
}

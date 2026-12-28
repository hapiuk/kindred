import {
  CanvasTexture,
  SRGBColorSpace,
  AdditiveBlending,
  BoxGeometry,
  CapsuleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PointLight,
  Sprite,
  SpriteMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
  CatmullRomCurve3,
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  TubeGeometry,
  PlaneGeometry,
} from 'three';
import { textures } from './effects';

const std = (c: string | Color, rough = 0.8, extra: Partial<MeshStandardMaterial> = {}): MeshStandardMaterial =>
  new MeshStandardMaterial({ color: c, roughness: rough, metalness: 0, ...extra });

function shade<T extends Mesh>(m: T, cast = true, recv = true): T {
  m.castShadow = cast;
  m.receiveShadow = recv;
  return m;
}

// ---------------------------------------------------------------- bowls
export const BOWL_COLOURS: Record<string, string> = {
  'bowl-blush': '#f4a7b9',
  'bowl-gold': '#e8b65a',
  'bowl-mint': '#a9d8c1',
};

export class FoodBowl {
  readonly group = new Group();
  private food = new Group();
  private morsels: Mesh[] = [];
  private bowlMat = std('#f4a7b9', 0.45);

  constructor() {
    const pts: Vector2[] = [];
    pts.push(new Vector2(0.001, 0));
    pts.push(new Vector2(0.1, 0));
    pts.push(new Vector2(0.14, 0.02));
    pts.push(new Vector2(0.185, 0.08));
    pts.push(new Vector2(0.19, 0.095));
    pts.push(new Vector2(0.172, 0.098));
    pts.push(new Vector2(0.15, 0.06));
    pts.push(new Vector2(0.001, 0.04));
    const bowl = shade(new Mesh(new LatheGeometry(pts, 32), this.bowlMat));
    (bowl.material as MeshStandardMaterial).side = 2;
    this.group.add(bowl);
    // paw print on the side
    const dot = shade(new Mesh(new SphereGeometry(0.022, 10, 8), std('#fff6ec', 0.6)));
    dot.scale.set(1, 1, 0.3);
    dot.position.set(0, 0.05, 0.172);
    dot.rotation.x = -0.3;
    this.group.add(dot);
    this.group.add(this.food);
    this.group.visible = false;
  }

  setColour(id: string): void {
    this.bowlMat.color.set(BOWL_COLOURS[id] ?? '#f4a7b9');
  }

  fill(hue: string): void {
    this.food.clear();
    this.morsels = [];
    const mat = std(hue, 0.55);
    for (let i = 0; i < 9; i++) {
      const m = shade(new Mesh(new CapsuleGeometry(0.02, 0.035, 4, 8), mat), true, false);
      const a = (i / 9) * Math.PI * 2 + Math.random() * 0.5;
      const r = i === 8 ? 0 : 0.07 + Math.random() * 0.05;
      m.position.set(Math.cos(a) * r, 0.055 + (i % 3) * 0.012, Math.sin(a) * r);
      m.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      this.food.add(m);
      this.morsels.push(m);
    }
  }

  /** 1 = full, 0 = empty */
  setAmount(f: number): void {
    const n = this.morsels.length;
    this.morsels.forEach((m, i) => {
      const k = Math.min(1, Math.max(0, f * n - i));
      m.scale.setScalar(Math.max(0.001, k));
      m.visible = k > 0.01;
    });
  }
}

// ---------------------------------------------------------------- laser dot
export class LaserDot {
  readonly group = new Group();
  private core: Mesh;
  private glow: Sprite;
  private halo: Mesh;
  private ring: Mesh;

  constructor() {
    // floor halo: soft additive red pool of light
    this.halo = new Mesh(
      new PlaneGeometry(0.62, 0.62),
      new MeshBasicMaterial({ map: textures.soft(), color: '#ff2a3a', transparent: true, blending: AdditiveBlending, depthWrite: false, opacity: 0.75, toneMapped: false }),
    );
    this.halo.rotation.x = -Math.PI / 2;
    this.halo.position.y = 0.006;
    this.group.add(this.halo);
    // bright core: near-white hot centre inside a red bead
    this.core = new Mesh(new SphereGeometry(0.052, 20, 14), new MeshBasicMaterial({ color: '#ff1f35', toneMapped: false }));
    this.core.position.y = 0.05;
    this.core.scale.y = 0.7;
    this.group.add(this.core);
    const hot = new Mesh(new SphereGeometry(0.025, 12, 10), new MeshBasicMaterial({ color: '#ffe4e4', toneMapped: false }));
    hot.position.y = 0.062;
    this.group.add(hot);
    this.glow = new Sprite(new SpriteMaterial({ map: textures.soft(), color: '#ff3040', transparent: true, blending: AdditiveBlending, depthWrite: false, opacity: 1, toneMapped: false }));
    this.glow.scale.setScalar(0.5);
    this.glow.position.y = 0.07;
    this.group.add(this.glow);
    this.ring = new Mesh(new TorusGeometry(0.1, 0.008, 6, 32), new MeshBasicMaterial({ color: '#ff6a78', transparent: true, opacity: 0.7, toneMapped: false }));
    this.ring.rotation.x = Math.PI / 2;
    this.ring.position.y = 0.008;
    this.group.add(this.ring);
    this.group.visible = false;
  }
  update(t: number): void {
    const s = 1 + Math.sin(t * 10) * 0.12;
    this.glow.scale.setScalar(0.5 * s);
    (this.halo.material as MeshBasicMaterial).opacity = 0.6 + Math.sin(t * 6) * 0.15;
    this.ring.scale.setScalar(1 + ((t * 1.6) % 1) * 1.1);
    (this.ring.material as MeshBasicMaterial).opacity = 0.7 * (1 - ((t * 1.6) % 1));
  }
}

// ---------------------------------------------------------------- decor
export function buildCushion(colour = '#fffaf2', trim = '#f4a7b9'): Group {
  const g = new Group();
  const body = shade(new Mesh(new SphereGeometry(0.3, 28, 18), std(colour, 0.95)));
  body.scale.set(1, 0.38, 1);
  body.position.y = 0.1;
  const ring = shade(new Mesh(new TorusGeometry(0.28, 0.022, 8, 40), std(trim, 0.8)), true, false);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.105;
  g.add(body, ring);
  return g;
}

export function buildPlant(): Group {
  const g = new Group();
  const pot = shade(new Mesh(new CylinderGeometry(0.13, 0.1, 0.17, 20), std('#e5a98d', 0.8)));
  pot.position.y = 0.085;
  // Keep the soil above the closed cylinder cap and below a rolled clay lip.
  const soil = new Mesh(new CylinderGeometry(.12, .12, .012, 32), std('#594033', 1));
  soil.position.y = .173;
  const lip = shade(new Mesh(new TorusGeometry(.124, .014, 8, 32), pot.material));
  lip.rotation.x = Math.PI / 2;
  lip.position.y = .178;
  g.add(pot, soil, lip);
  g.add(buildPlantFoliage());
  return g;
}

/** One smooth-shaded, vertex-coloured mesh holding every leaf plus the short stem. */
function buildPlantFoliage(): Mesh {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const tmp = new Color();
  const SEG = 10; // along the blade
  const ACR = 6; // across the blade (odd+1 so there is a midrib column)
  // golden-angle phyllotaxis, low leaves long and drooping, upper leaves short and upright
  const leaves = [
    // y0, yaw, length, width, elev0 (rad from vertical), droop, colour
    { y: 0.19, yaw: 0.2, len: 0.34, w: 0.085, e: 1.15, d: 0.95, c: '#5a9468' },
    { y: 0.2, yaw: 2.7, len: 0.31, w: 0.08, e: 1.05, d: 0.9, c: '#66a273' },
    { y: 0.21, yaw: 4.9, len: 0.33, w: 0.088, e: 1.1, d: 1.0, c: '#548e63' },
    { y: 0.24, yaw: 1.45, len: 0.32, w: 0.082, e: 0.85, d: 0.85, c: '#6dab7d' },
    { y: 0.26, yaw: 3.85, len: 0.3, w: 0.078, e: 0.8, d: 0.8, c: '#5a9468' },
    { y: 0.28, yaw: 5.7, len: 0.29, w: 0.076, e: 0.7, d: 0.75, c: '#79b387' },
    { y: 0.3, yaw: 0.85, len: 0.27, w: 0.07, e: 0.55, d: 0.7, c: '#66a273' },
    { y: 0.32, yaw: 3.2, len: 0.25, w: 0.068, e: 0.45, d: 0.65, c: '#84bb8e' },
    { y: 0.34, yaw: 5.1, len: 0.22, w: 0.06, e: 0.38, d: 0.6, c: '#6dab7d' },
    // small inner / new leaves, nearly upright
    { y: 0.35, yaw: 2.0, len: 0.15, w: 0.045, e: 0.3, d: 0.45, c: '#94c79c' },
    { y: 0.36, yaw: 4.4, len: 0.12, w: 0.038, e: 0.2, d: 0.35, c: '#a0d0a6' },
  ];
  const stemR = 0.011;
  for (const L of leaves) {
    tmp.set(L.c);
    const base = pos.length / 3;
    const cy = Math.cos(L.yaw), sy = Math.sin(L.yaw);
    // spine in the (radial r, up y) plane
    let r = stemR + 0.004, y = L.y, phi = L.e;
    for (let i = 0; i <= SEG; i++) {
      const t = i / SEG;
      if (i > 0) {
        const ds = L.len / SEG;
        const phiMid = L.e + L.d * Math.pow(t - 0.5 / SEG, 1.6);
        r += Math.sin(phiMid) * ds;
        y += Math.cos(phiMid) * ds;
        phi = L.e + L.d * Math.pow(t, 1.6);
      }
      // petiole (thin) for the first fifth, then a lanceolate blade that tapers to a tip
      const s = Math.min(1, Math.max(0, (t - 0.16) / 0.84));
      const wMax = L.w * 0.5;
      const half = Math.max(0.0045, wMax * 1.55 * Math.pow(Math.sin(Math.PI * Math.pow(s, 0.72)), 0.85) * (s > 0 ? 1 : 0));
      const nr = -Math.cos(phi), ny = Math.sin(phi); // upper-face normal in (r, y)
      for (let j = 0; j <= ACR; j++) {
        const u = (j / ACR) * 2 - 1;
        const fold = 0.32 * half * Math.abs(u) + 0.2 * half * u * u; // sides sag below the midrib
        const rr = r - nr * fold * (s > 0 ? 1 : 0.4);
        const yy = y - ny * fold * (s > 0 ? 1 : 0.4);
        const tt = u * half;
        // world = rotate (rr, tt) by yaw about Y
        pos.push(rr * cy - tt * sy, yy, rr * sy + tt * cy);
        const lift = 0.98 + 0.16 * (1 - Math.abs(u)) + 0.16 * t; // lighter midrib & tip
        col.push(Math.min(1, tmp.r * lift), Math.min(1, tmp.g * lift), Math.min(1, tmp.b * lift));
      }
    }
    for (let i = 0; i < SEG; i++)
      for (let j = 0; j < ACR; j++) {
        const a0 = base + i * (ACR + 1) + j, b0 = a0 + 1, c0 = a0 + ACR + 1, d0 = c0 + 1;
        idx.push(a0, c0, b0, b0, c0, d0);
      }
  }
  // short curved stem, tapered
  const sBase = pos.length / 3;
  const stemPts = [new Vector3(0, 0.17, 0), new Vector3(0.006, 0.25, 0.003), new Vector3(0.003, 0.33, -0.004), new Vector3(0, 0.375, 0)];
  const tube = new TubeGeometry(new CatmullRomCurve3(stemPts), 8, stemR, 6, false);
  const tp = tube.getAttribute('position');
  const ti = tube.getIndex()!;
  tmp.set('#5d7d49');
  for (let i = 0; i < tp.count; i++) {
    const k = Math.min(1, Math.max(0, (tp.getY(i) - 0.17) / 0.2));
    const taper = 1.25 - 0.75 * k; // thicker at the base
    pos.push(tp.getX(i) * taper, tp.getY(i), tp.getZ(i)); // taper radially about the centre line
    col.push(tmp.r, tmp.g, tmp.b);
  }
  for (let i = 0; i < ti.count; i++) idx.push(sBase + ti.getX(i));
  tube.dispose();

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mat = std('#ffffff', 0.62, { vertexColors: true, side: DoubleSide });
  return shade(new Mesh(geo, mat), true, true);
}

export class ChristmasDecor {
  readonly group = new Group();
  private bulbs: { m: MeshStandardMaterial; phase: number; speed: number; base: Color }[] = [];
  private lightGlow: PointLight;

  constructor() {
    // ---- tree
    const tree = new Group();
    const trunk = shade(new Mesh(new CylinderGeometry(0.05, 0.065, 0.2, 10), std('#7a5338', 0.9)));
    trunk.position.y = 0.1;
    tree.add(trunk);
    const greens = ['#2f7a5b', '#37866a', '#2c7152'];
    const tiers = [
      { y: 0.2, r: 0.34, h: 0.4 },
      { y: 0.45, r: 0.27, h: 0.36 },
      { y: 0.68, r: 0.19, h: 0.32 },
    ];
    tiers.forEach((t, i) => {
      const c = shade(new Mesh(new ConeGeometry(t.r, t.h, 22, 1), std(greens[i]!, 0.9)));
      c.position.y = t.y + t.h / 2;
      tree.add(c);
    });
    const star = new Sprite(new SpriteMaterial({ map: textures.star(), transparent: true, depthWrite: false }));
    star.scale.setScalar(0.2);
    star.position.y = 1.04;
    tree.add(star);
    // baubles + lights
    const bauCols = ['#f4a7b9', '#e8b65a', '#fff6ec', '#d6283a'];
    let b = 0;
    tiers.forEach((t) => {
      const n = 7;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + t.y * 3;
        const f = 0.15 + ((i * 37) % 10) / 10 * 0.7; // where along the cone slope
        const r = t.r * (1 - f) * 0.96;
        const y = t.y + f * t.h;
        const col = bauCols[b++ % bauCols.length]!;
        const ball = shade(new Mesh(new SphereGeometry(0.026, 12, 10), std(col, 0.25, { metalness: 0.2 })), false, false);
        ball.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
        tree.add(ball);
      }
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * Math.PI * 2 + 0.4 + t.y * 5;
        const f = 0.08 + ((i * 53) % 10) / 10 * 0.8;
        const r = t.r * (1 - f) * 1.0;
        const y = t.y + f * t.h;
        tree.add(this.bulb(new Vector3(Math.cos(a) * r, y, Math.sin(a) * r), 0.014));
      }
    });
    tree.position.set(0.98, 0, -0.78);
    tree.scale.setScalar(1.12);
    this.group.add(tree);

    // ---- gifts
    const gift = (x: number, z: number, s: number, c: string, r: string, ry: number): void => {
      const g = new Group();
      const box = shade(new Mesh(new BoxGeometry(s, s * 0.8, s), std(c, 0.7)));
      box.position.y = (s * 0.8) / 2;
      const rb1 = shade(new Mesh(new BoxGeometry(s * 1.02, s * 0.82, s * 0.16), std(r, 0.5)), false, false);
      rb1.position.y = (s * 0.8) / 2;
      const rb2 = shade(new Mesh(new BoxGeometry(s * 0.16, s * 0.82, s * 1.02), std(r, 0.5)), false, false);
      rb2.position.y = (s * 0.8) / 2;
      const bow = shade(new Mesh(new TorusGeometry(s * 0.11, s * 0.04, 6, 14), std(r, 0.5)), false, false);
      bow.position.y = s * 0.84;
      bow.rotation.y = 0.4;
      g.add(box, rb1, rb2, bow);
      g.position.set(x, 0, z);
      g.rotation.y = ry;
      this.group.add(g);
    };
    gift(0.62, -0.62, 0.22, '#f4a7b9', '#fff6ec', 0.4);
    gift(0.76, -0.42, 0.16, '#9ad0f5', '#e8b65a', -0.3);
    gift(1.18, -0.38, 0.19, '#e8b65a', '#d6283a', 0.9);

    // ---- fairy-light arch behind the platform
    const arcPts: Vector3[] = [];
    const R = 1.25;
    for (let i = 0; i <= 24; i++) {
      const a = Math.PI * (i / 24);
      arcPts.push(new Vector3(-Math.cos(a) * R, 0.06 + Math.sin(a) * 1.35 - Math.sin(a * 8) * 0.03, -1.0));
    }
    const curve = new CatmullRomCurve3(arcPts);
    const wire = new Mesh(new TubeGeometry(curve, 60, 0.006, 5, false), std('#2a3a33', 0.9));
    this.group.add(wire);
    const nb = 26;
    for (let i = 0; i <= nb; i++) {
      const p = curve.getPoint(i / nb);
      this.group.add(this.bulb(p.add(new Vector3(0, -0.02, 0)), 0.018));
    }

    this.lightGlow = new PointLight('#ffd9a0', 0.0, 3, 2);
    this.lightGlow.position.set(0.7, 0.8, -0.2);
    this.group.add(this.lightGlow);
  }

  private bulb(pos: Vector3, r: number): Mesh {
    const cols = ['#ffd27a', '#ff9db8', '#fff3c9', '#9ad0f5'];
    const base = new Color(cols[this.bulbs.length % cols.length]!);
    const m = new MeshStandardMaterial({ color: '#222', emissive: base, emissiveIntensity: 1.6, roughness: 0.3 });
    const mesh = new Mesh(new SphereGeometry(r, 8, 6), m);
    mesh.position.copy(pos);
    this.bulbs.push({ m, phase: Math.random() * 6, speed: 1.2 + Math.random() * 1.8, base });
    return mesh;
  }

  /** nightFactor 0..1 makes the lights glow stronger */
  update(t: number, nightFactor: number): void {
    for (const b of this.bulbs) {
      const tw = 0.65 + Math.sin(t * b.speed + b.phase) * 0.35;
      b.m.emissiveIntensity = (0.9 + nightFactor * 1.8) * tw;
    }
    this.lightGlow.intensity = 0.25 + nightFactor * 0.9;
  }
}

// ---------------------------------------------------------------- the travel crate a cat arrives in
const CRATE = { w: 0.6, d: 0.8, h: 0.36, lip: 0.2, wall: 0.014 };

/** Printed cardboard: a paw stamp, "this way up" arrows and a line of text. */
function stamp(): CanvasTexture {
  const c = document.createElement('canvas'); c.width = 512; c.height = 160;
  const g = c.getContext('2d')!;
  g.fillStyle = '#7a4a2a'; g.strokeStyle = '#7a4a2a'; g.lineWidth = 9; g.lineCap = g.lineJoin = 'round';
  const pad = (x: number, y: number, rx: number, ry: number, a = 0): void => { g.beginPath(); g.ellipse(x, y, rx, ry, a, 0, Math.PI * 2); g.fill(); };
  pad(256, 72, 27, 21); pad(217, 47, 10, 14, -0.5); pad(242, 27, 10, 15, -0.15); pad(270, 27, 10, 15, 0.15); pad(295, 47, 10, 14, 0.5);
  for (const x of [66, 106, 406, 446]) { g.beginPath(); g.moveTo(x, 96); g.lineTo(x, 32); g.moveTo(x - 15, 50); g.lineTo(x, 30); g.lineTo(x + 15, 50); g.stroke(); }
  g.beginPath(); g.moveTo(44, 114); g.lineTo(128, 114); g.moveTo(384, 114); g.lineTo(468, 114); g.stroke();
  g.font = '800 23px Nunito, "Trebuchet MS", sans-serif'; g.textAlign = 'center'; g.fillText('HANDLE WITH LOVE', 256, 142);
  const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; t.anisotropy = 4;
  return t;
}

/**
 * Wooden travel crate with a cardboard box inside it: air holes, rope handles, a blanket, and a low front edge the cat climbs over.
 * The two lid flaps fold out sideways and the front flap folds down. The floor is y = 0 and the front edge is z = 0.
 */
export class PetCrate {
  readonly group = new Group();
  readonly bow = new Group();
  readonly glow: Sprite;
  readonly light: PointLight;
  private readonly lids: Group[] = [];
  private readonly door = new Group();
  private readonly lip = new Group();
  private readonly ribbon = new Group();

  constructor(ribbon = '#e2607d') {
    const { w, d, h, lip, wall } = CRATE;
    const card = std('#c8935a', 0.92), inner = std('#b98650', 0.95), pine = std('#efd0a0', 0.75), dark = std('#a87a48', 0.8), red = std(ribbon, 0.45), hole = std('#3d2817', 1);
    const box = (x: number, y: number, z: number, m: MeshStandardMaterial): Mesh => shade(new Mesh(new BoxGeometry(x, y, z), m));
    const put = (m: Mesh, x: number, y: number, z: number, to: Group = this.group): Mesh => { m.position.set(x, y, z); to.add(m); return m; };
    // box: floor, back and sides
    put(box(w, 0.02, d, inner), 0, 0.012, -d / 2);
    put(box(w, h, wall, card), 0, h / 2, -d);
    for (const s of [-1, 1]) put(box(wall, h, d, card), s * w / 2, h / 2, -d / 2);
    // low front edge; its height is matched to the cat (fit)
    put(box(w, lip, wall, card), 0, lip / 2, 0, this.lip);
    this.group.add(this.lip);
    // pine frame: corner posts, rails and slats
    for (const x of [-1, 1]) {
      const px = x * (w / 2 + 0.012);
      put(box(0.045, h + 0.02, 0.045, pine), px, (h + 0.02) / 2, -d - 0.004);
      put(box(0.045, h + 0.02, 0.045, pine), px, (h + 0.02) / 2, -0.012);
      for (const y of [0.035, h * 0.52, h - 0.02]) put(box(0.018, 0.05, d - 0.03, y > 0.1 && y < h - 0.1 ? dark : pine), px + x * 0.008, y, -d / 2);
      for (const z of [-0.2, -0.4, -0.6]) { // air holes between the slats
        const o = shade(new Mesh(new CylinderGeometry(0.02, 0.02, 0.004, 18), hole), false); o.rotation.z = Math.PI / 2;
        put(o, x * (w / 2 + wall / 2 + 0.001), h * 0.75, z);
      }
      const rope = shade(new Mesh(new TorusGeometry(0.06, 0.009, 8, 20, Math.PI), std('#d8c39a', 0.95))); // carrying loop
      rope.rotation.y = Math.PI / 2; rope.rotation.z = Math.PI; put(rope, px + x * 0.022, h * 0.6, -d / 2);
    }
    for (const y of [0.035, h - 0.02]) put(box(w + 0.05, 0.05, 0.018, pine), 0, y, -d - 0.018);
    put(box(w + 0.02, 0.05, 0.018, pine), 0, 0.03, 0.014);
    // blanket to sleep on
    const quilt = shade(new Mesh(new SphereGeometry(0.5, 28, 14), std('#f1d9cf', 1)), false); quilt.scale.set(w * 0.94, 0.03, d * 0.94); put(quilt, 0, 0.012, -d / 2);
    // lid flaps, hinged on the side walls
    for (const s of [-1, 1]) {
      const hinge = new Group(); hinge.position.set(s * w / 2, h, 0);
      put(box(w / 2, wall, d, card), -s * w / 4, wall / 2 + (s > 0 ? 0.002 : 0), -d / 2, hinge);
      this.group.add(hinge); this.lids.push(hinge);
    }
    // barred door, hinged on the low edge: pine frame, steel bars, a dark inside behind them and a brass latch
    const tall = h - lip, wide = w - 0.05, steel = std('#c9ccd2', 0.35, { metalness: 0.6 });
    put(box(wide, tall - 0.01, 0.004, hole), 0, tall / 2, -0.004, this.door);
    put(box(wide, tall - 0.004, 0.005, card), 0, tall / 2, -0.009, this.door);
    for (const y of [0.014, tall - 0.014]) put(box(wide, 0.028, 0.02, pine), 0, y, 0.004, this.door);
    for (const x of [-1, 1]) put(box(0.028, tall, 0.02, pine), x * (wide / 2 - 0.014), tall / 2, 0.004, this.door);
    for (let i = 0; i < 11; i++) put(shade(new Mesh(new CylinderGeometry(0.0045, 0.0045, tall - 0.04, 8), steel), false), (i - 5) * 0.044, tall / 2, 0.004, this.door);
    put(box(0.05, 0.03, 0.012, std('#d9a441', 0.35, { metalness: 0.5 })), 0, tall - 0.014, 0.018, this.door);
    this.door.position.set(0, lip, 0.004); this.group.add(this.door);
    const print = new Mesh(new PlaneGeometry(0.4, 0.125), new MeshStandardMaterial({ map: stamp(), transparent: true, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2 }));
    put(print, 0, lip * 0.61, wall / 2 + 0.001, this.lip);
    // ribbon round the middle with a bow on top
    put(box(w + 0.075, 0.006, 0.05, red), 0, h + 0.022, -d / 2, this.ribbon);
    for (const s of [-1, 1]) put(box(0.006, h, 0.05, red), s * (w / 2 + 0.036), h / 2 + 0.02, -d / 2, this.ribbon);
    for (const s of [-1, 1]) {
      const loop = shade(new Mesh(new TorusGeometry(0.06, 0.016, 8, 22), red), false, false); loop.scale.set(1.25, 0.8, 1); loop.rotation.set(-0.5, s * 0.35, s * 0.35); put(loop, s * 0.07, 0.03, 0, this.bow);
      const end = box(0.03, 0.005, 0.12, red); end.rotation.set(0.12, s * 0.6, 0); put(end, s * 0.05, 0.004, 0.07, this.bow);
    }
    put(shade(new Mesh(new SphereGeometry(0.026, 12, 10), red), false, false), 0, 0.03, 0, this.bow);
    this.bow.position.set(0, h + 0.025, -d / 2); this.ribbon.add(this.bow); this.group.add(this.ribbon);
    this.glow = new Sprite(new SpriteMaterial({ map: textures.soft(), color: '#ffe3a0', transparent: true, blending: AdditiveBlending, depthWrite: false, opacity: 0 }));
    this.glow.position.set(0, 0.3, -d / 2); this.group.add(this.glow);
    this.light = new PointLight('#ffd98a', 0, 3, 2); this.light.position.set(0, 0.62, -d / 2); this.group.add(this.light);
  }

  /** Match the front edge to where this cat's paws will land on it (scene units). */
  fit(edge: number): void { this.lip.scale.y = edge / CRATE.lip; this.door.position.y = edge; this.door.scale.y = (CRATE.h - edge) / (CRATE.h - CRATE.lip); }

  /** 0 tied up and shut .. 1 open: the ribbon slips off, the lid folds out, then the front folds down */
  open(k: number): void {
    const part = (a: number, b: number): number => { const t = Math.min(1, Math.max(0, (k - a) / (b - a))); return t * t * (3 - 2 * t); };
    const slip = part(0, 0.3), bounce = Math.sin(Math.min(1, Math.max(0, (k - 0.75) / 0.25)) * Math.PI) * 0.12;
    this.ribbon.visible = slip < 1; this.ribbon.scale.set(1 + slip * 0.25, 1 - slip * 0.9, 1); this.bow.scale.setScalar(1 - slip * 0.6);
    this.lids.forEach((l, i) => { l.rotation.z = (i ? -1 : 1) * (part(0.25 + i * 0.07, 0.8) * 3.7 - bounce); });
    this.door.rotation.x = part(0.5, 0.95) * 3.06 - bounce * 0.4;
    this.glow.scale.setScalar(1.3); (this.glow.material as SpriteMaterial).opacity = 0.55 * Math.sin(part(0.25, 1) * Math.PI);
    this.light.intensity = 0.5 * Math.sin(part(0.2, 1) * Math.PI);
  }
}

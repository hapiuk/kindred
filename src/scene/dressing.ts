import { BufferGeometry, CanvasTexture, Color, Float32BufferAttribute, Mesh, MeshBasicMaterial, MeshStandardMaterial, RepeatWrapping, SRGBColorSpace } from 'three';
import { rnd } from './ground';

/** The joinery and trimmings of the houses: everything on a wall that is not the wall itself. All of one wall's parts are a single mesh. */
export const JOINERY = { trim: '#f7e6cb', shade: '#e3cba6', wood: '#a9714a', dark: '#6b4631', stone: '#b9ae9d', stoneDark: '#a0957f', brass: '#efbc67', door: '#426960', doorDark: '#2c4f48', leaf: '#5f8f54', leafDark: '#4a7647', soil: '#5a3c2c' } as const;

const paint = new MeshStandardMaterial({ vertexColors: true, roughness: .72 });
paint.userData.shared = true;
const glow = new MeshBasicMaterial({ color: '#ffd98a' });
const col = new Color();

/** Collects softly bevelled boxes and little blobs into one coloured mesh. */
export class Joinery {
  private pos: number[] = []; private nrm: number[] = []; private rgb: number[] = [];
  /** `round`: the centre of a ball, whose faces are shaded smoothly. */
  private tri(a: number[], b: number[], c: number[], r: number, g: number, bl: number, round?: number[]): void {
    const ux = b[0]! - a[0]!, uy = b[1]! - a[1]!, uz = b[2]! - a[2]!, vx = c[0]! - a[0]!, vy = c[1]! - a[1]!, vz = c[2]! - a[2]!;
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], l = Math.hypot(...n as [number, number, number]) || 1;
    for (const p of [a, b, c]) { this.pos.push(p[0]!, p[1]!, p[2]!); if (round) { const d = [0, 1, 2].map((k) => (p[k]! - round[k]!) / round[k + 3]! ** 2), m = Math.hypot(...d as [number, number, number]) || 1; this.nrm.push(d[0]! / m, d[1]! / m, d[2]! / m); } else this.nrm.push(n[0]! / l, n[1]! / l, n[2]! / l); this.rgb.push(r, g, bl); }
  }
  /** A box with its edges taken off, so they catch the light. `roll` turns it about z, `pitch` about x (radians, about its own centre). */
  box(color: string, x: number, y: number, z: number, w: number, h: number, d: number, roll = 0, pitch = 0): this {
    col.set(color); const { r, g, b } = col, c = Math.min(.014, w * .22, h * .22, d * .22), H = [w / 2, h / 2, d / 2];
    const cr = Math.cos(roll), sr = Math.sin(roll), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const at = (px: number, py: number, pz: number): number[] => { const y1 = py * cp - pz * sp, z1 = py * sp + pz * cp; return [x + px * cr - y1 * sr, y + px * sr + y1 * cr, z + z1]; };
    // corner (sx,sy,sz) as seen from the face on axis `a`: pulled in along the other two axes
    const v = (s: number[], a: number): number[] => at(...[0, 1, 2].map((k) => s[k]! * (H[k]! - (k === a ? 0 : c))) as [number, number, number]);
    const quad = (p: number[], q: number[], s: number[], t: number[], out: number[]): void => {
      const n = [(q[1]! - p[1]!) * (s[2]! - p[2]!) - (q[2]! - p[2]!) * (s[1]! - p[1]!), (q[2]! - p[2]!) * (s[0]! - p[0]!) - (q[0]! - p[0]!) * (s[2]! - p[2]!), (q[0]! - p[0]!) * (s[1]! - p[1]!) - (q[1]! - p[1]!) * (s[0]! - p[0]!)];
      const o = at(out[0]!, out[1]!, out[2]!), k = n[0]! * (o[0]! - x) + n[1]! * (o[1]! - y) + n[2]! * (o[2]! - z);
      if (k >= 0) { this.tri(p, q, s, r, g, b); this.tri(p, s, t, r, g, b); } else { this.tri(p, s, q, r, g, b); this.tri(p, t, s, r, g, b); }
    };
    for (let a = 0; a < 3; a++) for (const s of [-1, 1]) {
      const [e, f] = [(a + 1) % 3, (a + 2) % 3], k = (m: number, n: number): number[] => { const o = [0, 0, 0]; o[a] = s; o[e] = m; o[f] = n; return o; };
      quad(v(k(-1, -1), a), v(k(1, -1), a), v(k(1, 1), a), v(k(-1, 1), a), k(0, 0));
    }
    for (let a = 0; a < 3; a++) for (const m of [-1, 1]) for (const n of [-1, 1]) { // the twelve bevels, along axis a
      const [e, f] = [(a + 1) % 3, (a + 2) % 3], k = (s: number): number[] => { const o = [0, 0, 0]; o[a] = s; o[e] = m; o[f] = n; return o; };
      quad(v(k(-1), e), v(k(1), e), v(k(1), f), v(k(-1), f), k(0));
    }
    return this;
  }
  /** A faceted ball: foliage, knobs, blossoms. */
  blob(color: string, x: number, y: number, z: number, w: number, h = w, d = w, seg = 6): this {
    col.set(color); const { r, g, b } = col, rows = Math.max(3, seg >> 1), p = (i: number, j: number): number[] => { const v = i / rows * Math.PI, u = j / seg * Math.PI * 2; return [x + Math.sin(v) * Math.cos(u) * w / 2, y + Math.cos(v) * h / 2, z + Math.sin(v) * Math.sin(u) * d / 2]; };
    for (let i = 0; i < rows; i++) for (let j = 0; j < seg; j++) {
      const [a, c, e, f] = [p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1)];
      const o = [x, y, z, w, h, d]; if (i > 0) this.tri(a!, f!, e!, r, g, b, o); if (i < rows - 1) this.tri(a!, e!, c!, r, g, b, o);
    }
    return this;
  }
  mesh(): Mesh | null {
    if (!this.pos.length) return null;
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(this.pos, 3)); geo.setAttribute('normal', new Float32BufferAttribute(this.nrm, 3)); geo.setAttribute('color', new Float32BufferAttribute(this.rgb, 3));
    const m = new Mesh(geo, paint); m.receiveShadow = true; m.userData.ownGeometry = true; return m;
  }
}

/** A panelled door leaf hung on its left edge: local x runs from the hinge to the handle. Both faces are finished. */
export function doorLeaf(w: number, h: number, body: string, inset: string): Mesh {
  const j = new Joinery().box(body, w / 2, h / 2, 0, w, h, .05);
  for (const f of [-1, 1]) {
    for (const [y, t] of [[h * .74, h * .4], [h * .29, h * .34]] as const) for (const x of [.29, .71]) {
      j.box(inset, w * x, y, f * .021, w * .34, t, .012); j.box(body, w * x, y, f * .027, w * .26, t - w * .09, .014);
    }
    j.box(JOINERY.brass, w - .075, h * .47, f * .03, .05, .15, .012); j.blob(JOINERY.brass, w - .075, h * .485, f * .065, .06, .06, .06, 8);
  }
  return j.mesh()!;
}

/** A planted box under a window. `out` is the outdoor side. */
export function flowerBox(j: Joinery, w: number, out: number, seed: number): void {
  const len = w - .3, z = out * .2, bloom = ['#e46a8a', '#f2c14e', '#f3ecd0', '#b57edc'], pick = (k: number): string => bloom[Math.floor(rnd(seed + k, 5) * 4)]!;
  j.box(JOINERY.wood, 0, .83, z, len, .17, .2).box(JOINERY.dark, 0, .755, z, len + .03, .035, .22).box(JOINERY.soil, 0, .905, z, len - .05, .03, .15);
  for (const s of [-1, 1]) j.box(JOINERY.dark, s * (len / 2 - .14), .69, out * .13, .05, .12, .12);
  const n = Math.round(len / .11);
  for (let k = 0; k < n; k++) {
    const x = -len / 2 + (k + .5) * len / n, s = .1 + rnd(seed + k, 1) * .07;
    j.blob(k % 2 ? JOINERY.leaf : JOINERY.leafDark, x, .945 + rnd(seed + k, 2) * .03, z + (rnd(seed + k, 3) - .5) * .08, s * 1.15, s, s * 1.1, 5);
    if (rnd(seed + k, 4) < .75) j.blob(pick(k), x + .02, 1.0 + rnd(seed + k, 6) * .05, z + out * (.03 + rnd(seed + k, 7) * .05), .055, .05, .055, 5);
    if (k % 3 === 1) j.blob(JOINERY.leaf, x, .82, z + out * .115, .085, .14, .05, 5); // trailing over the front
  }
}

/** The little roof, lamp, step and mat at the front door. */
export function porch(j: Joinery, w: number, out: number, roof: string, roofDark: string): Mesh {
  const deep = .62, half = w / 2 + .13, rise = .3, a = Math.atan(rise / half), L = half / Math.cos(a) + .07;
  for (const s of [-1, 1]) {
    j.box(roof, s * half / 2, 2.62 + rise / 2, out * deep / 2, L, .055, deep, -s * a);
    for (let k = 1; k < 4; k++) j.box(roofDark, s * half * (1 - k / 4 + .02), 2.65 + rise * k / 4, out * deep / 2, .035, .035, deep + .012, -s * a);
    j.box(JOINERY.trim, s * half / 2, 2.585 + rise / 2, out * (deep - .015), L, .085, .04, -s * a);
    j.box(JOINERY.trim, s * (half - .09), 2.3, out * .09, .06, .52, .06); // bracket: post, arm, brace
    j.box(JOINERY.trim, s * (half - .09), 2.53, out * .29, .06, .06, .46);
    j.box(JOINERY.trim, s * (half - .09), 2.36, out * .24, .045, .43, .045, 0, out * .82);
  }
  j.box(JOINERY.trim, 0, 2.63, out * (deep - .03), half * 1.3, .05, .035).blob(JOINERY.trim, 0, 2.77, out * (deep - .02), .13, .13, .03, 10);
  j.box(JOINERY.stone, 0, .012, out * .32, w + .16, .05, .46).box(JOINERY.wood, 0, .043, out * .33, .62, .014, .3).box(JOINERY.shade, 0, .049, out * .33, .5, .008, .2);
  // lantern beside the door
  const x = w / 2 + .02; j.box(JOINERY.dark, x, 1.95, out * .1, .07, .2, .03).box(JOINERY.dark, x, 2.02, out * .17, .03, .03, .14).box(JOINERY.dark, x, 1.985, out * .22, .13, .03, .13).box(JOINERY.dark, x, 1.8, out * .22, .11, .02, .11);
  const l = new Joinery().box('#ffffff', x, 1.89, out * .22, .085, .16, .085).mesh()!; l.material = glow; return l;
}

/** Overlapping roof tiles, drawn once in greys and tinted by the roof's colour. One repeat is 1.28 m wide and 1.28 m down the slope. */
export const TILE_SPAN = 1.28;
let tiles: { map: CanvasTexture; bump: CanvasTexture } | null = null;
const roofMats = new Map<string, MeshStandardMaterial>();
export function roofMaterial(color: string): MeshStandardMaterial {
  if (!tiles) {
    const make = (bump: boolean): CanvasTexture => {
      const S = 256, rows = 8, cols = 8, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d')!, rh = S / rows, cw = S / cols;
      g.fillStyle = bump ? '#000' : '#8b8b8b'; g.fillRect(0, 0, S, S);
      for (let r = -1; r <= rows; r++) for (let k = -1; k <= cols; k++) { // drawn from the ridge down: each course lies over the one below, so paint upwards
        const row = rows - 1 - r, y = row * rh, x = (k + (row & 1 ? .5 : 0)) * cw, t = rnd(((row + rows) % rows) * 17 + ((k + cols) % cols) * 5 + 3, 2), n = Math.round(212 + t * 43);
        g.beginPath(); g.moveTo(x + 1, y - 4); g.lineTo(x + 1, y + rh * .72); g.quadraticCurveTo(x + 1, y + rh * 1.12, x + cw / 2, y + rh * 1.12); g.quadraticCurveTo(x + cw - 1, y + rh * 1.12, x + cw - 1, y + rh * .72); g.lineTo(x + cw - 1, y - 4); g.closePath();
        if (bump) { const f = g.createLinearGradient(0, y, 0, y + rh * 1.12); f.addColorStop(0, '#333'); f.addColorStop(1, '#fff'); g.fillStyle = f; g.fill(); }
        else { const f = g.createLinearGradient(0, y, 0, y + rh * 1.12); f.addColorStop(0, `rgb(${n - 62},${n - 60},${n - 54})`); f.addColorStop(.45, `rgb(${n - 12},${n - 12},${n - 10})`); f.addColorStop(1, `rgb(${n},${n},${n})`); g.fillStyle = f; g.fill(); g.strokeStyle = 'rgba(40,30,30,.38)'; g.lineWidth = 1.6; g.stroke(); }
      }
      const t = new CanvasTexture(c); t.wrapS = t.wrapT = RepeatWrapping; t.anisotropy = 4; if (!bump) t.colorSpace = SRGBColorSpace; return t;
    };
    tiles = { map: make(false), bump: make(true) };
  }
  let m = roofMats.get(color);
  if (!m) roofMats.set(color, m = new MeshStandardMaterial({ color, map: tiles.map, bumpMap: tiles.bump, bumpScale: 1.4, roughness: .86 }));
  return m;
}

// ---- pictures: eight small prints on one sheet, drawn here in the house palette
let prints: MeshStandardMaterial | null = null;
function printSheet(): MeshStandardMaterial {
  if (prints) return prints;
  const W = 96, H = 120, c = document.createElement('canvas'); c.width = W * 4; c.height = H * 2; const g = c.getContext('2d')!;
  const cell = (n: number, bg: string, draw: () => void): void => { g.save(); g.translate((n % 4) * W, (n >> 2) * H); g.beginPath(); g.rect(0, 0, W, H); g.clip(); g.fillStyle = bg; g.fillRect(0, 0, W, H); draw(); g.restore(); };
  const el = (f: string, x: number, y: number, rx: number, ry = rx, a = 0): void => { g.fillStyle = f; g.beginPath(); g.ellipse(x, y, rx, ry, a, 0, 7); g.fill(); };
  const line = (s: string, w: number, ...p: number[]): void => { g.strokeStyle = s; g.lineWidth = w; g.lineCap = 'round'; g.beginPath(); g.moveTo(p[0]!, p[1]!); for (let i = 2; i < p.length; i += 4) g.quadraticCurveTo(p[i]!, p[i + 1]!, p[i + 2]!, p[i + 3]!); g.stroke(); };
  cell(0, '#f4ead4', () => { line('#4a7647', 3, 48, 108, 44, 60, 50, 16); for (let k = 0; k < 8; k++) for (const s of [-1, 1]) el(k % 2 ? '#5f8f54' : '#7aa765', 48 + s * (22 - k * 1.8), 94 - k * 10, 15 - k * 1.2, 4.4, s * -.55); }); // fern
  cell(1, '#2f4060', () => { el('#f6e6b4', 52, 44, 21); el('#2f4060', 61, 38, 18); for (const [x, y, r] of [[18, 24, 2], [78, 82, 2.4], [28, 84, 1.8], [80, 20, 1.7], [14, 56, 1.5], [62, 98, 1.8]]) el('#fff3cc', x!, y!, r!); el('#41587f', 20, 124, 44, 24); el('#38507a', 78, 126, 42, 20); }); // moon
  cell(2, '#cfe0d8', () => { for (const [y, f, d] of [[38, '#e08a5b', 1], [66, '#5b87a6', -1], [92, '#e3b34f', 1]] as const) { el(f, 48, y, 24, 9); g.fillStyle = f; g.beginPath(); g.moveTo(48 - d * 20, y); g.lineTo(48 - d * 36, y - 9); g.lineTo(48 - d * 36, y + 9); g.fill(); el('#fff', 48 + d * 14, y - 2, 3); el('#2c2a35', 48 + d * 15, y - 2, 1.5); } }); // fish
  cell(3, '#f3d6b8', () => { el('#ef8f62', 62, 38, 15); g.fillStyle = '#8aa0a8'; g.beginPath(); g.moveTo(-6, 92); g.lineTo(32, 40); g.lineTo(70, 92); g.fill(); g.fillStyle = '#6d8791'; g.beginPath(); g.moveTo(34, 94); g.lineTo(70, 54); g.lineTo(108, 94); g.fill(); g.fillStyle = '#fff5e6'; g.beginPath(); g.moveTo(32, 40); g.lineTo(23, 53); g.lineTo(32, 50); g.lineTo(41, 53); g.fill(); g.fillStyle = '#6f965d'; g.fillRect(0, 90, W, 40); }); // hills
  cell(4, '#f2dcd6', () => { g.fillStyle = '#5b87a6'; g.beginPath(); g.moveTo(34, 74); g.lineTo(62, 74); g.lineTo(57, 108); g.lineTo(39, 108); g.fill(); for (const [x, y, f] of [[30, 42, '#e46a8a'], [48, 26, '#f2c14e'], [66, 40, '#c65c7c']] as const) { line('#5f8f54', 2.6, 48, 76, 48, 58, x, y); for (let k = 0; k < 6; k++) el(f, x + Math.cos(k * 1.05) * 7, y + Math.sin(k * 1.05) * 7, 5.4); el('#fff3cc', x, y, 4); } }); // vase
  cell(5, '#efe4cb', () => { for (const [x, y, s, f] of [[34, 62, 1, '#c4533f'], [64, 78, .72, '#d98a4e']] as const) { g.fillStyle = '#f7efdd'; g.fillRect(x - 6 * s, y, 12 * s, 34 * s); g.fillStyle = f; g.beginPath(); g.ellipse(x, y + 3, 23 * s, 22 * s, 0, Math.PI, 0); g.fill(); for (const [a, b] of [[-11, -7], [2, -13], [11, -5]]) el('#fff5e6', x + a! * s, y + b! * s, 3 * s); } g.fillStyle = '#6f965d'; g.fillRect(0, 98, W, 30); }); // mushrooms
  cell(6, '#bcd8e2', () => { g.fillStyle = '#4f7f9b'; g.fillRect(0, 82, W, 40); g.fillStyle = '#fff7e8'; g.beginPath(); g.moveTo(50, 22); g.lineTo(50, 72); g.lineTo(80, 72); g.fill(); g.fillStyle = '#e8a19a'; g.beginPath(); g.moveTo(46, 32); g.lineTo(46, 72); g.lineTo(22, 72); g.fill(); g.fillStyle = '#8a5636'; g.beginPath(); g.moveTo(16, 77); g.lineTo(84, 77); g.lineTo(72, 92); g.lineTo(28, 92); g.fill(); }); // boat
  cell(7, '#e9efe0', () => { el('#d9716f', 46, 66, 25); for (let k = -3; k < 4; k++) line('#f0a19a', 2.6, 30, 66 + k * 7, 46, 54 + k * 8, 66, 62 + k * 7); line('#d9716f', 2.8, 62, 84, 84, 100, 60, 106, 36, 112, 22, 102); }); // wool
  const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; t.anisotropy = 4;
  return prints = new MeshStandardMaterial({ map: t, roughness: .6 });
}
/** Hangs one framed print (or a pair) on a wall face. `f` is the side of the wall it hangs on. */
export function picture(j: Joinery, seed: number, f: number): Mesh {
  const pos: number[] = [], uv: number[] = [], nrm: number[] = [], pair = rnd(seed, 21) < .4, w = pair ? .3 : .44, h = w * 1.25, y = 1.72, first = Math.floor(rnd(seed, 22) * 8);
  const frame = [JOINERY.wood, JOINERY.dark, JOINERY.trim][Math.floor(rnd(seed, 23) * 3)]!;
  for (const [n, x] of (pair ? [[0, -.22], [1, .22]] : [[0, 0]]) as [number, number][]) {
    j.box(frame, x, y, f * .062, w + .09, h + .09, .035).box('#fffaf0', x, y, f * .078, w + .035, h + .035, .012);
    const k = (first + n * 3) % 8, u0 = (k % 4) / 4 + .004, v0 = 1 - ((k >> 2) + 1) / 2 + .004, z = f * .0865, a = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => ({ p: [x + sx! * f * w * .42, y + sy! * h * .42, z], t: [u0 + (sx! + 1) / 2 * .242, v0 + (sy! + 1) / 2 * .492] }));
    for (const i of [0, 1, 2, 0, 2, 3]) { pos.push(...a[i]!.p); uv.push(...a[i]!.t); nrm.push(0, 0, f); }
  }
  const geo = new BufferGeometry(); geo.setAttribute('position', new Float32BufferAttribute(pos, 3)); geo.setAttribute('normal', new Float32BufferAttribute(nrm, 3)); geo.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  const m = new Mesh(geo, printSheet()); m.receiveShadow = true; m.userData.ownGeometry = true; return m;
}

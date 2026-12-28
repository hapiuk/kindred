import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from 'three';

/**
 * Procedural surface textures for the house and room: floors, wallpaper, wood, fabric, leather, carpet pile.
 * Everything is painted on a small canvas at runtime (zero download size) and each texture is built ONCE and shared
 * by every mesh that uses it. Colour is BAKED into the map and the material colour left white, and `fitMean` nudges
 * each map so its average equals the swatch hex the player picked - the surface keeps the colour of its icon.
 */
type Ctx = CanvasRenderingContext2D;
type RGB = [number, number, number];
/** Deterministic Park-Miller RNG: the same seed always paints the same surface. */
export const lcg = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const rgb = (hex: string): RGB => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };

function canvas(w: number, h: number) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function finish(c: HTMLCanvasElement, repeat: boolean, aniso = 4) {
  const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; t.anisotropy = aniso;
  if (repeat) t.wrapS = t.wrapT = RepeatWrapping; return t;
}
/** Per-pixel brightness noise. */
function speckle(g: Ctx, w: number, h: number, amount: number, rand: () => number) {
  const d = g.getImageData(0, 0, w, h), p = d.data;
  for (let i = 0; i < p.length; i += 4) { const n = (rand() - .5) * amount; p[i] += n; p[i + 1] += n; p[i + 2] += n; }
  g.putImageData(d, 0, 0);
}
/** Scales each channel so the average colour of the whole canvas is exactly `hex`. */
function fitMean(g: Ctx, w: number, h: number, hex: string) {
  const d = g.getImageData(0, 0, w, h), p = d.data, sum = [0, 0, 0], t = rgb(hex);
  for (let i = 0; i < p.length; i += 4) { sum[0] += p[i]; sum[1] += p[i + 1]; sum[2] += p[i + 2]; }
  const n = p.length / 4, k = sum.map((s, i) => t[i] / (s / n));
  for (let i = 0; i < p.length; i += 4) { p[i] *= k[0]; p[i + 1] *= k[1]; p[i + 2] *= k[2]; }
  g.putImageData(d, 0, 0);
}
/** Draws `f` at every torus offset that can touch the canvas, so strokes near an edge wrap and the texture tiles seamlessly. */
function wrapped(S: number, x: number, y: number, m: number, f: (ox: number, oy: number) => void) {
  for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) if (x + ox > -m && x + ox < S + m && y + oy > -m && y + oy < S + m) f(ox, oy);
}
/**
 * Seamless Voronoi cells on an S x S canvas (n x n jittered seeds). `shade` gets the distance gap to the second-nearest
 * seed (cell border proximity, px), the cell's random tone, and the vector from the seed to the pixel.
 */
function voronoi(g: Ctx, S: number, n: number, jitter: number, rand: () => number, shade: (edge: number, tone: number, lx: number, ly: number) => RGB) {
  const jx: number[] = [], jy: number[] = [], tone: number[] = [], cell = S / n;
  for (let i = 0; i < n * n; i++) { jx.push((rand() - .5) * jitter); jy.push((rand() - .5) * jitter); tone.push(rand()); }
  const img = g.createImageData(S, S), p = img.data;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
    let d1 = 1e9, d2 = 1e9, bt = 0, blx = 0, bly = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const gx = cx + dx, gy = cy + dy, id = ((gy % n + n) % n) * n + ((gx % n + n) % n);
      const lx = x - (gx + .5 + jx[id]) * cell, ly = y - (gy + .5 + jy[id]) * cell, d = lx * lx + ly * ly;
      if (d < d1) { d2 = d1; d1 = d; bt = tone[id]; blx = lx; bly = ly; } else if (d < d2) d2 = d;
    }
    const [r, gg, b] = shade(Math.sqrt(d2) - Math.sqrt(d1), bt, blx, bly), o = (y * S + x) * 4;
    p[o] = r; p[o + 1] = gg; p[o + 2] = b; p[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
}

// ---------------------------------------------------------------------------------------------- floors
/** One floor texture spans 3 x 3 tiles and is aligned to the tile grid, so a tiled floor repeats only every 3 tiles. */
export const FLOOR_SPAN = 3;
const FS = 512;
/** Outdoor (yard) tile looks. Grass and Hedge have no texture of their own: they ARE the lawn (grass.ts); Path and Bed are RGBA
 *  overlays laid on the lawn (stones / soil, transparent between), Slate and Clay are opaque paving. */
export type FloorKind = 'Slate' | 'Clay' | 'Path' | 'Bed';
export const FLOOR_HEX: Record<FloorKind, string> = { Slate: '#80969b', Clay: '#cc835e', Path: '#8bac72', Bed: '#6b4f3a' };
const smooth = (t: number) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
function mottle(g: Ctx, rand: () => number, count: number, r0: number, r1: number, colours: string[]) {
  for (let n = 0; n < count; n++) {
    const x = rand() * FS, y = rand() * FS, r = r0 + rand() * (r1 - r0), col = colours[n % colours.length];
    wrapped(FS, x, y, r, (ox, oy) => {
      const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r); gr.addColorStop(0, col); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(x + ox - r, y + oy - r, 2 * r, 2 * r);
    });
  }
}
/** Irregular rounded stone (stepping stone) with a soft shadow, bevel highlight and pebbles. */
function stone(g: Ctx, rand: () => number, cx: number, cy: number, rx: number, ry: number, rot: number) {
  const pts: [number, number][] = [];
  for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2, k = 1 + (rand() - .5) * .22; pts.push([Math.cos(a) * rx * k, Math.sin(a) * ry * k]); }
  const outline = () => {
    g.beginPath();
    pts.forEach(([x, y], i) => { const [nx, ny] = pts[(i + 1) % pts.length], mx = (x + nx) / 2, my = (y + ny) / 2; if (!i) g.moveTo(mx, my); else g.quadraticCurveTo(x, y, mx, my); });
    const [x0, y0] = pts[0], [x1, y1] = pts[1]; g.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2); g.closePath();
  };
  g.save(); g.translate(cx, cy); g.rotate(rot);
  g.save(); g.translate(3, 4); outline(); g.fillStyle = 'rgba(48,74,44,.5)'; g.fill(); g.restore();
  outline(); const gr = g.createLinearGradient(-rx, -ry, rx, ry); gr.addColorStop(0, '#f3e9cc'); gr.addColorStop(.55, '#e6d7b3'); gr.addColorStop(1, '#cdbb92');
  g.fillStyle = gr; g.fill(); g.lineWidth = 2; g.strokeStyle = 'rgba(122,104,64,.55)'; g.stroke();
  g.clip(); // fleck the stone, then darken its lower rim
  for (let i = 0; i < 26; i++) { g.fillStyle = rand() < .5 ? 'rgba(150,130,90,.35)' : 'rgba(255,250,235,.45)'; g.fillRect((rand() - .5) * 2 * rx, (rand() - .5) * 2 * ry, 1 + rand() * 2.5, 1 + rand() * 2); }
  g.restore();
}
/** Paints one tile type. Mean colour is held at the swatch hex (Path keeps its green ground exactly: only the stones are lighter). */
export function floorTexture(kind: FloorKind): CanvasTexture {
  const c = canvas(FS, FS), g = c.getContext('2d')!, rand = lcg({ Slate: 101, Clay: 202, Path: 303, Bed: 505 }[kind]);
  if (kind === 'Slate') {
    // Irregular flagstones laid in mortar: 6x6 jittered cells, per-stone tone, raised top-left bevel, dark joints.
    const base = rgb('#80969b'), mortar: RGB = [92, 106, 110];
    voronoi(g, FS, 6, .78, rand, (e, t, lx, ly) => {
      if (e < 3.6) { const m = .9 + .1 * smooth((e - 1) / 2.6); return [mortar[0] * m, mortar[1] * m, mortar[2] * m]; }
      const bev = smooth((e - 3.6) / 14), lit = (-lx - ly) / (Math.hypot(lx, ly) + 10), tone = .88 + t * .24, k = (.8 + .2 * bev) * (1 + .13 * lit * (1 - bev)) * tone;
      return [base[0] * k * (1 - .03 * t), base[1] * k, base[2] * k * (1 + .03 * t)];
    });
    g.globalAlpha = .5; mottle(g, rand, 26, 30, 80, ['rgba(255,255,255,.07)', 'rgba(20,35,45,.09)']); g.globalAlpha = 1;
    for (let n = 0; n < 70; n++) { g.strokeStyle = 'rgba(40,55,60,.22)'; g.lineWidth = 1; const x = rand() * FS, y = rand() * FS, a = rand() * 6.28; wrapped(FS, x, y, 20, (ox, oy) => { g.beginPath(); g.moveTo(x + ox, y + oy); g.lineTo(x + ox + Math.cos(a) * (6 + rand() * 12), y + oy + Math.sin(a) * (6 + rand() * 12)); g.stroke(); }); }
    speckle(g, FS, FS, 22, rand); fitMean(g, FS, FS, FLOOR_HEX.Slate);
  } else if (kind === 'Clay') {
    // Terracotta pavers in running bond: 6 per row x 16 rows over the 3x3 tiles (about 55 x 22 cm each).
    const rows = 16, rh = FS / rows, bw = FS / 6;
    g.fillStyle = '#99604a'; g.fillRect(0, 0, FS, FS);
    for (let row = 0; row < rows; row++) for (let k = -1; k <= 6; k++) {
      const x = k * bw + (row % 2) * bw / 2 + 1.5, y = row * rh + 1.5, w = bw - 3, h = rh - 3, t = rand();
      g.fillStyle = `hsl(${17 + t * 8},${46 + rand() * 12}%,${50 + t * 13}%)`; g.fillRect(x, y, w, h);
      const gr = g.createLinearGradient(x, y, x + w * .3, y + h); gr.addColorStop(0, 'rgba(255,225,190,.26)'); gr.addColorStop(1, 'rgba(90,35,15,.2)');
      g.fillStyle = gr; g.fillRect(x, y, w, h);
      g.fillStyle = 'rgba(255,230,200,.3)'; g.fillRect(x, y, w, 1.5); g.fillRect(x, y, 1.5, h);
      g.fillStyle = 'rgba(70,25,10,.3)'; g.fillRect(x, y + h - 1.5, w, 1.5); g.fillRect(x + w - 1.5, y, 1.5, h);
      for (let i = 0; i < 6; i++) { g.fillStyle = rand() < .5 ? 'rgba(110,45,25,.35)' : 'rgba(255,215,170,.3)'; g.fillRect(x + 2 + rand() * (w - 6), y + 2 + rand() * (h - 5), 1 + rand() * 2.5, 1 + rand() * 1.5); }
    }
    speckle(g, FS, FS, 20, rand); fitMean(g, FS, FS, FLOOR_HEX.Clay);
  } else if (kind === 'Bed') {
    // A dug flower bed per tile: dark crumbly soil in a soft rounded patch, a trimmed lawn edge left between neighbouring beds' cells
    // (the overlay is transparent there, so the lawn shows). Flowers are 3D instances on top (house.ts).
    const cs = FS / FLOOR_SPAN;
    for (let ci = 0; ci < FLOOR_SPAN; ci++) for (let cj = 0; cj < FLOOR_SPAN; cj++) {
      const x0 = ci * cs, y0 = cj * cs, inset = cs * .07, r = cs * .2;
      g.save(); g.beginPath(); g.roundRect(x0 + inset, y0 + inset, cs - 2 * inset, cs - 2 * inset, r); g.clip();
      g.fillStyle = '#5e4533'; g.fillRect(x0, y0, cs, cs);
      for (let i = 0; i < 260; i++) { // crumbs and clods
        g.fillStyle = rand() < .5 ? 'rgba(40,26,18,.45)' : 'rgba(150,112,80,.35)';
        g.beginPath(); g.ellipse(x0 + rand() * cs, y0 + rand() * cs, 1 + rand() * 3.2, 1 + rand() * 2.2, rand() * 3, 0, 6.283); g.fill();
      }
      const gr = g.createRadialGradient(x0 + cs / 2, y0 + cs / 2, cs * .2, x0 + cs / 2, y0 + cs / 2, cs * .62);
      gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(30,20,10,.35)'); g.fillStyle = gr; g.fillRect(x0, y0, cs, cs); // damp rim
      g.restore();
      g.strokeStyle = 'rgba(70,52,38,.55)'; g.lineWidth = 2.5; g.beginPath(); g.roundRect(x0 + inset, y0 + inset, cs - 2 * inset, cs - 2 * inset, r); g.stroke();
    }
    speckle(g, FS, FS, 10, rand);
  } else {
    // Path: stepping stones laid on the lawn. Transparent between the stones so the lawn (grass.ts) shows through, exactly as
    // untouched lawn does. Each of the 9 tiles in the span gets its own pair, plus a few pebbles.
    const cs = FS / FLOOR_SPAN;
    for (let ci = 0; ci < FLOOR_SPAN; ci++) for (let cj = 0; cj < FLOOR_SPAN; cj++) {
      for (const [fx, fy, rx, ry] of [[.5 + (rand() - .5) * .16 - .05, .27 + (rand() - .5) * .06, .25, .14], [.5 + (rand() - .5) * .16 + .05, .73 + (rand() - .5) * .06, .23, .13]]) {
        stone(g, rand, (ci + fx) * cs, (cj + fy) * cs, rx * cs, ry * cs, (rand() - .5) * .5);
      }
      for (let i = 0; i < 3; i++) stone(g, rand, (ci + .12 + rand() * .76) * cs, (cj + .46 + rand() * .08) * cs, 3 + rand() * 4, 2.5 + rand() * 2.5, rand() * 3);
    }
  }
  return finish(c, true);
}

// -------------------------------------------------------------------------------------------- wallpaper
const WALL_W = 128, WALL_H = 352; // tiled 3 x 3 over a 1.1 x 3 m wall face: the tile is as tall as it is wide in metres x 2.75
export function wallTexture(kind: string, hex: string): CanvasTexture {
  const c = canvas(WALL_W, WALL_H), g = c.getContext('2d')!, rand = lcg(30 + kind.length * 7 + kind.charCodeAt(0));
  g.fillStyle = hex; g.fillRect(0, 0, WALL_W, WALL_H);
  const [br, bg, bb] = rgb(hex), mix = (k: number) => { const f = (v: number) => Math.round(k > 0 ? v + (255 - v) * k : v + v * k); return `rgb(${f(br)},${f(bg)},${f(bb)})`; };
  const lighter = (k: number) => mix(k), darker = (k: number) => mix(-k);
  if (kind === 'cream') { // damask: pinstripes with a diamond motif
    g.fillStyle = darker(.1); for (const x of [0, 64]) { g.fillRect(x, 0, 2, WALL_H); g.fillRect(x + 6, 0, 1, WALL_H); }
    for (const x of [35, 99]) for (let y = 32; y < WALL_H; y += 88) {
      g.fillStyle = darker(.13); g.beginPath(); g.moveTo(x, y - 12); g.lineTo(x + 6, y); g.lineTo(x, y + 12); g.lineTo(x - 6, y); g.fill();
      g.fillStyle = lighter(.35); g.beginPath(); g.moveTo(x, y - 5); g.lineTo(x + 2.5, y); g.lineTo(x, y + 5); g.lineTo(x - 2.5, y); g.fill();
      g.fillStyle = darker(.1); for (const s of [-1, 1]) { g.fillRect(x - 1, y + s * 24 - 1, 3, 3); }
    }
  } else if (kind === 'sage') { // botanical: climbing vine with leaf pairs
    for (const x0 of [32, 96]) {
      g.strokeStyle = darker(.14); g.lineWidth = 1.6; g.beginPath();
      for (let y = 0; y <= WALL_H; y += 4) g.lineTo(x0 + Math.sin(y / WALL_H * Math.PI * 16) * 5, y); g.stroke();
      for (let y = 14; y < WALL_H; y += 44) for (const s of [-1, 1]) {
        const lx = x0 + s * 4 + Math.sin(y / WALL_H * Math.PI * 16) * 5, ly = y + (s > 0 ? 0 : 22);
        g.fillStyle = s > 0 ? lighter(.3) : darker(.16); g.beginPath(); g.ellipse(lx + s * 9, ly - 4, 10, 4.2, s * -.6, 0, Math.PI * 2); g.fill();
        g.strokeStyle = darker(.2); g.lineWidth = .8; g.beginPath(); g.moveTo(lx, ly); g.lineTo(lx + s * 17, ly - 8); g.stroke();
      }
    }
    g.fillStyle = lighter(.1); for (let i = 0; i < 40; i++) g.fillRect(rand() * WALL_W, rand() * WALL_H, 1, 3); // linen flecks
  } else if (kind === 'navy') { // art-deco scallops with a gold dot in each
    for (let row = 0; row * 22 < WALL_H + 22; row++) for (let col = -1; col <= 2; col++) {
      const x = col * 64 + (row % 2) * 32, y = row * 22; g.strokeStyle = lighter(.26); g.lineWidth = 1.3;
      for (const r of [30, 21, 12]) { g.beginPath(); g.arc(x + 32, y, r, 0, Math.PI); g.stroke(); }
    }
    g.fillStyle = '#c9a85d'; for (let row = 0; row < WALL_H / 44; row++) for (const x of [0, 64]) g.fillRect(x + 31, row * 44 + 17, 2.5, 2.5);
  } else if (kind === 'stripe') { // regency stripe: a broad honey band edged by fine cream and cocoa pinstripes, one repeat per 64 px (12 cm)
    for (const x0 of [0, 64]) {
      g.fillStyle = '#e2b877'; g.fillRect(x0 + 8, 0, 26, WALL_H);
      g.fillStyle = darker(.08); g.fillRect(x0 + 8, 0, 2, WALL_H); g.fillRect(x0 + 32, 0, 2, WALL_H);
      g.fillStyle = lighter(.45); g.fillRect(x0 + 13, 0, 1, WALL_H); g.fillRect(x0 + 28, 0, 1, WALL_H);
      g.fillStyle = '#9c6b4b'; g.fillRect(x0 + 46, 0, 1.5, WALL_H); g.fillRect(x0 + 50, 0, 1.5, WALL_H);
    }
    g.fillStyle = lighter(.12); for (let i = 0; i < 60; i++) g.fillRect(rand() * WALL_W, rand() * WALL_H, 1, 2 + rand() * 3); // paper flecks
  } else { // rose: small blossoms in staggered rows
    for (let row = 0, y = 22; y < WALL_H + 20; row++, y += 44) for (const base of [32, 96]) {
      const cx = (base + (row % 2) * 32) % WALL_W;
      for (const px of [cx, cx - WALL_W, cx + WALL_W]) {
        g.fillStyle = darker(.14); g.beginPath(); g.ellipse(px - 11, y + 7, 6, 2.4, .5, 0, 7); g.ellipse(px + 11, y + 7, 6, 2.4, -.5, 0, 7); g.fill();
        for (let p = 0; p < 5; p++) { const a = p / 5 * Math.PI * 2; g.fillStyle = lighter(.4); g.beginPath(); g.arc(px + Math.cos(a) * 6, y + Math.sin(a) * 6, 4.4, 0, 7); g.fill(); g.strokeStyle = darker(.1); g.lineWidth = .7; g.stroke(); }
        g.fillStyle = darker(.25); g.beginPath(); g.arc(px, y, 2.6, 0, 7); g.fill();
      }
    }
  }
  speckle(g, WALL_W, WALL_H, 7, rand);
  const t = finish(c, true); t.repeat.set(3, 3); return t;
}

// ------------------------------------------------------------------------------------------------- wood
type Grain = { streaks: number; contrast: number; pores: number; cathedrals: number; seed: number };
const GRAIN: Record<string, Grain> = {
  oak: { streaks: 260, contrast: .16, pores: 420, cathedrals: 3, seed: 5 },   // pale, open grain: many pores
  walnut: { streaks: 320, contrast: .3, pores: 140, cathedrals: 4, seed: 9 }, // dark with bold figure
  white: { streaks: 120, contrast: .05, pores: 0, cathedrals: 0, seed: 13 },  // painted: ghost grain + brush streaks
};
export function woodTexture(kind: string, hex: string): CanvasTexture {
  const S = 256, o = GRAIN[kind] ?? GRAIN.oak, c = canvas(S, S), g = c.getContext('2d')!, rand = lcg(o.seed);
  g.fillStyle = hex; g.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += 2) { g.fillStyle = `rgba(${rand() < .5 ? '40,20,8' : '255,232,200'},${rand() * o.contrast * .35})`; g.fillRect(0, y, S, 2 + rand() * 3); } // broad tonal bands
  g.lineCap = 'round';
  for (let n = 0; n < o.streaks; n++) { // long grain lines that drift slowly across the board
    const y = rand() * S, x = rand() * S, len = 70 + rand() * 190, dark = rand() < .55;
    g.strokeStyle = dark ? `rgba(45,22,8,${.06 + rand() * o.contrast})` : `rgba(255,228,190,${.05 + rand() * o.contrast * .6})`; g.lineWidth = .6 + rand() * 1.4;
    for (const ox of [-S, 0, S]) { g.beginPath(); g.moveTo(x + ox, y); g.bezierCurveTo(x + ox + len * .3, y + (rand() - .5) * 4, x + ox + len * .65, y + (rand() - .5) * 4, x + ox + len, y + (rand() - .5) * 2); g.stroke(); }
  }
  for (let n = 0; n < o.cathedrals; n++) { // flat-sawn cathedral figure: nested pointed arches
    const x = 30 + rand() * (S - 60), y = 30 + rand() * (S - 60);
    for (let k = 1; k <= 5; k++) { g.strokeStyle = `rgba(60,30,10,${.18 + o.contrast * .5})`; g.lineWidth = 1; g.beginPath(); g.ellipse(x, y, 16 + k * 14, 3 + k * 2.6, 0, 0, Math.PI * 2); g.stroke(); }
  }
  g.fillStyle = 'rgba(40,20,8,.34)'; for (let n = 0; n < o.pores; n++) g.fillRect(rand() * S, rand() * S, 2 + rand() * 5, 1); // open pores (short dark dashes)
  speckle(g, S, S, kind === 'white' ? 6 : 12, rand); fitMean(g, S, S, hex);
  return finish(c, false);
}

// ----------------------------------------------------------------------------------- fabric and leather
/** Plain weave: 4 px threads alternating over/under, with slubs. Baked colour. */
export function weaveTexture(hex: string): CanvasTexture {
  const S = 128, c = canvas(S, S), g = c.getContext('2d')!, rand = lcg(77), base = rgb(hex), d = g.createImageData(S, S), p = d.data;
  const slub = Array.from({ length: S }, () => 1 + (rand() - .5) * .08), slub2 = Array.from({ length: S }, () => 1 + (rand() - .5) * .08);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const horizontal = ((x >> 2) + (y >> 2)) % 2 === 0, a = horizontal ? (y & 3) : (x & 3), round = Math.sin((a + .5) / 4 * Math.PI), k = (.8 + .26 * round) * (horizontal ? slub[y] : slub2[x]) * (1 + (rand() - .5) * .05), o = (y * S + x) * 4;
    p[o] = base[0] * k; p[o + 1] = base[1] * k; p[o + 2] = base[2] * k; p[o + 3] = 255;
  }
  g.putImageData(d, 0, 0); fitMean(g, S, S, hex);
  const t = finish(c, true); t.repeat.set(4, 2); return t;
}
/** Pebbled grain, greyscale: used as the colour map (tinted by the leather hex) AND the bump map of leather upholstery. */
export function leatherGrey(): CanvasTexture {
  const S = 128, c = canvas(S, S), g = c.getContext('2d')!, rand = lcg(31);
  voronoi(g, S, 12, .9, rand, (e, t, lx, ly) => {
    const bump = smooth(e / 3.2), lit = (-lx - ly) / (Math.hypot(lx, ly) + 3), v = 255 * (.8 + .2 * bump) * (.9 + .1 * t) * (1 + .05 * lit * (1 - bump));
    return [v, v, v];
  });
  g.strokeStyle = 'rgba(0,0,0,.18)'; g.lineWidth = .8; // a few fine creases
  for (let n = 0; n < 14; n++) { const x = rand() * S, y = rand() * S; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rand() - .5) * 40, y + (rand() - .5) * 40); g.stroke(); }
  fitMean(g, S, S, '#e3e3e3');
  const t = finish(c, true); t.repeat.set(14, 14); return t;
}

// ------------------------------------------------------------------------------------------------ pile
/** Tufted carpet pile over an already-painted rug: 2 x 2 loop blocks with a lit/shaded edge and the odd bright fibre. */
export function pile(g: Ctx, w: number, h: number) {
  const d = g.getImageData(0, 0, w, h), p = d.data, rand = lcg(53), bw = Math.ceil(w / 2), blocks = new Float32Array(bw * Math.ceil(h / 2));
  for (let i = 0; i < blocks.length; i++) blocks[i] = 1 + (rand() - .5) * .22;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4, k = blocks[(y >> 1) * bw + (x >> 1)] * ((x & 1) === 0 && (y & 1) === 0 ? 1.07 : (x & 1) && (y & 1) ? .93 : 1) * (1 + (rand() - .5) * .06);
    p[o] *= k; p[o + 1] *= k; p[o + 2] *= k;
  }
  g.putImageData(d, 0, 0);
  for (let n = 0; n < w * h / 60; n++) { g.fillStyle = rand() < .5 ? 'rgba(255,240,215,.22)' : 'rgba(30,10,10,.2)'; g.fillRect(rand() * w, rand() * h, 1 + rand() * 2, 1); }
}

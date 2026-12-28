// Gives a cat real eyes: a curved wet eye in its own painted colour, a pupil that moves and opens from slit to round, and fur-coloured
// upper and lower lids that shut. Everything is measured from the cat's painted face, sits on the head bone, and moves by morph targets,
// so any program that can play a glTF can close them. The painted eye stays underneath and is always covered.
import sharp from 'sharp';
import { readSkeleton, mapBones } from '../cat/skeleton.mjs';
import { readMesh, faceView, guessFace } from '../cat/measure.mjs';

/** half → closed is one lid movement in two steps, so the lid follows the curve of the eye. Left and right are the cat's own. */
export const EYE_MORPHS = ['halfL', 'closedL', 'halfR', 'closedR', 'lookX', 'lookY', 'dilate'];
/** morph weights for lids shut by c (0 open, 1 shut) */
export const lidWeights = (c) => (c < 0.5 ? [2 * c, 0] : [2 - 2 * c, 2 * c - 1]);
const VIEW = 900, CELL = 256, mix = (a, b, t) => a + (b - a) * t, clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** The painted eye around a point: its outline, tilt, iris colour and pupil centre, in picture pixels. */
function painted(view, at) {
  const { rgb, size } = view, f = size / 384, [cx, cy] = view.toPx(at[0], at[1]).map(Math.round);
  const px = (x, y) => { const o = (clamp(Math.round(y), 0, size - 1) * size + clamp(Math.round(x), 0, size - 1)) * 3; return [rgb[o], rgb[o + 1], rgb[o + 2]]; };
  const med = (l) => [0, 1, 2].map((i) => l.map((c) => c[i]).sort((a, b) => a - b)[l.length >> 1]), dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  // the ring that is most even in colour is the iris
  let iris = null, even = Infinity;
  for (let r = 9; r <= 19; r += 2) { const ring = Array.from({ length: 24 }, (_, k) => px(cx + Math.cos(k * Math.PI / 12) * r * f, cy + Math.sin(k * Math.PI / 12) * r * f)), m = med(ring), d = ring.map((c) => dist(c, m)).sort((a, b) => a - b)[14], lum = m[0] + m[1] + m[2]; if (lum > 90 && d - lum * 0.03 < even) { even = d - lum * 0.03; iris = m; } }
  const reach = Math.round(32 * f), seen = new Set(), pts = [], open = [];
  if (iris) for (let k = 0; k < 24; k++) for (let r = 9; r <= 19; r += 2) { const x = Math.round(cx + Math.cos(k * Math.PI / 12) * r * f), y = Math.round(cy + Math.sin(k * Math.PI / 12) * r * f); if (dist(px(x, y), iris) < 45) open.push([x, y]); }
  while (open.length) { const [x, y] = open.pop(), key = y * size + x; if (seen.has(key) || Math.hypot(x - cx, y - cy) > reach || dist(px(x, y), iris) > 75) continue; seen.add(key); pts.push([x, y]); open.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]); }
  // furthest iris pixel in every direction; a circle if the paint gave nothing usable
  const N = 72, ok = pts.length > 60 * f * f; let mx = cx, my = cy;
  if (ok) { mx = (Math.min(...pts.map((p) => p[0])) + Math.max(...pts.map((p) => p[0]))) / 2; my = (Math.min(...pts.map((p) => p[1])) + Math.max(...pts.map((p) => p[1]))) / 2; }
  let rad = new Array(N).fill(ok ? 0 : 17 * f);
  if (ok) { // the hull, because a painted pupil or glint can touch the lid and bite a piece out of the colour
    const P = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]), half = (l) => { const h = []; for (const p of l) { while (h.length > 1 && (h.at(-1)[0] - h.at(-2)[0]) * (p[1] - h.at(-2)[1]) - (h.at(-1)[1] - h.at(-2)[1]) * (p[0] - h.at(-2)[0]) <= 0) h.pop(); h.push(p); } h.pop(); return h; };
    const hull = [...half(P), ...half(P.reverse())];
    rad = rad.map((_, k) => { const a = k / N * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a); let best = 0; hull.forEach((p, i) => { const q = hull[(i + 1) % hull.length], x1 = p[0] - mx, y1 = p[1] - my, ex = q[0] - p[0], ey = q[1] - p[1], den = c * ey - s * ex; if (Math.abs(den) < 1e-9) return; const t = (x1 * ey - y1 * ex) / den, u = (x1 * s - y1 * c) / den; if (t > 0 && u >= -1e-6 && u <= 1 + 1e-6) best = Math.max(best, t); }); return best; });
  }
  for (let pass = 0; pass < 3; pass++) rad = rad.map((r, k) => { const l = [-2, -1, 0, 1, 2].map((d) => rad[(k + d + N) % N]).sort((a, b) => a - b); return (l[1] + l[2] + l[3]) / 3; });
  // direction in which the opening is longest
  let tilt = 0, long = 0; for (let k = 0; k < N; k++) { const a = k / N * 2 * Math.PI, w = rad[k] + rad[(k + N / 2) % N]; if (Math.abs(Math.cos(a)) > 0.75 && Math.cos(a) > 0 && w > long) { long = w; tilt = a > Math.PI ? a - 2 * Math.PI : a; } }
  const dark = []; for (let y = -reach; y <= reach; y++) for (let x = -reach; x <= reach; x++) { const k = Math.round(Math.atan2(y, x) / (2 * Math.PI) * N + N) % N; if (Math.hypot(x, y) < rad[k] * 0.72) { const c = px(mx + x, my + y); if (c[0] + c[1] + c[2] < (iris ? (iris[0] + iris[1] + iris[2]) * 0.4 : 150)) dark.push([x, y]); } }
  const pupil = dark.length > 20 ? [0, 1].map((i) => dark.reduce((t, d) => t + d[i], 0) / dark.length) : [0, 0];
  return { mx, my, rad, tilt, iris: iris ?? [170, 170, 90], pupil, px, dist, ok };
}

/** Least-squares z = a + bx + cy + dxx + exy + fyy */
function quadric(pts) {
  const n = 6, A = Array.from({ length: n }, () => new Array(n + 1).fill(0));
  for (const [x, y, z] of pts) { const r = [1, x, y, x * x, x * y, y * y]; for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) A[i][j] += r[i] * r[j]; A[i][n] += r[i] * z; } }
  for (let i = 0; i < n; i++) { let k = i; for (let j = i; j < n; j++) if (Math.abs(A[j][i]) > Math.abs(A[k][i])) k = j; [A[i], A[k]] = [A[k], A[i]]; for (let j = 0; j < n; j++) if (j !== i) { const q = A[j][i] / (A[i][i] || 1e-12); for (let l = i; l <= n; l++) A[j][l] -= q * A[i][l]; } }
  const c = A.map((r, i) => r[n] / (r[i] || 1e-12)); return (x, y) => c[0] + c[1] * x + c[2] * y + c[3] * x * x + c[4] * x * y + c[5] * y * y;
}

export function removeEyes(doc) {
  for (const n of doc.getRoot().listNodes()) if (n.getName() === 'Eyes') { const m = n.getMesh(); n.dispose(); if (m) { for (const p of m.listPrimitives()) { p.getMaterial()?.getBaseColorTexture()?.dispose(); p.getMaterial()?.dispose(); p.dispose(); } m.dispose(); } }
}

/** `marks` = { eyeL, eyeR } points someone placed by hand; otherwise the eyes are found from the paint. */
export async function addEyes(doc, marks = {}) {
  removeEyes(doc);
  const root = doc.getRoot(), sk = readSkeleton(doc), map = mapBones(sk), mesh = readMesh(doc), buffer = root.listBuffers()[0];
  const view = await faceView(mesh, map, VIEW), found = marks.eyeL && marks.eyeR ? marks : guessFace(await faceView(mesh, map));
  if (!found.eyeL || !found.eyeR) throw new Error('No eyes found on this face: mark them on the review page first.');
  const unit = view.toWorld(1, 0)[0] - view.toWorld(0, 0)[0], atlas = Buffer.alloc(CELL * 4 * CELL * 2 * 3), report = {};
  const wet = [], lid = []; // two sets of triangles: glossy eye, matte lids
  const put = (list, p, n, uv, morph = {}) => { list.verts.push({ p, n, uv, morph }); return list.verts.length - 1; };
  Object.assign(wet, { verts: [], tris: [] }); Object.assign(lid, { verts: [], tris: [] });
  const paint = (cx, cy, fn) => { for (let y = 0; y < CELL; y++) for (let x = 0; x < CELL; x++) { const c = fn((x + 0.5) / CELL, (y + 0.5) / CELL), o = ((cy * CELL + y) * CELL * 4 + cx * CELL + x) * 3; for (let i = 0; i < 3; i++) atlas[o + i] = clamp(Math.round(c[i]), 0, 255); } };
  const uvIn = (cx, cy, u, v) => [(cx + mix(0.02, 0.98, u)) / 4, (cy + mix(0.02, 0.98, v)) / 2];
  paint(2, 0, () => [5, 5, 6]); paint(3, 0, () => [250, 250, 246]);

  [['L', found.eyeL], ['R', found.eyeR]].forEach(([side, at], e) => {
    const E = painted(view, at), N = E.rad.length, [cx, cy] = view.toWorld(E.mx, E.my), cosT = Math.cos(-E.tilt), sinT = Math.sin(-E.tilt); // picture y runs down
    const edge = (a) => { const k = ((-a / (2 * Math.PI)) * N % N + N) % N, i = Math.floor(k); return mix(E.rad[i], E.rad[(i + 1) % N], k - i) * unit; }; // a = angle in the world, anticlockwise
    const toWorld = (s, t) => [cx + s * cosT - t * sinT, cy + s * sinT + t * cosT];
    const A = (edge(-E.tilt) + edge(-E.tilt + Math.PI)) / 2, B = (edge(-E.tilt + Math.PI / 2) + edge(-E.tilt - Math.PI / 2)) / 2;
    const real = (x, y) => { const [px, py] = view.toPx(x, y), i = clamp(Math.floor(px), 0, VIEW - 2), j = clamp(Math.floor(py), 0, VIEW - 2), d = (a, b) => view.depth[b * VIEW + a]; return mix(mix(d(i, j), d(i + 1, j), px - i), mix(d(i, j + 1), d(i + 1, j + 1), px - i), py - j); };
    // a smooth surface over the painted eye, meeting the face at the rim and standing just clear of it everywhere
    const near = []; for (let a = 0; a < 40; a++) for (let r = 0; r <= 1.1; r += 0.1) { const w = a / 40 * 2 * Math.PI, d = edge(w) * r, z = real(cx + Math.cos(w) * d, cy + Math.sin(w) * d); if (isFinite(z)) near.push([Math.cos(w) * d, Math.sin(w) * d, z, r]); }
    const q = quadric(near), lift = Math.max(...near.filter((p) => p[3] < 0.95).map((p) => p[2] - q(p[0], p[1]))), eps = 0.03 * B;
    const surface = (x, y) => { const dx = x - cx, dy = y - cy, r = Math.hypot(dx, dy) / edge(Math.atan2(dy, dx)), dome = q(dx, dy) + Math.max(0, lift), z = real(x, y); return mix(dome + 0.16 * B * Math.max(0, 1 - r * r), isFinite(z) ? z : dome, smooth(0.72, 1.06, r)) + eps; };
    const normal = (x, y) => { const h = 0.12 * B, gx = (surface(x + h, y) - surface(x - h, y)) / (2 * h), gy = (surface(x, y + h) - surface(x, y - h)) / (2 * h), n = [-gx + 0.45 * (x - cx) / A, -gy + 0.45 * (y - cy) / B, 1], l = Math.hypot(...n); return n.map((v) => v / l); };

    // iris: the painted colour, with the painted pupil and glint filled in and a darker rim
    const OUT = 1.03, irisUV = (x, y) => [((x - cx) / (A * 1.25) + 1) / 2, (1 - (y - cy) / (A * 1.25)) / 2];
    paint(e, 0, (u, v) => {
      const dx = (u * 2 - 1) * A * 1.25, dy = (1 - v * 2) * A * 1.25, w = Math.atan2(dy, dx), r = Math.hypot(dx, dy) / edge(w), c = E.px(E.mx + dx / unit, E.my - dy / unit);
      const keep = 0.45 * (1 - smooth(25, 70, E.dist(c, E.iris))), fibre = 1 + smooth(0.1, 0.5, r) * (0.025 * Math.sin(w * 29 + 2 * Math.sin(w * 7)) + 0.02 * Math.sin(w * 61 + 3 * Math.sin(w * 11)) + 0.03 * Math.sin(w * 5 + 1)), shade = mix(1.06, 0.9, smooth(0.25, 0.85, r)) * mix(1, 0.28, smooth(0.86, 1.02, r)) * mix(0.88, 1, smooth(-1, 0.4, -dy / B));
      return E.iris.map((q0, i) => mix(q0, c[i], keep) * fibre * shade);
    });
    const RINGS = 10, SEG = 40, first = wet.verts.length;
    for (let r = 0; r <= RINGS; r++) for (let k = 0; k < SEG; k++) { const w = k / SEG * 2 * Math.PI, d = edge(w) * OUT * r / RINGS, x = cx + Math.cos(w) * d, y = cy + Math.sin(w) * d; put(wet, [x, y, surface(x, y)], normal(x, y), uvIn(e, 0, ...irisUV(x, y))); }
    const ring = (list, base, rows, seg) => { for (let r = 0; r < rows; r++) for (let k = 0; k < seg; k++) { const a = base + r * seg + k, b = base + r * seg + (k + 1) % seg; list.tris.push(a, a + seg, b + seg, a, b + seg, b); } };
    ring(wet, first, RINGS, SEG);

    // pupil: an upright slit that opens to a round, and slides with the gaze
    const [ux, uy] = [cx + E.pupil[0] * unit * 0.8, cy - E.pupil[1] * unit * 0.8], up = 0.055 * B, round = 0.8 * Math.min(A, B), PR = 5, PS = 32, base = wet.verts.length;
    const on = (x, y) => [x, y, surface(x, y) + up];
    for (let r = 0; r <= PR; r++) for (let k = 0; k < PS; k++) {
      const w = k / PS * 2 * Math.PI, c = Math.cos(w), s = Math.sin(w), t = r / PR, at0 = [ux + 0.13 * A * c * Math.abs(c) ** 0.3 * t, uy + 0.76 * B * s * t], p = on(...at0), to = (x, y) => on(x, y).map((v, i) => v - p[i]);
      put(wet, p, normal(...at0), uvIn(2, 0, 0.5, 0.5), { lookX: to(at0[0] + 0.32 * A, at0[1]), lookY: to(at0[0], at0[1] + 0.2 * B), dilate: to(ux + round * c * t, uy + round * s * t) });
    }
    ring(wet, base, PR, PS);
    // the light caught on the wet front of the eye stays put while the pupil moves behind it
    const gx = cx + 0.24 * A, gy = cy + 0.4 * B, g0 = wet.verts.length;
    for (let r = 0; r <= 1; r++) for (let k = 0; k < 14; k++) { const w = k / 14 * 2 * Math.PI, x = gx + Math.cos(w) * 0.11 * B * r, y = gy + Math.sin(w) * 0.13 * B * r; put(wet, [x, y, surface(x, y) + 1.4 * up], normal(x, y), uvIn(3, 0, 0.5, 0.5)); }
    ring(wet, g0, 1, 14);

    // lids: the upper one does most of the work, as on a real cat
    const rim = (s, top) => { let lo = 0, hi = 2 * B; for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2, x = s * cosT - (top ? m : -m) * sinT, y = s * sinT + (top ? m : -m) * cosT; if (Math.hypot(x, y) < edge(Math.atan2(y, x)) * 1.14) lo = m; else hi = m; } return top ? lo : -lo; };
    const wide = [1.14 * 0.995 * edge(-E.tilt + Math.PI), 1.14 * 0.995 * edge(-E.tilt)], NU = 22, NV = 8;
    for (const top of [true, false]) {
      const cell = e * 2 + (top ? 0 : 1), start = lid.verts.length, sideways = (u) => Math.sin(u * Math.PI / 2) * wide[u < 0 ? 0 : 1];
      const place = (u, v, shut) => { const s = sideways(u), T = rim(s, true), Bm = rim(s, false), meet = mix(T, Bm, 0.72), from = top ? T : Bm, over = (top ? -0.05 : 0.02) * B * (1 - u * u), t = mix(from, meet + over, shut * v), [x, y] = toWorld(s, t); return [x, y, surface(x, y) + (top ? 2.4 : 2) * up + 0.05 * B * Math.sin(Math.PI * Math.min(1, v * shut * 1.2))]; };
      paint(cell, 1, (cu, cv) => { // fur mirrored across the rim, from just outside the painted eyeliner
        const u = cu * 2 - 1, s = sideways(u), T = rim(s, top), P = place(u, cv, 1), t = -(P[0] - cx) * sinT + (P[1] - cy) * cosT, away = Math.abs(t - T), [x, y] = toWorld(s * 1.04, T + (top ? 1 : -1) * (0.75 * B + away * 0.6)), [px, py] = view.toPx(x, y), sum = [0, 0, 0];
        for (const [i, j] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) E.px(px + i, py + j).forEach((c, k) => { sum[k] += c / 5; });
        const line = smooth(0.8, 0.93, cv); const lum = (sum[0] + sum[1] + sum[2]) / 3, bulge = Math.sin(Math.PI * clamp((cv - 0.15) / 0.75, 0, 1)) * (1 - 0.6 * u * u) * (1 - smooth(60, 140, lum)); // the round of the eye catches the light through dark fur
        return sum.map((c, k) => mix(c * mix(0.9, 1, smooth(0, 0.5, cv)) + bulge * [30, 27, 25][k], [12, 8, 8][k], line));
      });
      for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) { const u = i / NU * 2 - 1, v = j / NV, p = place(u, v, 0), d = (c) => place(u, v, c).map((x, k) => x - p[k]), c = place(u, v, 1); put(lid, p, normal(c[0], c[1]), uvIn(cell, 1, i / NU, v), { [`half${side}`]: d(0.5), [`closed${side}`]: d(1) }); }
      for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { const a = start + j * (NU + 1) + i, b = a + 1, c = a + NU + 1, d = c + 1; if (top) lid.tris.push(a, c, b, b, c, d); else lid.tris.push(a, b, c, b, d, c); }
    }
    report[side] = { found: E.ok, width: +(2 * A).toFixed(4), height: +(2 * B).toFixed(4), tilt: Math.round(-E.tilt * 180 / Math.PI), iris: E.iris };
  });

  const png = await sharp(atlas, { raw: { width: CELL * 4, height: CELL * 2, channels: 3 } }).png().toBuffer(), tex = doc.createTexture('Eyes').setImage(png).setMimeType('image/png');
  const body = root.listNodes().find((n) => n.getMesh() && n.getSkin()), skin = body.getSkin(), head = skin.listJoints().indexOf(map.head), out = doc.createMesh('Eyes').setExtras({ targetNames: EYE_MORPHS }).setWeights(EYE_MORPHS.map((m) => (m === 'dilate' ? 0.45 : 0)));
  const acc = (name, type, array) => doc.createAccessor(name).setType(type).setArray(array).setBuffer(buffer);
  for (const [name, set, rough] of [['EyeWet', wet, 0.16], ['EyeLids', lid, 0.85]]) {
    const n = set.verts.length, prim = doc.createPrimitive().setIndices(acc(`${name}-i`, 'SCALAR', Uint16Array.from(set.tris)))
      .setAttribute('POSITION', acc(`${name}-p`, 'VEC3', Float32Array.from(set.verts.flatMap((v) => v.p)))).setAttribute('NORMAL', acc(`${name}-n`, 'VEC3', Float32Array.from(set.verts.flatMap((v) => v.n)))).setAttribute('TEXCOORD_0', acc(`${name}-uv`, 'VEC2', Float32Array.from(set.verts.flatMap((v) => v.uv))))
      .setAttribute('JOINTS_0', acc(`${name}-j`, 'VEC4', Uint16Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : head)))).setAttribute('WEIGHTS_0', acc(`${name}-w`, 'VEC4', Float32Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : 1))))
      .setMaterial(doc.createMaterial(name).setBaseColorTexture(tex).setRoughnessFactor(rough).setMetallicFactor(0).setDoubleSided(name === 'EyeLids'));
    for (const m of EYE_MORPHS) prim.addTarget(doc.createPrimitiveTarget(m).setAttribute('POSITION', acc(`${name}-${m}`, 'VEC3', Float32Array.from(set.verts.flatMap((v) => v.morph[m] ?? [0, 0, 0])))));
    out.addPrimitive(prim);
  }
  // after the body in the node list, so everything that reads "the cat's mesh" still gets the cat
  const node = doc.createNode('Eyes').setMesh(out).setSkin(skin); let parent = null;
  for (const n of root.listNodes()) if (n.listChildren().includes(body)) parent = n;
  (parent ?? root.listScenes()[0]).addChild(node);
  return report;
}

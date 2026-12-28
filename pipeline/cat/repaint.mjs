// After modelled whiskers are cut off, scraps of their paint are left where the roots were. This compares every patched spot with
// the median colour of the real fur around it and repaints only what clearly does not belong. Markings survive: a median keeps edges.
import sharp from 'sharp';
import { readMesh } from './measure.mjs';

const RADIUS = 0.0115, LIMIT = 26; // model units of fur to compare with; how far (0..255) a spot may differ from it
const lum = (r, g, b) => 0.3 * r + 0.59 * g + 0.11 * b;

/** verts: every vertex on a cut stem or its patch. caps: corners of the replacement triangles. first: vertices from here on were added by cleanFace. */
export async function repaintRoots(doc, prim, { verts, caps, first }) {
  const mat = prim.getMaterial(), base = mat.getBaseColorTexture(), normal = mat.getNormalTexture(), mesh = readMesh(doc), { pos, uv } = mesh;
  const raw = async (t) => { const { data, info } = await sharp(t.getImage()).raw().toBuffer({ resolveWithObject: true }); return { data, w: info.width, h: info.height, c: info.channels }; };
  const tex = await raw(base), nrm = normal && await raw(normal), { w: W, h: H, c: C } = tex;
  const wrap = (v, n) => ((Math.floor(v) % n) + n) % n;
  const texel = (u, v) => wrap(v * H, H) * W + wrap(u * W, W);
  const P = (i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
  const near = [...verts].map(P);
  const close = (p, r) => near.some((q) => (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2 < r * r);
  const tris = [];
  for (let t = 0; t < mesh.index.length; t += 3) {
    const v = [mesh.index[t], mesh.index[t + 1], mesh.index[t + 2]];
    if (!v.some((i) => close(P(i), RADIUS * 3))) continue;
    const made = v.some((i) => i >= first) || v.every((i) => caps.has(i));
    tris.push({ t, v, made, patch: made || v.some((i) => verts.has(i)) });
  }
  const mixAt = (v, a, b, c) => [0, 1, 2].map((k) => a * pos[v[0] * 3 + k] + b * pos[v[1] * 3 + k] + c * pos[v[2] * 3 + k]);
  const uvAt = (v, a, b, c) => [0, 1].map((k) => a * uv[v[0] * 2 + k] + b * uv[v[1] * 2 + k] + c * uv[v[2] * 2 + k]);
  const spread = (v, n, f) => { for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) f((i + 1 / 3) / (n + 1), (j + 1 / 3) / (n + 1), 1 - (i + j + 2 / 3) / (n + 1)); };
  const size = (v) => { const [a, b, c] = v.map(P); return Math.max(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), Math.hypot(a[0] - c[0], a[1] - c[1], a[2] - c[2]), Math.hypot(b[0] - c[0], b[1] - c[1], b[2] - c[2])); };

  // colour samples, evenly spread over the surface; the patches count too, or a marking that sits on one would vanish
  const cell = (p) => p.map((x) => Math.floor(x / RADIUS)), grid = new Map();
  for (const { v } of tris) spread(v, Math.min(60, Math.ceil(size(v) / 0.0022)), (a, b, c) => {
    const p = mixAt(v, a, b, c), q = uvAt(v, a, b, c), i = texel(...q) * C, k = cell(p).join();
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push({ p, q, rgb: [tex.data[i], tex.data[i + 1], tex.data[i + 2]], l: lum(tex.data[i], tex.data[i + 1], tex.data[i + 2]) });
  });
  const around = (p) => { const [x, y, z] = cell(p), out = []; for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) for (const s of grid.get([x + i, y + j, z + k].join()) ?? []) if ((s.p[0] - p[0]) ** 2 + (s.p[1] - p[1]) ** 2 + (s.p[2] - p[2]) ** 2 < RADIUS * RADIUS) out.push(s); return out; };
  const memo = new Map();
  const fur = (p) => { const k = p.map((x) => Math.round(x / 0.002)).join(); if (!memo.has(k)) { const s = around(p).sort((a, b) => a.l - b.l); memo.set(k, s.length > 20 ? s[s.length >> 1] : null); } return memo.get(k); };

  // paint shared with a part of the cat that is not a patch must not change
  const keep = new Set(), todo = new Map();
  const cover = (v, f) => {
    const q = v.map((i) => [uv[i * 2] * W, uv[i * 2 + 1] * H]), d = (q[1][1] - q[2][1]) * (q[0][0] - q[2][0]) + (q[2][0] - q[1][0]) * (q[0][1] - q[2][1]);
    if (Math.abs(d) < 1e-6) return;
    const x0 = Math.floor(Math.min(...q.map((a) => a[0]))) - 2, x1 = Math.ceil(Math.max(...q.map((a) => a[0]))) + 2, y0 = Math.floor(Math.min(...q.map((a) => a[1]))) - 2, y1 = Math.ceil(Math.max(...q.map((a) => a[1]))) + 2;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const px = x + 0.5, py = y + 0.5, a = ((q[1][1] - q[2][1]) * (px - q[2][0]) + (q[2][0] - q[1][0]) * (py - q[2][1])) / d, b = ((q[2][1] - q[0][1]) * (px - q[2][0]) + (q[0][0] - q[2][0]) * (py - q[2][1])) / d, c = 1 - a - b;
      f(wrap(y, H) * W + wrap(x, W), a, b, c, Math.min(a, b, c) >= 0);
    }
  };
  const beside = (i) => { const x = i % W, y = Math.floor(i / W); for (let j = -2; j < 3; j++) for (let k = -2; k < 3; k++) if (keep.has(wrap(y + j, H) * W + wrap(x + k, W))) return true; return false; };
  const patched = new Set(tris.filter((x) => x.patch).map((x) => x.t));
  for (let t = 0; t < mesh.index.length; t += 3) if (!patched.has(t)) cover([mesh.index[t], mesh.index[t + 1], mesh.index[t + 2]], (i, a, b, c, inside) => { if (inside) keep.add(i); });
  for (const { v, made, patch } of tris) if (patch && !made) cover(v, (i, a, b, c, inside) => {
    if (keep.has(i) || (!inside && (todo.has(i) || beside(i)))) return;
    const s = [a, b, c].map((x) => Math.max(0, x)), n = s[0] + s[1] + s[2];
    todo.set(i, mixAt(v, s[0] / n, s[1] / n, s[2] / n));
  });
  let painted = 0;
  for (const [i, p] of todo) {
    const m = fur(p), o = i * C; if (!m) continue;
    const off = Math.abs(lum(tex.data[o], tex.data[o + 1], tex.data[o + 2]) - m.l), w = Math.min(1, Math.max(0, (off - LIMIT * 0.6) / (LIMIT * 0.4)));
    if (!w) continue;
    for (let k = 0; k < 3; k++) tex.data[o + k] = Math.round(tex.data[o + k] + (m.rgb[k] - tex.data[o + k]) * w);
    if (nrm) { const n = (Math.floor(Math.floor(i / W) * nrm.h / H) * nrm.w + Math.floor((i % W) * nrm.w / W)) * nrm.c; [128, 128, 255].forEach((x, k) => { nrm.data[n + k] = Math.round(nrm.data[n + k] + (x - nrm.data[n + k]) * w); }); }
    painted++;
  }

  // replacement triangles borrow paint from elsewhere: where that is wrong, give the triangle its own tile in an unused corner of
  // the texture and paint it from the fur around it, so it blends in instead of showing as a chip
  const moved = [], used = new Uint8Array(W * H), T = Math.round(W / 64), step = T >> 1;
  for (let t = 0; t < mesh.index.length; t += 3) cover([mesh.index[t], mesh.index[t + 1], mesh.index[t + 2]], (i) => { used[i] = 1; });
  let at = 0;
  const tile = () => {
    for (; at < Math.floor((H - T) / step) * Math.floor((W - T) / step); at++) {
      const n = Math.floor((W - T) / step), x = (at % n) * step, y = Math.floor(at / n) * step; let free = true;
      for (let j = 0; free && j < T; j++) for (let k = 0; k < T; k++) if (used[(y + j) * W + x + k]) { free = false; break; }
      if (free) { for (let j = 0; j < T; j++) used.fill(1, (y + j) * W + x, (y + j) * W + x + T); return [x, y]; }
    }
    return null;
  };
  for (const { t, v, made } of tris) if (made) {
    let bad = false;
    spread(v, 6, (a, b, c) => { const m = fur(mixAt(v, a, b, c)), i = texel(...uvAt(v, a, b, c)) * C; if (m && Math.abs(lum(tex.data[i], tex.data[i + 1], tex.data[i + 2]) - m.l) > LIMIT * 0.6) bad = true; });
    const spot = bad && tile(); if (!spot) continue;
    const [x, y] = spot, e = T >> 2, s = T - 2 * e - 1; // corners at (e,e) (e+s,e) (e,e+s); the rest is margin for smaller copies
    for (let j = 0; j < T; j++) for (let k = 0; k < T; k++) {
      let b = Math.max(0, (k + 0.5 - e) / s), c = Math.max(0, (j + 0.5 - e) / s); if (b + c > 1) { const n = b + c; b /= n; c /= n; }
      const m = fur(mixAt(v, 1 - b - c, b, c)), o = ((y + j) * W + x + k) * C; if (m) for (let q = 0; q < 3; q++) tex.data[o + q] = m.rgb[q];
      if (nrm) { const n = (Math.floor((y + j) * nrm.h / H) * nrm.w + Math.floor((x + k) * nrm.w / W)) * nrm.c; nrm.data[n] = nrm.data[n + 1] = 128; nrm.data[n + 2] = 255; }
    }
    moved.push({ t, v, q: [[x + e, y + e], [x + e + s, y + e], [x + e, y + e + s]].map(([a, b]) => [a / W, b / H]) });
  }
  if (moved.length) {
    const n = mesh.count, buffer = doc.getRoot().listBuffers()[0], index = Uint32Array.from(mesh.index);
    for (const s of prim.listSemantics()) {
      const old = prim.getAttribute(s), e = old.getElementSize(), from = old.getArray(), arr = new from.constructor((n + moved.length * 3) * e); arr.set(from);
      moved.forEach(({ v }, k) => v.forEach((i, c) => { for (let j = 0; j < e; j++) arr[(n + k * 3 + c) * e + j] = from[i * e + j]; }));
      const a = doc.createAccessor(s).setType(old.getType()).setArray(arr).setNormalized(old.getNormalized()).setBuffer(buffer);
      if (s === 'TEXCOORD_0') moved.forEach(({ q }, k) => { for (let c = 0; c < 3; c++) a.setElement(n + k * 3 + c, q[c]); });
      prim.setAttribute(s, a);
    }
    moved.forEach(({ t }, k) => { for (let c = 0; c < 3; c++) index[t + c] = n + k * 3 + c; });
    prim.setIndices(doc.createAccessor('index').setType('SCALAR').setArray(index).setBuffer(buffer));
  }
  const save = async (t, x) => t.setImage(await sharp(x.data, { raw: { width: x.w, height: x.h, channels: x.c } }).png().toBuffer()).setMimeType('image/png');
  await save(base, tex); if (nrm) await save(normal, nrm);
  return { painted, moved: moved.length };
}

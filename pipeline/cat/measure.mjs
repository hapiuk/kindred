// Measures a cat's body from its own mesh: skinned shape in any pose, a flat front view of the face, eyes, nose.
import sharp from 'sharp';
import { solve, qmul, qinv, qrot, slerp, threeName } from './skeleton.mjs';

export function readMesh(doc) {
  const node = doc.getRoot().listNodes().find((n) => n.getMesh() && n.getSkin());
  const prim = node.getMesh().listPrimitives()[0], skin = node.getSkin();
  const get = (name) => prim.getAttribute(name);
  const count = get('POSITION').getCount(), pos = new Float32Array(count * 3), uv = new Float32Array(count * 2);
  const joints = new Uint16Array(count * 4), weights = new Float32Array(count * 4), e = [];
  for (let i = 0; i < count; i++) {
    pos.set(get('POSITION').getElement(i, e).slice(0, 3), i * 3);
    uv.set(get('TEXCOORD_0').getElement(i, e).slice(0, 2), i * 2);
    joints.set(get('JOINTS_0').getElement(i, e).slice(0, 4), i * 4);
    weights.set(get('WEIGHTS_0').getElement(i, e).slice(0, 4), i * 4);
  }
  const ibm = skin.getInverseBindMatrices();
  return { count, pos, uv, joints, weights, index: Uint32Array.from(prim.getIndices().getArray()), bones: skin.listJoints(),
    ibm: skin.listJoints().map((_, i) => ibm.getElement(i, [])), material: prim.getMaterial() };
}

/** every vertex in world space for a pose */
export function skinned(sk, mesh, pose) {
  const w = solve(sk, pose);
  // world matrix * inverse bind, written out as 3x4
  const mats = mesh.bones.map((b, j) => {
    const { r: [x, y, z, q], t, s } = w.get(b), m = mesh.ibm[j];
    const R = [[1 - 2 * (y * y + z * z), 2 * (x * y - z * q), 2 * (x * z + y * q)], [2 * (x * y + z * q), 1 - 2 * (x * x + z * z), 2 * (y * z - x * q)], [2 * (x * z - y * q), 2 * (y * z + x * q), 1 - 2 * (x * x + y * y)]];
    return R.map((row, i) => [0, 1, 2, 3].map((c) => s * (row[0] * m[c * 4] + row[1] * m[c * 4 + 1] + row[2] * m[c * 4 + 2]) + (c === 3 ? t[i] : 0)));
  });
  const out = new Float32Array(mesh.count * 3);
  for (let i = 0; i < mesh.count; i++) for (let k = 0; k < 4; k++) {
    const wt = mesh.weights[i * 4 + k]; if (!wt) continue;
    const m = mats[mesh.joints[i * 4 + k]], x = mesh.pos[i * 3], y = mesh.pos[i * 3 + 1], z = mesh.pos[i * 3 + 2];
    for (let a = 0; a < 3; a++) out[i * 3 + a] += wt * (m[a][0] * x + m[a][1] * y + m[a][2] * z + m[a][3]);
  }
  return out;
}
export function bounds(p) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i++) { min[i % 3] = Math.min(min[i % 3], p[i]); max[i % 3] = Math.max(max[i % 3], p[i]); }
  return { min, max };
}

/** How strongly each vertex belongs to the head. */
export function headWeight(mesh, map) {
  const own = new Set(); const add = (n) => { own.add(n); n.listChildren().forEach(add); }; add(map.head);
  const is = mesh.bones.map((b) => own.has(b));
  const w = new Float32Array(mesh.count);
  for (let i = 0; i < mesh.count; i++) for (let k = 0; k < 4; k++) if (is[mesh.joints[i * 4 + k]]) w[i] += mesh.weights[i * 4 + k];
  return w;
}

/** Orthographic picture of the face from the front, with depth, so a pixel can be turned back into a point on the cat. */
export async function faceView(mesh, map, size = 384) {
  const hw = headWeight(mesh, map), tex = mesh.material.getBaseColorTexture();
  const { data, info } = await sharp(Buffer.from(tex.getImage())).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const b = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
  for (let i = 0; i < mesh.count; i++) if (hw[i] > 0.6) { b.x0 = Math.min(b.x0, mesh.pos[i * 3]); b.x1 = Math.max(b.x1, mesh.pos[i * 3]); b.y0 = Math.min(b.y0, mesh.pos[i * 3 + 1]); b.y1 = Math.max(b.y1, mesh.pos[i * 3 + 1]); }
  const half = Math.max(b.x1 - b.x0, b.y1 - b.y0) / 2 * 1.04, cx = 0, cy = (b.y0 + b.y1) / 2;
  const depth = new Float32Array(size * size).fill(-Infinity), rgb = Buffer.alloc(size * size * 3, 235);
  const toPx = (x, y) => [((x - cx) / half + 1) * size / 2, (1 - (y - cy) / half) * size / 2];
  const toWorld = (px, py) => { const z = depth[Math.round(py) * size + Math.round(px)]; return [(px * 2 / size - 1) * half + cx, (1 - py * 2 / size) * half + cy, z]; };
  for (let t = 0; t < mesh.index.length; t += 3) {
    const v = [mesh.index[t], mesh.index[t + 1], mesh.index[t + 2]];
    if (v.every((i) => hw[i] < 0.3)) continue;
    const p = v.map((i) => toPx(mesh.pos[i * 3], mesh.pos[i * 3 + 1]));
    const area = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
    if (Math.abs(area) < 1e-9) continue;
    const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
    for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(size - 1, Math.ceil(Math.max(...ys))); y++) for (let x = Math.max(0, Math.floor(Math.min(...xs))); x <= Math.min(size - 1, Math.ceil(Math.max(...xs))); x++) {
      const w1 = ((x - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (y - p[0][1])) / area, w2 = ((p[1][0] - p[0][0]) * (y - p[0][1]) - (x - p[0][0]) * (p[1][1] - p[0][1])) / area, w0 = 1 - w1 - w2;
      if (w0 < -0.001 || w1 < -0.001 || w2 < -0.001) continue;
      const z = w0 * mesh.pos[v[0] * 3 + 2] + w1 * mesh.pos[v[1] * 3 + 2] + w2 * mesh.pos[v[2] * 3 + 2], o = y * size + x;
      if (z <= depth[o]) continue;
      depth[o] = z;
      const u = w0 * mesh.uv[v[0] * 2] + w1 * mesh.uv[v[1] * 2] + w2 * mesh.uv[v[2] * 2], q = w0 * mesh.uv[v[0] * 2 + 1] + w1 * mesh.uv[v[1] * 2 + 1] + w2 * mesh.uv[v[2] * 2 + 1];
      const s = (Math.min(info.height - 1, Math.max(0, Math.floor(q * info.height))) * info.width + Math.min(info.width - 1, Math.max(0, Math.floor(u * info.width)))) * 3;
      data.copy(rgb, o * 3, s, s + 3);
    }
  }
  return { size, rgb, depth, toPx, toWorld, png: () => sharp(rgb, { raw: { width: size, height: size, channels: 3 } }).png().toBuffer() };
}

/**
 * A first guess at the eyes and nose, for a person to confirm on the review page.
 * Eyes: a mirrored pair of round spots that differ from the ring of fur about them. Nose: the front-most point below them.
 */
export function guessFace(view) {
  const { size, rgb, depth, toWorld } = view;
  const f = size / 384;
  const px = (x, y) => { const o = (y * size + x) * 3; return [rgb[o], rgb[o + 1], rgb[o + 2]]; };
  const chroma = (c) => Math.max(...c) - Math.min(...c), luma = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
  // the highest-relief point of the lower face
  let nose = null;
  for (let y = Math.round(size * 0.4); y < size * 0.95; y++) for (let x = Math.round(size * 0.46); x < size * 0.54; x++) { const z = depth[y * size + x]; if (z > (nose?.z ?? -Infinity)) nose = { x, y, z }; }
  // an eye is a dark pupil inside an even, brighter, usually coloured ring
  const spot = (x, y) => {
    // darkest third of the middle: a painted glint must not hide the pupil
    const core = [];
    for (let dy = -4; dy <= 4; dy++) for (let dx = -3; dx <= 3; dx++) core.push(luma(px(x + Math.round(dx * f), y + Math.round(dy * f))));
    core.sort((p, q) => p - q);
    const pupil = core[Math.floor(core.length / 3)];
    let top = { s: -1 };
    for (const r of [9, 12, 15, 19]) {
      const ring = [];
      for (let k = 0; k < 24; k++) { const X = Math.round(x + Math.cos(k * Math.PI / 12) * r * f), Y = Math.round(y + Math.sin(k * Math.PI / 12) * r * f); if (X < 0 || Y < 0 || X >= size || Y >= size || depth[Y * size + X] === -Infinity) return { s: -1 }; ring.push(px(X, Y)); }
      const l = ring.map(luma), mean = l.reduce((p, q) => p + q, 0) / 24, dev = Math.sqrt(l.reduce((p, q) => p + (q - mean) ** 2, 0) / 24);
      const colour = [0, 1, 2].map((i) => ring.reduce((p, c) => p + c[i], 0) / 24);
      const s = Math.min(90, mean - pupil) - 1.4 * dev + 160 * chroma(colour) / Math.max(40, mean); // irises are coloured, white fur is only bright
      if (s > top.s) top = { s, a: colour };
    }
    return top;
  };
  let best = null;
  const mid = size / 2;
  // Faces are close to, but never exactly, mirrored: let each eye drift a little from its partner.
  for (let y = Math.round(size * 0.3); y < (nose?.y ?? size * 0.8) - 14 * f; y += 2) for (let dx = Math.round(30 * f); dx < 105 * f; dx += 2) {
    const l = spot(mid - dx, y);
    if (l.s < 12) continue;
    for (const [ax, ay] of [[0, 0], [-4, 0], [4, 0], [0, -4], [0, 4], [-4, -4], [4, 4], [-8, 0], [8, 0]]) {
      const r = spot(mid + dx + ax, y + ay);
      if (r.s < 12) continue;
      const s = Math.min(l.s, r.s) + 0.3 * Math.max(l.s, r.s) - 0.5 * Math.hypot(...l.a.map((v, i) => v - r.a[i])) - 0.5 * Math.hypot(ax, ay);
      if (s > (best?.s ?? 0)) best = { s, l: [mid - dx, y], r: [mid + dx + ax, y + ay] };
    }
  }
  return { confidence: best ? Math.min(1, best.s / 90) : 0,
    eyeR: best && toWorld(...best.l), eyeL: best && toWorld(...best.r), nose: nose && toWorld(nose.x, nose.y) };
}

/** UV boxes around the painted eyes: everything on the head within `radius` of an eye point (what src/pet/fur.ts clears). */
export function eyeBoxes(mesh, eyes, radius) {
  const boxes = [];
  for (const e of eyes) {
    const pts = [];
    for (let i = 0; i < mesh.count; i++) if (Math.hypot(mesh.pos[i * 3] - e[0], mesh.pos[i * 3 + 1] - e[1], mesh.pos[i * 3 + 2] - e[2]) < radius) pts.push([mesh.uv[i * 2], mesh.uv[i * 2 + 1]]);
    // One eye can straddle UV islands: keep the clusters apart so a box never sweeps across the rest of the coat.
    while (pts.length) {
      const box = [...pts[0], ...pts[0]]; pts.shift();
      for (let grown = true; grown;) { grown = false; for (let i = pts.length - 1; i >= 0; i--) { const [u, v] = pts[i]; if (u > box[0] - 0.03 && u < box[2] + 0.03 && v > box[1] - 0.03 && v < box[3] + 0.03) { box[0] = Math.min(box[0], u); box[1] = Math.min(box[1], v); box[2] = Math.max(box[2], u); box[3] = Math.max(box[3], v); pts.splice(i, 1); grown = true; } } }
      boxes.push(box.map((v, i) => +(v + (i < 2 ? -0.004 : 0.004)).toFixed(4)));
    }
  }
  return boxes;
}

/** Rotation order used by the app's pose tables (three.js Euler 'YXZ'). */
const fromYXZ = ([x, y, z]) => qmul(qmul([0, Math.sin(y / 2), 0, Math.cos(y / 2)], [Math.sin(x / 2), 0, 0, Math.cos(x / 2)]), [0, 0, Math.sin(z / 2), Math.cos(z / 2)]);
const toYXZ = ([x, y, z, w]) => {
  const m13 = 2 * (x * z + w * y), m23 = 2 * (y * z - w * x), m33 = 1 - 2 * (x * x + y * y), m21 = 2 * (x * y + w * z), m22 = 1 - 2 * (x * x + z * z);
  const ex = Math.asin(-Math.max(-1, Math.min(1, m23)));
  return Math.abs(m23) < 0.99999 ? [ex, Math.atan2(m13, m33), Math.atan2(m21, m22)] : [ex, Math.atan2(-(2 * (x * z - w * y)), 1 - 2 * (y * y + z * z)), 0];
};
/** a held clip frame with the pose table's offsets on top */
export function applyPoseTable(sk, frame, table) {
  const out = new Map(frame);
  for (const n of sk.nodes) { const e = table[threeName(n.getName())]; if (e) out.set(n, { ...frame.get(n), r: qmul(frame.get(n)?.r ?? sk.rest.get(n).r, fromYXZ(e)) }); }
  return out;
}
/** the pose table that turns `frame` into `goal` */
export function poseTable(sk, frame, goal) {
  const out = {};
  for (const n of sk.nodes) {
    const a = frame.get(n)?.r ?? sk.rest.get(n).r, b = goal.get(n)?.r ?? sk.rest.get(n).r, e = toYXZ(qmul(qinv(a), b));
    if (Math.hypot(...e) > 0.01) out[threeName(n.getName())] = e.map((v) => +v.toFixed(3));
  }
  return out;
}
export { slerp, qrot };

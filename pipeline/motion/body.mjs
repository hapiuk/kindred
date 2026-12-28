// A cat's body, whatever its skeleton: turns a pose written in cat terms (paws, hips, chest, tail) into bone rotations.
// Movements never name a bone. This file works out joints, limb lengths and floor contact from the model itself, so the same
// movement library plays on every cat. Cats face +Z, +X is their left, and every angle is in degrees.
import { qmul, qinv, qnorm, qrot, slerp, solve, readSkeleton, mapBones } from '../cat/skeleton.mjs';
import { readMesh } from '../cat/measure.mjs';

const RAD = Math.PI / 180;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => mul(a, 1 / (len(a) || 1));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mix = (a, b, w) => a.map((v, i) => v + (b[i] - v) * w);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ax = (i, deg) => { const h = deg * RAD / 2, q = [0, 0, 0, Math.cos(h)]; q[i] = Math.sin(h); return q; };
/** yaw (left +), then pitch (nose down +), then roll (left side up +) */
export const ypr = (y = 0, p = 0, r = 0) => qmul(qmul(ax(1, y), ax(0, p)), ax(2, r));
const ID = [0, 0, 0, 1];
/** rotation taking the frame (dir a, normal n) onto (dir b, normal m) */
function frameTurn(a, n, b, m) {
  const basis = (d, k) => { const x = unit(d), z = unit(sub(k, mul(x, dot(k, x)))); return [x, cross(z, x), z]; };
  const A = basis(a, n), B = basis(b, m), M = [0, 1, 2].map((r) => [0, 1, 2].map((c) => B[0][r] * A[0][c] + B[1][r] * A[1][c] + B[2][r] * A[2][c]));
  const t = M[0][0] + M[1][1] + M[2][2];
  let q;
  if (t > 0) { const s = Math.sqrt(t + 1) * 2; q = [(M[2][1] - M[1][2]) / s, (M[0][2] - M[2][0]) / s, (M[1][0] - M[0][1]) / s, s / 4]; }
  else if (M[0][0] > M[1][1] && M[0][0] > M[2][2]) { const s = Math.sqrt(1 + M[0][0] - M[1][1] - M[2][2]) * 2; q = [s / 4, (M[0][1] + M[1][0]) / s, (M[0][2] + M[2][0]) / s, (M[2][1] - M[1][2]) / s]; }
  else if (M[1][1] > M[2][2]) { const s = Math.sqrt(1 + M[1][1] - M[0][0] - M[2][2]) * 2; q = [(M[0][1] + M[1][0]) / s, s / 4, (M[1][2] + M[2][1]) / s, (M[0][2] - M[2][0]) / s]; }
  else { const s = Math.sqrt(1 + M[2][2] - M[0][0] - M[1][1]) * 2; q = [(M[0][2] + M[2][0]) / s, (M[1][2] + M[2][1]) / s, s / 4, (M[1][0] - M[0][1]) / s]; }
  return qnorm(q);
}

export const LEGS = ['fl', 'fr', 'rl', 'rr'];
/** Every channel a movement may use. Anything left out is 0, which is the cat standing square. */
export const CHANNELS = {
  // hips: offset from standing, in leg lengths. sa = 1 measures z at the shoulders instead (front paws stay under the cat).
  hx: 0, hy: 0, hz: 0, sa: 0,
  pp: 0, py: 0, pr: 0, // pelvis pitch / yaw / roll
  cp: 0, cy: 0, cr: 0, // chest
  hp: 0, hY: 0, hr: 0, // head, held level in the world unless told otherwise
  np: 0, ny: 0, // extra bend in the neck
  hf: 0, // 0..1 head lying on the floor
  seat: 0, brisk: 0, // 0..1 rump / breast resting on the floor (height is worked out from this cat's own shape)
  sw: 0, sy: 0, // sw = 1: pitch the body so the shoulders sit sy leg lengths above standing height
  te0: 0, te1: 0, te2: 0, ty0: 0, ty1: 0, ty2: 0, tf: 0, // tail root / middle / tip: height angle and sideways angle; tf = 1 follows the pelvis
  eb: 0, eo: 0, el: 0, er: 0, // ears back, ears out, left / right ear turn
  go: 0, // how far the whole cat has travelled, in leg lengths (only movements that cross ground themselves; whoever plays them moves the cat)
  j: 0, br: 0, // jaw, breath (chest swell)
  ey: 0, pd: 0.45, // eyelids 0 open .. 1 shut, pupils 0 slit .. 1 round (only on cats given real eyes: eyes.mjs)
  ...Object.fromEntries(LEGS.flatMap((l) => [`${l}.x`, `${l}.y`, `${l}.z`, `${l}.m`, `${l}.f`, `${l}.o`, `${l}.t`, `${l}.b`, `${l}.a`, `${l}.d`].map((c) => [c, 0]))),
  // x out, y up, z forward (leg lengths) · m pastern pitch · f paw pitch · o elbow/knee outwards · t toes outwards
  // b = 1: measured from the body, not the ground · a = 1: ground, but travelling with the hips · d = 1: the paw sinks until it rests on the floor
};

export class Body {
  constructor(doc) {
    const sk = this.sk = readSkeleton(doc), m = this.map = mapBones(sk), W = this.W = m.world;
    this.mesh = readMesh(doc);
    this.rootBone = sk.nodes.find((n) => sk.joints.has(n));
    this.at = (n) => W.get(n).t;
    this.legs = {};
    for (const [k, src] of [['fl', 'frontL'], ['fr', 'frontR'], ['rl', 'rearL'], ['rr', 'rearR']]) {
      const c = m.legs[src], front = k[0] === 'f', o = front ? 1 : 0;
      this.legs[k] = { front, side: k[1] === 'l' ? 1 : -1, scap: front ? c[0] : null, up: c[o], mid: c[o + 1], low: c[o + 2], foot: c[o + 3], toe: c[o + 4] ?? null };
    }
    let floor = Infinity; const p = this.mesh.pos;
    for (let i = 1; i < p.length; i += 3) floor = Math.min(floor, p[i]);
    this.floor = floor;
    this.L = (this.at(this.legs.rl.up)[1] + this.at(this.legs.rr.up)[1]) / 2 - floor;
    this.height = 0; let top = -Infinity; for (let i = 1; i < p.length; i += 3) top = Math.max(top, p[i]); this.height = top - floor;
    this.T = (this.at(this.legs.fl.scap)[2] + this.at(this.legs.fr.scap)[2]) / 2 - this.at(m.hips)[2];
    { const z = (a, c) => (this.at(this.legs[a].foot)[2] + this.at(this.legs[c].foot)[2]) / 2; this.D = (z('fl', 'fr') - z('rl', 'rr')) / this.L; this.frontZ = z('fl', 'fr'); } // front to hind paws, leg lengths
    this.ears = this.findEars();
    this.chain = [m.hips, ...m.spine];
    const ci = m.chest ? this.chain.indexOf(m.chest) : this.chain.length - 1;
    this.trunk = this.chain.slice(1, ci + 1); this.neck = this.chain.slice(ci + 1);
    this.lifters = this.neck.length ? this.neck : [this.trunk.at(-1)]; // rigs without a neck raise the head from the chest
    this.neckLen = len(sub(this.at(m.head), this.at(this.lifters[0])));
    this.tailLen = m.tail.map((n, i) => { const t = m.tail[i + 1]; return t ? sub(this.at(t), this.at(n)) : null; });
    if (this.tailLen.length > 1) this.tailLen[this.tailLen.length - 1] = this.tailLen.at(-2);
    this.groups();
  }

  /** Some rigs do not name the ears: take the mirrored pair of head bones that stands highest. */
  findEars() {
    const m = this.map; if (m.earL.length && m.earR.length) return { l: m.earL, r: m.earR };
    const out = { l: [], r: [] }, walk = (n) => { for (const c of n.listChildren()) { if (this.sk.joints.has(c)) { const t = this.at(c); if (Math.abs(t[0]) > 0.05 && t[1] > this.at(m.head)[1] + 0.1) out[t[0] > 0 ? 'l' : 'r'].push(c); } walk(c); } };
    walk(m.head); return out;
  }

  /** Vertex lists used to find the floor: rump, breast, head, and each lower leg. */
  groups() {
    const { mesh, map } = this, tag = new Map();
    const own = (n, k) => { tag.set(n, k); n.listChildren().forEach((c) => own(c, k)); };
    own(this.rootBone, 'core'); own(map.chest ?? map.spine.at(-1), 'breast'); own(map.head, 'head');
    if (map.tail[0]) own(map.tail[0], 'tail');
    for (const k of LEGS) { own(this.legs[k].up, `${k}-up`); own(this.legs[k].mid, k); own(this.legs[k].low, `${k}-paw`); }
    this.group = {};
    for (let i = 0; i < mesh.count; i++) {
      let b = 0; for (let k = 1; k < 4; k++) if (mesh.weights[i * 4 + k] > mesh.weights[i * 4 + b]) b = k;
      let g = tag.get(mesh.bones[mesh.joints[i * 4 + b]]) ?? 'core';
      if (/^r.-up$/.test(g)) g = 'thigh'; else if (/^f.-up$/.test(g)) g = 'breast';
      (this.group[g] ??= []).push(i);
    }
    // the seat is the back third of the trunk: the front of the belly must not hold the rump up
    { const z = this.at(map.hips)[2] + 0.2 * this.T; this.group.core = this.group.core.filter((i) => mesh.pos[i * 3 + 2] < z); }
    this.group.rump = [...this.group.core, ...(this.group.thigh ?? [])];
    // how far the coat hangs below each tail bone
    this.tailRadius = map.tail.map((n) => { const r = []; for (const i of this.group.tail ?? []) { let b = 0; for (let k = 1; k < 4; k++) if (mesh.weights[i * 4 + k] > mesh.weights[i * 4 + b]) b = k; if (mesh.bones[mesh.joints[i * 4 + b]] === n) r.push(Math.abs(mesh.pos[i * 3] - this.at(n)[0])); } r.sort((a, b) => a - b); return r.length ? r[Math.floor(r.length * 0.9)] : 0.055 * this.L; });
  }

  mats(world) {
    return this.mesh.bones.map((b, j) => {
      const { r: [x, y, z, w], t, s } = world.get(b), m = this.mesh.ibm[j];
      const R = [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)]; // only the height row is needed
      return [0, 1, 2, 3].map((c) => s * (R[0] * m[c * 4] + R[1] * m[c * 4 + 1] + R[2] * m[c * 4 + 2]) + (c === 3 ? t[1] : 0));
    });
  }
  /** Height above the floor of the lowest part of a group. A few stray points are ignored so one tuft cannot lift the cat. */
  low(mats, name, skip = 0.01) {
    const g = this.group[name]; if (!g?.length) return 0;
    const { joints, weights, pos } = this.mesh, h = new Float32Array(g.length);
    for (let q = 0; q < g.length; q++) { const i = g[q]; let y = 0; for (let k = 0; k < 4; k++) { const w = weights[i * 4 + k]; if (w) { const m = mats[joints[i * 4 + k]]; y += w * (m[0] * pos[i * 3] + m[1] * pos[i * 3 + 1] + m[2] * pos[i * 3 + 2] + m[3]); } } h[q] = y; }
    h.sort(); return h[Math.floor(g.length * skip)] - this.floor;
  }

  /**
   * The smallest tip of the head (degrees, nose up +) that rests it on the floor. Tried directly over the whole range rather than
   * nudged, because a cat lying on its crown needs the opposite turn to one lying on its chin, and nudging can settle on either.
   */
  restHead(world, turned, free) {
    const { joints, weights, pos, bones, ibm } = this.mesh, g = this.group.head, joint = world.get(this.map.head), head = joint.t;
    const f = qrot(qmul(joint.r, qinv(this.W.get(this.map.head).r)), [0, 0, 1]), fl = Math.hypot(f[0], f[2]) || 1, dir = [f[0] / fl, f[2] / fl], rows = new Map();
    const row = (j) => { let m = rows.get(j); if (!m) { const { r, t, s } = world.get(bones[j]), b = ibm[j]; m = [0, 1, 2, 3].map((c) => { const v = qrot(r, [b[c * 4], b[c * 4 + 1], b[c * 4 + 2]]), k = c === 3 ? 1 : 0; return [s * v[1] + k * (t[1] - head[1]), (s * v[0] + k * (t[0] - head[0])) * dir[0] + (s * v[2] + k * (t[2] - head[2])) * dir[1]]; }); rows.set(j, m); } return m; };
    const every = Math.max(1, Math.floor(g.length / 300)), up = [], out = [];
    for (let q = 0; q < g.length; q += every) { const i = g[q]; let y = 0, z = 0; for (let k = 0; k < 4; k++) { const w = weights[i * 4 + k]; if (!w) continue; const m = row(joints[i * 4 + k]); for (let c = 0; c < 4; c++) { const v = c < 3 ? pos[i * 3 + c] : 1; y += w * m[c][0] * v; z += w * m[c][1] * v; } } up.push(y); out.push(z); }
    const h = new Float32Array(up.length), skip = Math.floor(up.length * 0.02), high = head[1] - this.floor;
    const low = (nod) => { const t = (nod - turned) * RAD, c = Math.cos(t), n = Math.sin(t); for (let i = 0; i < h.length; i++) h[i] = up[i] * c + out[i] * n; h.sort(); return h[skip] + high; };
    const start = low(0), sunk = start < 0, STEP = 7; let best = null, cost = Infinity, top = [start, 0];
    for (const side of sunk && !free ? [1] : [1, -1]) {
      let y0 = start;
      for (let n = STEP; n <= 70; n += STEP) { const y = low(side * n); if (y > top[0]) top = [y, side * n]; if ((y >= 0) === sunk) { const at = side * (n - STEP + STEP * y0 / (y0 - y)), c = Math.abs(at) + (side > 0 && !sunk ? 8 : 0); if (c < cost) { cost = c; best = at; } break; } y0 = y; }
    }
    if (best === null && sunk) for (let d = STEP / 2; d > 0.4; d /= 2) for (const n of [top[1] - d, top[1] + d]) if (free || n >= 0) { const y = low(n); if (y > top[0]) top = [y, n]; }
    return { sunk, short: best === null && sunk ? top[0] : Math.max(0, top[0]), nod: best ?? (sunk ? top[1] : -70) };
  }

  /** One pass: world turns from a pose, body height and pitch already decided. */
  place(p, hipsAt, dp, lift, nod = 0, rise = 0) {
    const { sk, map: m, L } = this, D = new Map(), pos = new Map();
    const P = ypr(p.py, p.pp + dp, p.pr), C = ypr(p.cy, p.cp + dp, p.cr), H = ypr(p.hY, p.hp, p.hr);
    // body
    D.set(this.rootBone, P); D.set(m.hips, P);
    pos.set(m.hips, hipsAt);
    const carry = (parent, n) => { pos.set(n, add(pos.get(parent), qrot(D.get(parent), sub(this.at(n), this.at(parent))))); };
    pos.set(this.rootBone, add(hipsAt, qrot(P, sub(this.at(this.rootBone), this.at(m.hips)))));
    let prev = m.hips;
    const raise = (n, next) => { if (!rise || !this.lifters.includes(n)) return; const f = qrot(D.get(n), sub(this.at(next), this.at(n))), axis = unit(cross([f[0], 0, f[2]], [0, 1, 0])), h = rise * RAD / 2; D.set(n, qnorm(qmul([...mul(axis, Math.sin(h)), Math.cos(h)], D.get(n)))); };
    this.trunk.forEach((n, i) => { carry(prev, n); D.set(n, slerp(P, C, (i + 1) / this.trunk.length)); raise(n, this.trunk[i + 1] ?? m.head); prev = n; });
    const chest = prev, bend = ypr(p.ny, p.np, 0);
    this.neck.forEach((n, i) => { carry(prev, n); D.set(n, qnorm(qmul(slerp(C, H, 0.45 * (i + 1) / this.neck.length), bend)));
      raise(n, this.neck[i + 1] ?? m.head);
      prev = n; });
    carry(prev, m.head);
    D.set(m.head, this.neck.length ? H : slerp(H, qnorm(qmul(slerp(C, H, 0.45), bend)), 0.25));
    if (nod) { // tip the head up or down to meet the floor, whichever way the cat is facing
      const f = qrot(D.get(m.head), [0, 0, 1]), axis = unit(cross([f[0], 0, f[2]], [0, 1, 0])), h = nod * RAD / 2, q = [...mul(axis, Math.sin(h)), Math.cos(h)];
      D.set(m.head, qnorm(qmul(q, D.get(m.head))));
    }
    if (m.jaw) D.set(m.jaw, qmul(D.get(m.head), ax(0, p.j)));
    for (const [side, list] of Object.entries(this.ears)) {
      const s = side === 'l' ? 1 : -1, w = 1 / Math.min(2, list.length || 1);
      let q = D.get(m.head); list.forEach((n, i) => { if (i < 2) q = qnorm(qmul(q, ypr(s * (p.eo * 0.6 + p[`e${side}`]) * w, -p.eb * w, -s * p.eo * w))); D.set(n, q); });
    }
    // legs
    this.miss = 0;
    const hipShift = [hipsAt[0] - this.at(m.hips)[0], 0, hipsAt[2] - this.at(m.hips)[2]];
    for (const k of LEGS) {
      const g = this.legs[k], v = (c) => p[`${k}.${c}`], base = g.front ? chest : m.hips, B = D.get(base), s = g.side;
      const off = [v('x') * L * s, v('y') * L, v('z') * L], rest = this.at(g.foot);
      const ground = add(add(rest, off), mul(hipShift, v('a')));
      const inBody = add(pos.get(base), qrot(B, add(sub(rest, this.at(base)), off)));
      const frame = slerp(ypr(0), B, v('b'));
      const foot = mix(ground, inBody, v('b')); foot[1] += lift[k];
      const pawTurn = qmul(frame, ypr(s * v('t'), v('m'), 0)), sole = qmul(frame, ypr(s * v('t'), v('f'), 0));
      const wrist = sub(foot, qrot(pawTurn, sub(rest, this.at(g.low))));
      let from = base;
      if (g.scap) {
        carry(base, g.scap); from = g.scap;
        // The shoulder blade glides with the paw: about a third of the reach happens here.
        const want = qrot(qinv(B), sub(wrist, pos.get(g.scap))), had = sub(this.at(g.low), this.at(g.scap));
        const swing = Math.atan2(had[2], -had[1]) - Math.atan2(want[2], Math.max(0.12 * L, -want[1]));
        D.set(g.scap, qmul(B, ypr(0, clamp(swing / RAD * 0.38, -32, 26), 0)));
      }
      pos.set(g.up, add(pos.get(from), qrot(D.get(from), sub(this.at(g.up), this.at(from)))));
      const A = pos.get(g.up), a0 = sub(this.at(g.mid), this.at(g.up)), b0 = sub(this.at(g.low), this.at(g.mid)), la = len(a0), lb = len(b0);
      let d = sub(wrist, A), dist = len(d); const max = (la + lb) * 0.998, min = Math.abs(la - lb) + 0.12 * Math.min(la, lb);
      if (dist > max) { const w = (dist - max) / L; if (w > this.miss) { this.miss = w; this.missLeg = k; } }
      const give = 0.07 * max, soft = dist > max - give ? max - give * Math.exp(-(dist - max + give) / give) : dist; // ease into full stretch, never snap
      const r = clamp(soft, min, max), dir = unit(d), cosA = clamp((la * la + r * r - lb * lb) / (2 * la * r), -1, 1);
      // Elbows point back, knees point forward; o swings them outwards around the hip-to-paw line.
      // The limb folds in the plane across the body's side-to-side axis, so it stays steady even when the leg points straight ahead.
      const fwd = g.front ? -1 : 1, o = v('o') * RAD, side = qrot(B, [1, 0, 0]), flatBend = mul(cross(dir, side), fwd);
      let bendDir = add(mul(unit(len(flatBend) < 0.05 ? qrot(B, [0, 0, fwd]) : flatBend), Math.cos(o)), mul(side, s * Math.sin(o)));
      bendDir = unit(sub(bendDir, mul(dir, dot(bendDir, dir))));
      { // keep the knee or elbow above the floor: turn it up around the hip-to-paw line, just far enough
        const up = sub([0, 1, 0], mul(dir, dir[1])), ul = len(up), out = la * Math.sqrt(1 - cosA * cosA);
        if (ul > 0.05 && out > 1e-6) {
          const u = mul(up, 1 / ul), need = (this.floor + 0.04 * L - A[1] - dir[1] * la * cosA) / out;
          if (bendDir[1] < need) { const w = cross(dir, u), c = clamp(need / ul, -1, 1); bendDir = add(mul(u, c), mul(w, (dot(bendDir, w) < 0 ? -1 : 1) * Math.sqrt(1 - c * c))); }
        }
      }
      const knee = add(A, add(mul(dir, la * cosA), mul(bendDir, la * Math.sqrt(1 - cosA * cosA)))), end = add(A, mul(dir, r));
      const n1 = unit(cross(dir, bendDir));
      // same handedness as cross(down, forward/back) in the bind pose
      const bindN = unit(cross([0, -1, 0], [0, 0, fwd]));
      D.set(g.up, frameTurn(a0, bindN, sub(knee, A), n1)); pos.set(g.mid, knee);
      D.set(g.mid, frameTurn(b0, bindN, sub(end, knee), n1)); pos.set(g.low, end);
      D.set(g.low, pawTurn); D.set(g.foot, sole); if (g.toe) D.set(g.toe, sole);
    }
    // tail: heights and sideways angles along its length, whatever way it hangs in the model
    const flat = ypr(p.py), base = slerp(flat, P, p.tf), n = m.tail.length;
    m.tail.forEach((node, i) => {
      const u = n < 2 ? 0 : i / (n - 1), q = (a, b, c) => (1 - u) * (1 - u) * a + 2 * u * (1 - u) * (2 * b - (a + c) / 2) + u * u * c;
      const d0 = this.tailLen[i] ?? [0, 0, -1], e0 = Math.atan2(d0[1], -d0[2]) / RAD, tl = p.tail?.(u) ?? p;
      let e = q(tl.te0, tl.te1, tl.te2); const y = q(tl.ty0, tl.ty1, tl.ty2);
      if (i === 0) carry(this.sk.parent.get(node) === this.rootBone ? this.rootBone : this.sk.parent.get(node), node); else carry(m.tail[i - 1], node);
      // keep the tail out of the floor
      const h = pos.get(node)[1] - this.floor, room = (h - this.tailRadius[Math.min(n - 1, i + 1)]) / (len(d0) || 1);
      const lowest = Math.asin(clamp(-room, -1, 1)) / RAD; if (p.tf < 0.5) e = e < lowest ? lowest : e;
      D.set(node, qmul(base, ypr(-y, e - e0, 0)));
    });
    // world turns → local rotations
    const pose = new Map(), wr = new Map();
    for (const node of sk.nodes) {
      const pr = wr.get(sk.parent.get(node)) ?? ID;
      if (D.has(node)) { const r = qnorm(qmul(D.get(node), this.W.get(node).r)); pose.set(node, { r: qnorm(qmul(qinv(pr), r)) }); wr.set(node, r); }
      else wr.set(node, qnorm(qmul(pr, sk.rest.get(node).r)));
    }
    const rp = this.W.get(sk.parent.get(this.rootBone)) ?? { r: ID, t: [0, 0, 0], s: 1 };
    pose.get(this.rootBone).t = mul(qrot(qinv(rp.r), sub(pos.get(this.rootBone), rp.t)), 1 / rp.s);
    this.shoulder = mul(add(pos.get(this.legs.fl.scap), pos.get(this.legs.fr.scap)), 0.5);
    return pose;
  }

  /** Full pose: finds body height and pitch from what is resting on the floor, then keeps every paw out of the floor. */
  pose(given, warm = null) {
    const p = { ...CHANNELS, ...given }, { L, map: m } = this, rest = this.at(m.hips);
    const sh0 = mul(add(this.at(this.legs.fl.scap), this.at(this.legs.fr.scap)), 0.5);
    const at = [rest[0] + p.hx * L, rest[1] + p.hy * L, rest[2] + p.hz * L], lift = { fl: 0, fr: 0, rl: 0, rr: 0 };
    let dp = 0, nod = 0, rise = 0, out, mats, world;
    // the frame before is nearly the answer: starting there needs fewer passes
    const span = this.T * 0.95, pitch = (h) => clamp(h / span, -0.5, 0.5) / RAD, tilt = Math.abs(Math.sin(p.pr * RAD)), want = [at[1], at[2]];
    if (warm) { if (p.seat) at[1] = warm.at[1]; if (p.sa) at[2] = warm.at[2]; dp = warm.dp; nod = warm.nod; rise = warm.rise ?? 0; Object.assign(lift, warm.lift); }
    if (!p.sw && !p.brisk) dp = 0;
    for (let pass = 0; pass < (warm ? 18 : 30); pass++) {
      out = this.place(p, at, dp, lift, nod, rise); world = solve(this.sk, out); mats = this.mats(world);
      const y0 = at[1], z0 = at[2], d0 = dp, n0 = nod, r0 = rise;
      if (p.sa) at[2] = want[1] + p.sa * (at[2] + sh0[2] + p.hz * L - this.shoulder[2] - want[1]);
      if (p.seat) { let low = this.low(mats, 'core') * (1 - tilt) + this.low(mats, 'rump') * tilt; if (p.pr > 8) low += (Math.min(low, this.low(mats, 'breast')) - low) * clamp((p.pr - 8) / 24, 0, 1); at[1] = want[0] + p.seat * (at[1] - low - want[0]); }
      if (p.sw || p.brisk) { const t = Math.min(1, p.sw + p.brisk), h = (p.sw * (this.shoulder[1] - sh0[1] - p.sy * L) + p.brisk * this.low(mats, 'breast')) / (p.sw + p.brisk); dp = clamp(t * (dp + pitch(h) * 0.7), Math.max(-26, -74 - p.pp), 26); }
      if (p.hf || n0 || this.low(mats, 'head', 0.02) < 0) { const r = this.restHead(world, n0, p.hf > 0.02), to = r.sunk ? r.nod : p.hf * r.nod; nod = n0 + (to - n0) * (pass < 6 ? 1 : 0.6);
        // no turn of the head clears the floor: lift it with the neck, and let it down again once there is room
        if (r.short < 0 || rise) rise = clamp(rise - Math.asin(clamp(r.short / this.neckLen, -0.5, 0.5)) / RAD * 0.7, 0, 50); }
      let moved = Math.abs(at[1] - y0) + Math.abs(at[2] - z0) + (Math.abs(dp - d0) + Math.abs(nod - n0) + Math.abs(rise - r0)) * RAD * span;
      if (pass > 1) for (const k of LEGS) { const y = this.low(mats, `${k}-paw`, 0.02); const d = p[`${k}.d`], free = y < -0.003 * L ? -y : lift[k] > 0 ? -Math.min(lift[k], y) : -lift[k], fix = d * -y + (1 - d) * free; lift[k] += fix; moved += Math.abs(fix); }
      if (pass > 1 && moved < 0.002 * L) break;
    }
    out = this.place(p, at, dp, lift, nod, rise);
    this.last = { dp, nod, rise, at, lift: { ...lift }, miss: this.miss, leg: this.missLeg };
    if (p.br) this.breathe(out, p.br);
    return out;
  }

  /** Swell the ribs without moving the shoulders: scale one spine bone and undo it on the next. */
  breathe(pose, amount) {
    const t = this.trunk, a = t.length > 1 ? t.at(-2) : null; if (!a) return;
    const k = 1 + amount, b = t.at(-1);
    pose.set(a, { ...pose.get(a), s: [k, k, 1] }); pose.set(b, { ...pose.get(b), s: [1 / k, 1 / k, 1] });
  }
}

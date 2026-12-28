// Reads a rigged quadruped GLB and works out which bone is which, whatever the auto-rigger called them.
// Every cat gets a different skeleton (42 to 53 joints so far, with different names), so nothing downstream may use raw names.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

export async function openGlb(file) {
  await MeshoptDecoder.ready; await MeshoptEncoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
  return { io, doc: await io.read(file) };
}

// ---- small quaternion / vector kit ([x, y, z, w])
export const qmul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
export const qinv = (q) => [-q[0], -q[1], -q[2], q[3]];
export const qnorm = (q) => { const l = Math.hypot(...q) || 1; return q.map((v) => v / l); };
export const qrot = (q, v) => { const p = qmul(qmul(q, [...v, 0]), qinv(q)); return [p[0], p[1], p[2]]; };
export const qangle = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])));
export function slerp(a, b, t) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  if (d < 0) { b = b.map((v) => -v); d = -d; }
  if (d > 0.9995) return qnorm(a.map((v, i) => v + (b[i] - v) * t));
  const o = Math.acos(d), s = Math.sin(o);
  return a.map((v, i) => (Math.sin((1 - t) * o) * v + Math.sin(t * o) * b[i]) / s);
}

/** Skeleton in its bind pose: joints parent-first, with world rotation / position (scale is uniform on these rigs). */
export function readSkeleton(doc) {
  const root = doc.getRoot();
  const skin = root.listSkins()[0];
  if (!skin) throw new Error('This model has no skeleton. Rig it first.');
  const joints = new Set(skin.listJoints());
  const parent = new Map();
  for (const n of root.listNodes()) for (const c of n.listChildren()) parent.set(c, n);
  const nodes = [];
  const visit = (n) => { nodes.push(n); n.listChildren().forEach(visit); };
  root.listScenes()[0].listChildren().forEach(visit);
  const rest = new Map(nodes.map((n) => [n, { r: qnorm(n.getRotation()), t: n.getTranslation(), s: n.getScale() }]));
  return { nodes, joints, parent, rest };
}

/** World rotation + position of every node for a set of local poses (falls back to the bind pose). */
export function solve(sk, pose = new Map()) {
  const out = new Map();
  for (const n of sk.nodes) {
    const l = { ...sk.rest.get(n), ...pose.get(n) };
    const p = out.get(sk.parent.get(n));
    if (!p) { out.set(n, { r: l.r, t: [...l.t], s: l.s[0] }); continue; }
    const v = qrot(p.r, l.t);
    out.set(n, { r: qnorm(qmul(p.r, l.r)), t: v.map((x, i) => p.t[i] + x * p.s), s: p.s * l.s[0] });
  }
  return out;
}

/** Semantic map. Limb chains run body → paw, spine hips → neck, tail base → tip. Cats face +Z; +X is their left. */
export function mapBones(sk) {
  const list = sk.nodes.filter((n) => sk.joints.has(n));
  const world = solve(sk);
  const up = (n) => { const a = []; for (let p = sk.parent.get(n); p && sk.joints.has(p); p = sk.parent.get(p)) a.push(p); return a; };
  const name = (n) => n.getName();
  const find = (re) => list.find((n) => re.test(name(n)));
  const head = find(/^head$/i), hips = find(/^hips?$/i), chest = find(/^chest$/i);
  if (!head || !hips) throw new Error('Could not find the head and hips bones.');
  const limb = (end, side) => {
    const toe = find(new RegExp(`^${end}Toe\\.?${side}$`, 'i')) ?? find(new RegExp(`^${end}Foot\\.?${side}$`, 'i'));
    if (!toe) throw new Error(`Could not find the ${end} ${side} paw.`);
    const own = new RegExp(`^(${end}|clavicle)`, 'i');
    return [toe, ...up(toe).filter((n) => own.test(name(n)))].reverse();
  };
  const legs = { frontL: limb('front', 'L'), frontR: limb('front', 'R'), rearL: limb('rear', 'L'), rearR: limb('rear', 'R') };
  const toHips = up(head).slice(0, up(head).indexOf(hips));
  const spine = toHips.reverse();
  if (!spine.length) throw new Error('The head is not connected to the hips.');
  const tailAll = list.filter((n) => /^tail/i.test(name(n)));
  const tail = tailAll.sort((a, b) => up(a).length - up(b).length);
  const ear = (side) => list.filter((n) => new RegExp(`^ear\\.?${side}`, 'i').test(name(n))).sort((a, b) => up(a).length - up(b).length);
  return { hips, chest, spine, head, jaw: find(/^jaw$/i), tail, earL: ear('L'), earR: ear('R'), legs, world };
}
/** three.js strips these characters from node names; pet.json uses the stripped form for pose tables. */
export const threeName = (n) => n.replace(/\s/g, '_').replace(/[[\].:/]/g, '');

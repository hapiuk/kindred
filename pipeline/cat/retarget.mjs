// Plays one cat's animation clips on another cat's skeleton, so a new cat needs no bought animations.
// Both skeletons are world-aligned in their bind pose, so each bone copies its counterpart's world-space turn away from
// bind. Spines and tails have different joint counts: those are sampled by distance along the chain. Paws are then put
// where the source cat's paws were (two-bone IK, scaled to the new legs), which removes sliding and floating.
import { qmul, qinv, qnorm, qrot, slerp, solve } from './skeleton.mjs';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(...a);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** shortest turn taking direction a to direction b */
const arc = (a, b) => {
  const u = mul(a, 1 / (len(a) || 1)), v = mul(b, 1 / (len(b) || 1)), d = dot(u, v);
  if (d < -0.9999) return [1, 0, 0, 0];
  return qnorm([...cross(u, v), 1 + d]);
};

/** Reads a glTF animation into a function: time → Map(node → {r, t}). */
export function sampler(anim) {
  const tracks = [];
  let duration = 0;
  for (const ch of anim.listChannels()) {
    const path = ch.getTargetPath(), s = ch.getSampler(), node = ch.getTargetNode();
    if (!node || (path !== 'rotation' && path !== 'translation')) continue;
    const input = s.getInput().getArray(), out = s.getOutput(), cubic = s.getInterpolation() === 'CUBICSPLINE';
    duration = Math.max(duration, input[input.length - 1]);
    const at = (i) => out.getElement(cubic ? i * 3 + 1 : i, []);
    tracks.push({ node, key: path === 'rotation' ? 'r' : 't', input, at, step: s.getInterpolation() === 'STEP' });
  }
  const pose = (time) => {
    const m = new Map();
    for (const { node, key, input, at, step } of tracks) {
      let lo = 0, hi = input.length - 1;
      if (time >= input[hi]) lo = hi;
      else while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (input[mid] <= time) lo = mid; else hi = mid; }
      let v = at(lo);
      if (!step && lo < input.length - 1 && time > input[lo]) {
        const w = (time - input[lo]) / (input[lo + 1] - input[lo]), b = at(lo + 1);
        v = key === 'r' ? slerp(qnorm(v), qnorm(b), w) : v.map((x, i) => x + (b[i] - x) * w);
      }
      if (!m.has(node)) m.set(node, {});
      m.get(node)[key] = key === 'r' ? qnorm(v) : v;
    }
    return m;
  };
  return { pose, duration };
}

/** distance along a chain, 0..1 */
function params(chain, world) {
  const d = [0];
  for (let i = 1; i < chain.length; i++) d.push(d[i - 1] + len(sub(world.get(chain[i]).t, world.get(chain[i - 1]).t)));
  const total = d[d.length - 1] || 1;
  return d.map((v) => v / total);
}
const legLength = (leg, world) => { let l = 0; for (let i = 1; i < leg.length; i++) l += len(sub(world.get(leg[i]).t, world.get(leg[i - 1]).t)); return l; };

export function makeRetarget(src, sm, dst, dm) {
  const S = sm.world, D = dm.world;
  const turn = (w, n) => qmul(w.get(n).r, qinv(S.get(n).r)); // source world turn away from bind
  const chain = (sc, dc) => {
    const sp = params(sc, S), dp = params(dc, D);
    return dc.map((node, i) => {
      let k = 0; while (k < sp.length - 2 && sp[k + 1] < dp[i]) k++;
      const w = sp.length < 2 ? 0 : Math.min(1, Math.max(0, (dp[i] - sp[k]) / (sp[k + 1] - sp[k] || 1)));
      return [node, (sw) => (sp.length < 2 ? turn(sw, sc[0]) : slerp(turn(sw, sc[k]), turn(sw, sc[k + 1]), w))];
    });
  };
  const rules = new Map([
    ...chain([sm.hips, ...sm.spine, sm.head], [dm.hips, ...dm.spine, dm.head]),
    ...(sm.tail.length && dm.tail.length ? chain(sm.tail, dm.tail) : []),
  ]);
  const legs = [];
  for (const k of ['frontL', 'frontR', 'rearL', 'rearR']) {
    const a = sm.legs[k], b = dm.legs[k], upper = k[0] === 'f' ? 4 : 3; // joints before the foot
    b.forEach((node, i) => rules.set(node, (sw) => turn(sw, a[i < upper ? i : Math.min(a.length - 1, i)])));
    // The paw is compared at the last joint both skeletons share the meaning of: the first one past the wrist / hock.
    legs.push({ a: a.slice(0, upper), ap: a[upper] ?? a[a.length - 1], b: b.slice(0, upper), bp: b[upper], scale: legLength(b.slice(0, upper + 1), D) / legLength(a.slice(0, upper + 1), S) });
  }
  for (const e of ['earL', 'earR']) dm[e].forEach((node, i) => { const s = sm[e][Math.min(i, sm[e].length - 1)]; if (s) rules.set(node, (sw) => turn(sw, s)); });
  if (sm.jaw && dm.jaw) rules.set(dm.jaw, (sw) => turn(sw, sm.jaw));
  const size = legs.reduce((s, l) => s + l.scale, 0) / 4;
  const order = dst.nodes.filter((n) => rules.has(n));

  /** one source pose → one target pose (local rotations; hips also get a translation) */
  return (srcPose, { plant = 1 } = {}) => {
    const sw = solve(src, srcPose);
    const pose = new Map();
    const world = new Map();
    const refresh = () => { const w = solve(dst, pose); for (const [k, v] of w) world.set(k, v); };
    const setWorld = (node, r) => {
      const p = world.get(dst.parent.get(node));
      pose.set(node, { ...pose.get(node), r: qnorm(qmul(qinv(p?.r ?? [0, 0, 0, 1]), r)) });
    };
    refresh();
    // Root motion and body height, scaled to the new cat.
    const hp = world.get(dst.parent.get(dm.hips)) ?? { r: [0, 0, 0, 1], t: [0, 0, 0], s: 1 };
    const goal = add(D.get(dm.hips).t, mul(sub(sw.get(sm.hips).t, S.get(sm.hips).t), size));
    pose.set(dm.hips, { t: mul(qrot(qinv(hp.r), sub(goal, hp.t)), 1 / hp.s) });
    // Parent-first, tracking world turns directly so each bone lands on its own target whatever its parents did.
    const wr = new Map();
    for (const n of dst.nodes) {
      const pr = wr.get(dst.parent.get(n)) ?? [0, 0, 0, 1];
      if (rules.has(n)) {
        const r = qnorm(qmul(rules.get(n)(sw), D.get(n).r));
        pose.set(n, { ...pose.get(n), r: qnorm(qmul(qinv(pr), r)) });
        wr.set(n, r);
      } else wr.set(n, qnorm(qmul(pr, dst.rest.get(n).r)));
    }
    if (plant > 0) for (const l of legs) {
      refresh();
      const want = add(D.get(l.bp).t, mul(sub(sw.get(l.ap).t, S.get(l.ap).t), l.scale));
      const goalAt = add(world.get(l.bp).t, mul(sub(want, world.get(l.bp).t), plant));
      // Cyclic descent over upper limb and elbow / knee only: small corrections spread over the leg, paw angle kept.
      const paw = world.get(l.b[l.b.length - 1]).r;
      for (let pass = 0; pass < 6; pass++) for (const j of [l.b.length - 2, l.b.length - 3]) {
        const node = l.b[j], at = world.get(node);
        const q = slerp([0, 0, 0, 1], arc(sub(world.get(l.bp).t, at.t), sub(goalAt, at.t)), 0.8);
        setWorld(node, qmul(q, at.r)); refresh();
        if (len(sub(world.get(l.bp).t, goalAt)) < 1e-4) break;
      }
      setWorld(l.b[l.b.length - 1], paw);
    }
    return pose;
  };
}

/** Bakes a source clip onto the target document at a fixed rate. Constant channels are dropped to one key. */
export function bakeClip(doc, name, dst, retarget, clip, { fps = 24, times } = {}) {
  const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
  const frames = times ?? Array.from({ length: Math.max(2, Math.round(clip.duration * fps) + 1) }, (_, i, ) => Math.min(clip.duration, i / fps));
  const poses = frames.map((t) => retarget(clip.pose(t)));
  const anim = doc.createAnimation(name);
  const input = doc.createAccessor(`${name}-t`).setType('SCALAR').setArray(new Float32Array(frames)).setBuffer(buffer);
  for (const node of dst.nodes) for (const [key, path, type, n] of [['r', 'rotation', 'VEC4', 4], ['t', 'translation', 'VEC3', 3]]) {
    if (!poses.some((p) => p.get(node)?.[key])) continue;
    const data = new Float32Array(poses.length * n);
    let last = null;
    poses.forEach((p, i) => {
      let v = p.get(node)?.[key] ?? dst.rest.get(node)[key];
      if (key === 'r' && last && v.reduce((s, x, k) => s + x * last[k], 0) < 0) v = v.map((x) => -x);
      last = v; data.set(v, i * n);
    });
    const out = doc.createAccessor(`${name}-${node.getName()}-${key}`).setType(type).setArray(data).setBuffer(buffer);
    const s = doc.createAnimationSampler().setInput(input).setOutput(out).setInterpolation('LINEAR');
    anim.addSampler(s).addChannel(doc.createAnimationChannel().setTargetNode(node).setTargetPath(path).setSampler(s));
  }
  return anim;
}

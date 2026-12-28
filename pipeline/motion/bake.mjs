// Writes movements onto a cat. Used by the command below and by the new-cat pipeline (bakeMotions).
//   node pipeline/motion/bake.mjs pets/minka/model.glb [out.glb] [--only walk,run]
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { openGlb, qangle, slerp, qnorm } from '../cat/skeleton.mjs';
import { Body } from './body.mjs';
import * as LIB from './clips.mjs';
import { EYE_MORPHS, lidWeights } from './eyes.mjs';

const FPS = 30;
/** Where a joint turns faster than a relaxed cat would, spread the turn over the neighbouring frames. Everything else is untouched. */
function soften(poses, limit) {
  const n = poses.length, K = 4, g = Array.from({ length: K * 2 + 1 }, (_, i) => Math.exp(-(((i - K) / 2) ** 2) / 2));
  for (let round = 0; round < 3; round++) for (const node of poses[0].keys()) {
    const q = poses.map((p) => p.get(node).r); if (!q[0]) continue;
    const v = q.map((x, i) => i ? qangle(x, q[i - 1]) * 57.3 : 0), hot = v.map((x, i) => Math.min(1, Math.max(0, (Math.max(x / limit, i > 1 ? Math.abs(x - v[i - 1]) / (limit * 0.4) : 0) - 0.8) / 0.4)));
    if (!hot.some((h) => h > 0)) continue;
    const need = hot.map((_, i) => { let m = 0; for (let k = -5; k <= 5; k++) m = Math.max(m, (hot[i + k] ?? 0) * (1 - Math.abs(k) / 6)); return m * Math.min(1, i / 4, (n - 1 - i) / 4); });
    q.forEach((x, i) => { if (!need[i]) return; const s = [0, 0, 0, 0]; for (let k = -K; k <= K; k++) { const y = q[Math.min(n - 1, Math.max(0, i + k))], d = y.reduce((a, c, j) => a + c * x[j], 0) < 0 ? -1 : 1; y.forEach((c, j) => { s[j] += c * d * g[k + K]; }); } poses[i].get(node).r = slerp(x, qnorm(s), need[i]); });
  }
}
export function bakeMotions(doc, { only, log = () => {} } = {}) {
  const body = new Body(doc), root = doc.getRoot(), buffer = root.listBuffers()[0] ?? doc.createBuffer();
  const gone = new Set(); // old clips and the data only they used
  for (const a of root.listAnimations()) { for (const s of a.listSamplers()) { gone.add(s.getInput()); gone.add(s.getOutput()); } a.dispose(); }
  for (const a of gone) a?.dispose();
  const report = {};
  for (const clip of LIB.library(body)) {
    if (only && !only.includes(clip.name)) continue;
    const n = Math.max(2, Math.round(clip.dur * FPS) + 1), times = Float32Array.from({ length: n }, (_, i) => clip.dur * i / (n - 1));
    let miss = 0, leg = ''; let warm = null; const poses = Array.from(times, (t, i) => { const p = clip.loop && i === n - 1 ? null : body.pose(clip.at(t, body), warm); warm = body.last; if (body.last.miss > miss) { miss = body.last.miss; leg = `${body.last.leg} at ${t.toFixed(2)}`; } return p; }); if (clip.loop) poses[n - 1] = poses[0]; if (!clip.speed) soften(poses, clip.quick ? 60 : 18);
    const anim = doc.createAnimation(clip.name).setExtras({ kindred: 1, loop: !!clip.loop, from: clip.from ?? 'stand', to: clip.to ?? clip.from ?? 'stand', speed: clip.speed ? +(clip.speed * body.L / body.height).toFixed(4) : 0, ...(clip.mark ? { mark: clip.mark } : {}), ...(clip.scene ? { scene: 1 } : {}),
      ...(clip.rim ? { travel: Array.from(times, (t) => +(clip.at(t, body).go * body.L / body.height).toFixed(4)), rim: +((body.frontZ + clip.rim.z * body.L) / body.height).toFixed(4), rimHeight: +(clip.rim.y * body.L / body.height).toFixed(4) } : {}) });
    const input = doc.createAccessor(`${clip.name}-t`).setType('SCALAR').setArray(times).setBuffer(buffer);
    for (const node of body.sk.nodes) for (const [key, path, type, w] of [['r', 'rotation', 'VEC4', 4], ['t', 'translation', 'VEC3', 3], ['s', 'scale', 'VEC3', 3]]) {
      if (!poses.some((p) => p.get(node)?.[key])) continue;
      const data = new Float32Array(n * w); let last = null;
      poses.forEach((p, i) => { let v = p.get(node)?.[key] ?? body.sk.rest.get(node)[key]; if (key === 'r' && last && v.reduce((s, x, k) => s + x * last[k], 0) < 0) v = v.map((x) => -x); last = v; data.set(v, i * w); });
      const s = doc.createAnimationSampler().setInput(input).setOutput(doc.createAccessor(`${clip.name}-${node.getName()}-${key}`).setType(type).setArray(data).setBuffer(buffer)).setInterpolation('LINEAR');
      anim.addSampler(s).addChannel(doc.createAnimationChannel().setTargetNode(node).setTargetPath(path).setSampler(s));
    }
    const eyes = root.listNodes().find((n) => n.getName() === 'Eyes');
    if (eyes) {
      const w = new Float32Array(n * EYE_MORPHS.length);
      times.forEach((t, i) => { const p = clip.at(clip.loop && i === n - 1 ? 0 : t, body), [half, shut] = lidWeights(Math.min(1, Math.max(0, p.ey ?? 0))); w.set([half, shut, half, shut, 0, 0, Math.min(1, Math.max(0, p.pd ?? 0.45))], i * EYE_MORPHS.length); });
      const s = doc.createAnimationSampler().setInput(input).setOutput(doc.createAccessor(`${clip.name}-eyes`).setType('SCALAR').setArray(w).setBuffer(buffer)).setInterpolation('LINEAR');
      anim.addSampler(s).addChannel(doc.createAnimationChannel().setTargetNode(eyes).setTargetPath('weights').setSampler(s));
    }
    report[clip.name] = { dur: clip.dur, miss: +miss.toFixed(3), leg }; log(clip, report[clip.name]);
  }
  return report;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), o = args.indexOf('--only'), only = o >= 0 ? args.splice(o, 2)[1].split(',') : undefined;
  const [file, out = file] = args, { doc, io } = await openGlb(file);
  bakeMotions(doc, { only, log: (c, r) => console.log(`${c.name.padEnd(14)} ${r.dur.toFixed(1)} s ${c.loop ? 'loop' : 'once'}${r.miss > 0.02 ? `  paw out of reach by ${r.miss} (${r.leg})` : ''}`) });
  await io.write(out, doc); console.log(`${out}: ${(fs.statSync(out).size / 1048576).toFixed(1)} MB`);
}

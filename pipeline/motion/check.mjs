// Measures a baked cat: node pipeline/motion/check.mjs <model.glb>. Fails on anything a person would see as a glitch.
import { openGlb, solve, qangle } from '../cat/skeleton.mjs';
import { sampler } from '../cat/retarget.mjs';
import { Body, LEGS } from './body.mjs';
const { doc } = await openGlb(process.argv[2]), b = new Body(doc), S = 0.52 / b.height, FPS = 30; // app metres
const clips = doc.getRoot().listAnimations().map((a) => ({ name: a.getName(), x: a.getExtras(), ...sampler(a) })), ends = {}, bad = [];
const LIVELY = /climb_out|run|trot|pounce|leap|startle|shake|scratch_ear|bat|hiss|reach|back_play/;
for (const c of clips) {
  const n = Math.round(c.duration * FPS), P = [], W = [];
  for (let i = 0; i <= n; i++) { P.push(c.pose(c.duration * i / n)); W.push(solve(b.sk, P[i])); }
  let pop = 0, who = '', jerk = 0, jw = '';
  for (let i = 1; i <= n; i++) for (const [node, p] of P[i]) { if (!p.r) continue; const d = qangle(p.r, P[i - 1].get(node).r) * 57.3; if (d > pop) { pop = d; who = `${node.getName()} ${(i / FPS).toFixed(2)}s`; }
    if (i > 1) { const e = Math.abs(d - qangle(P[i - 1].get(node).r, P[i - 2].get(node).r) * 57.3); if (e > jerk) { jerk = e; jw = `${node.getName()} ${(i / FPS).toFixed(2)}s`; } } }
  let sink = 0, sw = ''; for (let i = 0; i <= n; i += Math.max(1, Math.round(n / 24))) { const m = b.mats(W[i]); for (const g of ['core', 'breast', 'head', 'tail', ...LEGS.map((l) => `${l}-paw`)]) { const y = b.low(m, g, 0.03) * S; if (y < sink) { sink = y; sw = `${g} ${(i / FPS).toFixed(2)}s`; } } }
  for (let i = 0; i <= n; i++) for (const l of LEGS) for (const j of ['mid', 'low']) { const node = b.legs[l][j], y = (W[i].get(node).t[1] - b.floor) * S; if (y < Math.min(sink, -0.008)) { sink = y - 0.008; sw = `${node.getName()} joint ${(i / FPS).toFixed(2)}s`; } }
  let slide = 0; if (c.x.speed) for (const l of LEGS) { const f = b.legs[l].foot, y0 = Math.min(...W.map((w) => w.get(f).t[1])); for (let i = 1; i <= n; i++) { const a = W[i - 1].get(f).t, z = W[i].get(f).t; if (a[1] - y0 < 0.012 * b.L && z[1] - y0 < 0.012 * b.L) slide = Math.max(slide, Math.abs((z[2] - a[2]) * S * FPS + c.x.speed * 0.52)); } }
  (ends[c.x.from] ??= []).push([c.name + ' start', P[0]]); (ends[c.x.to] ??= []).push([c.name + ' end', P[n]]);
  const lim = c.x.speed && !/run|trot/.test(c.name) ? [46, 28] : LIVELY.test(c.name) ? [75, 45] : [22, 9], why = [];
  if (pop > lim[0]) why.push(`fast ${pop.toFixed(0)}° (${who})`); if (jerk > lim[1]) why.push(`jerk ${jerk.toFixed(0)}° (${jw})`);
  if (sink < -0.015) why.push(`through floor ${(sink * 100).toFixed(1)} cm (${sw})`); if (slide > Math.max(0.12, c.x.speed * 0.52 * 0.14)) why.push(`paw slides ${slide.toFixed(2)} m/s`);
  if (c.x.loop) { let g = 0; for (const [k, p] of P[0]) if (p.r) g = Math.max(g, qangle(p.r, P[n].get(k).r) * 57.3); if (g > 0.5) why.push(`loop gap ${g.toFixed(1)}°`); }
  if (why.length) bad.push(`${c.name}: ${why.join(', ')}`);
}
for (const [pose, all] of Object.entries(ends)) { const list = all.filter(([k]) => !/walk|run|trot|stroll|prowl|stalk|knead|back_play/.test(k)); if (!list.length) continue; const ref = list.find(([k]) => /idle start|^sleep start/.test(k)) ?? list[0]; for (const [k, p] of list) { let g = 0; for (const [node, q] of p) if (q.r) g = Math.max(g, qangle(q.r, ref[1].get(node)?.r ?? q.r) * 57.3); if (g > 4) bad.push(`${k} does not meet "${pose}" (${g.toFixed(0)}°)`); } }
console.log(`${process.argv[2]}: ${clips.length} movements, ${bad.length ? `${bad.length} to fix\n  ${bad.join('\n  ')}` : 'all clean'}`); process.exitCode = bad.length ? 1 : 0;

// Turns a short list of key poses into smooth motion. Values ease through the keys without overshooting (monotone cubic), and
// parts of the body are allowed to lead or trail so that nothing moves in lockstep.
import { CHANNELS } from './body.mjs';

const lagOf = (c) => /^h[pYr]$|^e/.test(c) ? -0.05 : /^c[pyr]$|^n[py]$/.test(c) ? 0.03 : /^t[ey]/.test(c) ? 0.1 : 0;

/** keys: [[time, {channels}], ...]; each key keeps every value the one before it had. */
export function curve(keys, { loop = false, start = {} } = {}) {
  let held = { ...start };
  const full = keys.map(([t, v]) => [t, (held = { ...held, ...v })]);
  const used = [...new Set(full.flatMap(([, v]) => Object.keys(v)))];
  for (const c of used) if (!(c in CHANNELS)) throw new Error(`Unknown channel ${c}`);
  const T = full.map(([t]) => t), dur = T.at(-1), tracks = {};
  for (const c of used) {
    const v = full.map(([, k]) => k[c] ?? 0), n = v.length, d = [], m = new Array(n).fill(0);
    if (loop && Math.abs(v[0] - v[n - 1]) > 1e-6) v[n - 1] = v[0];
    for (let i = 0; i < n - 1; i++) d.push((v[i + 1] - v[i]) / (T[i + 1] - T[i]));
    const slope = (a, b, ha, hb) => a * b <= 0 ? 0 : (3 * (ha + hb)) / ((2 * hb + ha) / a + (hb + 2 * ha) / b);
    for (let i = 1; i < n - 1; i++) m[i] = slope(d[i - 1], d[i], T[i] - T[i - 1], T[i + 1] - T[i]);
    if (loop && n > 2) m[0] = m[n - 1] = slope(d[n - 2], d[0], T[n - 1] - T[n - 2], T[1] - T[0]);
    tracks[c] = (t) => {
      let i = 0; while (i < n - 2 && t > T[i + 1]) i++;
      const h = T[i + 1] - T[i], s = Math.min(1, Math.max(0, (t - T[i]) / h)), s2 = s * s, s3 = s2 * s;
      return (2 * s3 - 3 * s2 + 1) * v[i] + (s3 - 2 * s2 + s) * h * m[i] + (-2 * s3 + 3 * s2) * v[i + 1] + (s3 - s2) * h * m[i + 1];
    };
  }
  const wrap = (t) => loop ? ((t % dur) + dur) % dur : Math.min(dur, Math.max(0, t));
  const edge = (t) => loop ? 1 : Math.min(1, t / 0.35, (dur - t) / 0.35); // lead and trail fade out at the ends, so clips join up
  return {
    dur,
    at: (t, delay = 0) => { const o = {}, e = Math.max(0, edge(t)); for (const c of used) o[c] = tracks[c](wrap(t - (lagOf(c) + delay) * e)); return o; },
  };
}
export const sum = (a, b, k = 1) => { const o = { ...a }; for (const c in b) o[c] = (o[c] ?? 0) + b[c] * k; return o; };
export const blend = (a, b, w) => { const o = {}; for (const c of new Set([...Object.keys(a), ...Object.keys(b)])) o[c] = (a[c] ?? 0) + ((b[c] ?? 0) - (a[c] ?? 0)) * w; return o; };
/** 0 → 1 → 1 → 0 window */
export const gate = (t, a, b, f = 0.25) => { const s = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); }; return s((t - a) / f) * s((b - t) / f); };
/** Organic drift that repeats exactly every dur seconds. */
const swell = (w, seed) => Math.sin(w + seed) * 0.55 + Math.sin(2 * w + seed * 2.3 + 1) * 0.3 + Math.sin(3 * w + seed * 4.1 + 2) * 0.15;
export const drift = (t, dur, seed = 0) => swell(2 * Math.PI * t / dur, seed) - swell(0, seed); // starts and ends at 0, so clips join
export const wave = (t, hz, phase = 0) => Math.sin(2 * Math.PI * (t * hz + phase));

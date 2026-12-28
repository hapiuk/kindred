// Walking, trotting, galloping and stalking. Timing comes from measured cats, not from guesswork:
//  walk   766 ms per stride, paw on the ground 70 % of it (Trank, Chen & Smith 1996)
//  order  left hind, left fore, right hind, right fore, a quarter stride apart (Bishop, Pai & Schmitt 2008)
//  stalk  same rhythm, hips 30 % lower, head level with the back, joints folding more in the air (Trank et al. 1996)
//  trot   diagonal pairs, back almost still, head fixed; gallop: back rounds as the hind paws swing under, then stretches
//         (Muybridge, Animal Locomotion plate 718, 1887)
import { sum } from './timeline.mjs';
const TAU = Math.PI * 2, ss = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
const bump = (x, a, b) => x <= a || x >= b ? 0 : Math.sin(Math.PI * (x - a) / (b - a)) ** 2;

/** one paw through one stride. u = 0 is touch-down. */
function step(front, u, g) {
  const D = front ? g.dutyF ?? g.duty : g.dutyR ?? g.duty, travel = g.stride * D, ahead = (front ? g.aheadF : g.aheadR) ?? 0.5, z0 = travel * ahead;
  const lift = front ? g.liftF : g.liftR, fold = g.fold ?? 1;
  if (u < D) {
    const s = u / D, off = ss((s - 0.72) / 0.28); // heel peels off before the toes do
    return front ? { z: z0 - travel * s, y: 0.018 * off, m: -10 * (1 - ss(s / 0.2)) + 26 * off, f: 20 * off }
      : { z: z0 - travel * s, y: 0.018 * off, m: -12 * (1 - ss(s / 0.35)) + 34 * off, f: 26 * off };
  }
  const s = (u - D) / (1 - D), k = travel / (D / (1 - D)) / 3; // carry the ground speed out of and into the swing
  const s2 = s * s, s3 = s2 * s, za = z0 - travel, zb = z0;
  const z = (2 * s3 - 3 * s2 + 1) * za + (s3 - 2 * s2 + s) * -k + (-2 * s3 + 3 * s2) * zb + (s3 - s2) * -k;
  const y = lift * Math.sin(Math.PI * s ** (front ? 0.85 : 0.8)) ** 1.15 + 0.018 * (1 - ss(s / 0.2));
  return front ? { z, y, m: 26 * (1 - ss(s / 0.55)) + 40 * fold * bump(s, 0, 0.9) - 10 * ss((s - 0.62) / 0.38), f: 20 * (1 - ss(s / 0.5)) + 46 * fold * bump(s, 0, 0.85) - 8 * bump(s, 0.7, 1.1) }
    : { z, y, m: 34 * (1 - ss(s / 0.45)) + 12 * fold * bump(s, 0, 0.6) - 12 * ss((s - 0.5) / 0.5), f: 26 * (1 - ss(s / 0.3)) + 38 * fold * bump(s, 0, 0.75) - 8 * bump(s, 0.7, 1.1) };
}

export function gait(name, g) {
  return {
    name, dur: g.dur, loop: true, from: 'stand', speed: g.stride / g.dur,
    at(t) {
      const p = { ...g.pose }, ph = ((t / g.dur) % 1 + 1) % 1;
      for (const [l, o] of Object.entries(g.phase)) {
        const s = step(l[0] === 'f', ((ph - o) % 1 + 1) % 1, g);
        for (const c in s) p[`${l}.${c}`] = (p[`${l}.${c}`] ?? 0) + s[c];
      }
      return sum(p, g.body(ph, (n, off = 0) => Math.sin(TAU * (n * ph + off))));
    },
  };
}

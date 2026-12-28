// The movement library. Every cat plays exactly these; nothing here names a bone or a cat.
import * as P from './poses.mjs';
import { CHANNELS } from './body.mjs';
import { curve, sum, blend, gate, drift, wave } from './timeline.mjs';
import { gait } from './gaits.mjs';
const { both, leg, tail } = P;
export const POSES = { stand: P.STAND, sit: P.SIT, loaf: P.LOAF, sphinx: P.SPHINX, side: P.SIDE, curl: P.CURL, back: P.BACK };
const ZERO = { ...CHANNELS };
const ss = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };

/** A movement from hand-set moments. It opens in `from` and closes in `to`; keys sit in between. extra(t) adds finer motion. */
function act(name, from, to, dur, keys, extra) {
  const c = curve([[0, {}], ...keys, [dur, { ...ZERO, ...POSES[to] }]], { start: { ...ZERO, ...POSES[from] } });
  return { name, dur, from, to, at: (t) => extra ? sum(c.at(t), extra(t)) : c.at(t) };
}
/** A resting loop: one pose, breathing, and small movements that never line up. Keys are changes from the pose. */
function rest(name, pose, dur, breaths, depth, keys, extra) {
  const base = { ...ZERO, ...POSES[pose] }, c = curve([[0, {}], ...keys.map(([t, v]) => [t, Object.fromEntries(Object.entries(v).map(([k, x]) => [k, (base[k] ?? 0) + x]))]), [dur, base]], { start: base, loop: true });
  return { name, dur, loop: true, from: pose, at: (t) => { // breathing in takes less time than breathing out
    const x = (t * breaths / dur) % 1, b = x < 0.4 ? ss(x / 0.4) : 1 - ss((x - 0.4) / 0.5);
    return sum(sum(c.at(t), { br: depth * b, cp: -b * depth * 14 }), extra?.(t) ?? {}); } };
}
const sway = (t, dur, a, s = 0) => ({ ty0: a * 0.4 * drift(t, dur, s), ty1: a * (drift(t - 0.25, dur, s) - drift(-0.25, dur, s)), ty2: a * 1.7 * drift(t - 0.5, dur, s) - a * 1.7 * drift(-0.5, dur, s) });
const flick = (t, at, a = 26) => { const g = gate(t, at, at + 0.7, 0.16); return { ty2: a * g * Math.sin((t - at) * 15), ty1: a * 0.35 * g * Math.sin((t - at) * 15 + 0.9) }; };
const ear = (t, at, side = 'l', a = 26) => ({ [`e${side}`]: a * gate(t, at, at + 0.26, 0.09), eb: a * 0.3 * gate(t, at, at + 0.26, 0.09) });
const all = (...o) => o.reduce((a, b) => sum(a, b), {});

// ------------------------------------------------------------------ getting about
const LATERAL = { rl: 0, fl: 0.25, rr: 0.5, fr: 0.75 };
const walkBody = (k, headUp = 0) => (ph, w) => ({
  hy: 0.012 * k * w(2, 0.05), pr: 2.6 * k * w(1, 0.1), py: 4 * k * w(1, 0.02), cy: -3 * k * w(1, 0.06), cr: -2.2 * k * w(1, -0.12), cp: 1 * k * w(2, 0.2),
  hx: 0.018 * k * w(1, 0.12), hp: headUp + 1.2 * k * w(2, 0.45), ty0: 5 * k * w(1, -0.05), ty1: 9 * k * w(1, -0.17), ty2: 15 * k * w(1, -0.32), te2: 5 * k * w(2, -0.3),
});
const move = [
  gait('walk', { dur: 0.77, duty: 0.68, stride: 1.34, liftF: 0.17, liftR: 0.12, aheadF: 0.56, aheadR: 0.5, phase: LATERAL, pose: { ...P.STAND, hy: -0.1, hp: 1, ...both('f', { x: -0.075 }), ...both('r', { x: -0.075 }), ...tail([-20, 4, 38]) }, body: walkBody(1) }),
  gait('stroll', { dur: 1.07, duty: 0.72, stride: 1.1, liftF: 0.13, liftR: 0.09, aheadF: 0.56, aheadR: 0.5, phase: LATERAL, pose: { ...P.STAND, hy: -0.06, hp: 3, ...both('f', { x: -0.07 }), ...both('r', { x: -0.07 }), ...tail([-34, -20, 26]) }, body: walkBody(1.15) }),
  // tail high: the contented walk towards somebody it likes
  gait('walk_happy', { dur: 0.8, duty: 0.68, stride: 1.32, liftF: 0.19, liftR: 0.13, aheadF: 0.56, aheadR: 0.5, phase: LATERAL, pose: { ...P.STAND, hy: -0.095, hp: -5, ...both('f', { x: -0.075 }), ...both('r', { x: -0.075 }), ...tail([58, 86, 122]) }, body: walkBody(1) }),
  gait('prowl', { dur: 1.15, duty: 0.72, stride: 1.05, liftF: 0.13, liftR: 0.11, fold: 1.25, aheadF: 0.58, aheadR: 0.52, phase: { rl: 0, fl: 0.29, rr: 0.5, fr: 0.79 }, pose: { ...P.STAND, hy: -0.33, pp: -2, cp: 5, hp: 2, np: 14, ...both('f', { x: -0.04, z: 0.06, o: 8 }), ...both('r', { x: -0.04, z: 0.1, m: -10, o: 8 }), ...tail([-24, -10, -2]), eb: -6 },
    body: (ph, w) => ({ pr: 2.2 * w(1, 0.1), py: 3 * w(1, 0.02), cy: -2.5 * w(1, 0.06), cr: -3.4 * w(1, -0.12), hy: 0.008 * w(2, 0.05), ty2: 10 * w(1, -0.3) }) }),
  gait('trot', { dur: 0.46, duty: 0.46, stride: 2.15, liftF: 0.2, liftR: 0.17, aheadF: 0.55, aheadR: 0.48, phase: { rl: 0, fr: 0.02, rr: 0.5, fl: 0.52 }, pose: { ...P.STAND, hy: -0.09, hp: -1, ...both('f', { x: -0.08 }), ...both('r', { x: -0.08 }), ...tail([-22, -2, 20]) },
    body: (ph, w) => ({ hy: 0.022 * w(2, -0.12), pr: 1.6 * w(1, 0.1), py: 3 * w(1, 0.04), cy: -3 * w(1, 0.08), hp: 0.8 * w(2, 0.2), ty1: 6 * w(1, -0.2), ty2: 11 * w(1, -0.35), te2: 6 * w(2, -0.4) }) }),
  // Right-lead gallop: hind paws land almost together, then the front paws one after the other, then all four are off the ground, gathered.
  gait('run', { dur: 0.44, dutyF: 0.26, dutyR: 0.27, stride: 3.7, liftF: 0.26, liftR: 0.24, aheadF: 0.55, aheadR: 0.6, phase: { rl: 0, rr: 0.09, fl: 0.42, fr: 0.55 }, pose: { ...P.STAND, hy: -0.12, hp: 0, ...both('f', { x: -0.07 }), ...both('r', { x: -0.04 }), ...tail([-8, 4, 18]), eb: 10 },
    body: (ph, w) => { // rounded as the hind paws reach under (just before 0), long just after they push off (about 0.4)
      const r = Math.cos(Math.PI * 2 * (ph - 0.93)); return { pp: -15 * r - 1, cp: 13 * r + 3 * w(1, 0.55), hy: 0.055 * w(1, -0.06), hz: 0.05 * -r, np: -5 * r, hp: 1.5 * w(1, 0.2), te0: 14 * w(1, -0.1), te1: 12 * w(1, -0.22), te2: 18 * w(1, -0.36) }; } }),
];
/** stepping round on the spot: each paw picks up in turn */
const turn = (name, s) => act(name, 'stand', 'stand', 1.0, [[0.25, { hY: 26 * s, cy: 9 * s, py: 2 * s, hy: -0.06 }], [0.6, { hY: 18 * s, cy: 5 * s, py: 5 * s, ty1: -16 * s, ty2: -26 * s }]],
  (t) => { const o = {}; for (const [l, a] of [['fl', 0.12], ['rr', 0.32], ['fr', 0.5], ['rl', 0.68]]) { const g = gate(t, a, a + 0.28, 0.13); Object.assign(o, leg(l, { y: 0.12 * g, m: (l[0] === 'f' ? 38 : 16) * g, f: 26 * g })); } return o; });

// ------------------------------------------------------------------ on its feet
const stand = [
  rest('idle', 'stand', 9, 4, 0.016, [[1.6, { hY: 6, hx: 0.02, pr: 1.6, hp: 1 }], [3.0, { hY: 8, hx: 0.03, pr: 2.4, hp: 2 }], [3.5, { hY: -10, hp: -2, hx: 0.02, pr: 1.4 }], [5.4, { hY: -13, hp: -1, hx: -0.025, pr: -2 }], [6.8, { hY: -4, hp: 3, hx: -0.03, pr: -2.4 }], [8, { hY: 2, hp: 1, hx: -0.01, pr: -0.6 }]],
    (t) => all(sway(t, 9, 13), ear(t, 2.1, 'l'), ear(t, 5.9, 'r', 30), flick(t, 6.4, 14), { cy: 2 * drift(t, 9, 3), hz: 0.008 * drift(t, 9, 5) })),
  act('look_around', 'stand', 'stand', 6, [[0.5, { hY: 42, hp: -6, cy: 9, hr: -3 }], [1.7, { hY: 47, hp: -4, cy: 11 }], [2.2, { hY: 14, hp: -12, cy: 3, hr: 0 }], [2.7, { hY: -46, hp: -5, cy: -10, hr: 4 }], [4.2, { hY: -50, hp: 1, cy: -11 }], [4.9, { hY: -14, hp: -14, cy: -3, hr: 0 }], [5.4, { hY: -6, hp: -6 }]],
    (t) => all(sway(t, 6, 15, 1), ear(t, 1.1, 'r'), ear(t, 3.5, 'l'), { eb: -8 * gate(t, 0.4, 5.2, 0.3), br: 0.012 * wave(t, 0.45) })),
  // nose to the ground in short bursts, creeping the head along the trail
  act('sniff', 'stand', 'stand', 4.6, [[0.7, { hy: -0.12, pp: 7, cp: 17, np: 22, hp: 38, 'fl.z': 0.06, 'fl.o': 8, 'fr.o': 8 }], [1.5, { hY: 13, hp: 40 }], [2.2, { hY: 3, hp: 34, cp: 15 }], [2.9, { hY: -15, hp: 41, cp: 18 }], [3.5, { hY: -8, hp: 32, cp: 10, np: 14 }], [4.0, { hY: -2, hp: 2, cp: 2, np: 2, pp: 2, hy: -0.05, 'fl.z': 0.06 }]],
    (t) => { const g = gate(t, 0.7, 3.4, 0.3), burst = 0.4 + 0.6 * Math.max(0, wave(t, 0.8)); return all(sway(t, 4.6, 16, 2), { hp: 2 * g * burst * wave(t, 5), eb: -8 * g, 'fl.y': 0.05 * gate(t, 0.25, 0.65, 0.18) + 0.05 * gate(t, 3.75, 4.3, 0.2) }); }),
  // Down on bent elbows at the bowl, head doing the work, a pause to chew
  act('eat', 'stand', 'stand', 5.2, [[0.6, { hy: -0.2, hz: -0.03, pp: 9, cp: 20, np: 20, hp: 34, ...both('f', { o: 14 }), ...tail([-34, -22, 6]) }], [2.3, { hp: 36 }], [2.7, { hp: 22, np: 14 }], [3.2, { hp: 23 }], [3.5, { hp: 37, np: 21 }], [4.5, { hp: 35 }]],
    (t) => { const bite = gate(t, 0.7, 2.35, 0.15) + gate(t, 3.45, 4.55, 0.15), chew = gate(t, 2.55, 3.35, 0.15); return all(sway(t, 5.2, 9), { hp: 4 * bite * wave(t, 3.1), np: 2.5 * bite * wave(t, 3.1, 0.12), hr: 5 * bite * wave(t, 1.55) + 5 * chew * wave(t, 1.4), j: 9 * bite * Math.max(0, wave(t, 3.1, 0.3)) + 6 * chew * Math.max(0, wave(t, 2.8)), eb: 7 * bite }); }),
  act('drink', 'stand', 'stand', 5, [[0.8, { hy: -0.2, hz: -0.02, pp: 7, cp: 19, np: 22, hp: 32, ...both('f', { o: 16 }), ...tail([-36, -26, 0]) }], [4.1, { hp: 33 }]],
    (t) => { const g = gate(t, 0.9, 4.05, 0.2); return all(sway(t, 5, 7), { hp: 1.5 * g * wave(t, 3.6), j: 7 * g * Math.max(0, wave(t, 3.6)), ...ear(t, 2.4, 'r') }); }),
  // Front first: paws walk out, chest sinks, rump high. Then the weight rolls forward and each back leg trails out behind.
  act('stretch', 'stand', 'stand', 6, [[0.45, { hz: -0.04, 'fl.z': 0.20, 'fl.y': 0 }], [0.8, { ...P.BOW, hp: -4 }], [1.35, { ...P.BOW, pp: 31, cp: 22, hp: -20, hz: -0.26 }], [2.3, { ...P.BOW, pp: 32, cp: 23, hp: -24, hz: -0.27, ...both('f', { z: 0.39, y: 0.02, m: -60, o: 6 }) }],
    [3.0, { hz: 0.06, hy: -0.04, pp: 0, cp: -6, hp: -10, ...both('f', { z: 0.1, m: 0, y: 0 }), ...both('r', { z: -0.04 }), ...tail([-4, 14, 30]) }], [3.4, { hz: 0.15, hy: -0.06, cp: -12, hp: -16 }], [4.5, { hz: 0.13, cp: -11, hp: -14 }], [5.2, { hz: 0.03, cp: -2, hp: -2, ...both('f', { z: 0.02 }) }]],
    (t) => { const a = gate(t, 3.05, 3.95, 0.3), b = gate(t, 4.05, 4.95, 0.3), q = gate(t, 1.2, 2.3, 0.3) * wave(t, 7) * 0.4; return all({ hp: q, eb: 22 * gate(t, 1.0, 2.5, 0.3) }, { 'fl.y': 0.05 * gate(t, 0.2, 0.55, 0.15) + 0.05 * gate(t, 2.5, 2.95, 0.2), 'fr.y': 0.05 * gate(t, 0.5, 0.85, 0.15) + 0.05 * gate(t, 2.65, 3.1, 0.2) },
      leg('rl', { z: -0.42 * a, y: 0.16 * a, m: 62 * a, f: 88 * a }), leg('rr', { z: -0.42 * b, y: 0.16 * b, m: 62 * b, f: 88 * b })); }),
  // the shake starts at the head and runs down to the tail
  act('shake', 'stand', 'stand', 2.2, [[0.3, { hp: 14, hy: -0.07, ...both('f', { x: 0.03 }), ...both('r', { x: 0.03 }) }], [1.5, { hp: 10 }], [1.8, { hp: -3, hy: -0.03 }]],
    (t) => { const g = (d) => gate(t, 0.25 + d, 1.35 + d, 0.22) * wave(t - d, 6); return { hr: 26 * g(0), hY: 6 * g(0.03), cr: 10 * g(0.1), pr: 8 * g(0.2), ty0: 14 * g(0.28), ty1: 22 * g(0.33), ty2: 30 * g(0.38), el: 26 * g(0.05), er: -26 * g(0.05), eo: 24 * gate(t, 0.25, 1.4, 0.2) }; }),
  act('meow', 'stand', 'stand', 2, [[0.4, { hp: -8, np: -4 }], [0.65, { hp: -24, np: -10, cp: -4 }], [1.2, { hp: -21 }], [1.6, { hp: -4, np: 0, cp: 0 }]],
    (t) => ({ j: 20 * gate(t, 0.55, 1.25, 0.18), te0: 34 * gate(t, 0.3, 1.8, 0.4), te1: 50 * gate(t, 0.35, 1.8, 0.4), te2: 40 * gate(t, 0.4, 1.8, 0.4), ty2: 8 * wave(t, 1), eb: 6 * gate(t, 0.6, 1.2, 0.2) })),
  // Greeting: tail straight up and quivering, front end bouncing off the floor to push its forehead into your hand, then a long lean
  act('greet', 'stand', 'stand', 5.4, [[0.5, { ...tail([62, 90, 120]), hp: -14, hy: -0.03 }], [0.85, { hy: -0.09, cp: 5, hp: -6 }], [1.15, { hy: -0.02, pp: -15, cp: -20, hp: 8, np: 6, ...both('f', { y: 0.15, z: 0.05, m: 42, f: 50 }) }], [1.5, { hy: -0.07, pp: 0, cp: 2, hp: -4, np: 0, ...both('f', { y: 0, z: 0, m: 0, f: 0 }) }],
    [2.1, { hr: 26, hY: 22, hp: -8, cy: 9, cr: -5, hx: 0.05, pr: -3 }], [2.7, { hr: 16, hY: 36, hp: -14, cy: 13, hx: 0.07 }], [3.3, { hr: -25, hY: -20, hp: -8, cy: -9, cr: 5, hx: -0.05, pr: 3 }], [3.9, { hr: -15, hY: -34, hp: -14, cy: -12, hx: -0.06 }], [4.6, { hr: 0, hY: 0, hp: -10, cy: 0, cr: 0, hx: 0, pr: 0 }]],
    (t) => all({ ty2: 9 * gate(t, 0.5, 4.8, 0.3) * wave(t, 8), ty1: 3 * gate(t, 0.5, 4.8, 0.3) * wave(t, 8, 0.2) }, { eb: 8 * gate(t, 1.9, 4.2, 0.4) }, knead(t, 1.7, 4.6, 1.3, 0.055))),
  // side rub along a leg or a door frame: cheek, shoulder, flank, tail wrapping last
  act('rub', 'stand', 'stand', 4, [[0.5, { hY: 16, hr: 20, hp: -4, ...tail([55, 80, 90]) }], [1.1, { hY: -10, hr: 34, hp: -12, cy: 8, cr: -9, hx: 0.09, np: -4 }], [1.8, { hY: -26, hr: 12, hp: -6, cy: -8, cr: -13, pr: -6, hx: 0.13 }], [2.6, { hY: -12, hr: 0, cy: -10, cr: -6, py: 9, pr: -12, hx: 0.12, ty0: 25, ty1: 45, ty2: 75 }], [3.3, { hY: 0, cy: 0, cr: 0, py: 2, pr: -2, hx: 0.03, ty0: 4, ty1: 8, ty2: 12, hp: 0 }]],
    (t) => ({ eb: 12 * gate(t, 0.8, 2.2, 0.3), 'fr.y': 0.06 * gate(t, 0.9, 1.25, 0.16), 'rl.y': 0.05 * gate(t, 2.0, 2.4, 0.18) })),
  act('hiss', 'stand', 'stand', 3.4, [[0.22, { ...P.ARCH, hp: 0 }], [0.5, { ...P.ARCH, cy: 10, hY: 8, py: -8, hz: -0.06 }], [1.4, { ...P.ARCH, cy: 14, hY: 10, py: -12, hz: -0.1, hp: 8 }], [2.3, { ...P.ARCH, cy: 8, hY: 5, py: -6, hz: -0.05, hp: 2, eb: 22 }]],
    (t) => ({ j: 26 * gate(t, 0.45, 1.5, 0.14), hp: 0.8 * gate(t, 0.3, 2, 0.2) * wave(t, 11), ty2: 6 * gate(t, 0.3, 2.4, 0.3) * wave(t, 6) })),
  act('startle', 'stand', 'stand', 2.2, [[0.08, { hy: -0.16, eb: -14 }], [0.24, { hy: 0.32, hz: -0.12, pp: -12, cp: 8, hp: -4, ...both('f', { y: 0.3, z: 0.06, m: 28, f: 20 }), ...both('r', { y: 0.27, z: 0, m: 16, f: 10 }), ...tail([30, 50, 70]) }], [0.42, { hy: -0.24, hz: -0.18, pp: 0, cp: 0, ...both('f', { y: 0, z: 0.02, x: 0.05, m: 0, f: 0 }), ...both('r', { y: 0, z: -0.02, x: 0.05, m: 0, f: 0 }) }], [1.3, { hy: -0.2, hp: -4, hY: 12, eb: -10 }], [1.8, { hY: 0, hz: -0.04, hy: -0.07, eb: 0, ...tail([-20, -10, 20]) }]]),
];
/** alternate paw presses; real cats take 1 to 2 seconds a paw, faster when excited */
function knead(t, a, b, hz, lift) { const g = gate(t, a, b, 0.3), o = {}; for (const [l, k] of [['fl', 0], ['fr', 0.5]]) { const up = Math.max(0, wave(t, hz, k)) ** 1.3 * g, push = Math.max(0, -wave(t, hz, k)) * g; o[`${l}.y`] = lift * up; o[`${l}.m`] = 34 * up; o[`${l}.f`] = 40 * up - 6 * push; o[`${l}.z`] = 0.03 * push; } o.cr = 3 * g * wave(t, hz, 0.5); return o; }

// ------------------------------------------------------------------ hunting and play
const crouch = { ...P.CROUCH, hp: -2, np: 8, eb: -8 };
const hunt = [
  // Low, eyes locked, hips winding side to side, then both back legs fire together and the front paws land first
  act('pounce', 'stand', 'stand', 3.2, [[0.45, crouch], [1.0, { ...crouch, hz: -0.05, pp: 7, hy: -0.31 }], [1.62, { ...crouch, hz: -0.07, pp: 6, hy: -0.36 }], [1.8, { hy: -0.04, hz: 0.22, pp: -20, cp: -14, hp: 8, np: 4, ...both('f', { y: 0.30, z: 0.38, m: 24, f: 20, o: 0 }), ...both('r', { z: -0.06, m: 34, f: 30, o: 0 }), ...tail([-10, 10, 30]) }], [1.98, { hy: 0.2, hz: 0.36, pp: 14, cp: 18, hp: 22, ...both('f', { y: 0.14, z: 0.62, m: -14, f: -6 }), ...both('r', { y: 0.34, z: 0.12, m: 40, f: 40 }), ...tail([18, 32, 44]) }], [2.12, { hy: -0.07, pp: 18, cp: 20, hp: 34, np: 12, ...both('f', { y: 0, z: 0.56, m: -8, f: 0 }), ...both('r', { y: 0.16, z: 0.34, m: 10, f: 14 }) }], [2.28, { hy: -0.28, hz: 0.34, pp: 4, cp: 14, hp: 36, ...both('r', { y: 0, z: 0.42, m: -10, f: 0 }) }], [2.6, { hp: 24, hy: -0.24, ...tail([-14, 0, 14]) }]],
    (t) => { const g = gate(t, 0.75, 1.62, 0.14); return { py: 6 * g * wave(t, 4.2), pr: 3 * g * wave(t, 4.2, 0.12), hx: 0.02 * g * wave(t, 4.2, 0.05), 'rl.y': 0.03 * g * Math.max(0, wave(t, 4.2)), 'rr.y': 0.03 * g * Math.max(0, -wave(t, 4.2)), ty2: 24 * gate(t, 0.5, 1.6, 0.2) * wave(t, 2.6), ty1: 9 * gate(t, 0.5, 1.6, 0.2) * wave(t, 2.6, -0.1), ...both('r', { y: 0.05 * gate(t, 2.62, 3.05, 0.2), z: 0 }), ...both('f', { y: 0.06 * gate(t, 2.7, 3.1, 0.18) }) }; }),
  { ...rest('stalk_wait', 'stand', 4, 2, 0.01, []), name: 'stalk_wait', at: (t) => sum(sum({ ...crouch }, sway(t, 4, 5)), { ty2: 20 * drift(t, 1.334, 1), py: 4 * gate(t, 2.2, 3.4, 0.3) * wave(t, 4), pr: 2 * gate(t, 2.2, 3.4, 0.3) * wave(t, 4, 0.1), hY: 2 * drift(t, 4, 2), br: 0.01 * wave(t, 0.5) }) },
  // two quick swipes with alternate paws, weight thrown onto the other one
  act('bat', 'stand', 'stand', 2.6, [[0.35, { hy: -0.13, hz: -0.05, cr: -7, cy: -6, hp: 10, hx: -0.03, ...leg('fl', { y: 0.20, z: 0.04, m: 48, f: 50 }) }], [0.52, leg('fl', { y: 0.36, z: 0.42, x: 0.12, m: 6, f: 10 })], [0.66, { cy: 10, ...leg('fl', { y: 0.08, z: 0.44, x: -0.2, m: 20, f: 30 }) }], [0.85, leg('fl', { y: 0.20, z: 0.12, x: -0.05, m: 48, f: 50 })], [1.0, leg('fl', { y: 0.32, z: 0.42, x: 0.1, m: 6, f: 10 })], [1.13, { hp: 16, ...leg('fl', { y: 0.05, z: 0.42, x: -0.18, m: 14, f: 22 }) }], [1.38, { cr: 7, cy: 6, hx: 0.03, ...leg('fl', { y: 0, z: 0, x: -0.05, m: 0, f: 0 }) }], [1.55, leg('fr', { y: 0.34, z: 0.38, x: 0.12, m: 8, f: 10 })], [1.7, { cy: -10, ...leg('fr', { y: 0.06, z: 0.42, x: -0.18, m: 16, f: 24 }) }], [2.1, { cr: 1, cy: 0, hx: 0, hp: 6, ...leg('fr', { y: 0, z: 0, x: -0.05, m: 0, f: 0 }) }]],
    (t) => ({ ty2: 22 * wave(t, 1.6) * gate(t, 0.2, 2.4, 0.3), ty1: 9 * wave(t, 1.6, -0.1) * gate(t, 0.2, 2.4, 0.3), eb: -8 * gate(t, 0.1, 2.3, 0.2) })),
  // up on the hind legs to clap something out of the air
  act('reach', 'stand', 'stand', 2.6, [[0.4, { hy: -0.26, pp: -8, cp: -6, hp: -24, ...both('r', { z: 0.12 }), ...tail([-6, 4, 16]) }], [0.75, { ...P.REAR, hp: -28, ...tail([-14, -4, 12]), ...both('f', { b: 1, x: 0.12, y: 0.30, z: 0.46, m: 20, f: 20 }) }], [0.95, both('f', { x: 0.10, y: 0.62, z: 0.66, m: 0, f: 0 })], [1.1, both('f', { x: -0.10, y: 0.52, z: 0.66, m: 24, f: 40 })], [1.45, { hp: -10, ...both('f', { x: -0.08, y: 0.32, z: 0.40, m: 40, f: 60 }) }], [1.95, { hy: -0.16, hz: 0, pp: 4, cp: 8, hp: 16, ...both('f', { b: 0, x: -0.03, y: 0, z: 0.06, m: 0, f: 0 }), ...both('r', { z: 0.08, x: 0, m: -4 }) }]],
    (t) => ({ ty1: 14 * wave(t, 1.3) * gate(t, 0.6, 1.9, 0.3), ty2: 22 * wave(t, 1.3, -0.12) * gate(t, 0.6, 1.9, 0.3), eb: -10 * gate(t, 0.2, 1.8, 0.2) })),
  // gather, look up, spring; the hop itself travels in the scene, so this only shapes the body
  act('leap', 'stand', 'stand', 1.5, [[0.42, { hy: -0.36, hz: -0.1, pp: -6, cp: -4, hp: -22, ...both('r', { z: 0.14, m: -14 }), ...tail([-4, 6, 18]) }], [0.6, { hy: 0.06, hz: 0.12, pp: -34, cp: -30, hp: -14, ...both('f', { b: 0, y: 0.6, z: 0.36, m: 40, f: 40 }), ...both('r', { z: -0.02, m: 36, f: 30 }), ...tail([-22, -8, 14]) }], [0.82, { hy: 0.1, pp: -6, cp: -4, hp: 4, ...both('f', { y: 0.34, z: 0.5, m: 4, f: 0 }), ...both('r', { y: 0.30, z: -0.1, m: 44, f: 50 }), ...tail([10, 24, 40]) }], [1.02, { hy: -0.02, hz: 0.04, pp: 12, cp: 14, hp: 12, ...both('f', { y: 0, z: 0.16, m: -8, f: 0 }), ...both('r', { y: 0.2, z: 0.2, m: 10, f: 14 }) }], [1.18, { hy: -0.22, hz: 0, pp: 0, cp: 5, hp: 4, ...both('f', { z: 0.06, m: 0 }), ...both('r', { y: 0, z: 0.1, m: -6, f: 0 }) }]]),
  // Upright on the post, weight hanging off the claws, long alternate pulls downwards
  act('scratch', 'stand', 'stand', 5.6, [[0.45, { hy: -0.18, pp: -10, cp: -8, hp: -20, ...both('r', { z: 0.1 }) }], [0.9, { ...P.REAR, hz: 0.10, hy: -0.12, pp: -56, cp: -62, hp: -20, ...both('f', { b: 1, x: 0, y: 0.52, z: 0.62, m: -14, f: -40 }) }], [4.3, { hp: -14 }], [4.9, { hy: -0.12, hz: 0, pp: 3, cp: 5, hp: 4, ...both('f', { b: 0, x: -0.04, y: 0, z: 0.04, m: 0, f: 0 }), ...both('r', { z: 0.04, x: -0.02, m: 0 }) }]],
    (t) => { const g = gate(t, 0.95, 4.25, 0.25), o = { cr: 0, eb: 14 * g }; for (const [l, k, s] of [['fl', 0, 1], ['fr', 0.5, -1]]) { const x = (((t - 0.95) * 1.05 + k) % 1 + 1) % 1, y = x < 0.62 ? 1 - ss(x / 0.62) : ss((x - 0.62) / 0.38), up = x > 0.62 ? Math.sin(Math.PI * (x - 0.62) / 0.38) : 0; o[`${l}.y`] = (-0.30 + 0.34 * y) * g; o[`${l}.z`] = -0.09 * up * g; o[`${l}.m`] = (12 - 24 * y + 20 * up) * g; o.cr += s * 6 * (y - 0.5) * g; o.pr = (o.pr ?? 0) + s * 3 * (y - 0.5) * g; } o.hy = 0.02 * g * wave(t - 0.95, 2.1); return all(o, { ty1: 12 * g * drift(t, 5.6, 1), ty2: 22 * g * drift(t - 0.3, 5.6, 1), hp: 3 * g * wave(t - 0.95, 2.1, 0.2) }); }),
];

// ------------------------------------------------------------------ sitting
const paw = (l, v) => leg(l, { b: 1, ...v });
const sit = [
  // back paws step in under the belly one at a time while the rump sinks; front paws never move
  act('sit_down', 'stand', 'sit', 1.5, [[0.3, { hy: -0.09, hp: 5, pp: -5 }], [0.95, { ...P.SIT, seat: 0.75, sw: 0.75, pp: -44, cp: -30, hp: 8, ...tail([-24, -10, 6], [-16, -40, -70]) }], [1.2, { seat: 1, sw: 1, pp: -51, cp: -36, hp: -2 }]],
    (t) => ({ 'rl.y': 0.05 * gate(t, 0.25, 0.65, 0.18), 'rr.y': 0.05 * gate(t, 0.5, 0.95, 0.2) })),
  act('sit_up', 'sit', 'stand', 1.3, [[0.3, { te0: -14, te1: 2, te2: 16, hz: 0.05, hp: 8, cp: -30 }], [0.75, { ...P.STAND, sa: 0, sw: 0, seat: 0, hy: -0.12, pp: -4, cp: 2, hp: 7, ...both('r', { x: -0.02, z: 0.10, a: 0, m: -8, o: 4, t: 0 }), ...tail([-30, -16, 14], [-8, -20, -30]) }]],
    (t) => ({ 'rl.y': 0.05 * gate(t, 0.7, 1.05, 0.16), 'rr.y': 0.05 * gate(t, 0.9, 1.25, 0.16) })),
  rest('sit_idle', 'sit', 10, 5, 0.018, [[1.3, { hY: 4, hp: 2 }], [2.6, { hY: 5, hp: 3 }], [3.05, { hY: -16, hp: -3, hr: 3, cy: -3 }], [5.0, { hY: -19, hp: -1, hr: 2, cy: -4 }], [5.5, { hY: 11, hp: -5, hr: -4, cy: 2 }], [7.6, { hY: 13, hp: -2, cy: 3 }], [8.8, { hY: 3, hp: 4 }]],
    (t) => all(ear(t, 2.0, 'r'), ear(t, 4.2, 'l', 32), ear(t, 7.1, 'r'), { ty2: 14 * drift(t, 10, 1), te2: 5 * Math.max(0, drift(t, 5, 2)) }, flick(t, 8.2, 10))),
  act('sit_look', 'sit', 'sit', 4.6, [[0.5, { hp: -28, cp: -40, hr: 5 }], [1.5, { hp: -32, hr: 9, hY: 7 }], [2.0, { hr: -10, hY: -7 }], [3.3, { hr: -8, hp: -30, hY: -9 }], [4.0, { hp: -4, hr: 0, hY: -2 }]], (t) => all({ eb: -8 * gate(t, 0.3, 3.8, 0.3) }, ear(t, 1.2, 'l'), ear(t, 2.7, 'r'), { ty2: 16 * wave(t, 0.45) * gate(t, 0.3, 4.3, 0.4) })),
  // Lick the inside of the paw three times, then wipe it from behind the ear down over the eye to the nose, and again
  act('groom_face', 'sit', 'sit', 8.2, [[0.6, { hp: 22, hY: 9, cr: -4, cp: -33, ...paw('fl', { y: 0.46, z: 0.36, x: -0.13, m: 60, f: 40 }) }], [2.5, { hp: 24 }], ...wipe(2.5), ...wipe(3.6), [4.75, { hp: 22, hr: 0, hY: 9, ...paw('fl', { y: 0.46, z: 0.36, x: -0.13, m: 60, f: 40 }) }], [5.6, { hp: 24 }], ...wipe(5.6), [6.9, { hp: 12, hr: 0, ...paw('fl', { y: 0.24, z: 0.2, x: -0.08, m: 40, f: 30 }) }], [7.5, { hp: 6, cp: -36, ...leg('fl', { b: 0, y: 0, z: 0, x: -0.06, m: 0, f: 0 }) }]],
    (t) => { const g = gate(t, 0.7, 2.45, 0.15) + gate(t, 4.8, 5.55, 0.12); return { hp: 7 * g * wave(t, 2.6), np: 3 * g * wave(t, 2.6, 0.1), j: 10 * g * Math.max(0, wave(t, 2.6, 0.25)), 'fl.y': -0.015 * g * wave(t, 2.6, 0.2) }; }),
  // Twist round to the shoulder and flank: long strokes, head travelling with the lie of the coat
  act('groom_side', 'sit', 'sit', 6, [[0.7, { hY: 104, hp: 26, hr: -24, cy: 26, cp: -30, np: 6 }], [2.6, { hY: 116, hp: 36, cy: 30 }], [4.6, { hY: 126, hp: 46, cy: 33, cp: -28 }], [5.3, { hY: 34, hp: 4, hr: -4, cy: 8, np: 0, cp: -36 }]],
    (t) => { const g = gate(t, 0.8, 4.65, 0.25); return { hp: 9 * g * wave(t, 1.7), hY: 6 * g * wave(t, 1.7, 0.22), j: 9 * g * Math.max(0, wave(t, 1.7, 0.2)), eb: 8 * g, ty2: 8 * wave(t, 0.5) * g }; }),
  // hind paw up behind the ear, a blur of short kicks, head pushed into it
  act('scratch_ear', 'sit', 'sit', 4.2, [[0.55, { hx: -0.06, pr: -14, cr: -12, cp: -24, cy: 14, hr: 20, hY: 34, hp: 14, ...paw('rl', { z: 0.80, y: 0.46, x: 0.22, m: -30, f: 0, o: 50, a: 0 }) }], [0.95, { hr: 34, hY: 40, hp: 22, cy: 20, ...leg('rl', { z: 1.02, y: 0.62, x: 0.26 }) }], [2.0, { hr: 37 }], [2.3, leg('rl', { z: 0.90, y: 0.52 })], [2.55, leg('rl', { z: 1.02, y: 0.62 })], [3.2, { hr: 34 }], [3.75, { ...P.SIT, hr: 4, hp: 6 }]],
    (t) => { const g = gate(t, 0.95, 2.1, 0.12) + gate(t, 2.5, 3.2, 0.12), k = wave(t, 7.5) * g; return { 'rl.z': 0.055 * k, 'rl.y': 0.055 * k, 'rl.m': 12 * k, hr: 2.5 * k, hp: 1.5 * g * wave(t, 7.5, 0.25), eo: 26 * gate(t, 0.7, 3.4, 0.3), pr: 0.8 * k }; }),
  act('beg', 'sit', 'sit', 4.4, [[0.45, { hz: -0.04, cp: -42, hp: -10 }], [0.95, { ...P.BEG, hp: -14 }], [3.2, { ...P.BEG, hp: -10 }], [3.75, { ...P.SIT, cp: -32, hp: 6 }]],
    (t) => { const g = gate(t, 1.05, 3.1, 0.25); return all({ 'fl.y': 0.12 * g * wave(t, 1.7), 'fr.y': 0.12 * g * wave(t, 1.7, 0.5), 'fl.m': -16 * g * wave(t, 1.7, 0.1), 'fr.m': -16 * g * wave(t, 1.7, 0.6), pr: 1.6 * g * wave(t, 0.7), cr: -2.5 * g * wave(t, 0.7, 0.1), ty2: 14 * g * wave(t, 0.9), eb: -8 * g }); }),
  act('yawn', 'sit', 'sit', 3.6, [[0.6, { hp: -6, cp: -40 }], [1.3, { hp: -30, np: -6, cp: -44 }], [2.0, { hp: -26 }], [2.6, { hp: 9, np: 0, cp: -35 }], [3.1, { hp: 5 }]], (t) => ({ j: 34 * gate(t, 0.75, 2.35, 0.5), eb: 30 * gate(t, 0.9, 2.4, 0.4), eo: 18 * gate(t, 0.9, 2.4, 0.4), hr: 4 * gate(t, 1.2, 2.2, 0.4) })),
];
function wipe(t) { return [[t + 0.32, { hp: 26, hr: 18, ...paw('fl', { y: 0.86, z: 0.36, x: -0.02, m: 52, f: 70 }) }], [t + 0.62, { hp: 34, hr: 12, ...paw('fl', { y: 0.70, z: 0.50, x: -0.07, m: 62, f: 80 }) }], [t + 0.95, { hp: 20, hr: 5, ...paw('fl', { y: 0.52, z: 0.46, x: -0.12, m: 62, f: 60 }) }]]; }

// ------------------------------------------------------------------ lying down, awake
const lie = [
  // elbows fold and the breast goes down first, rump follows, then each paw is tucked away
  act('lie_down', 'stand', 'loaf', 2.6, [[0.5, { hy: -0.14, pp: 8, cp: 8, hp: 10, ...both('f', { z: 0.10, o: 8 }) }], [1.05, { ...P.SPHINX, seat: 0.7, brisk: 0.7, hy: -0.4, hp: 8, ...tail([-30, -16, 6], [-10, -30, -50]) }], [1.4, { ...P.SPHINX, hp: 4 }], [1.85, { ...leg('fl', { b: 1, a: 0, x: -0.04, y: 0.36, z: -0.04, m: 78, f: 100, o: 8 }), cr: -3, hp: 7 }], [2.3, { ...leg('fr', { b: 1, a: 0, x: -0.04, y: 0.36, z: -0.04, m: 78, f: 100, o: 8 }), cr: 2 }]],
    (t) => ({ 'rl.y': 0.05 * gate(t, 0.45, 0.85, 0.18), 'rr.y': 0.05 * gate(t, 0.65, 1.05, 0.18) })),
  rest('loaf_idle', 'loaf', 10, 5, 0.022, [[1.8, { hp: 4 }], [3.4, { hp: 6, hY: 2 }], [3.9, { hp: -3, hY: 15 }], [6.0, { hp: 0, hY: 17, hr: -2 }], [6.7, { hp: 3, hY: -4 }], [8.4, { hp: 5, hY: -5 }]], (t) => all(ear(t, 2.6, 'l'), ear(t, 5.1, 'r', 32), ear(t, 9.0, 'l'), { ty2: 12 * drift(t, 10, 2) }, flick(t, 7.3, 9))),
  act('loaf_up', 'loaf', 'stand', 2.0, [[0.4, { ...leg('fl', { b: 0, a: 1, x: -0.02, y: 0.03, z: 0.34, m: -60, f: 0 }), hp: 6 }], [0.65, { ...leg('fr', { b: 0, a: 1, x: -0.02, y: 0.03, z: 0.30, m: -60, f: 0 }), hp: 8 }], [1.15, { ...P.STAND, seat: 0, brisk: 0, hy: -0.18, pp: 9, cp: 6, hp: 4, ...both('f', { b: 0, a: 0, x: -0.04, z: 0.10, y: 0, m: -8, f: 0, o: 4 }), ...both('r', { a: 0, z: 0.05, m: -8, o: 4 }), ...tail([-20, 0, 20]) }], [1.55, { hy: -0.03, pp: 1, cp: 0, hp: -3 }]], (t) => ({ 'fr.y': 0.06 * gate(t, 0.4, 0.85, 0.16) })),
  act('paws_out', 'loaf', 'sphinx', 1.3, [[0.6, { ...leg('fl', { b: 0, a: 1, x: -0.02, y: 0.03, z: 0.36, m: -72, f: 0, o: 12 }), cr: 3 }], [1.05, { ...leg('fr', { b: 0, a: 1, x: -0.02, y: 0.03, z: 0.36, m: -72, f: 0, o: 12 }), cr: -2, hp: -3 }]]),
  act('paws_in', 'sphinx', 'loaf', 1.3, [[0.6, { ...leg('fl', { b: 1, a: 0, x: -0.04, y: 0.36, z: -0.04, m: 78, f: 100, o: 8 }), cr: -3 }], [1.05, { ...leg('fr', { b: 1, a: 0, x: -0.04, y: 0.36, z: -0.04, m: 78, f: 100, o: 8 }), cr: 2, hp: 5 }]]),
  rest('sphinx_idle', 'sphinx', 9, 4, 0.02, [[1.2, { hY: 10, hp: -4 }], [3.0, { hY: 14, hp: -2 }], [3.5, { hY: -13, hp: -6, hr: 3 }], [5.6, { hY: -17, hp: -3, hr: 2 }], [7.4, { hY: 0, hp: 3 }]], (t) => all(sway(t, 9, 8, 2), ear(t, 1.9, 'l'), ear(t, 4.6, 'r'), flick(t, 6.2, 20))),
  { ...rest('knead', 'sphinx', 6, 3, 0.02, [[3, { hp: 5 }]]), at: (t) => all({ ...P.SPHINX }, { hp: 8 + 2 * drift(t, 6, 1), hr: 3 * drift(t, 6, 2), eb: 8, br: 0.01 + 0.01 * wave(t, 0.5), cr: 3.5 * wave(t, 0.6667, 0.5), cp: 1.2 * wave(t, 1.3333) }, sway(t, 6, 7), Object.fromEntries([['fl', 0], ['fr', 0.5]].flatMap(([l, k]) => { const s = wave(t, 0.6667, k), u = Math.max(0, s) ** 1.2, d = Math.max(0, -s); return [[`${l}.y`, 0.11 * u], [`${l}.z`, -0.06 * u + 0.05 * d], [`${l}.m`, 38 * u - 4 * d], [`${l}.f`, 36 * u - 10 * d]]; }))) },
  // lean on one elbow, let the hip go, then the shoulder and head follow it down
  act('flop', 'loaf', 'side', 2.2, [[0.45, { pr: 16, cr: 6, hr: 0, hp: 0, ...leg('fr', { b: 1, y: 0.28, z: 0.14, m: 50, f: 60 }) }], [1.0, { pr: 62, cr: 34, hr: 12, hp: -4, brisk: 0.5, ...both('r', { b: 1, a: 0, z: 0.2, y: 0.2, x: 0, m: -10, f: 10, o: 0 }), ...leg('fl', { b: 1, y: 0.24, z: 0.18, m: 50, f: 60 }) }], [1.45, { ...P.SIDE, cr: 72, hr: 40, hf: 0.3 }], [1.8, { ...P.SIDE, hp: 2 }]]),
  rest('side_idle', 'side', 9, 4, 0.024, [[1.4, { hf: -0.45, hr: -18, hp: -6 }], [3.2, { hf: -0.5, hr: -22, hp: -8, hY: 8 }], [4.4, { hf: 0, hr: 0 }], [6.6, { 'fl.z': 0.17, 'fl.m': 24, 'rl.z': 0.47 }], [7.8, { 'fl.z': 0.12, 'fl.m': 34, 'rl.z': 0.42 }]], (t) => all(flick(t, 2.0, 30), flick(t, 5.4, 34), { ty1: 9 * drift(t, 9, 1), ty2: 18 * (drift(t - 0.3, 9, 1) - drift(-0.3, 9, 1)), te2: 9 * Math.max(0, drift(t, 4.5, 1)) }, ear(t, 3.7, 'l'))),
  act('side_up', 'side', 'stand', 2.6, [[0.45, { hf: 0, hr: 34, cr: 52, hp: -6 }], [0.95, { ...P.SPHINX, pr: 30, cr: 8, hr: 0, brisk: 0.6, hp: 2, hf: 0, cy: 0, hY: 0 }], [1.3, { ...P.SPHINX, pr: 4, hp: 5 }], [1.75, { ...P.STAND, seat: 0, brisk: 0, hy: -0.18, pp: 9, cp: 6, hp: 5, ...both('f', { b: 0, a: 0, x: -0.04, z: 0.1, y: 0, m: -8, f: 0, o: 4 }), ...both('r', { a: 0, z: 0.05, m: -8, o: 4 }), ...tail([-20, 0, 20]) }], [2.15, { hy: -0.03, pp: 1, cp: 0, hp: -3 }]], (t) => ({ 'rr.y': 0.17 * gate(t, 0.4, 1.2, 0.25) })),
  // Over onto the back, paws loose in the air, a wriggle from side to side, and back again: an invitation to play
  act('roll', 'side', 'side', 5.4, [[0.6, { pr: 110, cr: 96, hr: 78 }], [1.2, { ...P.BACK, pr: 170, cr: 160 }], [2.0, { pr: 192, cr: 176, hr: 150, py: 12, cy: -12, ...leg('fl', { y: 0.2, z: 0.18, m: 40, f: 60 }) }], [2.8, { pr: 150, cr: 168, hr: 108, py: -12, cy: 12, ...leg('fr', { y: 0.2, z: 0.2, m: 40, f: 60 }), ...leg('fl', { y: 0.34, z: 0.05, m: 74, f: 90 }) }], [3.5, { pr: 184, cr: 164, hr: 134, py: 8, cy: -8 }], [4.3, { pr: 120, cr: 124, hr: 96, py: 0, cy: 4 }], [4.8, { ...P.SIDE, pr: 90, cr: 86 }]],
    (t) => ({ ty1: 16 * wave(t, 0.6) * gate(t, 0, 5.4, 0.5), ty2: 28 * wave(t, 0.6, -0.12) * gate(t, 0, 5.4, 0.5), 'rl.z': 0.05 * wave(t, 0.9) * gate(t, 1.2, 4, 0.4), 'rr.z': 0.05 * wave(t, 0.9, 0.4) * gate(t, 1.2, 4, 0.4) })),
  act('side_to_back', 'side', 'back', 1.5, [[0.5, { pr: 106, cr: 92 }], [1.1, { ...P.BACK, pr: 171, cr: 163 }]]),
  act('back_to_side', 'back', 'side', 1.5, [[0.5, { pr: 140, cr: 138 }], [1.1, { ...P.SIDE, pr: 90, cr: 84 }]]),
  rest('back_idle', 'back', 9, 4, 0.026, [[2, { hY: 8, pr: 3, ...leg('fl', { z: 0.05, y: -0.03 }) }], [4.5, { hY: -6, pr: -4, cr: 3, ...leg('fr', { z: 0.05 }) }], [7, { hY: 3, pr: 1 }]], (t) => all({ ty1: 10 * drift(t, 9, 1), ty2: 22 * (drift(t - 0.3, 9, 1) - drift(-0.3, 9, 1)), 'rl.m': 6 * drift(t, 9, 3), 'rr.m': 6 * drift(t, 9, 4), 'rl.z': 0.02 * drift(t, 9, 2) }, ear(t, 3.4, 'r'))),
  // on its back boxing a toy with all four paws
  { ...rest('back_play', 'back', 4, 2, 0.02, []), at: (t) => all({ ...P.BACK }, { pr: 9 * drift(t, 4, 1), cr: 7 * drift(t, 4, 2), py: 5 * drift(t, 4, 3), hr: 8 * drift(t, 4, 4), eb: -4, ty1: 14 * wave(t, 0.75), ty2: 26 * wave(t, 0.75, -0.12) },
    ...['fl', 'fr'].map((l, i) => { const s = wave(t, 1.5, i * 0.5); return leg(l, { y: -0.14 * Math.max(0, s) + 0.03, z: 0.18 * Math.max(0, s), m: -44 * Math.max(0, s), f: -40 * Math.max(0, s), x: -0.05 * s }); }),
    ...['rl', 'rr'].map((l, i) => { const s = wave(t, 1, i * 0.5 + 0.2); return leg(l, { z: 0.12 * s, y: -0.10 * Math.max(0, s), m: 16 * s }); })) },
];

// ------------------------------------------------------------------ sleeping: 15 to 30 breaths a minute (VCA), slower the deeper it goes
const sleep = [
  // tread a small circle, fold down hind end first, then bring nose and tail together
  act('curl_down', 'stand', 'curl', 3.6, [[0.5, { hy: -0.07, hp: 26, np: 12, hY: 24, cy: 10, cp: 6 }], [1.0, { hy: -0.12, hY: 40, cy: 18, py: -8, hp: 30 }], [1.7, { ...P.CROUCH, seat: 0.7, brisk: 0.5, hy: -0.44, pr: 14, cy: 26, py: -16, hY: 50, hp: 18, ...both('f', { z: 0.08, m: -20, o: 14 }), ...both('r', { a: 1, z: 0.26, m: -50, x: 0.04, o: 16 }), ...tail([-24, -10, 0], [30, 50, 80]) }], [2.4, { ...P.CURL, pr: 48, cr: 34, hr: 12, hY: 84, cy: 36, hf: 0.4 }], [3.0, { ...P.CURL, hY: 122, hp: 20 }]],
    (t) => { const o = {}; for (const [l, a] of [['fl', 0.15], ['rr', 0.4], ['fr', 0.65], ['rl', 0.9]]) { const g = gate(t, a, a + 0.32, 0.15); Object.assign(o, leg(l, { y: 0.10 * g, m: (l[0] === 'f' ? 34 : 14) * g, f: 22 * g })); } return o; }),
  // curled loop. Mostly breath; once a loop a dream twitch runs through a paw, an ear and the tail tip
  rest('sleep', 'curl', 12, 4, 0.034, [[6, { hp: 1.5, cy: 1 }]], (t) => { const g = gate(t, 7.6, 8.7, 0.2), k = g * Math.max(0, wave(t, 5.3)) ** 2; return all({ 'fl.z': 0.018 * k, 'fl.m': -9 * k, 'rl.m': 6 * g * Math.max(0, wave(t, 4.1)) ** 2, ty2: 7 * g * wave(t, 3), ty1: 0.8 * drift(t, 12) }, ear(t, 7.9, 'l', 20), ear(t, 3.1, 'r', 12)); }),
  act('loaf_nod', 'loaf', 'loaf', 7, [[1.6, { hp: 16, np: 6 }], [2.2, { hp: 10, np: 3 }], [4.0, { hp: 30, np: 14, hf: 0.6 }], [5.2, { hp: 32, hf: 0.7 }], [5.5, { hp: 0, np: 0, hf: 0, eb: -8 }], [6.2, { hp: 1, eb: 0 }]], (t) => ({ br: 0.025 * (0.5 + 0.5 * wave(t, 3 / 7)) })),
  rest('side_sleep', 'side', 12, 4, 0.036, [[6, { hp: 1 }]], (t) => { const g = gate(t, 4.4, 6.1, 0.25), k = (hz, p) => g * Math.max(0, wave(t, hz, p)) ** 2; return all({ 'fl.z': 0.05 * k(3.4, 0), 'fl.m': -16 * k(3.4, 0), 'fr.m': -12 * k(3.4, 0.5), 'rl.z': 0.035 * k(2.9, 0.2), 'rl.m': 9 * k(2.9, 0.2), ty2: 10 * g * wave(t, 2.6), ty1: 1.5 * drift(t, 12) }, ear(t, 5.0, 'l', 20)); }),
  // wake: head up first, a beat to look round, uncurl to the breast, stand, then the long stretch every cat takes after a nap
  act('wake', 'curl', 'stand', 6.4, [[0.6, { hf: 0, hY: 88, hp: -2, hr: 6, cy: 34 }], [1.2, { hY: 52, hp: -8, hr: 0, cr: 34 }], [1.9, { ...P.SPHINX, pr: 18, cr: 6, brisk: 0.7, hY: 8, hp: 0, hf: 0, py: -6, cy: 6 }], [2.3, { ...P.SPHINX, hY: 0, py: 0, cy: 0, pr: 0, hp: 3 }], [2.9, { ...P.STAND, seat: 0, brisk: 0, hy: -0.12, pp: 10, cp: 8, hp: 3, ...both('f', { b: 0, a: 0, x: -0.04, y: 0, z: 0.16, m: -14, f: 0, o: 4 }), ...both('r', { a: 0, z: 0.03, m: -4, o: 2 }) }], [3.5, { ...P.BOW }], [4.4, { ...P.BOW, pp: 32, cp: 23, hp: -24, hz: -0.27 }], [5.1, { ...P.STAND, hz: 0.04, cp: -5, hp: -8, ...both('f', { z: 0.06 }), ...tail([-4, 14, 30]) }], [5.7, { hz: 0.01, hp: 0, cp: 0 }]],
    (t) => all({ eb: 20 * gate(t, 3.6, 4.7, 0.4), 'fl.y': 0.05 * gate(t, 4.6, 5.0, 0.18), 'fr.y': 0.05 * gate(t, 4.8, 5.2, 0.18) }, ear(t, 0.9, 'l'), ear(t, 1.3, 'r'))),
];

// ------------------------------------------------------------------ out of the box
// Used by a scene that provides the box (src/game/unbox.ts); marked `scene` so a cat never picks them by itself.
/** The edge to climb over: z in front of the standing front paws, y above the floor, in leg lengths. */
export const RIM = { z: 0.54, y: 0.62 };
const over = new Map(); // keys depend on how far apart this cat's front and hind paws are
/** Paws are written where they are in the box; `go` carries the cat forward and is taken off again, so a planted paw stays planted. */
function climb(D) {
  const { z: W, y: H } = RIM, end = W + 0.32 + D, f = 0, top = H + 0.02;
  return curve([[0, {}],
    // hind paws gather under it in one small step
    [0.12, { hy: 0, ...both('r', { y: 0.04 }), ...tail([-10, 6, 18], [-35, -90, -140]) }], [0.27, { seat: 0.3, hy: -0.1, pp: -40, cp: -28, ...both('r', { a: 0.6, y: 0.07, z: 0.26, o: 20, m: -30 }) }], [0.4, { ...P.STAND, seat: 0, sa: 0, sw: 0, hy: -0.14, hz: -0.03, pp: -24, cp: -22, hp: -6, ...both('f', { z: 0 }), ...both('r', { a: 0, y: 0.05, z: 0.16, x: 0, o: 8, t: 0, m: 0 }), ...tail([-22, -8, 10]) }],
    [0.52, { hy: -0.17, ...both('r', { y: 0 }), hz: -0.04, pp: -20, cp: -20, hp: -6, ...both('f', { z: 0 }), ...both('r', { a: 0, z: 0.16, x: 0, m: -14, o: 8, t: 0 }), ...tail([-20, -4, 14]) }],
    // one paw up onto the edge, then the other
    [0.72, { pp: -28, cp: -28, ...leg('fl', { y: top + 0.2, z: W - 0.12, m: 34, f: 34 }) }],
    [0.95, { hy: -0.13, hz: 0.04, pp: -33, cp: -34, go: 0.04, hp: -2, ...leg('fl', { y: top, z: W, m: 4, f: 2 }), ...leg('fr', { y: 0.3, z: 0.12, m: 20, f: 20 }) }],
    [1.15, leg('fr', { y: top + 0.2, z: W - 0.12, m: 34, f: 34 })],
    [1.38, { hy: -0.06, go: 0.10, pp: -34, cp: -34, hp: 0, ...leg('fr', { y: top, z: W, m: 4, f: 2 }), ...tail([-6, 14, 34]) }],
    // look down at the floor, measure it, settle the weight
    [1.85, { hp: 34, np: 16, hY: 7, go: 0.14, eb: -10 }], [2.3, { hp: 36, hY: -7 }], [2.5, { hp: 8, np: 0, hY: 0, hy: -0.12 }],
    // push up and over: hips rise, front paws reach down the outside
    [2.72, { hy: 0.14, go: 0.36, pp: -10, cp: -4, hp: 14, ...leg('fl', { y: H + 0.12, z: W + 0.26, m: 10, f: 6 }), ...both('r', { m: 20, f: 6 }) }],
    [2.95, { hy: 0.24, go: 0.66, pp: 16, cp: 22, hp: 14, ...leg('fl', { y: 0.02, z: W + 0.55, m: -10, f: 0 }), ...leg('fr', { y: H * 0.7, z: W + 0.36, m: 8, f: 6 }), ...both('r', { y: 0.12, z: 0.12, m: 40, f: 40 }), ...tail([10, 26, 44]) }],
    [3.12, { hy: 0.26, go: 0.84, pp: 20, cp: 24, hp: 10, ...leg('fl', { y: 0 }), ...leg('fr', { y: 0, z: W + 0.66, m: -8, f: 0 }), ...leg('rl', { y: H + 0.26, z: W + D - 0.24, m: 56, f: 60 }), ...leg('rr', { y: H * 0.8, z: W + D - 0.42, m: 52, f: 58 }) }],
    // hind paws clear the edge together, tucked, and land just outside it
    [3.3, { hy: 0.2, go: 1.0, pp: 12, cp: 16, ...leg('rl', { y: H + 0.2, z: W + D + 0.08, m: 40, f: 40 }), ...leg('rr', { y: H + 0.26, z: W + D - 0.06, m: 50, f: 54 }) }],
    [3.5, { hy: -0.08, go: 1.12, pp: 2, cp: 6, hp: 6, ...leg('rl', { y: 0, z: end, m: -8, f: 0 }), ...leg('rr', { y: 0.12, z: end - 0.03, m: 6, f: 8 }) }],
    [3.62, { hy: -0.2, go: mixTo(1.12, end, 0.08), ...leg('rr', { y: 0, z: end, m: -8, f: 0 }), ...leg('fl', { y: 0.1, z: W + 0.8, m: 20, f: 24 }) }],
    [3.86, { hy: -0.15, go: mixTo(1.12, end, 0.36), pp: 1, cp: 3, hp: 3, ...leg('fl', { y: 0.03, z: end, m: 4, f: 4 }), ...tail([10, 28, 46]) }],
    [3.96, { hy: -0.12, go: mixTo(1.12, end, 0.48), ...leg('fl', { y: 0, m: 0, f: 0 }) }],
    [4.16, { hy: -0.08, go: mixTo(1.12, end, 0.72), pp: 0, cp: 0, hp: 0, ...leg('fr', { y: 0.1, z: (W + 0.66 + end) / 2, m: 24, f: 26 }), ...both('r', { m: -4 }) }],
    [4.36, { hy: -0.05, go: mixTo(1.12, end, 0.92), ...leg('fr', { y: 0.03, z: end, m: 4, f: 4 }), ...both('r', { m: 0 }) }],
    [4.46, { go: mixTo(1.12, end, 0.97), ...leg('fr', { y: 0, m: 0, f: 0 }) }], [4.7, { go: end, hy: -0.035 }],
    [5.0, { ...ZERO, ...P.STAND, go: end, ...both('f', { x: -0.05, z: end }), ...both('r', { x: -0.05, z: end }) }]], { start: { ...ZERO, ...P.SIT } });
}
const mixTo = (a, b, w) => a + (b - a) * w;
const box = [
  // asleep in the box; an ear, then the eyes, then up to see where it is
  { ...act('peek', 'curl', 'sit', 4.6, [[0.7, { hf: 1 }], [1.3, { hf: 0, hY: 84, hp: -4, hr: 6, cy: 34 }], [1.9, { ...P.SPHINX, pr: 16, cr: 6, brisk: 0.6, hY: 26, hp: -8, hf: 0, py: -6, cy: 8 }], [2.7, { ...P.SIT, hp: -8 }], [3.1, { hY: 26, hp: -6, hr: 4 }], [3.5, { hY: 24 }], [3.9, { hY: -24, hp: -4, hr: -4 }], [4.25, { hY: -20 }]],
    (t) => all(ear(t, 0.35, 'l', 30), ear(t, 0.75, 'r', 30), ear(t, 3.3, 'l'), { eb: -8 * gate(t, 2.5, 4.4, 0.3), br: 0.02 * wave(t, 0.4) * gate(t, 0, 2, 0.3) })), scene: 1 },
  { name: 'climb_out', dur: 5, from: 'sit', to: 'stand', scene: 1, rim: RIM, at: (t, b) => {
    const D = b?.D ?? 0.9, k = D.toFixed(3); if (!over.has(k)) over.set(k, climb(D));
    const p = over.get(k).at(t); for (const l of ['fl', 'fr', 'rl', 'rr']) p[`${l}.z`] -= p.go; return p; } },
];

const QUICK = /climb_out|pounce|leap|startle|shake|scratch_ear|bat|hiss|reach|back_play/;
// Eyelids (ey: 0 open, 1 shut) and pupils (pd: 0 slit, 1 round, 0.45 at rest) for cats with real eyes. [time, lids, pupils]. A cat's eyes
// ease shut as it settles and close over effort: a yawn, a shake, a wash. Blinks and gaze are not here: they are added live, never twice the same.
const EYES = {
  curl_down: [[0, 0], [1.4, 0.15], [2.6, 0.5], [3.2, 0.8], [3.6, 1]], sleep: [[0, 1], [12, 1]], side_sleep: [[0, 1], [12, 1]],
  wake: [[0, 1], [0.5, 1], [1.0, 0.55], [1.25, 0.8], [1.8, 0.35], [2.3, 0.5], [2.7, 0.1], [3.4, 0.2], [3.9, 0.85], [4.5, 0.7], [5.2, 0.05], [6.4, 0]],
  loaf_nod: [[0, 0.25], [1.4, 0.7], [2.2, 0.45], [3.6, 0.95], [5.1, 1], [5.45, 0.05, 0.6], [6.1, 0.25], [7, 0.25]],
  yawn: [[0, 0], [0.6, 0.3], [1.25, 0.95], [2.1, 1], [2.7, 0.5], [3.1, 0.2], [3.6, 0]], shake: [[0, 0], [0.25, 0.9], [1.6, 0.9], [2.0, 0], [2.2, 0]],
  stretch: [[0, 0], [0.8, 0.5], [1.6, 0.85], [2.8, 0.8], [3.4, 0.2], [4.2, 0.3], [6, 0]], scratch_ear: [[0, 0], [0.7, 0.75], [3.2, 0.75], [3.8, 0.1], [4.2, 0]],
  groom_face: [[0, 0], [0.7, 0.5], [2.6, 0.85], [6.8, 0.8], [7.6, 0.2], [8.2, 0]], groom_side: [[0, 0], [0.8, 0.5], [4.6, 0.6], [5.4, 0.1], [6, 0]],
  rub: [[0, 0], [1.0, 0.8], [2.8, 0.8], [3.5, 0.1], [4, 0]], greet: [[0, 0], [0.9, 0.35], [4.2, 0.35], [5.4, 0]], meow: [[0, 0], [0.65, 0.35], [1.3, 0.3], [2, 0]],
  knead: [[0, 0.55], [2, 0.75], [4, 0.6], [6, 0.55]], eat: [[0, 0], [0.8, 0.35], [4.2, 0.35], [5.2, 0]], drink: [[0, 0], [0.9, 0.4], [4, 0.4], [5, 0]], roll: [[0, 0], [1.2, 0.45], [3.8, 0.4], [5.4, 0]],
  hiss: [[0, 0], [0.4, 0.3, 0.7], [2.4, 0.3, 0.7], [3.4, 0]], startle: [[0, 0], [0.1, 0, 0.95], [1.4, 0, 0.9], [2.2, 0]], stalk_wait: [[0, 0, 0.85], [4, 0, 0.85]], pounce: [[0, 0], [0.5, 0, 0.9], [1.9, 0, 0.9], [3.2, 0]],
  peek: [[0, 1], [0.6, 0.9], [1.0, 0.45], [1.25, 0.8], [1.7, 0.2, 0.6], [2.4, 0.05, 0.8], [2.9, 0, 0.9], [4.6, 0, 0.8]], climb_out: [[0, 0, 0.8], [2.2, 0, 0.85], [3.6, 0, 0.6], [5, 0]],
  bat: [[0, 0], [0.4, 0, 0.8], [2, 0, 0.8], [2.6, 0]], back_play: [[0, 0, 0.8], [4, 0, 0.8]], reach: [[0, 0], [0.5, 0, 0.7], [2, 0, 0.7], [2.6, 0]],
};
const seeing = (c) => { const k = EYES[c.name]; if (!k) return c; if (Math.abs(k.at(-1)[0] - c.dur) > 0.01) throw new Error(`${c.name}: eyes last ${k.at(-1)[0]} s, movement ${c.dur} s`); const e = curve(k.map(([t, ey, pd = 0.45]) => [t, { ey, pd }]), { loop: !!c.loop }); return { ...c, at: (t, b) => ({ ...c.at(t, b), ...e.at(t) }) }; };

export function library() { return [...move, turn('turn_left', 1), turn('turn_right', -1), ...stand, ...hunt, ...sit, ...lie, ...sleep, ...box].map((c) => QUICK.test(c.name) ? { ...c, quick: true } : c).map(seeing); }
/** pet.json `model.animations`: every movement under its own name. */
export const animations = () => Object.fromEntries(library().map((c) => [c.name, { clip: c.name, loop: !!c.loop }]));

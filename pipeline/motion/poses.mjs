// The resting shapes a cat can hold. Every movement starts and ends in one of these, which is what lets them chain.
import { CHANNELS } from './body.mjs';
export const both = (end, v) => Object.fromEntries(['l', 'r'].flatMap((s) => Object.entries(v).map(([c, x]) => [`${end}${s}.${c}`, x])));
export const leg = (l, v) => Object.fromEntries(Object.entries(v).map(([c, x]) => [`${l}.${c}`, x]));
export const tail = (e, y = [0, 0, 0], tf = 0) => ({ te0: e[0], te1: e[1], te2: e[2], ty0: y[0], ty1: y[1], ty2: y[2], tf });

// Paws stand close together: about 2.5 cm between paw centres on a real cat (Farrell et al. 2015).
export const STAND = {
  ...CHANNELS, hy: -0.035, hp: 0, ...both('f', { x: -0.05 }), ...both('r', { x: -0.05 }), ...tail([-40, -34, 14]) };

export const SIT = {
  ...STAND, seat: 1, sa: 1, hz: -0.02, sw: 1, sy: -0.03, pp: -60, cp: -36, hp: 2,
  ...both('f', { z: 0.0, x: -0.06 }), ...both('r', { a: 1, z: 0.34, x: 0.08, m: -64, o: 24, t: 10 }),
  ...tail([-26, -10, 4], [-35, -100, -160]),
};
// bread loaf: paws folded away under the breast
export const LOAF = {
  ...STAND, seat: 1, brisk: 0.55, pp: -8, cp: -4, hp: 3, hz: -0.05,
  ...both('f', { b: 1, x: -0.04, y: 0.36, z: -0.04, m: 78, f: 100, o: 8 }),
  ...both('r', { a: 1, z: 0.34, x: 0.10, m: -68, o: 20 }), ...tail([-24, -8, 0], [-35, -95, -150]),
};
// sphinx: breast down, forearms laid out in front
export const SPHINX = {
  ...LOAF, cp: -10, hp: 0, ...both('f', { b: 0, a: 1, x: -0.02, y: 0.03, z: 0.36, m: -72, f: 0, o: 12 }),
};
export const CROUCH = {
  ...STAND, hy: -0.36, pp: 1, cp: 4, hp: -2, ...both('f', { z: 0.04, x: -0.02, o: 14 }), ...both('r', { z: 0.12, x: 0, m: -16, o: 12 }), ...tail([-24, -12, 0]),
};
// flat out on the right side
export const SIDE = {
  ...STAND, seat: 1, pr: 84, cr: 80, hr: 72, hp: 6, hf: 1, cy: 8, hY: 14,
  // the upper legs fall across the lower ones until the paws rest on the floor (d), beside the lower paws rather than on them
  ...leg('fl', { b: 1, d: 1, z: 0.12, y: 0.20, x: -0.2, m: 34, f: 52 }), ...leg('fr', { b: 1, z: 0.38, y: 0.12, x: 0, m: 14, f: 30 }),
  ...leg('rl', { b: 1, d: 1, z: 0.42, y: 0.24, x: -0.3, m: -4, f: 26 }), ...leg('rr', { b: 1, z: 0.14, y: 0.08, x: 0, m: 4, f: 28 }),
  ...tail([0, 0, 0], [12, 25, 10]),
};
// curled up on the right side, nose to tail, paws gathered in the middle
export const CURL = {
  ...STAND, seat: 1, pr: 62, cr: 50, hr: 34, hp: 16, hf: 1, py: -34, cy: 44, hY: 118, np: 10,
  ...leg('fl', { b: 1, z: -0.02, y: 0.36, x: -0.06, m: 66, f: 90 }), ...leg('fr', { b: 1, z: 0.06, y: 0.34, x: 0, m: 60, f: 90 }),
  ...leg('rl', { b: 1, z: 0.36, y: 0.36, x: -0.04, m: -44, f: -24 }), ...leg('rr', { b: 1, z: 0.38, y: 0.32, x: 0, m: -44, f: -24 }),
  ...tail([-4, 0, 0], [80, 135, 185]),
};
// belly up
export const BACK = {
  ...STAND, seat: 1, pr: 166, cr: 158, hr: 118, hp: 0, hf: 1, pp: 4, cp: 2,
  ...both('f', { b: 1, z: 0.05, y: 0.34, x: 0.04, m: 74, f: 90, o: 14 }), ...both('r', { b: 1, z: 0.10, y: 0.34, x: 0.18, m: -10, f: 20, o: 34 }),
  ...tail([0, 0, 0], [20, 35, 20]),
};
// front down, rump up
export const BOW = {
  ...STAND, hy: -0.01, hz: -0.22, pp: 29, cp: 20, hp: -14, ...both('f', { z: 0.36, y: 0.02, m: -58, o: 6 }), ...both('r', { z: -0.06 }), ...tail([30, 58, 88]),
};
// sitting back on the haunches with the front paws free
export const BEG = {
  ...SIT, sa: 0, sw: 0, hz: -0.05, pp: -78, cp: -72, hp: -4, ...both('f', { b: 1, x: -0.02, y: 0.26, z: 0.28, m: 46, f: 70 }),
};
// reared up on the back legs, front paws high
export const REAR = {
  ...STAND, hy: -0.08, hz: 0.04, pp: -62, cp: -66, hp: -14, ...both('f', { b: 1, x: 0, y: 0.18, z: 0.42, m: 10, f: 20 }), ...both('r', { z: 0.16, x: 0.04, m: -10 }), ...tail([-30, -20, 0]),
};
// back humped, tail up, side on: the fright pose
export const ARCH = {
  ...STAND, hy: 0.02, sw: 1, sy: 0.02, pp: -30, cp: 28, hp: 6, np: 14, ...both('f', { z: -0.16 }), ...both('r', { z: 0.24 }), ...tail([55, 80, 60]), eb: 40, eo: 40,
};

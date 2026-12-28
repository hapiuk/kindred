import { BACK, DX, DZ, ROWS, frontDoorKey, plotRadius, roomCells, segment, type House } from '../game/house';
import { GATE, LANE_HALF, PLOT_FRONT, approachX, laneDistance, laneZ, rnd } from './ground';

/**
 * The front garden and the lane (0.7, owner: "the scene at the south is very crap ... a dirt road that runs past the house, with a
 * visible path leading to the plot ... room for a front garden").
 *
 * Layout, north to south:
 *   plot rows 0..ROWS-1   buildable/paintable. Rows ROWS-3..ROWS-1 were added for the garden; every legacy home now has 6+ rows of
 *                         lawn in front of it. Garden features the player owns are DATA: yard tiles 'Bed' (flower bed) and 'Hedge'
 *                         (clipped hedge), plus the usual Path/Slate/Clay/Grass, so they paint, erase and save like any outside tile.
 *   PLOT_FRONT            the plot's south edge. A clipped verge hedge runs along it OUTSIDE the plot, with a gap at GATE (x=0).
 *   verge                 ~1.3 m of grass between hedge and lane: mailbox and lantern by the gate, a signpost, a bench, wildflowers.
 *   lane                  a dirt lane (ground.ts laneZ), east-west, running into the forest and fog both ways.
 *   forest                continues south of the lane.
 * Stepping stones (decoration, not data) lead from the gate to the house's front door over untiled lawn, so a home the player draws
 * anywhere still has a visible way in from the lane; painted tiles on that line win and the stones skip them.
 */
export type GardenPlant = { kind: string; x: number; y: number; z: number; s: number; seed: number; rot?: number; len?: number };

const cellCentre = (i: number, j: number) => ({ x: (i + .5) * DX, z: BACK + (j + .5) * DZ });

/** Instanced decorations that depend on the plan: flower-bed planting, hedge modules, the stepping stones. */
export function gardenPlants(h: House): GardenPlant[] {
  const out: GardenPlant[] = [];
  const yard = (k: string) => !!h.yard?.[k];
  const tile = (i: number, j: number) => { const k = `${i},${j}`; return yard(k) ? h.tiles[k] : undefined; };
  const flowers = ['flower_pink', 'flower_gold', 'flower_lilac', 'flower_cream'];
  for (const [key, t] of Object.entries(h.tiles)) {
    if (!yard(key)) continue;
    const [i, j] = key.split(',').map(Number), c = cellCentre(i, j), sd = Math.abs(i * 7919 + j * 104729) + 11;
    if (t === 'Bed') {
      // cottage planting: a lupin/foxglove spire or two at the back, a mixed drift of daisies, leafy filler at the edges
      const palette = rnd(sd, 1) < .5 ? [flowers[0], flowers[3], flowers[2]] : [flowers[1], flowers[3], flowers[0]];
      for (let n = 0; n < 9; n++) {
        const u = (rnd(sd, 10 + n) - .5) * .72, v = (rnd(sd, 30 + n) - .5) * .74;
        out.push({ kind: palette[n % 3], x: c.x + u, y: 0, z: c.z + v, s: .85 + rnd(sd, 50 + n) * .5, seed: sd * 13 + n });
      }
      for (let n = 0; n < 2; n++) out.push({ kind: 'woodland_spire', x: c.x + (n - .5) * .42, y: 0, z: c.z - .22 + rnd(sd, 70 + n) * .1, s: 1.05 + rnd(sd, 72 + n) * .35, seed: sd * 17 + n });
      out.push({ kind: 'woodland_fern', x: c.x + (rnd(sd, 80) - .5) * .5, y: 0, z: c.z + .25, s: .55, seed: sd * 19 });
    } else if (t === 'Hedge') {
      // A continuous clipped hedge along painted runs; a single cell is a round topiary bush.
      const e = tile(i + 1, j) === 'Hedge', w = tile(i - 1, j) === 'Hedge', s = tile(i, j + 1) === 'Hedge', n = tile(i, j - 1) === 'Hedge';
      if (e || w) out.push({ kind: 'hedge', x: c.x + (e && !w ? .06 : !e && w ? -.06 : 0), y: 0, z: c.z, s: 1, seed: sd, rot: 0, len: DX + (e && w ? .14 : .02) });
      if (s || n) out.push({ kind: 'hedge', x: c.x, y: 0, z: c.z + (s && !n ? .06 : !s && n ? -.06 : 0), s: 1, seed: sd + 1, rot: Math.PI / 2, len: DZ + (s && n ? .14 : .02) });
      if (!(e || w || s || n)) out.push({ kind: 'bush', x: c.x, y: 0, z: c.z, s: 1.25, seed: sd });
    }
  }
  // Stepping stones from the gate to the front door, a gentle S over the lawn.
  const door = frontDoorKey(h);
  const taken = (x: number, z: number) => { const i = Math.floor(x / DX), j = Math.floor((z - BACK) / DZ); return !!h.tiles[`${i},${j}`] || i < -plotRadius(h.level) || i >= plotRadius(h.level); };
  const rooms = new Set(roomCells(h));
  let ax: number, az: number;
  if (door && rooms.size) { const s = segment(door); ax = s.x; az = s.z + .38; }
  else { ax = GATE[0]; az = PLOT_FRONT - 3.1; } // empty plot: a short invitation in from the gate
  const bx = GATE[0], bz = PLOT_FRONT - .2;
  const bend = Math.max(-.6, Math.min(.6, (ax - bx) * -.25 + .35));
  const pt = (t: number) => { // cubic Bezier: leave the door straight, swing, arrive straight at the gate
    const p0x = ax, p0z = az, p1x = ax, p1z = az + Math.max(.6, (bz - az) * .45), p2x = bx + bend, p2z = bz - Math.max(.6, (bz - az) * .4), p3x = bx, p3z = bz, u = 1 - t;
    return { x: u * u * u * p0x + 3 * u * u * t * p1x + 3 * u * t * t * p2x + t * t * t * p3x, z: u * u * u * p0z + 3 * u * u * t * p1z + 3 * u * t * t * p2z + t * t * t * p3z };
  };
  let length = 0, prev = pt(0);
  for (let k = 1; k <= 40; k++) { const q = pt(k / 40); length += Math.hypot(q.x - prev.x, q.z - prev.z); prev = q; }
  if (bz - az > .3) {
    const step = .56, count = Math.max(1, Math.round(length / step));
    for (let k = 0; k <= count; k++) {
      const q = pt(k / count), sd = 8800 + k * 7 + Math.round(ax * 10);
      const side = (k % 2 ? 1 : -1) * .07;
      if (taken(q.x + side, q.z)) continue;
      out.push({ kind: 'gardenstone', x: q.x + side, y: 0, z: q.z, s: .95 + rnd(sd, 1) * .3, seed: sd });
    }
  }
  return out;
}

/** The static verge between the plot and the lane: hedge line with the gate gap, wildflowers, tufts, a few stones. */
export function vergePlants(level: number): GardenPlant[] {
  const out: GardenPlant[] = [];
  const half = plotRadius(level) * DX, z = PLOT_FRONT + .42;
  // hedge modules along the front, outside the plot, leaving the gate open; they continue a little beyond the plot corners
  for (let x = -half - 1.6; x < half + 1.6; x += 1.05) {
    const cx = x + .52;
    if (Math.abs(cx - GATE[0]) < 1.05) continue;
    const sd = 9100 + Math.round(cx * 10);
    out.push({ kind: 'hedge', x: cx, y: 0, z: z + .04 * Math.sin(cx * 1.7), s: 1, seed: sd, rot: 0, len: 1.17 });
  }
  // gate: a topiary each side
  for (const s of [-1, 1]) out.push({ kind: 'bush', x: GATE[0] + s * .98, y: 0, z: z + .02, s: 1.1, seed: 9300 + s });
  const daisies = ['flower_cream', 'flower_pink', 'flower_gold', 'flower_lilac'];
  // verge between hedge and lane, and the far verge south of the lane
  for (let n = 0; n < 120; n++) {
    const sd = 9400 + n * 13, x = (rnd(sd, 1) - .5) * (2 * half + 9);
    const far = n % 3 === 0, lz = laneZ(x);
    const zz = far ? lz + LANE_HALF + .25 + rnd(sd, 2) * .9 : z + .38 + rnd(sd, 2) * Math.max(.1, lz - LANE_HALF - z - .5);
    if (laneDistance(x, zz) < LANE_HALF + .12 || Math.abs(x - approachX(zz)) < .55 && zz < lz) continue;
    const f = rnd(sd, 3);
    if (f < .5) for (let k = 0; k < 3; k++) out.push({ kind: k % 2 ? 'turf' : 'sedge', x: x + (rnd(sd, 10 + k) - .5) * .4, y: 0, z: zz + (rnd(sd, 20 + k) - .5) * .3, s: .7 + rnd(sd, 30 + k) * .6, seed: sd * 3 + k });
    else if (f < .78) for (let k = 0; k < 3; k++) out.push({ kind: daisies[(n + k) % 4], x: x + (rnd(sd, 40 + k) - .5) * .35, y: 0, z: zz + (rnd(sd, 50 + k) - .5) * .25, s: .75 + rnd(sd, 60 + k) * .4, seed: sd * 5 + k });
    else if (f < .86) out.push({ kind: 'woodland_stone', x, y: 0, z: zz, s: .5 + rnd(sd, 7) * .5, seed: sd });
    else if (f < .94) out.push({ kind: 'woodland_fern', x, y: 0, z: zz, s: .7 + rnd(sd, 8) * .4, seed: sd });
    else out.push({ kind: 'woodland_spire', x, y: 0, z: zz, s: .9 + rnd(sd, 9) * .3, seed: sd });
  }
  // two flat stones bed the approach into the lane edge
  for (const [k, t] of [[0, .35], [1, .8]] as const) { const zz = PLOT_FRONT + .25 + t * (laneZ(GATE[0]) - LANE_HALF - PLOT_FRONT - .1); out.push({ kind: 'gardenstone', x: approachX(zz) + (k ? .06 : -.05), y: 0, z: zz, s: 1.1, seed: 9700 + k }); }
  return out;
}

/** True where the forest must stay clear on the south side: the verge, the lane and a margin south of it. */
export function laneClear(x: number, z: number, level: number): boolean {
  const half = plotRadius(level) * DX;
  if (laneDistance(x, z) < LANE_HALF + 1.05) return true;
  return z > PLOT_FRONT - .2 && z < laneZ(x) && Math.abs(x) < half + 2.4;
}

/** Spots for the single props by the gate (consumed by house.ts). */
export const LANE_PROPS = {
  mailbox: { x: GATE[0] + 1.02, z: laneZ(GATE[0] + 1) - LANE_HALF - .32, face: Math.PI },
  lantern: { x: GATE[0] - .82, z: PLOT_FRONT + .95 },
  signpost: { x: GATE[0] - 2.6, z: laneZ(GATE[0] - 2.6) - LANE_HALF - .3, face: 0 },
  bench: { x: GATE[0] + 3.1, z: laneZ(GATE[0] + 3.1) - LANE_HALF - .55, face: Math.PI },
};
export const GARDEN_FIRST_ROW = ROWS - 3;

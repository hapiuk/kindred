import { BACK, DX, DZ, cellOf, keepIn, route, tileKey, walkable, walkCells, type Point } from './house';
import type { Room } from '../scene/room';

/** Finding a way round the furniture. Rooms and doors come from house.ts; this adds everything standing in them. */
type Floor = Pick<Room, 'plan' | 'blockerAt'>;
const STEP = 0.11;
/** Room for the cat's shoulders beside furniture: comfortable first, then a squeeze when nothing else gets there. */
const GAPS = [0.2, 0.14, 0.08];
const BODY = 0.2;

const free = (room: Floor, x: number, z: number, gap: number): boolean => walkable(room.plan, x, z, BODY) && room.blockerAt(x, z, gap) === null;

/** Can the cat go straight from one point to the other? */
export function clearWay(room: Floor, a: Point, b: Point, gap = GAPS[1]!): boolean {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.05));
  for (let i = 1; i <= n; i++) if (!free(room, a.x + (b.x - a.x) * i / n, a.z + (b.z - a.z) * i / n, gap)) return false;
  return true;
}

function search(room: Floor, from: Point, to: Point, gap: number): Point[] | null {
  const seen = new Map<string, boolean>(), at = (i: number, j: number): Point => ({ x: i * STEP, z: BACK + j * STEP });
  const ok = (i: number, j: number): boolean => { const k = `${i},${j}`; let v = seen.get(k); if (v === undefined) { const p = at(i, j); seen.set(k, v = free(room, p.x, p.z, gap)); } return v; };
  // both ends may be close beside a piece (that is where a cat gets onto it): start from the nearest open floor
  const near = (p: Point): [number, number] | null => {
    const ci = Math.round(p.x / STEP), cj = Math.round((p.z - BACK) / STEP); let best: [number, number] | null = null, bd = Infinity;
    for (let n = 0; n <= 5 && (!best || n * STEP < bd + STEP); n++) for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
      if (Math.max(Math.abs(i), Math.abs(j)) !== n || !ok(ci + i, cj + j)) continue;
      const q = at(ci + i, cj + j), d = Math.hypot(q.x - p.x, q.z - p.z); if (d < bd) { bd = d; best = [ci + i, cj + j]; }
    }
    return best;
  };
  const a = near(from), b = near(to); if (!a || !b) return null;
  const goal = b.join(), est = (i: number, j: number): number => Math.hypot(i - b[0], j - b[1]);
  const cost = new Map([[a.join(), 0]]), back = new Map<string, string>(), closed = new Set<string>();
  const heap: [number, number, number][] = []; // [estimate, i, j]
  const push = (n: [number, number, number]): void => { let k = heap.push(n) - 1; while (k) { const u = (k - 1) >> 1; if (heap[u]![0] <= n[0]) break; heap[k] = heap[u]!; k = u; } heap[k] = n; };
  const pop = (): [number, number, number] => { const top = heap[0]!, n = heap.pop()!; if (!heap.length) return top; let k = 0; for (;;) { let c = 2 * k + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1]![0] < heap[c]![0]) c++; if (heap[c]![0] >= n[0]) break; heap[k] = heap[c]!; k = c; } heap[k] = n; return top; };
  push([est(...a), ...a]);
  while (heap.length) {
    const [, i, j] = pop(), key = `${i},${j}`; if (closed.has(key)) continue; closed.add(key);
    if (key === goal) { const path: Point[] = []; for (let k: string | undefined = key; k; k = back.get(k)) { const [x, z] = k.split(',').map(Number) as [number, number]; path.unshift(at(x, z)); } return path; }
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
      if ((!di && !dj) || !ok(i + di, j + dj) || (di && dj && (!ok(i + di, j) || !ok(i, j + dj)))) continue;
      // a wall is thinner than a step: never hop over one
      const p = at(i, j), q = at(i + di, j + dj), mid = { x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 };
      if (tileKey(...cellOf(p.x, p.z)) !== tileKey(...cellOf(q.x, q.z)) && !free(room, mid.x, mid.z, gap)) continue;
      const k = `${i + di},${j + dj}`, c = cost.get(key)! + Math.hypot(di, dj); if (c >= (cost.get(k) ?? Infinity)) continue;
      cost.set(k, c); back.set(k, key); push([c + est(i + di, j + dj), i + di, j + dj]);
    }
  }
  return null;
}

/** The turns of a walk from `from` to `to` inside the house, round the furniture and through the doors. Always ends at `to`. */
export function walkRoute(room: Floor, from: Point, to: Point): Point[] {
  if (!walkCells(room.plan).has(tileKey(...cellOf(from.x, from.z)))) return [...route(room.plan, from, to), to];
  if (clearWay(room, from, to, GAPS[0])) return [to];
  for (const gap of GAPS) {
    const path = search(room, from, to, gap); if (!path) continue;
    // pull the string tight: keep only the corners
    const out: Point[] = []; let at = from, i = 0;
    if (!free(room, from.x, from.z, gap)) { at = path[0]!; out.push(at); }
    while (i < path.length - 1) { let j = path.length - 1; while (j > i + 1 && !clearWay(room, at, path[j]!, gap)) j--; at = path[j]!; out.push(at); i = j; }
    if (out.length > 1 && clearWay(room, out.at(-2)!, to, gap)) out.pop();
    else if (out.length === 1 && clearWay(room, from, to, gap)) out.pop();
    return [...out, to];
  }
  return [...route(room.plan, from, to), to]; // walled in by furniture: the old way is better than never moving again
}

/** Open floor for standing about, with space for the cat's whole length whichever way it faces. */
export function roomy(room: Floor, x: number, z: number): boolean { return walkable(room.plan, x, z, 0.3) && room.blockerAt(x, z, 0.32) === null; }

export function wanderSpot(room: Floor, near: Point, min: number, max: number): Point | null {
  for (let i = 0; i < 24; i++) {
    const a = Math.random() * Math.PI * 2, r = min + Math.random() * (max - min), p = keepIn(room.plan, near.x + Math.sin(a) * r, near.z + Math.cos(a) * r, 0.3);
    if (Math.hypot(p.x - near.x, p.z - near.z) >= min * 0.7 && roomy(room, p.x, p.z)) return p;
  }
  return null;
}

/** Does the cat's whole length fit here, facing this way? */
export function bodyFits(room: Floor, x: number, z: number, yaw: number, except?: Parameters<Room['blockerAt']>[3]): boolean {
  const s = Math.sin(yaw), c = Math.cos(yaw);
  for (const f of [0.34, 0.17, 0, -0.2]) if (room.blockerAt(x + s * f, z + c * f, 0.01, except) !== null) return false;
  return walkable(room.plan, x + s * 0.24, z + c * 0.24, 0.08);
}

export const turnTo = (from: number, to: number): number => { const d = (to - from) % (Math.PI * 2); return d > Math.PI ? d - Math.PI * 2 : d < -Math.PI ? d + Math.PI * 2 : d; };

/**
 * How a cat sets off. It curves into the new direction while walking, and only when the way is nearly behind it does it first step
 * round on the spot, no faster than its paws can follow. Returns the new heading and how fast it may go.
 */
export function steer(yaw: number, want: number, speed: number, dt: number, room = Infinity): { yaw: number; speed: number } {
  const err = turnTo(yaw, want), off = Math.abs(err);
  if (off > 1.9 || (off > 0.5 && room < 0.35)) return { yaw: yaw + Math.sign(err) * Math.min(off, 2.3 * dt), speed: 0 };
  const go = speed * Math.max(0.3, Math.cos(err)), rate = Math.min(4.5, 1.6 + go * 3.2);
  return { yaw: yaw + Math.sign(err) * Math.min(off, Math.max(rate * Math.min(1, off * 3), 0.25) * dt), speed: go };
}

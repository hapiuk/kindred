// Coordinates are grid intersections. A vertical edge runs towards +Z, horizontal towards +X.
// The parcel grew around the original grid. Keep the cell size and origin unchanged for existing saves.
// The plot grew south (rows 8..10, 0.7) so every house has a FRONT GARDEN between its south wall and the lane: old cells keep their
// coordinates, the new rows are ordinary buildable/paintable plot. South of row ROWS-1 lies the hedge verge, then the dirt lane.
export const DX = 1.1, DZ = 1.16, BACK = -2.6, ROWS = 11;
/** How many of the ROWS are the front-garden strip added in 0.7 (rows ROWS-GARDEN_ROWS .. ROWS-1). */
export const GARDEN_ROWS = 3;
export const plotRadius = (level: number) => 4 + level;
const LEGACY_ROWS = 5;
export const EDGES = ['Wall', 'Door', 'Window'] as const;
/** Outside ground (yard tiles): flagstones, clay pavers, stone path, lawn, flower bed, low clipped hedge. Older saves also used the first four as room floors (drawn as the closest indoor floor). */
export const GROUND_TILES = ['Slate', 'Clay', 'Path', 'Grass', 'Bed', 'Hedge'] as const;
/** Indoor floors (labels, textures and scale in src/scene/materials.ts). */
export const FLOOR_TILES = ['Oak', 'Pine', 'Walnut', 'Herringbone', 'Checker', 'SlateTile', 'Terracotta', 'Lino', 'CarpetCream', 'CarpetRose', 'CarpetSage', 'CarpetBlue', 'RagRug', 'Concrete'] as const;
export const TILES = [...GROUND_TILES, ...FLOOR_TILES] as const;
export const DEFAULT_FLOOR: Tile = 'Oak';
export type Edge = typeof EDGES[number];
export type Tile = typeof TILES[number];
/** First-time guided sequence, in strict order. 'done' = the permanent Blueprint / Decorate toggle. */
export const GUIDES = ['walls', 'floor', 'door', 'windows', 'done'] as const;
export type Guide = typeof GUIDES[number];
/** A drawn room: top-left cell and size in cells. Bookkeeping only - the tiles are the truth, a rect just says which tiles belong to one room. */
export interface Rect { i: number; j: number; w: number; d: number }
export interface House {
  level: number;
  edges: Record<string, Edge>;
  tiles: Record<string, Tile>;
  roof: 'Berry' | 'Pine' | 'Slate';
  turned: boolean;
  chosen: boolean;
  /** Outside tiles (patio, path...): keys of `tiles` that are NOT part of the house - no walls, not floor for furniture. A vacated area just vanishes and shows the lawn again. */
  yard?: Record<string, true>;
  /** Where the player is in the one-off first-time sequence. Missing on older saves = 'done'. */
  guide?: Guide;
  rooms?: Rect[];
  /**
   * Wide windows: anchor edge (the lowest i of a horizontal run, lowest j of a vertical one) -> width in cells (2 or 3). Every edge
   * a window covers is still a 'Window' in `edges`, so walls, the cat and furniture see it exactly as before; a 'Window' edge with no
   * entry here is a single window (every save before 0.7). See windowGroups().
   */
  windows?: Record<string, number>;
  /** Outside face of the outer walls (see EXTERIORS). Missing = the same finish as inside, which is how every older house looked. */
  exterior?: Exterior;
  /** Optional low, hinged pet entrance on the south front door. */
  catFlap?: boolean;
}
/** Outside wall finishes (labels, textures and scale in src/scene/materials.ts EXTERIOR). */
export const EXTERIORS = ['siding-white', 'siding-cream', 'siding-sage', 'siding-rose', 'siding-sky', 'siding-navy', 'batten', 'brick', 'stone', 'stucco', 'timber', 'shingle', 'log'] as const;
export type Exterior = typeof EXTERIORS[number];
/** A fresh plot starts with one small welcome floor, not an already-furnished house. */
export function emptyHouse(): House {
  return { level: 0, edges: {}, tiles: {}, roof: 'Berry', turned: false, chosen: false, guide: 'walls' };
}
export const tileKey = (x: number, z: number) => `${x},${z}`;
export const edgeKey = (x: number, z: number, vertical: boolean) => `${x},${z},${vertical ? 1 : 0}`;
/** Cells that belong to the house: everything in `tiles` except outside (yard) tiles. */
export function roomCells(h: House): string[] { return Object.keys(h.tiles).filter(k => !h.yard?.[k]); }
/** Is this cell on the buildable plot? The one place the editor asks about the plot's extent. */
export function inPlot(h: House, i: number, j: number): boolean { const r=plotRadius(h.level); return i >= -r && i < r && j >= 0 && j < ROWS; }
/** Explicit door/window choices survive normalization; unspecified perimeter edges become walls. */
export function floorEdges(h: House): Record<string, Edge> {
  const cells = new Set(roomCells(h));
  const result: Record<string, Edge> = {};
  const explicit = new Set(Object.keys(h.edges));
  for (const cell of cells) {
    const [x,z] = cell.split(',').map(Number);
    const sides: [number,number,boolean,number,number][] = [
      [x,z,true,x-1,z], [x+1,z,true,x+1,z], [x,z,false,x,z-1], [x,z+1,false,x,z+1],
    ];
    for (const [i,j,v,nx,nz] of sides) {
      if (cells.has(tileKey(nx,nz))) continue;
      const key=edgeKey(i,j,v);
      const prior=h.edges[key];
      result[key]=explicit.has(key)&&prior?prior:'Wall';
    }
  }
  if (!cells.size) {
    for (const [key,kind] of Object.entries(h.edges)) if (kind==='Door'||kind==='Window') result[key]=kind;
    return result;
  }
  // Preserve explicit interior dividers (wall/door/window) wherever there is floor on both sides.
  for (const [key,kind] of Object.entries(h.edges)) {
    const [i,j,v]=key.split(',').map(Number);
    if (!Number.isFinite(i)||!Number.isFinite(j)) continue;
    const a=v ? tileKey(i-1,j) : tileKey(i,j-1), b=tileKey(i,j);
    if (cells.has(a)&&cells.has(b)) result[key]=kind;
  }
  return result;
}
/** Ensure each disconnected floor component has a walkable exit to unbuilt ground. */
export function withAutoExit(h: House): House {
  const edges={...floorEdges(h)};
  const cells=new Set(roomCells(h));
  if(!cells.size) return {...h,edges};
  const unseen=new Set(cells);
  const components:string[][]=[];
  while(unseen.size) {
    const start=unseen.values().next().value as string;
    const queue=[start], component:string[]=[]; unseen.delete(start);
    for(let q=0;q<queue.length;q++) {
      const cell=queue[q], [x,z]=cell.split(',').map(Number); component.push(cell);
      for(const [dx,dz] of [[0,1],[0,-1],[1,0],[-1,0]]) {
        const next=tileKey(x+dx,z+dz);
        if(unseen.delete(next)){queue.push(next);}
      }
    }
    components.push(component);
  }
    for(const component of components) {
    const exits:{key:string;score:number}[]=[];
    const frontExits:{key:string;score:number}[]=[];
    let hasDoor=false;
    for(const cell of component) {
      const [x,z]=cell.split(',').map(Number);
      const candidates:[number,number,boolean,number,number][]=[
        [x,z,true,x-1,z],[x+1,z,true,x+1,z],[x,z,false,x,z-1],[x,z+1,false,x,z+1],
      ];
      for(const [i,j,v,nx,nz] of candidates) {
        if(cells.has(tileKey(nx,nz))) continue;
        const key=edgeKey(i,j,v);
        if(edges[key]==='Door') hasDoor=true;
        // Prefer the front-most perimeter (+Z / increasing j), then centre.
        const score = -j * 100 + Math.abs(x + .5);
        exits.push({key,score});
        if (!v && j === z + 1) frontExits.push({key,score});
      }
    }
    if(hasDoor) continue;
    const candidates = frontExits.length ? frontExits : exits;
    if(!candidates.length)continue;
    // A missing exit can be repaired without overwriting a placed window if a wall is available.
    candidates.sort((a,b)=>Number(edges[a.key]==='Window')-Number(edges[b.key]==='Window') || a.score-b.score);
    edges[candidates[0].key]='Door';
  }
  return {...h,edges};
}
export function hasFloor(h: House): boolean { return roomCells(h).length > 0; }
export function withAutoWalls(h: House): House { return withAutoExit(h); }
/**
 * Join a freshly added block of floor to the rooms it touches.
 *
 * `withAutoExit` only guarantees an exit per *disconnected* component, so a new
 * room drawn against an existing one inherits that room's front door and would
 * otherwise be sealed behind a solid seam. Each contiguous seam run therefore
 * gets a wall with exactly one door, placed mid-run so it never lands in a corner.
 * Keep the owner's door preference and use a solid wall for the door before sacrificing a window.
 */
export function withSeamDoors(h: House, added: Iterable<string>): House {
  const fresh = new Set(added);
  if (!fresh.size) return h;
  const cells = new Set(roomCells(h));
  const edges = { ...h.edges };
  // Edges wholly inside the new block are not walls at all.
  for (const cell of fresh) {
    const [x, z] = cell.split(',').map(Number);
    for (const [i, j, v, nx, nz] of [
      [x, z, true, x - 1, z], [x + 1, z, true, x + 1, z],
      [x, z, false, x, z - 1], [x, z + 1, false, x, z + 1],
    ] as [number, number, boolean, number, number][]) {
      if (fresh.has(tileKey(nx, nz))) delete edges[edgeKey(i, j, v)];
    }
  }
  // Collect seam edges: new floor on one side, pre-existing floor on the other.
  const seams: { key: string; i: number; j: number; v: boolean }[] = [];
  for (const cell of fresh) {
    const [x, z] = cell.split(',').map(Number);
    for (const [i, j, v, nx, nz] of [
      [x, z, true, x - 1, z], [x + 1, z, true, x + 1, z],
      [x, z, false, x, z - 1], [x, z + 1, false, x, z + 1],
    ] as [number, number, boolean, number, number][]) {
      const neighbour = tileKey(nx, nz);
      if (fresh.has(neighbour) || !cells.has(neighbour)) continue;
      seams.push({ key: edgeKey(i, j, v), i, j, v });
    }
  }
  if (!seams.length) return { ...h, edges };
  // Group into contiguous runs so a block touching two rooms gets a door to each.
  const byLine = new Map<string, { key: string; along: number }[]>();
  for (const s of seams) {
    const line = s.v ? `v${s.i}` : `h${s.j}`;
    const list = byLine.get(line) ?? [];
    list.push({ key: s.key, along: s.v ? s.j : s.i });
    byLine.set(line, list);
  }
  for (const list of byLine.values()) {
    list.sort((a, b) => a.along - b.along);
    let run: typeof list = [];
    const flush = (): void => {
      if (!run.length) return;
      const walls = run.filter(({ key }) => edges[key] !== 'Window');
      const available = walls.length ? walls : run;
      const chosen = run.find(({ key }) => edges[key] === 'Door') ?? available[Math.floor((available.length - 1) / 2)];
      for (const { key } of run) if (edges[key] !== 'Window') edges[key] = 'Wall';
      edges[chosen.key] = 'Door';
      run = [];
    };
    for (const entry of list) {
      if (run.length && entry.along !== run[run.length - 1].along + 1) flush();
      run.push(entry);
    }
    flush();
  }
  return { ...h, edges };
}
export function bounds(level: number) {
  const half = plotRadius(level) * DX;
  return { minX: -half, maxX: half, minZ: BACK, maxZ: BACK + ROWS * DZ };
}
export function starter(index = 0): House {
  const edges: House['edges'] = {}, tiles: House['tiles'] = {};
  for (let x = -3; x < 3; x++) {
    edges[`${x},0,0`] = x === 0 || x === -1 || (index === 1 && x === -3) ? 'Window' : 'Wall';
    edges[`${x},${LEGACY_ROWS},0`] = x === index - 1 ? 'Door' : 'Wall';
    for (let z=0;z<LEGACY_ROWS;z++) tiles[`${x},${z}`] = index===2&&x>=1?'Slate':index===1&&x<-1?(z===4?'Path':'Grass'):'Grass';
  }
  for (let z = 0; z < LEGACY_ROWS; z++) {
    for (const x of [-3, 3]) edges[`${x},${z},1`] = z === 1 || z === 3 ? 'Window' : 'Wall';
    if (index) edges[`${index === 1 ? -2 : 2},${z},1`] = z === 2 ? 'Door' : index === 1 ? 'Window' : 'Wall';
  }
  return { level: 0, edges, tiles, roof: index === 1 ? 'Pine' : index === 2 ? 'Slate' : 'Berry', turned: !!index, chosen: true, guide: 'done' };
}
export function readHouse(raw?: House): House {
  if (!raw || !raw.edges || !raw.tiles) return emptyHouse();
  const level = raw.level === 1 || raw.level === 2 ? raw.level : 0;
  const h: House = { level, edges: {}, tiles: {}, roof: ['Berry','Pine'].includes(raw.roof) ? raw.roof : 'Slate', turned: !!raw.turned, chosen: raw.chosen !== false };
  const r=plotRadius(level);
  for (let x = -r; x <= r; x++) for (let z = 0; z <= ROWS; z++) {
    const cell = `${x},${z}`;
    if (x < r && z < ROWS && TILES.includes(raw.tiles[cell])) h.tiles[cell] = raw.tiles[cell];
    for (const v of [0,1]) {
      const key = `${cell},${v}`;
      if ((v ? z < ROWS : x < r) && EDGES.includes(raw.edges[key])) h.edges[key] = raw.edges[key];
    }
  }
  // Outside tiles, the drawn-room list and the guided step are optional extras: older saves simply lack them.
  for (const k of Object.keys(raw.yard ?? {})) if (h.tiles[k]) (h.yard ??= {})[k] = true;
  if (Array.isArray(raw.rooms)) {
    const rooms = raw.rooms.filter(r => r && [r.i, r.j, r.w, r.d].every(Number.isInteger) && r.w > 0 && r.d > 0).slice(0, 24).map(r => ({ i: r.i, j: r.j, w: r.w, d: r.d }));
    if (rooms.length) h.rooms = rooms;
  }
  h.guide = hasFloor(h) ? (GUIDES.includes(raw.guide as Guide) ? raw.guide : 'done') : 'walls';
  if (hasFloor(h) && h.guide !== 'done') h.chosen = false; // mid-guide: the startup chooser resumes it
  // 0.7 extras: wide windows (validated again below against the normalised walls) and the outside wall finish.
  if (raw.windows && typeof raw.windows === 'object') {
    const windows: Record<string, number> = {};
    for (const [k, w] of Object.entries(raw.windows)) if ((w === 2 || w === 3) && /^-?\d+,-?\d+,[01]$/.test(k)) windows[k] = w;
    if (Object.keys(windows).length) h.windows = windows;
  }
  if (EXTERIORS.includes(raw.exterior as Exterior)) h.exterior = raw.exterior;
  if (raw.catFlap === true && frontDoorKey(h)) h.catFlap = true;
  // Legacy homes already have explicit perimeter edges and floor tiles. Preserve their custom
  // wall choices, while normalising missing perimeter segments for partially edited saves.
  return hasFloor(h) ? tidyWindows(withAutoExit(h)) : h;
}
export function segment(key: string) {
  const [i,j,v] = key.split(',').map(Number);
  return { x: (i + (v ? 0 : .5))*DX, z: BACK + (j + (v ? .5 : 0))*DZ, vertical: !!v, width: v ? DZ : DX };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Windows 1, 2 or 3 cells wide. A wide window is ONE object (one frame, one curtain pair, one light pool) recorded as an anchor edge +
// width in House.windows; its edges stay plain 'Window' edges. Anything that breaks a run (a door put in it, a room moved away) just
// leaves single windows behind - never an invalid wide one - because the groups are always re-derived from the walls.
// ---------------------------------------------------------------------------------------------------------------------------------
export const WINDOW_WIDTHS = [1, 2, 3] as const;
export interface WindowGroup { key: string; w: number; keys: string[]; vertical: boolean }
/** The `w` edge keys of a straight run that starts at the anchor `key`. */
export function runKeys(key: string, w: number): string[] {
  const [i, j, v] = key.split(',').map(Number);
  return Array.from({ length: w }, (_, k) => v ? edgeKey(i, j + k, true) : edgeKey(i + k, j, false));
}
/** Anchor of a set of same-orientation edges: the lowest along the wall. */
function anchorOf(keys: string[]): string {
  return keys.map(k => k.split(',').map(Number)).sort((a, b) => a[0] - b[0] || a[1] - b[1])[0].join(',');
}
/** World centre of a run of edges (where its one wall piece, curtain and light pool go). */
export function runCentre(keys: string[]): { x: number; z: number } {
  const a = segment(keys[0]), b = segment(keys[keys.length - 1]);
  return { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
}
/**
 * Why a straight run of wall edges cannot hold one window (null when it can). `free` edges may be windows (the ones being replaced).
 * The run must be one straight stretch of wall facing the same way: no corner, no door, no wall joining it part-way, no other window.
 */
function runProblem(h: House, edges: Record<string, Edge>, keys: string[], free: Set<string>): string | null {
  const cells = new Set(roomCells(h));
  let facing: string | null = null;
  for (const k of keys) {
    const kind = edges[k];
    if (!kind) return keys.length > 1 ? 'Not enough straight wall there: the wall ends or turns a corner.' : 'Tap a wall to put a window in it.';
    if (kind === 'Door') return 'It would cross the door.';
    if (kind === 'Window' && !free.has(k)) return 'Another window is in the way.';
    const [a, b] = edgeCells(k), f = `${+cells.has(a)}${+cells.has(b)}`;
    if (facing !== null && f !== facing) return 'It would cross a corner.';
    facing = f;
  }
  for (let n = 1; n < keys.length; n++) { // a wall meeting the run part-way along (a corner or a room divider)
    const [i, j, v] = keys[n].split(',').map(Number);
    const joins = v ? [edgeKey(i - 1, j, false), edgeKey(i, j, false)] : [edgeKey(i, j - 1, true), edgeKey(i, j, true)];
    if (joins.some(k => edges[k])) return 'A wall joins it part-way: it would cross a corner.';
  }
  return null;
}
/** Every window of the house as one object each: valid wide runs first (widest first), then every other 'Window' edge as a single. */
export function windowGroups(h: House, edges: Record<string, Edge> = floorEdges(h)): WindowGroup[] {
  const used = new Set<string>(), out: WindowGroup[] = [];
  const wide = Object.entries(h.windows ?? {}).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  for (const [key, w] of wide) {
    const keys = runKeys(key, w);
    if (keys.some(k => edges[k] !== 'Window' || used.has(k)) || runProblem(h, edges, keys, new Set(keys))) continue;
    for (const k of keys) used.add(k);
    out.push({ key, w, keys, vertical: key.endsWith(',1') });
  }
  for (const [key, kind] of Object.entries(edges)) if (kind === 'Window' && !used.has(key)) out.push({ key, w: 1, keys: [key], vertical: key.endsWith(',1') });
  return out;
}
/** The window an edge belongs to, if it is part of one. */
export function windowAt(h: House, key: string, edges: Record<string, Edge> = floorEdges(h)): WindowGroup | null {
  return windowGroups(h, edges).find(g => g.keys.includes(key)) ?? null;
}
/** Drop wide-window entries that no longer describe a valid run (their edges stay as single windows). */
export function tidyWindows(h: House): House {
  if (!h.windows) return h;
  const wide = windowGroups(h).filter(g => g.w > 1);
  const windows = Object.fromEntries(wide.map(g => [g.key, g.w]));
  const same = wide.length === Object.keys(h.windows).length;
  return same ? h : { ...h, windows: wide.length ? windows : undefined };
}
const WINDOW_NAME = ['window', 'window', 'wide window', 'large window'];
export const windowName = (w: number) => WINDOW_NAME[w] ?? 'window';
/**
 * Put a window `w` cells wide into the wall at `key` (the tapped edge; `frac` 0..1 is where along it the finger landed, so a wide
 * window centres on the touch). Windows wholly inside the new span are replaced by it (tap a small window with the Large tool to make
 * it large). The reason comes back when no placement covering the tapped edge fits.
 */
export function placeWindow(h: House, key: string, w: number, frac = .5): { house: House; key: string; keys: string[] } | { error: string; keys: string[] } {
  if (edgeKind(h, key) === 'none') return { error: 'No wall there. Draw a room first, then tap its wall.', keys: [key] };
  const edges = floorEdges(h);
  if (!edges[key]) return { error: 'Tap a wall to put a window in it.', keys: [key] };
  const [i, j, v] = key.split(',').map(Number), t = v ? j : i;
  const groups = windowGroups(h, edges);
  const anchors = Array.from({ length: w }, (_, k) => t - k).sort((a, b) => Math.abs(a + w / 2 - t - frac) - Math.abs(b + w / 2 - t - frac));
  let first: string | null = null, tried: string[] = [key];
  for (const a of anchors) {
    const anchor = v ? edgeKey(i, a, true) : edgeKey(a, j, false), keys = runKeys(anchor, w), span = new Set(keys);
    // Windows the new one covers completely are replaced; one it only partly overlaps is in the way.
    const inside = groups.filter(g => g.keys.some(k => span.has(k)));
    const partial = inside.some(g => g.keys.some(k => !span.has(k)));
    const why = partial ? 'Another window is in the way.' : runProblem(h, edges, keys, new Set(inside.flatMap(g => g.keys)));
    // Report the most useful reason: a door, corner or window in the way beats "the wall is not long enough here".
    if (why) { if (first === null || (first.startsWith('Not enough') && !why.startsWith('Not enough'))) { first = why; tried = keys; } continue; }
    const next = { ...edges }, windows = { ...h.windows };
    for (const g of inside) delete windows[g.key];
    for (const k of keys) next[k] = 'Window';
    if (w > 1) windows[anchor] = w;
    return { house: { ...h, edges: next, windows: Object.keys(windows).length ? windows : undefined }, key: anchor, keys };
  }
  return { error: first ?? `No room for a ${windowName(w)} there.`, keys: tried };
}
export function overlapsWall(h: House, x: number, z: number, hx: number, hz: number) {
  return Object.keys(floorEdges(h)).some(key => {
    const s = segment(key);
    return Math.abs(x-s.x) < hx + (s.vertical ? .03 : DX/2) && Math.abs(z-s.z) < hz + (s.vertical ? DZ/2 : .03);
  });
}
// Breadth-first flood doubles as build validation: never seal off the pet's food or litter.
function flood(h: House, start: string) {
  const parents = new Map<string,string>([[start,'']]);
  const edges=floorEdges(h);
  for (const cell of parents.keys()) {
    const [x,z] = cell.split(',').map(Number);
    for (const [dx,dz] of [[0,1],[0,-1],[1,0],[-1,0]]) {
      const i=x+dx,j=z+dz,next=`${i},${j}`;
      if (!inPlot(h,i,j) || parents.has(next)) continue;
      const edge = edges[`${Math.max(x,i)},${Math.max(z,j)},${Math.abs(dx)}`];
      if (!edge || edge === 'Door') parents.set(next,cell);
    }
  }
  return parents;
}
export const connected = (h: House) => flood(h,'0,0').size === 2*plotRadius(h.level)*ROWS;
export interface Point { x: number; z: number }

// ---------------------------------------------------------------------------------------------------------------------------------
// Where the cat may be. Once there is a house the cat lives INSIDE it: its walkable area is the room cells, and the boundary of that
// area is a wall even where an outside door opens (the cat does not wander out of the front door). An empty plot is all walkable.
// ---------------------------------------------------------------------------------------------------------------------------------
/** Walk data is asked for many times per frame: cache it per plan object (plans are replaced, not edited; the stamp catches stragglers). */
const walkCache = new WeakMap<House, { stamp: string; walk: Set<string>; edges: Record<string, Edge> }>();
function walkData(h: House): { walk: Set<string>; edges: Record<string, Edge> } {
  const stamp = `${h.level}|${Object.keys(h.tiles).length}|${Object.keys(h.edges).length}|${Object.keys(h.yard ?? {}).length}`;
  let hit = walkCache.get(h);
  if (!hit || hit.stamp !== stamp) { hit = { stamp, walk: computeWalk(h), edges: floorEdges(h) }; walkCache.set(h, hit); }
  return hit;
}
/** Cells the cat may walk on: the house's rooms, or the whole plot while nothing is built. */
export function walkCells(h: House): Set<string> { return walkData(h).walk; }
/** A private walk map for excursions. Never use this for placement, spawning, toys or the save. */
export function gardenPlan(h: House): House | null {
  if (!h.catFlap) return null;
  const door = frontDoorKey(h);
  if (!door) return null;
  const rooms = walkCells(h), edges = floorEdges(h), tiles = { ...h.tiles }, r = plotRadius(h.level);
  for (const key in edges) if (edges[key] === 'Door' && key !== door && !edgeCells(key).every(k => rooms.has(k))) edges[key] = 'Wall';
  for (let i = -r; i < r; i++) for (let j = 0; j < ROWS; j++) {
    const k = tileKey(i,j);
    if (rooms.has(k)) continue;
    if (tiles[k] === 'Bed' || tiles[k] === 'Hedge') delete tiles[k];
    else tiles[k] = 'Grass';
  }
  const plan = { ...h, edges, tiles, yard: undefined };
  return edgeCells(door).every(k => !!tiles[k]) ? plan : null;
}
function computeWalk(h: House): Set<string> {
  const cells = new Set(roomCells(h));
  if (cells.size) return cells;
  const r = plotRadius(h.level);
  for (let i = -r; i < r; i++) for (let j = 0; j < ROWS; j++) cells.add(tileKey(i, j));
  return cells;
}
export const cellOf = (x: number, z: number): [number, number] => [Math.floor(x / DX), Math.floor((z - BACK) / DZ)];
/** Is the way from cell (i,j) to its neighbour (ni,nj) closed for the cat? Doors are open; any other wall, and the edge of the walkable area, is closed. */
function closed(edges: Record<string, Edge>, walk: Set<string>, i: number, j: number, ni: number, nj: number): boolean {
  if (!walk.has(tileKey(ni, nj))) return true;
  const kind = edges[ni !== i ? edgeKey(Math.max(i, ni), j, true) : edgeKey(i, Math.max(j, nj), false)];
  return !!kind && kind !== 'Door';
}
/** A wall (not a door) meets this grid intersection. */
function walledCorner(edges: Record<string, Edge>, ci: number, cj: number): boolean {
  for (const key of [edgeKey(ci, cj, true), edgeKey(ci, cj - 1, true), edgeKey(ci, cj, false), edgeKey(ci - 1, cj, false)]) {
    const kind = edges[key];
    if (kind && kind !== 'Door') return true;
  }
  return false;
}
/** Push a point that lies in walkable cell (i,j) at least `r` away from that cell's closed sides and walled corners. */
function confineToCell(edges: Record<string, Edge>, walk: Set<string>, i: number, j: number, x: number, z: number, r: number): Point {
  const x0 = i * DX, x1 = x0 + DX, z0 = BACK + j * DZ, z1 = z0 + DZ;
  x = Math.min(x1, Math.max(x0, x)); z = Math.min(z1, Math.max(z0, z));
  if (closed(edges, walk, i, j, i - 1, j)) x = Math.max(x, x0 + r);
  if (closed(edges, walk, i, j, i + 1, j)) x = Math.min(x, x1 - r);
  if (closed(edges, walk, i, j, i, j - 1)) z = Math.max(z, z0 + r);
  if (closed(edges, walk, i, j, i, j + 1)) z = Math.min(z, z1 - r);
  // The end of a wall poking into an otherwise open cell corner (inside corners, divider ends, door jambs).
  for (const [ci, cj] of [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]]) {
    const cx = ci * DX, cz = BACK + cj * DZ, d = Math.hypot(x - cx, z - cz);
    if (d >= r || !walledCorner(edges, ci, cj)) continue;
    const ux = d > 1e-6 ? (x - cx) / d : (ci === i ? 1 : -1) * Math.SQRT1_2, uz = d > 1e-6 ? (z - cz) / d : (cj === j ? 1 : -1) * Math.SQRT1_2;
    x = cx + ux * r; z = cz + uz * r;
  }
  return { x, z };
}
/** The nearest point to (x,z) where something of radius `r` can stand inside the house: on a room cell, clear of every wall. */
export function keepIn(h: House, x: number, z: number, r = .25): Point {
  const { walk, edges } = walkData(h);
  let [i, j] = cellOf(x, z);
  if (!walk.has(tileKey(i, j))) {
    let best = Infinity;
    for (const c of walk) {
      const [ci, cj] = c.split(',').map(Number);
      const dx = Math.max(ci * DX - x, 0, x - (ci + 1) * DX), dz = Math.max(BACK + cj * DZ - z, 0, z - (BACK + (cj + 1) * DZ));
      const d = dx * dx + dz * dz;
      if (d < best) { best = d; i = ci; j = cj; }
    }
  }
  return confineToCell(edges, walk, i, j, x, z, r);
}
/** True when a body of radius `r` fits at (x,z) inside the house. */
export function walkable(h: House, x: number, z: number, r = .25): boolean {
  const p = keepIn(h, x, z, r);
  return Math.abs(p.x - x) < 1e-6 && Math.abs(p.z - z) < 1e-6;
}
/**
 * One movement step for the cat: from `from` towards `to`, never through a wall. Axis-separated, so the cat slides along a wall
 * instead of sticking to it. A cat that is (somehow) outside the house moves freely, and is walked back in by `route`.
 */
export function slide(h: House, from: Point, to: Point, r = .25): Point {
  const { walk, edges } = walkData(h), [i, j] = cellOf(from.x, from.z);
  if (!walk.has(tileKey(i, j))) return { x: to.x, z: to.z };
  const x0 = i * DX, x1 = x0 + DX, z0 = BACK + j * DZ, z1 = z0 + DZ;
  let x = to.x, z = to.z;
  if (x < x0 + r && closed(edges, walk, i, j, i - 1, j)) x = Math.max(x, Math.min(from.x, x0 + r));
  if (x > x1 - r && closed(edges, walk, i, j, i + 1, j)) x = Math.min(x, Math.max(from.x, x1 - r));
  if (z < z0 + r && closed(edges, walk, i, j, i, j - 1)) z = Math.max(z, Math.min(from.z, z0 + r));
  if (z > z1 - r && closed(edges, walk, i, j, i, j + 1)) z = Math.min(z, Math.max(from.z, z1 - r));
  const [ni, nj] = cellOf(x, z);
  if (ni === i && nj === j) return confineToCell(edges, walk, i, j, x, z, r);
  // Crossing a side is only possible through an open side (the clamps above); a diagonal step also needs both sides open.
  const ok = walk.has(tileKey(ni, nj)) && (ni === i || nj === j || (!closed(edges, walk, i, j, ni, j) && !closed(edges, walk, i, j, i, nj)));
  return ok ? confineToCell(edges, walk, ni, nj, x, z, r) : confineToCell(edges, walk, i, j, x, z, r);
}
/** A good default spot for the cat: the middle of the biggest room, clear of walls. */
export function homeSpot(h: House): Point {
  const cells = roomCells(h);
  if (!cells.length) return keepIn(h, 0, 0, .3);
  let biggest = new Set<string>();
  for (const c of components(new Set(cells))) if (c.size > biggest.size) biggest = c;
  const pts = [...biggest].map(c => c.split(',').map(Number));
  const mx = pts.reduce((s, p) => s + p[0] + .5, 0) / pts.length, mz = pts.reduce((s, p) => s + p[1] + .5, 0) / pts.length;
  pts.sort((a, b) => Math.hypot(a[0] + .5 - mx, a[1] + .5 - mz) - Math.hypot(b[0] + .5 - mx, b[1] + .5 - mz));
  const [i, j] = pts[0];
  return keepIn(h, (i + .5) * DX, BACK + (j + .5) * DZ, .3);
}
/** Breadth-first search over the cat's walkable cells, through doors only. */
function walkFlood(h: House, start: string): Map<string, string> {
  const { walk, edges } = walkData(h), parents = new Map<string, string>([[start, '']]);
  if (!walk.has(start)) return parents;
  for (const cell of parents.keys()) {
    const [x, z] = cell.split(',').map(Number);
    for (const [dx, dz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
      const next = tileKey(x + dx, z + dz);
      if (parents.has(next) || closed(edges, walk, x, z, x + dx, z + dz)) continue;
      parents.set(next, cell);
    }
  }
  return parents;
}
export function route(h: House, from: Point, to: Point): Point[] {
  const r=plotRadius(h.level);
  const cell = (p:Point) => `${Math.max(-r, Math.min(r-1,Math.floor(p.x/DX)))},${Math.max(0,Math.min(ROWS-1,Math.floor((p.z-BACK)/DZ)))}`;
  const a=cell(from), b=cell(to);
  if (a===b || !Object.values(floorEdges(h)).some(kind=>kind!=='Door')) return [];
  // Inside the house through its own doors first; only a cat that is outside (or rooms with no door between them) goes round outside.
  let parents=walkFlood(h,a);
  if (!parents.has(b)) parents=flood(h,a);
  const path: Point[]=[];
  if (!parents.has(b)) return path;
  for (let key=b; key; key=parents.get(key)!) {
    const [i,j] = key.split(',').map(Number);
    path.unshift({ x:(i+.5)*DX, z:BACK+(j+.5)*DZ });
  }
  // Keep straight corridors straight; preserve centres at each bend and doorway.
  return path.filter((p,i) => !i || i===path.length-1 || (path[i-1].x!==path[i+1].x && path[i-1].z!==path[i+1].z));
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Blueprint editing: rooms you drag out, move and turn; doors and windows you place, move and remove; outside tiles.
// Everything here is pure (House in, House out) so the editor can preview a drag on a throwaway plan and commit it as one undo step.
// ---------------------------------------------------------------------------------------------------------------------------------
/** The two cells an edge separates: [before, after] = [west, east] for a vertical edge, [north, south] for a horizontal one. */
export function edgeCells(key: string): [string, string] {
  const [i, j, v] = key.split(',').map(Number);
  return v ? [tileKey(i - 1, j), tileKey(i, j)] : [tileKey(i, j - 1), tileKey(i, j)];
}
/** interior: floor both sides. south: the house is north of it (it faces +Z, the front). outer: any other outside wall. none: no floor touches it. */
export function edgeKind(h: House, key: string): 'interior' | 'south' | 'outer' | 'none' {
  const cells = new Set(roomCells(h)), [a, b] = edgeCells(key), vertical = key.endsWith(',1');
  if (cells.has(a) && cells.has(b)) return 'interior';
  if (!vertical && cells.has(a)) return 'south';
  return cells.has(a) || cells.has(b) ? 'outer' : 'none';
}
function components(cells: Set<string>): Set<string>[] {
  const unseen = new Set(cells), out: Set<string>[] = [];
  while (unseen.size) {
    const start = unseen.values().next().value as string, queue = [start], comp = new Set([start]);
    unseen.delete(start);
    for (let q = 0; q < queue.length; q++) {
      const [x, z] = queue[q].split(',').map(Number);
      for (const [dx, dz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
        const next = tileKey(x + dx, z + dz);
        if (unseen.delete(next)) { queue.push(next); comp.add(next); }
      }
    }
    out.push(comp);
  }
  return out;
}
/** The house's front door (a Door on a south-facing outside wall), if there is one. */
export function frontDoorKey(h: House): string | null {
  for (const [key, kind] of Object.entries(floorEdges(h))) if (kind === 'Door' && edgeKind(h, key) === 'south') return key;
  return null;
}
/** Place a door, window or wall on an edge, or explain why not. A new front door REPLACES the old one: that is how it is moved. */
export function setOpening(h: House, key: string, kind: Edge): { house: House } | { error: string } {
  const where = edgeKind(h, key);
  if (where === 'none') return { error: 'No wall there. Draw a room first, then tap its wall.' };
  const edges = { ...floorEdges(h) };
  if (kind !== 'Wall' && !edges[key]) return { error: `Tap a wall to put a ${kind.toLowerCase()} in it.` };
  if (kind === 'Door') {
    if (where === 'outer') return { error: 'Your front door always faces south. Tap a south wall.' };
    if (where === 'south') {
      const comp = components(new Set(roomCells(h))).find(c => edgeCells(key).some(x => c.has(x)))!;
      for (const [other, v] of Object.entries(edges)) if (v === 'Door' && other !== key && edgeKind(h, other) !== 'interior' && edgeCells(other).some(x => comp.has(x))) edges[other] = 'Wall';
    }
  }
  // A wide window is one object: a door or wall put into any part of it takes the whole window out.
  const wide = edges[key] === 'Window' ? windowAt(h, key, edges) : null;
  if (wide && wide.w > 1) {
    if (kind === 'Window') return { house: h };
    for (const k of wide.keys) edges[k] = 'Wall';
  }
  edges[key] = kind;
  if (kind !== 'Door' && h.catFlap && key === frontDoorKey(h)) h = { ...h, catFlap: false };
  return { house: tidyWindows({ ...h, edges }) };
}
/** Take a door or window out (the wall closes). A wide window comes out whole. */
export function removeOpening(h: House, key: string): { house: House } | { error: string } {
  const edges = { ...floorEdges(h) };
  if (edges[key] !== 'Door' && edges[key] !== 'Window') return { error: 'Nothing to remove there.' };
  if (h.catFlap && key === frontDoorKey(h)) h = { ...h, catFlap: false };
  for (const k of edges[key] === 'Window' ? windowAt(h, key, edges)?.keys ?? [key] : [key]) edges[k] = 'Wall';
  return { house: tidyWindows({ ...h, edges }) };
}
/** Every house gets ONE front door and it faces south: outside doors on any other side close, and a south door is added if none is left. */
export function withSouthDoor(h: House): House {
  const cells = new Set(roomCells(h));
  if (!cells.size) return h;
  const edges = { ...floorEdges(h) };
  for (const [key, kind] of Object.entries(edges)) if (kind === 'Door' && edgeKind(h, key) === 'outer') edges[key] = 'Wall';
  return withAutoExit({ ...h, edges });
}
export const rectCells = (r: Rect): string[] => {
  const out: string[] = [];
  for (let i = r.i; i < r.i + r.w; i++) for (let j = r.j; j < r.j + r.d; j++) out.push(tileKey(i, j));
  return out;
};
/** Drag out a new room. Walls surround it, it gets the default floor, and a door joins it to any room it touches. */
export function drawRoom(h: House, r: Rect, tile: Tile = DEFAULT_FLOOR): House | string {
  const cells = rectCells(r), room = new Set(roomCells(h));
  if (cells.some(c => { const [i, j] = c.split(',').map(Number); return !inPlot(h, i, j); })) return 'That does not fit on the plot.';
  if (cells.some(c => room.has(c))) return 'Rooms cannot overlap. Drag out your room in empty space.';
  const tiles = { ...h.tiles }, yard = { ...h.yard };
  for (const c of cells) { tiles[c] = tile; delete yard[c]; }
  const base: House = { ...h, tiles, yard: Object.keys(yard).length ? yard : undefined, rooms: [...(h.rooms ?? []), r] };
  return tidyWindows(withSouthDoor(withSeamDoors({ ...base, edges: floorEdges(base) }, new Set(cells))));
}
/** The cells of the room under `cell`: its drawn rectangle if it has one, otherwise everything joined to it. */
export function roomAt(h: House, cell: string): string[] {
  const room = new Set(roomCells(h));
  if (!room.has(cell)) return [];
  for (const r of [...(h.rooms ?? [])].reverse()) {
    const set = rectCells(r).filter(c => room.has(c));
    if (set.includes(cell)) return set;
  }
  return [...(components(room).find(c => c.has(cell)) ?? [])];
}
export type RoomOp = { kind: 'move'; di: number; dj: number } | { kind: 'turn' };
/** Move or turn (90 degrees clockwise) a room on the grid, taking its floor, doors and windows with it. A string is the reason it cannot. */
export interface Reshaped { house: House; cells: string[]; /** Where a world point inside the room ends up. */ point: (x: number, z: number) => Point; /** Added to a carried piece's facing. */ turn: number }
export function reshapeRoom(h: House, set: string[], op: RoomOp): Reshaped | string {
  const S = new Set(set);
  if (!S.size) return 'Tap a room first.';
  const pts = set.map(c => c.split(',').map(Number));
  const i0 = Math.min(...pts.map(p => p[0])), j0 = Math.min(...pts.map(p => p[1]));
  const i1 = Math.max(...pts.map(p => p[0])), j1 = Math.max(...pts.map(p => p[1]));
  const w = i1 - i0 + 1, d = j1 - j0 + 1, room = new Set(roomCells(h));
  const others = new Set([...room].filter(c => !S.has(c)));
  type Map2 = { cell: (i: number, j: number) => [number, number]; point: (x: number, z: number) => [number, number] };
  const maps: Map2[] = [];
  if (op.kind === 'move') {
    if (!op.di && !op.dj) return { house: h, cells: set, point: (x, z) => ({ x, z }), turn: 0 };
    maps.push({ cell: (i, j) => [i + op.di, j + op.dj], point: (x, z) => [x + op.di, z + op.dj] });
  } else {
    const origins = new Set<string>();
    for (const o of [[Math.floor(i0 + (w - d) / 2), Math.floor(j0 + (d - w) / 2)], [Math.ceil(i0 + (w - d) / 2), Math.ceil(j0 + (d - w) / 2)], [i0, j0], [i0 + w - d, j0]]) origins.add(o.join(','));
    for (const o of origins) {
      const [ni, nj] = o.split(',').map(Number);
      maps.push({ cell: (i, j) => [ni + (d - 1 - (j - j0)), nj + (i - i0)], point: (x, z) => [ni + (d - (z - j0)), nj + (x - i0)] });
    }
  }
  let reason = 'That does not fit there.';
  for (const m of maps) {
    const dest = set.map(c => { const [i, j] = c.split(',').map(Number); return [c, ...m.cell(i, j)] as [string, number, number]; });
    if (dest.some(([, i, j]) => !inPlot(h, i, j))) { reason = 'That does not fit on the plot.'; continue; }
    if (dest.some(([, i, j]) => others.has(tileKey(i, j)))) { reason = 'Another room is in the way.'; continue; }
    const tEdge = (key: string) => {
      const [x, z, v] = key.split(',').map(Number);
      const p0 = m.point(x, z), p1 = v ? m.point(x, z + 1) : m.point(x + 1, z);
      return `${Math.min(p0[0], p1[0])},${Math.min(p0[1], p1[1])},${p0[0] === p1[0] ? 1 : 0}`;
    };
    const keep: Record<string, Edge> = {}, carried: Record<string, Edge> = {}, inner: Record<string, Edge> = {};
    for (const [key, kind] of Object.entries(floorEdges(h))) {
      const [a, b] = edgeCells(key), ina = S.has(a), inb = S.has(b);
      if (!ina && !inb) keep[key] = kind;
      else if (ina && inb) inner[tEdge(key)] = kind;
      else if (!others.has(ina ? b : a)) carried[tEdge(key)] = kind; // shared with a neighbouring room: left behind as a plain wall
    }
    // Wide windows travel as a unit: their anchor is re-found among the moved edges (a turn swaps which end is lowest).
    const windows: Record<string, number> = {};
    for (const g of windowGroups(h)) if (g.w > 1) windows[anchorOf(g.keys.map(k => edgeCells(k).some(c => S.has(c)) ? tEdge(k) : k))] = g.w;
    const tiles = { ...h.tiles }, yard = { ...h.yard };
    for (const c of set) delete tiles[c];
    for (const [c, i, j] of dest) { const k = tileKey(i, j); tiles[k] = h.tiles[c]; delete yard[k]; }
    const rects = (h.rooms ?? []).filter(r => !rectCells(r).some(c => S.has(c)));
    if (set.length === w * d) {
      const di = dest.map(x => x[1]), dj = dest.map(x => x[2]), ri = Math.min(...di), rj = Math.min(...dj);
      rects.push({ i: ri, j: rj, w: Math.max(...di) - ri + 1, d: Math.max(...dj) - rj + 1 });
    }
    const next: House = { ...h, tiles, yard: Object.keys(yard).length ? yard : undefined, rooms: rects.length ? rects : undefined, edges: { ...keep, ...carried }, windows: Object.keys(windows).length ? windows : undefined };
    const joined = withSeamDoors({ ...next, edges: floorEdges(next) }, new Set(dest.map(([, i, j]) => tileKey(i, j))));
    const point = (x: number, z: number): Point => { const [gx, gz] = m.point(x / DX, (z - BACK) / DZ); return { x: gx * DX, z: BACK + gz * DZ }; };
    return { house: tidyWindows(withSouthDoor({ ...joined, edges: { ...joined.edges, ...inner } })), cells: dest.map(([, i, j]) => tileKey(i, j)), point, turn: op.kind === 'turn' ? -Math.PI / 2 : 0 };
  }
  return reason;
}
/** Take floor away from rooms. Walls close up around what is left; the vacated ground is plain lawn again. */
export function eraseRoomCells(h: House, cells: string[]): House {
  const gone = new Set(cells.filter(c => h.tiles[c] && !h.yard?.[c]));
  if (!gone.size) return h;
  const tiles = { ...h.tiles };
  for (const c of gone) delete tiles[c];
  const next: House = { ...h, tiles };
  return tidyWindows(withSouthDoor({ ...next, edges: floorEdges(next) }));
}
/** Restyle the floor of existing rooms (never creates floor). Null when nothing would change. */
export function recolorRoomCells(h: House, cells: string[], tile: Tile): House | null {
  const hit = cells.filter(c => h.tiles[c] && !h.yard?.[c] && h.tiles[c] !== tile);
  if (!hit.length) return null;
  const tiles = { ...h.tiles };
  for (const c of hit) tiles[c] = tile;
  return { ...h, tiles };
}
/** Lay outside tiles (patio, path, lawn...) on ground that is not a room. Null when nothing would change. */
export function paintYard(h: House, cells: string[], tile: Tile): House | null {
  const room = new Set(roomCells(h)), tiles = { ...h.tiles }, yard = { ...h.yard };
  let n = 0;
  for (const c of cells) {
    const [i, j] = c.split(',').map(Number);
    if (room.has(c) || !inPlot(h, i, j) || (yard[c] && tiles[c] === tile)) continue;
    tiles[c] = tile; yard[c] = true; n++;
  }
  return n ? { ...h, tiles, yard } : null;
}
/** Lift outside tiles: the lawn shows through again. */
export function eraseYard(h: House, cells: string[]): House | null {
  const gone = cells.filter(c => h.yard?.[c]);
  if (!gone.length) return null;
  const tiles = { ...h.tiles }, yard = { ...h.yard };
  for (const c of gone) { delete tiles[c]; delete yard[c]; }
  return { ...h, tiles, yard: Object.keys(yard).length ? yard : undefined };
}
/** Bounding rectangle of a set of cells. */
export function cellsRect(cells: string[]): Rect {
  const pts = cells.map(c => c.split(',').map(Number));
  const i = Math.min(...pts.map(p => p[0])), j = Math.min(...pts.map(p => p[1]));
  return { i, j, w: Math.max(...pts.map(p => p[0])) - i + 1, d: Math.max(...pts.map(p => p[1])) - j + 1 };
}
type Side = 'north' | 'south' | 'west' | 'east';
/**
 * Make a room bigger or smaller (Sims-style push/pull of its walls). The room keeps its floor; new cells get the same floor and
 * vacated cells are lawn again. Doors and windows on a wall that moves slide with it (to the nearest free spot on the same side);
 * if one cannot fit any more the resize is refused with the reason, never silently dropped. A string is the reason it cannot.
 */
export function resizeRoom(h: House, set: string[], r: Rect): { house: House; cells: string[] } | string {
  const S = new Set(set);
  if (!S.size) return 'Tap a room first.';
  const old = cellsRect(set);
  if (set.length !== old.w * old.d) return 'Only rectangular rooms can be resized.';
  if (r.w < 1 || r.d < 1) return 'A room needs at least one tile.';
  if (r.i === old.i && r.j === old.j && r.w === old.w && r.d === old.d) return { house: h, cells: set };
  const R = new Set(rectCells(r)), room = new Set(roomCells(h));
  for (const c of R) { const [i, j] = c.split(',').map(Number); if (!inPlot(h, i, j)) return 'That does not fit on the plot.'; }
  const others = new Set([...room].filter(c => !S.has(c)));
  if ([...R].some(c => others.has(c))) return 'Another room is in the way.';
  const edges = floorEdges(h), kept: Record<string, Edge> = {}, inner: Record<string, Edge> = {};
  const sliding: { key: string; kind: Edge; side: Side; along: number; w: number }[] = [];
  const lost: Edge[] = [];
  // A wide window slides as one piece: only its anchor edge is queued, with its width.
  const wide = windowGroups(h, edges).filter(g => g.w > 1), groupOf = new Map(wide.flatMap(g => g.keys.map(k => [k, g] as const)));
  const windows: Record<string, number> = {};
  for (const g of wide) if (!g.keys.some(k => edgeCells(k).some(c => S.has(c)))) windows[g.key] = g.w;
  for (const [key, kind] of Object.entries(h.edges)) {
    const [a, b] = edgeCells(key);
    if (!S.has(a) && !S.has(b)) { kept[key] = kind; continue; }
    if (!edges[key]) continue;
    const vertical = key.endsWith(',1'), [ei, ej] = key.split(',').map(Number);
    if (S.has(a) && S.has(b)) { // an interior divider: kept while both of its cells stay
      if (R.has(a) && R.has(b)) inner[key] = kind; else if (kind !== 'Wall') lost.push(kind);
      if (R.has(a) && R.has(b) && groupOf.get(key)?.key === key) windows[key] = groupOf.get(key)!.w;
      continue;
    }
    const mine = S.has(a) ? a : b, across = mine === a ? b : a;
    if (others.has(across)) { if (R.has(mine)) kept[key] = kind; continue; } // seam with a neighbour: re-joined below
    if (kind === 'Wall') continue;
    const g = groupOf.get(key);
    if (g && g.key !== key) continue;
    const side: Side = vertical ? (mine === b ? 'west' : 'east') : (mine === b ? 'north' : 'south');
    sliding.push({ key, kind, side, along: vertical ? ej : ei, w: g?.w ?? 1 });
  }
  if (lost.length) return `That would remove an inside ${lost[0].toLowerCase()}. Take it out first.`;
  // Slide each opening onto the same side of the new rectangle: same position if it is still there, else the nearest free one.
  const placed = new Set<string>();
  const sideKey = (side: Side, along: number) => side === 'west' ? edgeKey(r.i, along, true) : side === 'east' ? edgeKey(r.i + r.w, along, true)
    : side === 'north' ? edgeKey(along, r.j, false) : edgeKey(along, r.j + r.d, false);
  const outerOk = (side: Side, along: number) => { const [a, b] = edgeCells(sideKey(side, along)); const across = side === 'west' || side === 'north' ? a : b; return !others.has(across); };
  const NAME: Record<Side, string> = { north: 'back', south: 'front', west: 'left', east: 'right' };
  // A wall meeting the side part-way (a divider inside the room) splits it: a wide window may not straddle that point.
  const joint = (side: Side, at: number) => !!inner[side === 'north' ? edgeKey(at, r.j, true) : side === 'south' ? edgeKey(at, r.j + r.d - 1, true)
    : side === 'west' ? edgeKey(r.i, at, false) : edgeKey(r.i + r.w - 1, at, false)];
  // Front doors first so they get the best spot, then the widest windows (they need the most wall).
  sliding.sort((x, y) => Number(y.kind === 'Door') - Number(x.kind === 'Door') || y.w - x.w);
  for (const o of sliding) {
    const lo = o.side === 'west' || o.side === 'east' ? r.j : r.i, n = o.side === 'west' || o.side === 'east' ? r.d : r.w;
    const want = Math.min(lo + n - o.w, Math.max(lo, o.along));
    let got: string | null = null;
    for (let k = 0; k < n * 2 && !got; k++) {
      const along = want + (k % 2 ? -(k + 1) / 2 : k / 2);
      if (along < lo || along + o.w > lo + n) continue;
      const span = Array.from({ length: o.w }, (_, q) => along + q);
      if (span.some(a => !outerOk(o.side, a) || placed.has(sideKey(o.side, a))) || span.slice(1).some(a => joint(o.side, a))) continue;
      got = sideKey(o.side, along);
    }
    if (!got) return `No room on the ${NAME[o.side]} wall for its ${o.kind === 'Window' ? windowName(o.w) : 'door'}. Remove one first.`;
    for (const k of runKeys(got, o.w)) { placed.add(k); kept[k] = o.kind; }
    if (o.w > 1) windows[got] = o.w;
  }
  const tiles = { ...h.tiles }, yard = { ...h.yard }, counts = new Map<Tile, number>();
  for (const c of set) counts.set(h.tiles[c], (counts.get(h.tiles[c]) ?? 0) + 1);
  const floor = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
  for (const c of set) if (!R.has(c)) delete tiles[c]; // vacated: back to lawn
  for (const c of R) if (!S.has(c)) { tiles[c] = floor; delete yard[c]; }
  const rects = (h.rooms ?? []).filter(x => !rectCells(x).some(c => S.has(c)));
  rects.push({ ...r });
  const next: House = { ...h, tiles, yard: Object.keys(yard).length ? yard : undefined, rooms: rects, edges: kept, windows: Object.keys(windows).length ? windows : undefined };
  const joined = withSeamDoors({ ...next, edges: floorEdges(next) }, R);
  const house = tidyWindows(withSouthDoor({ ...joined, edges: { ...joined.edges, ...inner } }));
  if (Object.keys(house.windows ?? {}).length < Object.keys(windows).length) return 'A wide window would not fit on its wall any more. Make it smaller first.';
  return { house, cells: [...R] };
}
/** Cover the house's floor with as few rectangles as possible (row-major greedy): one roof gable per rectangle. */
export function roofRects(h: House): Rect[] {
  const cells = new Set(roomCells(h)), used = new Set<string>(), out: Rect[] = [];
  const sorted = [...cells].map(c => c.split(',').map(Number)).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const free = (i: number, j: number) => cells.has(tileKey(i, j)) && !used.has(tileKey(i, j));
  for (const [i, j] of sorted) {
    if (!free(i, j)) continue;
    let w = 1; while (free(i + w, j)) w++;
    let d = 1; while (Array.from({ length: w }, (_, k) => free(i + k, j + d)).every(Boolean)) d++;
    for (let a = 0; a < w; a++) for (let b = 0; b < d; b++) used.add(tileKey(i + a, j + b));
    out.push({ i, j, w, d });
  }
  return out;
}

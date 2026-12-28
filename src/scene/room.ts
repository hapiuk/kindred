import { BACK, DX, DZ, bounds, cellOf, emptyHouse, floorEdges, keepIn, overlapsWall, roomCells, segment, starter, tileKey, walkable, type House } from '../game/house';
import { windowInward } from './curtains';
import { HouseView, FLOOR_Y, SCENERY, SCENERY_HEIGHTS, type SceneryName } from './house';
import { leatherGrey, pile, weaveTexture, woodTexture } from './surfaces';
import { applyExterior, applyWall, type WallId } from './materials';
import { fountainFlow, waterStation } from './water';
import {
  Box3, BoxGeometry, CanvasTexture, CatmullRomCurve3, Color, CylinderGeometry,
  Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, PointLight,
  RepeatWrapping, SphereGeometry, Sprite, SpriteMaterial, SRGBColorSpace, TorusGeometry,
  TubeGeometry, Vector3,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { buildPlant } from './props';
import { textures } from './effects';

/** Wall finish (paint, wallpaper, panelling, brick...): see WALLS in ./materials. One finish for the whole house. */
export type WallpaperId = WallId;
export type CarpetId = 'blush' | 'navy' | 'sage' | 'cream';
export type FabricId = 'blush' | 'sage' | 'leather' | 'navy';
export type WoodId = 'oak' | 'walnut' | 'white';
export type LightId = 'lamp' | 'fairy' | 'pendant' | 'window';
export interface RoomLook { wallpaper: WallpaperId; carpet: CarpetId; fabric: FabricId; wood: WoodId; light: LightId }
export const DEFAULT_LOOK: RoomLook = { wallpaper: 'cream', carpet: 'blush', fabric: 'blush', wood: 'oak', light: 'lamp' };
export interface Spot { x: number; z: number; y?: number; face?: number }
export interface RoomAnchors {
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  bowl: Spot; bowlDish: Spot; sofa: Spot; sofaSeat: Spot; armchair: Spot; armchairSeat: Spot; catTree: Spot; catTreeTop: Spot;
  litter: Spot; litterBox: Spot; toy: Spot; rug: Spot; tv: Spot; radio: Spot; window: Spot; bed: Spot;
}

export type PieceKey = 'sofa' | 'armchair' | 'catTree' | 'lamp' | 'tv' | 'radio' | 'coffeeTable' | 'rug' | 'bed' | 'toyBasket' | 'bowlDish' | 'litter' | 'plant' | 'christmas' | 'water' | 'coral' | 'fountain' | 'shelf' | 'sink' | 'bath';
export interface PieceLayout { x: number; z: number; face: number; placed?: boolean }
export type RoomLayout = Partial<Record<PieceKey, PieceLayout>>;
export interface FurnitureTarget { readonly key: PieceKey; readonly layout: Readonly<PieceLayout> }
type Vec = [number, number, number];
// Footprints are centred; offsets are in furniture space (+Z faces out).
export const DEFAULT_LAYOUT: Record<PieceKey, PieceLayout> = {
  coral:{x:-1.5,z:2.52,face:0}, water:{x:-1.62,z:1.9,face:0}, fountain:{x:-.8,z:1.9,face:0}, shelf:{x:2.34,z:-2.31,face:0}, sink:{x:-2.48,z:-2.19,face:0}, bath:{x:1.16,z:2.51,face:0},
  sofa: { x: 0, z: -2.04, face: 0 }, armchair: { x: -1.69, z: -.44, face: 1.34 },
  catTree: { x: -2.67, z: -2.02, face: .36 }, lamp: { x: -1.5, z: -1.84, face: 0 },
  tv: { x: 2.5, z: -1.68, face: -.79 }, radio: { x: -3.02, z: -.51, face: Math.PI / 2 },
  coffeeTable: { x: .32, z: -.93, face: 0 }, rug: { x: 0, z: -.36, face: 0 },
  bed: { x: 1.47, z: .28, face: -.4 }, toyBasket: { x: 2.1, z: -.26, face: 0 },
  bowlDish: { x: -2.43, z: 1.91, face: 0 }, litter: { x: 2.68, z: 2.23, face: -1.57 },
  plant: { x: 1.46, z: -1.93, face: 0 }, christmas: { x: -2.73, z: .72, face: 0 },
};
function spot(p: PieceLayout, forward = 0, side = 0, y = 0): Spot {
  const c = Math.cos(p.face), s = Math.sin(p.face);
  return { x: p.x + forward * s + side * c, z: p.z + forward * c - side * s, y, face: p.face };
}
// ---- Edit-mode geometry -------------------------------------------------------------------------
// Measured from the rendered models (face 0): world-space width (x) and depth (z) of each piece.
export const FOOTPRINT: Record<PieceKey, [number, number]> = {
  coral:[.47,.47], water:[.46,.46], fountain:[.62,.62], shelf:[1,.4], sink:[1.12,.7], bath:[1.4,.72],
  sofa: [2.3, .87], armchair: [.97, .91], catTree: [.82, .84], lamp: [.5, .5], tv: [1.56, .55], radio: [1.1, .43],
  coffeeTable: [.94, .94], rug: [3.28, 2.46], bed: [.97, .78], toyBasket: [.47, .47], bowlDish: [.86, .65],
  litter: [.95, .8], plant: [.5, .5], christmas: [.7, .7],
};
export const PIECE_LABEL: Record<PieceKey, string> = {
  coral:'Coral bowl', water:'Water bowl', fountain:'Fountain', shelf:'Bookshelf', sink:'Kitchen sink', bath:'Bathtub',
  sofa: 'Sofa', armchair: 'Armchair', catTree: 'Cat tree', lamp: 'Lamp', tv: 'TV', radio: 'Radio', coffeeTable: 'Coffee table',
  rug: 'Rug', bed: 'Cat bed', toyBasket: 'Toy basket', bowlDish: 'Food dish', litter: 'Litter tray', plant: 'Plant', christmas: 'Tree',
};
/** Care furniture the cat depends on: it can be moved and turned but never stored. */
export const CORE_PIECES: ReadonlySet<PieceKey> = new Set<PieceKey>(['bed', 'litter', 'bowlDish']);
/**
 * World-space Y of the walkable floor surface: the top of the house tile slabs. It is DEFINED in house.ts (floorMesh builds the slabs
 * and owns the number) and re-exported here for existing importers. EVERY piece of furniture is parented to a body group lifted
 * by this so its base rests ON the floor; anything lying flat on the floor (rug, dish, droppings) must sit above it.
 */
export { FLOOR_Y };
/** Thin decals lying on the floor (rug) float this far above it; enough for the depth buffer on mobile GPUs. */
const DECAL_LIFT = .008;
const DISH_MAT_THICKNESS = .02;
export const ROOM_BOUNDS = { minX: -3.3, maxX: 3.3, minZ: -2.6, maxZ: 3.2 };
export const GRID = .1;
const TAU = Math.PI * 2;
export const wrapAngle = (a: number): number => ((a % TAU) + TAU) % TAU;
/** Half extents of the axis-aligned box around a rotated footprint. */
export function footprintHalf(key: PieceKey, face: number): { hx: number; hz: number } {
  const [w, d] = FOOTPRINT[key], c = Math.abs(Math.cos(face)), s = Math.abs(Math.sin(face));
  return { hx: (w * c + d * s) / 2, hz: (w * s + d * c) / 2 };
}
/** Keep a layout inside the room (walls included); never trusts the stored numbers. */
export function clampToRoom(key: PieceKey, p: PieceLayout, b = ROOM_BOUNDS): PieceLayout {
  const { hx, hz } = footprintHalf(key, p.face);
  const out: PieceLayout = { ...p, x: Math.min(b.maxX - hx, Math.max(b.minX + hx, p.x)), z: Math.min(b.maxZ - hz, Math.max(b.minZ + hz, p.z)) };
  return out;
}
/** Grid + wall snapping for a dragged piece; returns a layout that is always inside the room. */
export function snapToGrid(key: PieceKey, p: PieceLayout, b = ROOM_BOUNDS): PieceLayout {
  const { hx, hz } = footprintHalf(key, p.face), t = .14;
  let x = Math.round(p.x / GRID) * GRID, z = Math.round(p.z / GRID) * GRID;
  if (Math.abs(x - hx - b.minX) < t) x = b.minX + hx; else if (Math.abs(x + hx - b.maxX) < t) x = b.maxX - hx;
  if (Math.abs(z - hz - b.minZ) < t) z = b.minZ + hz; else if (Math.abs(z + hz - b.maxZ) < t) z = b.maxZ - hz;
  return clampToRoom(key, { ...p, x: +x.toFixed(3), z: +z.toFixed(3) }, b);
}
/** Separating-axis test of two rotated rectangles (strict: touching edges are fine). */
function rectsOverlap(ka: PieceKey, a: PieceLayout, kb: PieceKey, b: PieceLayout, gap: number): boolean {
  const [aw, ad] = FOOTPRINT[ka], [bw, bd] = FOOTPRINT[kb];
  const axes = [[Math.cos(a.face), -Math.sin(a.face)], [Math.sin(a.face), Math.cos(a.face)], [Math.cos(b.face), -Math.sin(b.face)], [Math.sin(b.face), Math.cos(b.face)]];
  const dx = b.x - a.x, dz = b.z - a.z;
  for (const [ax, az] of axes) {
    const ra = (Math.abs(ax * Math.cos(a.face) - az * Math.sin(a.face)) * aw + Math.abs(ax * Math.sin(a.face) + az * Math.cos(a.face)) * ad) / 2;
    const rb = (Math.abs(ax * Math.cos(b.face) - az * Math.sin(b.face)) * bw + Math.abs(ax * Math.sin(b.face) + az * Math.cos(b.face)) * bd) / 2;
    if (Math.abs(dx * ax + dz * az) >= ra + rb + gap) return false;
  }
  return true;
}
/** Separating-axis test of two rotated rectangles given by centre, size and facing. */
function obbOverlap(ax: number, az: number, aw: number, ad: number, af: number, bx: number, bz: number, bw: number, bd: number, bf: number): boolean {
  const axes = [[Math.cos(af), -Math.sin(af)], [Math.sin(af), Math.cos(af)], [Math.cos(bf), -Math.sin(bf)], [Math.sin(bf), Math.cos(bf)]];
  const dx = bx - ax, dz = bz - az;
  for (const [ux, uz] of axes) {
    const ra = (Math.abs(ux * Math.cos(af) - uz * Math.sin(af)) * aw + Math.abs(ux * Math.sin(af) + uz * Math.cos(af)) * ad) / 2;
    const rb = (Math.abs(ux * Math.cos(bf) - uz * Math.sin(bf)) * bw + Math.abs(ux * Math.sin(bf) + uz * Math.cos(bf)) * bd) / 2;
    if (Math.abs(dx * ux + dz * uz) >= ra + rb) return false;
  }
  return true;
}
/** How far in front of a door (on each floor side) furniture must stay clear, and how much of the opening must be free. */
const DOOR_CLEAR = .42, DOOR_SPAN = .74;
export type PlaceProblem = 'floor' | 'wall' | 'door' | 'plot';
function insideFootprint(key: PieceKey, p: PieceLayout, x: number, z: number, pad: number): boolean {
  const [w, d] = FOOTPRINT[key], dx = x - p.x, dz = z - p.z;
  const lx = dx * Math.cos(p.face) - dz * Math.sin(p.face), lz = dx * Math.sin(p.face) + dz * Math.cos(p.face);
  return Math.abs(lx) <= w / 2 + pad && Math.abs(lz) <= d / 2 + pad;
}
export const MOVABLE_PIECES: PieceKey[] = ['sofa','armchair','catTree','lamp','tv','radio','coffeeTable','rug','bed','toyBasket','bowlDish','litter','plant','christmas','water','coral','fountain','shelf','sink','bath'];
const createAnchors = (): RoomAnchors => ({
  bounds: { ...ROOM_BOUNDS },
  sofa: {x:0,z:0}, sofaSeat: {x:0,z:0}, armchair: {x:0,z:0}, armchairSeat: {x:0,z:0},
  catTree: {x:0,z:0}, catTreeTop: {x:0,z:0}, bowl: {x:0,z:0}, bowlDish: {x:0,z:0},
  litter: {x:0,z:0}, litterBox: {x:0,z:0}, toy: {x:0,z:0}, rug: {x:0,z:0},
  tv: {x:0,z:0}, radio: {x:0,z:0}, window: {x:0,z:-1.37}, bed: {x:0,z:0},
});
const RUG = { blush: '#c86d79', navy: '#344b6c', sage: '#718e77', cream: '#dfc499' };
const FABRIC = { blush: '#e8a3a0', sage: '#91af93', leather: '#93522e', navy: '#384e73' };
const WOOD = { oak: '#bd8351', walnut: '#68412e', white: '#eee6db' };
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const mat = (color: string, roughness = .85) => new MeshStandardMaterial({ color, roughness });
/** Forest scenery names under public/room/. Each loads once for the HouseView instance batches. */
/** Loads one scenery GLB, fits it uniformly to `height` metres, base on y=0 and centred on x/z. Rejects on failure so callers keep their primitives. */
async function loadScenery(name: SceneryName, height: number): Promise<Group> {
  const model=(await loader.loadAsync(`${import.meta.env.BASE_URL}room/${name}.glb`)).scene;
  const bounds=new Box3().setFromObject(model,true), center=bounds.getCenter(new Vector3());
  const scale=height/bounds.getSize(new Vector3()).y;
  model.scale.multiplyScalar(scale); model.position.set(-center.x,-bounds.min.y,-center.z).multiplyScalar(scale);
  model.traverse(o=>{
    if(!(o instanceof Mesh)) return;
    o.castShadow=o.receiveShadow=true;
    for(const m of Array.isArray(o.material)?o.material:[o.material]) if(m instanceof MeshStandardMaterial) { m.metalness=0; m.roughness=.87; }
  });
  const template=new Group(); template.add(model); return template;
}
function put(parent: Group, mesh: Mesh, x: number, y: number, z: number, cast = true) {
  mesh.position.set(x, y, z); mesh.receiveShadow = true; mesh.castShadow = cast; parent.add(mesh); return mesh;
}
function box(parent: Group, size: Vec, pos: Vec, material: MeshStandardMaterial, radius = 0) {
  return put(parent, new Mesh(radius ? new RoundedBoxGeometry(...size, 2, radius) : new BoxGeometry(...size), material), ...pos);
}
function texture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
  draw(canvas.getContext('2d')!);
  const map = new CanvasTexture(canvas); map.colorSpace = SRGBColorSpace; map.anisotropy = 4; return map;
}
function carpet(color: string) {
  return texture(768, 576, c => {
    c.fillStyle = color; c.fillRect(0, 0, 768, 576);
    c.strokeStyle = '#ffe6bbbd'; c.fillStyle = '#ffebcb80';
    for (const n of [10, 19, 51, 57]) { c.lineWidth = n === 51 ? 5 : 2; c.strokeRect(n, n, 768 - 2*n, 576 - 2*n); }
    const star = (x: number, y: number, r: number) => {
      c.beginPath();
      for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, s = i % 2 ? r * .36 : r; c.lineTo(x + s * Math.cos(a), y + s * Math.sin(a)); }
      c.closePath(); c.fill();
    };
    for (let x = 36; x <= 732; x += 24) for (const y of [34, 542]) star(x, y, 8);
    for (let y = 58; y < 540; y += 24) for (const x of [34, 734]) star(x, y, 8);
    c.globalAlpha = .55;
    for (let i = -4; i <= 4; i++) for (let j = -2; j <= 2; j++) star(384 + i * 72, 288 + j * 80, (i + j) % 2 ? 4 : 12);
    c.lineWidth = 3;
    for (const s of [1, .93, .74]) {
      c.beginPath(); c.moveTo(384 - 245*s, 288); c.lineTo(384, 288 - 190*s); c.lineTo(384 + 245*s, 288); c.lineTo(384, 288 + 190*s); c.closePath(); c.stroke();
    }
    c.globalAlpha = 1; pile(c, 768, 576); // tufted pile (replaces the old scan-line stripes)
  });
}

export class Room {
  readonly group = new Group();
  readonly anchors = createAnchors();
  private wall = mat('#ffffff');
  /** Outside face of the outer walls (House.exterior); unused while a house has no exterior finish. */
  private outside = mat('#ffffff');
  private rug = mat('#ffffff', 1);
  private wood = mat(WOOD.oak);
  private fabric = mat(FABRIC.blush);
  private pieces = {} as Record<PieceKey, Group>;
  /** Child of each piece group, lifted to FLOOR_Y: all models/meshes live here so edit-mode can still animate the outer group's y. */
  private bodies = {} as Record<PieceKey, Group>;
  private layout: Record<PieceKey, PieceLayout> = structuredClone(DEFAULT_LAYOUT);
  private glbNodes = new Map<string, Group>();
  private litterGroup = new Group();
  private accidentGroup = new Group();
  private fairy = new Group();
  private pendant = new Group();
  private light = new PointLight('#ffb56a', 4, 6);
  private waterTime = {value:0};
  plan = emptyHouse();
  readonly house = new HouseView(this.wall, this.outside);
  setHouse(plan: House) {
    this.plan=plan;
    if(plan.exterior && this.skin.outside!==plan.exterior){ applyExterior(this.outside,plan.exterior); this.skin.outside=plan.exterior; }
    Object.assign(this.anchors.bounds,bounds(plan.level));
    this.house.rebuild(plan);
    this.updateAnchors();
  }
  private tvGlow = mat('#374b52');
  private radioGlow = mat('#efc781');
  private tvCanvas = document.createElement('canvas');
  private tvTexture = new CanvasTexture(this.tvCanvas);
  private tvVideos: HTMLVideoElement[] = [];
  private tvCurrent = 0;
  private tvNextAt = 0;
  private frameCanvases: HTMLCanvasElement[] = [];
  private frameTextures: CanvasTexture[] = [];
  private frameSources: (string|null)[] = [];
  private look = { ...DEFAULT_LOOK };
  private tableMat?: MeshStandardMaterial;
  private upholstery: MeshStandardMaterial[] = [];
  /** Which optional pieces the player owns (shop) - a piece is shown only if owned AND placed. */
  private owned: Record<PieceKey, boolean> = { sofa: true, armchair: true, catTree: true, lamp: true, tv: true, radio: true, coffeeTable: true, rug: true, bed: true, toyBasket: true, bowlDish: true, litter: true, plant: true, christmas: false, water:false, coral:false, fountain:false, bath:false, sink:false, shelf:false };
  private present = new Set<PieceKey>();
  /** Called when the room had to move a piece by itself (a newly bought piece whose spot was taken). */
  onAutoMove: ((layout: RoomLayout) => void) | null = null;

  constructor() {
    this.group.name = 'living-room';
    for (const k of Object.keys(DEFAULT_LAYOUT) as PieceKey[]) {
      const p = this.layout[k], g = new Group(); g.name = k; g.position.set(p.x, 0, p.z); g.rotation.y = p.face;
      const body = new Group(); body.name = `${k}-body`; body.position.y = FLOOR_Y; g.add(body);
      this.pieces[k] = g; this.bodies[k] = body; this.group.add(g);
    }
    this.shell(); this.group.add(this.house.group); this.setHouse(this.plan); this.fixtures(); this.decor();
    this.tvCanvas.width = 320; this.tvCanvas.height = 180;
    const tvCtx = this.tvCanvas.getContext('2d')!;
    tvCtx.fillStyle = '#172739'; tvCtx.fillRect(0, 0, 320, 180);
    tvCtx.fillStyle = '#f6d9a5'; tvCtx.font = 'bold 18px sans-serif'; tvCtx.textAlign = 'center'; tvCtx.fillText('KINDRED TV', 160, 95);
    this.tvTexture.colorSpace = SRGBColorSpace;
    this.tvTexture.needsUpdate = true;
    this.accidentGroup.position.y = FLOOR_Y; // droppings lie on the floor surface, not inside it
    this.group.add(this.litterGroup, this.accidentGroup);
    // Model origins and dimensions differ by export. Fit the measured bounds, not the origin.
    this.forest();
    this.asset('sofa', 'sofa', [2.3, .98, .87]);
    this.asset('armchair', 'armchair', [.97, .97, .91]);
    this.asset('catTree', 'cat_tree', [.82, 1.82, .84]);
    this.asset('litter', 'litter_box', [.95, .38, .8]);
    this.asset('coffeeTable', 'coffee_table', [.94, .4, .94]);
    this.asset('tv', 'tv', [.91, .7, .44], .44);
    this.asset('radio', 'radio', [.57, .38, .25], .75);
    this.asset('bath', 'bath', [1.4, .723, .72]);
    this.asset('sink', 'sink', [1.12, 1.16, .7]);
    this.asset('fountain', 'fountain', [.62, .456, .62]);
    this.setLook(DEFAULT_LOOK);
    this.setFurniture({ armchair:false, catTree:false, coffeeTable:false, tv:false, radio:false, toyBasket:false });
    this.applyLayout(this.layout);
    this.makeFrames();
  }

  private makeFrames() {
    // Procedural pixel-friendly frames mounted on the back wall, no generated asset required.
    const wall = this.bodies.tv;
    for (let i = 0; i < 3; i++) {
      const frame = new Group(); frame.name = `picture-frame-${i + 1}`;
      frame.position.set(-1.65 + i * 1.12, 1.55 + (i === 1 ? .12 : 0), -2.44);
      wall.add(frame);
      const wood = mat(i === 1 ? '#c88b55' : '#e6c18c');
      box(frame, [.78, .68, .075], [0, 0, 0], wood, .025);
      const canvas = document.createElement('canvas'); canvas.width = 160; canvas.height = 130;
      const ctx = canvas.getContext('2d')!; ctx.fillStyle = '#f6ead5'; ctx.fillRect(0, 0, 160, 130);
      ctx.fillStyle = '#cbb895'; ctx.fillRect(11, 11, 138, 108);
      ctx.fillStyle = '#5d5262'; ctx.font = 'bold 14px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('ADD PHOTO', 80, 68);
      const tex = new CanvasTexture(canvas); tex.colorSpace = SRGBColorSpace; tex.needsUpdate = true;
      const picture = new Mesh(new PlaneGeometry(.62, .5), new MeshBasicMaterial({ map: tex }));
      picture.position.set(0, 0, .042); frame.add(picture);
      this.frameCanvases.push(canvas); this.frameTextures.push(tex); this.frameSources.push(null);
    }
  }

  private paintCanvas(canvas: HTMLCanvasElement, dataUrl: string | null): void {
    const c = canvas.getContext('2d')!;
    const index=this.frameCanvases.indexOf(canvas);
    if(index<0)return;
    this.frameSources[index]=dataUrl;
    c.fillStyle = '#f5ead8'; c.fillRect(0, 0, canvas.width, canvas.height);
    if (!dataUrl) { c.fillStyle = '#80745f'; c.font = 'bold 14px sans-serif'; c.textAlign = 'center'; c.fillText('ADD PHOTO', canvas.width / 2, canvas.height / 2); return; }
    const image = new Image();
    image.onload = () => { if(this.frameSources[index]!==dataUrl)return; c.fillStyle = '#f5ead8'; c.fillRect(0, 0, canvas.width, canvas.height); const s = Math.max(canvas.width / image.width, canvas.height / image.height); const w = canvas.width * s, hh = canvas.height * s; c.drawImage(image, (canvas.width - w) / 2, (canvas.height - hh) / 2, w, hh); this.frameTextures[index].needsUpdate = true; };
    image.src = dataUrl;
  }

  setFramePhoto(index: number, dataUrl: string | null): void {
    const canvas = this.frameCanvases[index]; if (!canvas) return;
    this.paintCanvas(canvas, dataUrl); this.frameTextures[index].needsUpdate = true;
  }
  setTvClip(dataUrl: string | null): void {
    this.tvVideos.forEach(v => v.pause()); this.tvVideos = [];
    if (!dataUrl) return;
    // A single selection is still playable; keepsakesSheet supplies the selected queue via setTvClips.
    this.setTvClips([dataUrl]);
  }
  setTvClips(dataUrls: string[]): void {
    this.tvVideos.forEach(v => { v.pause(); v.removeAttribute('src'); v.load(); });
    this.tvVideos=[];
    if(!dataUrls.length) {
      const ctx=this.tvCanvas.getContext('2d')!;
      ctx.fillStyle='#17242d';ctx.fillRect(0,0,this.tvCanvas.width,this.tvCanvas.height);
      this.tvTexture.needsUpdate=true;this.tvCurrent=0;return;
    }
    this.tvVideos = dataUrls.map((url) => {
      const video = document.createElement('video'); video.src = url; video.muted = true; video.playsInline = true; video.preload = 'auto';
      return video;
    });
    this.tvCurrent = 0; this.tvNextAt = 0;
    const first = this.tvVideos[0]; if (first) void first.play().catch(() => undefined);
  }

  private shell() {
    this.rug.polygonOffset = true; this.rug.polygonOffsetFactor = -1; this.rug.polygonOffsetUnits = -1;
    put(this.bodies.rug, new Mesh(new PlaneGeometry(3.28, 2.46), this.rug), 0, DECAL_LIFT, 0, false).rotation.x = -Math.PI/2;
  }

  private fixtures() {
    const brass = mat('#a87439',.38), linen = mat('#ffe1ac'); linen.emissive.set('#ffb74d'); linen.emissiveIntensity = 1.2;
    const lamp = this.bodies.lamp;
    put(lamp,new Mesh(new CylinderGeometry(.22,.24,.055,24),brass),0,.028,0);
    put(lamp,new Mesh(new CylinderGeometry(.018,.025,1.48,10),brass),0,.76,0);
    put(lamp,new Mesh(new CylinderGeometry(.19,.29,.36,32),linen),0,1.47,0);
    const glow = (g:Group,p:Vector3,s:number) => {
      const sprite = new Sprite(new SpriteMaterial({map:textures.soft(),color:'#ffb55c',opacity:.42,transparent:true,depthWrite:false}));
      sprite.position.copy(p); sprite.scale.setScalar(s); g.add(sprite);
    };
    glow(lamp,new Vector3(0,1.47,.23),1.05);
    const wire = mat('#553728');
    const pts = Array.from({length:25},(_,i)=>new Vector3((i-12)*.14,2.82-.29*Math.abs(Math.sin(i*Math.PI/12)),-2.23));
    put(this.fairy,new Mesh(new TubeGeometry(new CatmullRomCurve3(pts),48,.007,5,false),wire),0,0,0,false);
    for(const p of pts) {
      put(this.fairy,new Mesh(new SphereGeometry(.028,8,6),new MeshBasicMaterial({color:'#fff2bd',toneMapped:false})),p.x,p.y-.025,p.z,false);
      glow(this.fairy,p,.32);
    }
    this.pendant.position.set(this.layout.coffeeTable.x,2.38,this.layout.coffeeTable.z);
    put(this.pendant,new Mesh(new CylinderGeometry(.012,.012,1.56,8),wire),0,.88,0);
    put(this.pendant,new Mesh(new CylinderGeometry(.1,.37,.25,32),brass),0,.08,0);
    put(this.pendant,new Mesh(new SphereGeometry(.12,16,12),linen),0,-.035,0);
    glow(this.pendant,new Vector3(0,-.085,.11),.85);
    this.group.add(this.light,this.fairy,this.pendant);
  }

  private cabinet(g:Group,w:number,h:number,d:number) {
    const dark = mat('#563824'), gold = mat('#efbd6b');
    for(const x of [-1,1]) for(const z of [-1,1]) box(g,[.06,.12,.06],[x*(w/2-.09),.06,z*(d/2-.08)],dark);
    box(g,[w-.05,h-.16,d-.035],[0,(h+.04)/2,0],this.wood);
    box(g,[w,.06,d],[0,h-.03,0],this.wood,.018);
    box(g,[w-.085,h-.205,.015],[0,(h+.04)/2,d/2-.014],dark);
    for(const sign of [-1,1]) {
      box(g,[w/2-.055,h-.22,.024],[sign*(w/4-.02),(h+.04)/2,d/2],this.wood,.011);
      put(g,new Mesh(new SphereGeometry(.022,10,8),gold),sign*.075,(h+.04)/2,d/2+.025);
    }
  }

  private decor() {
    const p = this.bodies;
    waterStation(p.coral,false,this.waterTime,true); waterStation(p.water,false,this.waterTime);
    const glaze=mat('#fff6df',.23), teal=mat('#58928a'), metal=mat('#ba935a',.3);
    for(const side of [-1,1]) box(p.shelf,[.06,1.55,.4],[side*.47,1.55/2,0],this.wood);
    for(let i=0;i<=4;i++) {
      box(p.shelf,[.88,.05,.4],[0,.06+i*.37,0],this.wood);
      if(i<4) for(let j=0;j<5;j++) { const height=.19+.055*((j+i)%3); box(p.shelf,[.105,height,.26],[-.38+j*.115,.085+i*.37+height/2,0],[teal,glaze,metal][(i+j)%3]); }
    }
    this.cabinet(p.tv,1.56,.44,.5); this.cabinet(p.radio,1.1,.75,.38);
    const fern = buildPlant(); fern.scale.setScalar(.77); fern.position.set(.59,.44,0); p.tv.add(fern);
    for(let i=0;i<3;i++) box(p.radio,[.17,.052,.25],[-.41,.776+.052*i,0],mat(['#698078','#f3c16e','#bd6953'][i]));
    const plant = buildPlant(); plant.scale.setScalar(1.49); p.plant.add(plant);
    for (const side of [-1,1]) {
      const pillow = box(p.sofa,[.385,.38,.16],[side*.72,.65,-.026],mat(side>0?'#f3c471':'#92afa1'),.075);
      pillow.rotation.set(-.28,-side*.31,-side*.21);
    }
    const pad = put(p.bed,new Mesh(new CylinderGeometry(.4,.4,.115,32),mat('#f7debd')),0,.0575,0); pad.scale.z=.81;
    const rim = put(p.bed,new Mesh(new TorusGeometry(.39,.093,10,40),this.fabric),0,.1,0); rim.rotation.x=Math.PI/2; rim.scale.y=.81;
    put(p.toyBasket,new Mesh(new CylinderGeometry(.22,.17,.27,24),mat('#ae7244')),0,.135,0);
    for(let j=0;j<4;j++) put(p.toyBasket,new Mesh(new TorusGeometry(.18+j*.014,.014,6,20),mat('#deb77f')),0,.048+j*.07,0).rotation.x=Math.PI/2;
    for(let i=0;i<3;i++) put(p.toyBasket,new Mesh(new SphereGeometry(.086,12,8),mat(['#f0b047','#84b6b5','#dc685c'][i])),(i-1)*.099,.3+(i%2)*.06,i%2?-.06:.06);
    const dish = put(p.bowlDish,new Mesh(new CylinderGeometry(.43,.43,DISH_MAT_THICKNESS,32),mat('#75958a')),0,DISH_MAT_THICKNESS/2,0); dish.scale.z=.76;
    box(p.litter,[.8,.05,.62],[0,.165,0],mat('#c7b593'),.023);
    this.litterGroup.position.copy(this.pieces.litter.position); this.litterGroup.position.y=this.anchors.litterBox.y!;
  }

  /** Loads each scenery GLB once and hands the templates to the house. A failed asset keeps its primitives. */
  private async forest() {
    const templates:Partial<Record<SceneryName,Group>>={};
    await Promise.all(SCENERY.map(async name=>{
      try { templates[name]=await loadScenery(name,SCENERY_HEIGHTS[name]); }
      catch (error) { console.warn(`Using fallback for ${name}`,error); }
    }));
    this.house.useScenery(templates);
  }

  private async asset(key:PieceKey, name:string, size:Vec, base=0) {
    const parent=this.bodies[key];
    // Only the asset is swapped. Never replace or re-enable the ownership group or its stand.
    const fallback=new Group(); parent.add(fallback); fallback.position.y=base;
    const [w,h,d]=size;
    const washware=key==='bath'||key==='sink'||key==='fountain';
    if(key==='sofa'||key==='armchair') {
      box(fallback,[w,.36,d],[0,.28,0],this.fabric,.07);
      box(fallback,[w,h-.36,.2],[0,(h+.36)/2,-d/2+.1],this.fabric,.07);
      for(const side of [-1,1]) {
        box(fallback,[.14,.29,d],[side*(w/2-.07),.52,0],this.fabric,.06);
        for(const end of [-1,1]) box(fallback,[.065,.11,.065],[side*(w/2-.11),.055,end*(d/2-.12)],this.wood);
      }
    } else if(key==='catTree'||key==='coffeeTable') {
      put(fallback,new Mesh(new CylinderGeometry(w/2,w/2,.08,24),this.wood),0,h-.04,0);
      put(fallback,new Mesh(new CylinderGeometry(.09,.13,h-.07,12),this.wood),0,(h-.07)/2,0);
      box(fallback,[w*.7,.06,d*.7],[0,.03,0],this.wood);
    } else if(key==='litter') {
      box(fallback,[w,.18,d],[0,.09,0],mat('#d8c5bb'),.065);
    } else if(key==='fountain') {
      waterStation(fallback,true,this.waterTime);
    } else if(key==='sink') {
      this.cabinet(fallback,1.1,.8,.66);
      box(fallback,[w,.08,d],[0,.83,0],mat('#fff6df',.23),.025);
      box(fallback,[.73,.03,.42],[0,.875,.055],mat('#58928a'),.012);
      const brass=mat('#ba935a',.3);
      box(fallback,[.05,.29,.05],[0,1,-.24],brass); box(fallback,[.05,.05,.24],[0,1.14,-.14],brass);
    } else if(key==='bath') {
      box(fallback,[1.32,.48,.68],[0,.24,0],mat('#58928a'),.12);
      box(fallback,[w,.12,d],[0,.5,0],mat('#fff6df',.23),.055);
      box(fallback,[1.21,.035,.55],[0,.55,0],mat('#89c7cf'),.017);
    } else {
      box(fallback,size,[0,h/2,0],this.wood,.045);
      if (key === 'tv') {
        const screen = new Mesh(new PlaneGeometry(w*.7,h*.72), new MeshBasicMaterial({ map: this.tvTexture }));
        screen.position.set(-.05,h/2,d/2+.012); fallback.add(screen);
      } else box(fallback,[w*.7,h*.72,.02],[-.05,h/2,d/2],this.radioGlow,.01);
    }
    try {
      const model=(await loader.loadAsync(`${import.meta.env.BASE_URL}room/${name}.glb`)).scene;
      const bounds=new Box3().setFromObject(model,true), center=bounds.getCenter(new Vector3());
      const scale=new Vector3(...size).divide(bounds.getSize(new Vector3()));
      model.scale.multiply(scale); model.position.set(-center.x,-bounds.min.y,-center.z).multiply(scale); model.position.y+=base;
      model.traverse(o=>{
        if(!(o instanceof Mesh)) return;
        o.castShadow=o.receiveShadow=true;
        for(const m of Array.isArray(o.material)?o.material:[o.material]) if(m instanceof MeshStandardMaterial) {
          if(washware) {
            if(key==='sink' && m.name==='Washware oak') this.sinkOak=m;
            continue; // preserve authored ceramic, brass and linen responses
          }
          m.metalness=0; m.roughness=.87;
          if(key==='sofa'||key==='armchair'||key==='coffeeTable') {
            // Neutralise the baked pink/green/yellow dye while retaining the original seams and grain.
            const map=m.map;
            if(map) {
              const image=map.image as ImageBitmap;
              const neutral=texture(image.width,image.height,c=>{
                c.filter='grayscale(1) brightness(135%)'; c.drawImage(image,0,0);
              });
              neutral.flipY=map.flipY; m.map=neutral; map.dispose();
            }
            if(key==='coffeeTable') this.tableMat=m; else this.upholstery.push(m);
          }
          if(key==='tv'||key==='radio') {
            m.emissiveMap=m.map; m.emissive.set(key==='tv'?'#809db2':'#f89e42');
            if(key==='tv') this.tvGlow=m; else this.radioGlow=m;
          }
        }
      });
      if (key === 'tv') {
        // Parent to the piece body, NOT the model: the model carries the auto-fit's non-uniform scale (and offset), which a child would inherit.
        // Metres in the fitted box (measured against the GLB's own CRT glass: slightly left of centre, upper half, front face at +d/2).
        const screen = new Mesh(new PlaneGeometry(.6,.4), new MeshBasicMaterial({ map: this.tvTexture }));
        screen.position.set(-.066,base+.43,d/2+.012); parent.add(screen);
      }
      if(key==='fountain') fountainFlow(model,this.waterTime);
      this.tint(); fallback.visible=false; parent.add(model); this.glbNodes.set(name,model);
    } catch (error) { console.warn(`Using fallback for ${name}`,error); }
  }

  /** Which look each baked surface texture was last painted for: textures are rebuilt (and the old one freed) only when that choice changes. */
  private skin: { wall?: string; wood?: string; fabric?: string; outside?: string } = {};
  private leather?: CanvasTexture;
  private sinkOak?: MeshStandardMaterial;
  private tint() {
    const {fabric,wood,wallpaper}=this.look, leatherSofa=fabric==='leather';
    if(this.skin.wall!==wallpaper) {
      applyWall(this.wall, wallpaper); this.skin.wall=wallpaper;
    }
    if(this.skin.wood!==wood) {
      this.wood.map?.dispose(); this.wood.map=woodTexture(wood,WOOD[wood]); this.wood.color.set('#ffffff'); this.wood.needsUpdate=true; this.skin.wood=wood;
    }
    if(this.skin.fabric!==fabric) {
      if(this.fabric.map!==this.leather) this.fabric.map?.dispose(); this.fabric.map=fabric==='leather'?null:weaveTexture(FABRIC[fabric]); this.fabric.needsUpdate=true; this.skin.fabric=fabric;
    }
    // Fallback sofa/bed: baked colour (white tint). GLB upholstery keeps its own neutral weave map and is tinted; leather swaps in pebbled grain + bump.
    this.fabric.color.set(leatherSofa?FABRIC.leather:'#ffffff'); if(leatherSofa) this.fabric.map=(this.leather??=leatherGrey());
    for(const m of this.upholstery) {
      m.userData.cloth??=m.map; const wasLeather=!!m.bumpMap;
      m.color.set(FABRIC[fabric]); m.roughness=leatherSofa?.42:.94;
      m.map=leatherSofa?(this.leather??=leatherGrey()):m.userData.cloth; m.bumpMap=leatherSofa?this.leather!:null; m.bumpScale=leatherSofa?.5:0;
      if(wasLeather!==leatherSofa) m.needsUpdate=true;
    }
    this.tableMat?.color.set(WOOD[wood]);
    this.sinkOak?.color.set(wood==='oak'?'#c99a67':WOOD[wood]);
  }
  setLook(look:RoomLook) {
    if(!this.rug.map||look.carpet!==this.look.carpet) {
      this.rug.map?.dispose(); this.rug.map=carpet(RUG[look.carpet]); this.rug.needsUpdate=true;
    }
    this.look={...look}; this.tint();
    this.fairy.visible=look.light==='fairy'; this.pendant.visible=look.light==='pendant';
    const l=this.light;
    switch(look.light) {
      case 'lamp': l.position.copy(this.pieces.lamp.position).add(new Vector3(.12,1.4,.19)); l.color.set('#ffb45b'); break;
      case 'fairy': l.position.set(0,2.45,-1.68); l.color.set('#ffac54'); break;
      case 'pendant': l.position.copy(this.pendant.position); l.position.y-=.27; l.color.set('#ffc879'); break;
      case 'window': l.position.set(0,2.16,-1.92); l.color.set('#cde5ff'); break;
    }
    this.sync(true);
  }
  applyLayout(layout: RoomLayout) {
    for (const key of Object.keys(DEFAULT_LAYOUT) as PieceKey[]) {
      const supplied = layout[key];
      const p = supplied && Number.isFinite(supplied.x) && Number.isFinite(supplied.z) && Number.isFinite(supplied.face)
        ? { ...DEFAULT_LAYOUT[key], ...supplied } : { ...DEFAULT_LAYOUT[key] };
      this.layout[key] = p;
      const g = this.pieces[key];
      g.position.set(p.x, 0, p.z); g.rotation.y = p.face;
    }
    this.sync(false);
    return this.layout;
  }
  private updateAnchors() {
    const anchors = this.anchors;
    // `y` is height above the floor surface; both standing and elevated anchors are world-space.
    const s = (key: PieceKey, f = 0, side = 0, y = 0) => spot(this.layout[key], f, side, FLOOR_Y + y);
    const update = (dest: Spot, src: Spot) => { dest.x = src.x; dest.z = src.z; dest.y = src.y; dest.face = src.face; };
    // Standing spots in front of furniture are pushed to open floor so the cat never ends up inside another piece.
    const open = (src: Spot, own: PieceKey | null): Spot => {
      const c = this.nearestOpenFloor(src.x, src.z, .12, own);
      return { ...src, x: c.x, z: c.z };
    };
    update(anchors.sofa, open(s('sofa', .87, -.58), 'sofa')); update(anchors.sofaSeat, s('sofa', .12, -.37, .46));
    update(anchors.armchair, open(s('armchair', .89), 'armchair')); update(anchors.armchairSeat, s('armchair', .1, 0, .44));
    update(anchors.catTree, open(s('catTree', .8), 'catTree')); update(anchors.catTreeTop, s('catTree', 0, .04, 1.82));
    update(anchors.bowlDish, s('bowlDish',0,0,DISH_MAT_THICKNESS)); update(anchors.bowl, open(s('bowlDish', -.53), 'bowlDish'));
    update(anchors.litter, open(s('litter', .92), 'litter')); update(anchors.litterBox, s('litter', 0, 0, .19));
    update(anchors.tv, s('tv', .95)); update(anchors.radio, s('radio', .64, -.54));
    update(anchors.toy, open(s('toyBasket', .49, -.94), 'toyBasket')); update(anchors.rug, open(s('rug', .59), 'rug'));
    // Keep the window anchor tied to the actual window, independent of furniture.
    update(anchors.window, open(this.windowSpot(), null)); update(anchors.bed, s('bed', 0, 0, .115));
    this.litterGroup.position.set(this.layout.litter.x, anchors.litterBox.y!, this.layout.litter.z);
    this.pendant.position.set(this.layout.coffeeTable.x, 2.38, this.layout.coffeeTable.z);
    if (this.look.light === 'lamp') this.light.position.copy(this.pieces.lamp.position).add(new Vector3(.12,1.4,.19));
  }
  /**
   * Where the cat sits to look out: facing the back-most row of real windows, centred on that row and 1.23 m into the room (the
   * original room's anchor, 0,-1.37, is exactly this for its two north windows). Side windows only when there is no north one.
   */
  private windowSpot(): Spot {
    const rows = new Map<string, { xs: number[]; zs: number[]; ix: number; iz: number; rank: number }>();
    for (const [key, kind] of Object.entries(floorEdges(this.plan))) {
      if (kind !== 'Window') continue;
      const inward = windowInward(this.plan, key);
      if (!inward) continue;
      const g = segment(key), line = `${inward.x},${inward.z},${g.vertical ? g.x.toFixed(2) : g.z.toFixed(2)}`;
      const row = rows.get(line) ?? { xs: [], zs: [], ix: inward.x, iz: inward.z, rank: inward.z > 0 ? g.z : 100 + (inward.z < 0 ? 50 : 0) + Math.abs(g.x) };
      row.xs.push(g.x); row.zs.push(g.z); rows.set(line, row);
    }
    let best: Spot | null = null, bestRank = Infinity;
    for (const r of rows.values()) {
      if (r.rank >= bestRank) continue;
      // The longest run of side-by-side windows on that wall (ties: the one nearest the middle) is the view.
      const along = r.ix ? r.zs : r.xs, step = r.ix ? DZ : DX, order = along.map((v, n) => n).sort((a, b) => along[a] - along[b]);
      let run: number[] = [], bestRun: number[] = [];
      const better = (c: number[]) => c.length > bestRun.length || (c.length === bestRun.length && Math.abs(c.reduce((a, n) => a + along[n], 0) / c.length) < Math.abs(bestRun.reduce((a, n) => a + along[n], 0) / Math.max(1, bestRun.length)));
      for (const n of order) {
        if (run.length && along[n] - along[run[run.length - 1]] > step * 1.01) { if (better(run)) bestRun = run; run = []; }
        run.push(n);
      }
      if (better(run)) bestRun = run;
      const x = bestRun.reduce((a, n) => a + r.xs[n], 0) / bestRun.length, z = bestRun.reduce((a, n) => a + r.zs[n], 0) / bestRun.length;
      bestRank = r.rank; best = { x: x + r.ix * 1.23, z: z + r.iz * 1.23, y: 0, face: Math.atan2(-r.ix, -r.iz) };
    }
    if (best) return best;
    const cells = roomCells(this.plan);
    if (!cells.length) return { x: 0, z: -1.37, y: 0, face: 0 };
    const [i, j] = cells[0].split(',').map(Number);
    return { x: (i + .5) * DX, z: BACK + (j + .5) * DZ, y: 0, face: 0 };
  }
  // ---- presence, validity and free-space search (used by edit mode, the shop and the cat)
  isOwned(key: PieceKey) { return this.owned[key] && (key !== 'lamp' || this.look.light === 'lamp'); }
  isPresent(key: PieceKey) { return this.isOwned(key) && this.layout[key].placed !== false; }
  /** Capture a placed piece's pose, not a reference to its mutable approach/seat anchors. */
  captureTarget(key: PieceKey): FurnitureTarget | null {
    return this.isPresent(key) ? { key, layout: { ...this.layout[key] } } : null;
  }
  isTargetCurrent({ key, layout }: FurnitureTarget): boolean {
    const current = this.layout[key];
    return this.isPresent(key) && current.x === layout.x && current.z === layout.z && current.face === layout.face;
  }
  /** Shows what is owned and placed; with `settle`, pieces that just appeared get a free spot if theirs is taken. */
  private sync(settle: boolean) {
    const now = new Set<PieceKey>();
    for (const key of MOVABLE_PIECES) if (this.isPresent(key)) now.add(key);
    const moved: PieceKey[] = [];
    if (settle) {
      for (const key of MOVABLE_PIECES) {
        if (!now.has(key) || this.present.has(key) || this.problem(key, this.layout[key], now) === null) continue;
        const free = this.nearestFree(key, this.layout[key], now);
        if (free) { this.layout[key] = free; this.pieces[key].position.set(free.x, 0, free.z); this.pieces[key].rotation.y = free.face; moved.push(key); }
      }
    }
    this.present = now;
    for (const key of MOVABLE_PIECES) this.pieces[key].visible = now.has(key);
    this.light.visible = this.look.light !== 'lamp' || now.has('lamp');
    this.updateAnchors(); // even a visibility-only change can unblock an approach anchor
    if (moved.length) this.onAutoMove?.(this.getLayout());
  }
  /**
   * Is the whole footprint on the house's floor? Sampled over the ROTATED footprint every <=10 cm: every sample must land on a room
   * cell (outside tiles do not count). Any number of cells may be covered - a sofa spans two or three tiles, which the old one-tile test
   * never allowed (owner bug: "told I could not place a couch or cat bed" in a 6x6 room). `inset` lets a rug tuck under the skirting.
   */
  private onFloor(key: PieceKey, p: PieceLayout, inset = .03): boolean {
    const cells = new Set(roomCells(this.plan));
    if (!cells.size) return true; // nothing built yet (first steps of the guided flow): the plot itself is the limit
    const [w, d] = FOOTPRINT[key], c = Math.cos(p.face), s = Math.sin(p.face);
    const hw = Math.max(0, w / 2 - inset), hd = Math.max(0, d / 2 - inset);
    const nx = Math.max(1, Math.ceil(2 * hw / .1)), nz = Math.max(1, Math.ceil(2 * hd / .1));
    for (let a = 0; a <= nx; a++) for (let b = 0; b <= nz; b++) {
      const lx = -hw + 2 * hw * a / nx, lz = -hd + 2 * hd * b / nz;
      const [i, j] = cellOf(p.x + lx * c + lz * s, p.z - lx * s + lz * c);
      if (!cells.has(tileKey(i, j))) return false;
    }
    return true;
  }
  /** Does the footprint stand in a doorway (the opening itself or the floor just in front of it)? */
  private blocksDoor(key: PieceKey, p: PieceLayout): boolean {
    const [w, d] = FOOTPRINT[key], cells = new Set(roomCells(this.plan));
    for (const [edge, kind] of Object.entries(floorEdges(this.plan))) {
      if (kind !== 'Door') continue;
      const g = segment(edge), [i, j, v] = edge.split(',').map(Number);
      const sides = v ? [[tileKey(i - 1, j), -1], [tileKey(i, j), 1]] as const : [[tileKey(i, j - 1), -1], [tileKey(i, j), 1]] as const;
      for (const [cell, dir] of sides) {
        if (!cells.has(cell)) continue;
        const cx = v ? g.x + dir * DOOR_CLEAR / 2 : g.x, cz = v ? g.z : g.z + dir * DOOR_CLEAR / 2;
        if (obbOverlap(p.x, p.z, w - .02, d - .02, p.face, cx, cz, v ? DOOR_CLEAR : DOOR_SPAN, v ? DOOR_SPAN : DOOR_CLEAR, 0)) return true;
      }
    }
    return false;
  }
  /** Why `p` is not a legal spot for `key` (floor, wall, doorway, plot edge), ignoring other furniture; null when it is fine. */
  placeProblem(key: PieceKey, p: PieceLayout): PlaceProblem | null {
    const { hx, hz } = footprintHalf(key, p.face), b = this.anchors.bounds, e = 1e-3;
    if (p.x - hx < b.minX - e || p.x + hx > b.maxX + e || p.z - hz < b.minZ - e || p.z + hz > b.maxZ + e) return 'plot';
    if (key === 'rug') return this.onFloor(key, p, .3) ? null : 'floor'; // the rug lies flat: it may tuck under the skirting and cross doorways
    if (!this.onFloor(key, p)) return 'floor';
    if (overlapsWall(this.plan, p.x, p.z, hx - .032, hz - .032)) return 'wall';
    if (this.blocksDoor(key, p)) return 'door';
    return null;
  }
  /** null when `p` is a legal spot for `key`; otherwise 'bounds' (off the floor, through a wall, in a doorway) or the piece it would overlap. */
  problem(key: PieceKey, p: PieceLayout, among: ReadonlySet<PieceKey> = this.present): PieceKey | 'bounds' | null {
    if (this.placeProblem(key, p)) return 'bounds';
    if (key === 'rug') return null; // the rug lies on the floor: anything may stand on it, and it may go under anything
    for (const other of among) {
      if (other === key || other === 'rug') continue;
      if (rectsOverlap(key, p, other, this.layout[other], .01)) return other;
    }
    return null;
  }
  /** A short, player-facing reason a spot is refused (shown under the red ghost); null when it is fine. */
  problemText(key: PieceKey, p: PieceLayout): string | null {
    const why = this.placeProblem(key, p);
    if (why === 'floor' || why === 'plot') return `The ${PIECE_LABEL[key].toLowerCase()} must stand on your floor.`;
    if (why === 'wall') return 'It would go through a wall.';
    if (why === 'door') return 'Keep the doorway clear.';
    const other = this.problem(key, p);
    return other && other !== 'bounds' ? `The ${PIECE_LABEL[other].toLowerCase()} is in the way.` : null;
  }
  /** Which standing piece (never the rug) covers a floor point, if any. */
  blockerAt(x: number, z: number, pad = 0, except: PieceKey | null = null): PieceKey | null {
    for (const key of this.present) if (key !== 'rug' && key !== except && insideFootprint(key, this.layout[key], x, z, pad)) return key;
    return null;
  }
  /** Nearest legal layout for `key` around `want` (same facing), searched on the grid; null if the room is full. */
  nearestFree(key: PieceKey, want: PieceLayout, among: ReadonlySet<PieceKey> = this.present): PieceLayout | null {
    const base = clampToRoom(key, want, this.anchors.bounds);
    if (this.problem(key, base, among) === null) return base;
    let best: PieceLayout | null = null, bestD = Infinity;
    for (let r = 1; r <= 48; r++) {
      for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue;
        const c = clampToRoom(key, { ...want, x: base.x + i * GRID, z: base.z + j * GRID }, this.anchors.bounds);
        const d = (c.x - base.x) ** 2 + (c.z - base.z) ** 2;
        if (d < bestD && this.problem(key, c, among) === null) { best = c; bestD = d; }
      }
      if (best) return best;
    }
    return null;
  }
  /** Nearest floor point (away from furniture and walls, inside the house) where something of radius `pad` can stand. */
  nearestOpenFloor(x: number, z: number, pad = .12, except: PieceKey | null = null): { x: number; z: number } {
    const r = Math.max(pad, .22), ok = (px: number, pz: number) => walkable(this.plan, px, pz, r) && this.blockerAt(px, pz, pad, except) === null;
    const c = keepIn(this.plan, x, z, r);
    if (ok(c.x, c.z)) return c;
    let best = c, bestD = Infinity;
    for (let n = 1; n <= 40; n++) {
      for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== n) continue;
        const px = c.x + i * GRID, pz = c.z + j * GRID, d = (px - c.x) ** 2 + (pz - c.z) ** 2;
        if (d < bestD && ok(px, pz)) { best = { x: px, z: pz }; bestD = d; }
      }
      if (bestD < Infinity) return best;
    }
    return best;
  }
  getLayout(): RoomLayout { return structuredClone(this.layout); }
  /** Live (read-only) layout of one piece: no copy, safe to call every frame. */
  layoutOf(key: PieceKey): Readonly<PieceLayout> { return this.layout[key]; }
  setPiecePosition(key: PieceKey, p: PieceLayout) { this.applyLayout({ ...this.layout, [key]: p }); }
  getPiece(key: PieceKey) { return this.pieces[key]; }
  getLayoutDefaults(): Record<PieceKey, PieceLayout> { return structuredClone(DEFAULT_LAYOUT); }
  setFurniture(flags:Partial<Record<'catTree'|'armchair'|'coffeeTable'|'tv'|'radio'|'toyBasket'|'water'|'coral'|'fountain'|'bath'|'sink'|'shelf',boolean>>) {
    for(const key of Object.keys(flags) as (keyof typeof flags)[]) if(flags[key]!==undefined) this.owned[key]=!!flags[key];
    this.sync(true);
  }
  setLitter(count:number,accidents:{x:number;z:number}[]) {
    for(const group of [this.litterGroup,this.accidentGroup]) {
      group.traverse(o=>{if(o instanceof Mesh) {o.geometry.dispose(); o.material.dispose();}}); group.clear();
    }
    // Little poop nuggets: slightly lumpy dark capsules, a couple per tray use and a trio per floor "gift".
    const nugget=(g:Group,x:number,z:number,rot:number,s=1)=>{
      const m=put(g,new Mesh(new SphereGeometry(.03*s,10,8),mat(rot>1.6?'#4f2c1b':'#62381f')),x,.03*s,z);
      m.scale.set(1.75,.78,.82); m.rotation.y=rot;
    };
    const tray=[[-.2,-.1,.4],[.02,.05,1.9],[.18,-.08,2.7],[-.08,.12,1.1],[.12,.14,.2],[-.22,.06,2.3]];
    for(let i=0;i<Math.min(3,count)*2;i++) nugget(this.litterGroup,tray[i][0],tray[i][1],tray[i][2]);
    for(const a of accidents) {
      nugget(this.accidentGroup,a.x,a.z,.7,1.15); nugget(this.accidentGroup,a.x+.09,a.z+.05,2.2,1.05); nugget(this.accidentGroup,a.x-.04,a.z+.1,1.4,1.1);
    }
  }
  setChristmas(on:boolean) { this.owned.christmas=on; this.sync(true); }
  update(_dt:number,time:number,hour:number,top:Color,bottom:Color,night:number,dim:number) {
    this.waterTime.value=time;
    const windowLight=this.look.light==='window' ? .15+.85*this.house.daylight : 1;
    this.light.intensity=({lamp:3.5,fairy:4.6,pendant:6,window:3.6}[this.look.light])*(.64+.36*night)*(1-.72*dim)*windowLight;
    this.tvGlow.emissiveIntensity=.29+Math.sin(time*2.8)*.06; this.radioGlow.emissiveIntensity=.19+Math.sin(time*1.8)*.04;
    const video = this.tvVideos[this.tvCurrent];
    if (video && video.readyState >= 2) { const ctx=this.tvCanvas.getContext('2d')!; ctx.drawImage(video,0,0,this.tvCanvas.width,this.tvCanvas.height); this.tvTexture.needsUpdate=true; if (video.ended || (this.tvVideos.length > 1 && time >= this.tvNextAt)) { video.pause(); this.tvCurrent = (this.tvCurrent + 1 + Math.floor(Math.random() * (this.tvVideos.length - 1))) % this.tvVideos.length; this.tvNextAt = time + 5; const next = this.tvVideos[this.tvCurrent]; next.currentTime = 0; void next.play().catch(() => undefined); } }
  }
  dispose() {
    this.tvVideos.forEach(v => v.pause());
    this.group.traverse(o=>{if(o instanceof Mesh||o instanceof Sprite) {
      o.geometry.dispose(); for(const m of Array.isArray(o.material)?o.material:[o.material]) {m.map?.dispose();m.dispose();}
    }});
  }
}

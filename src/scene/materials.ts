import { ClampToEdgeWrapping, MeshStandardMaterial, RepeatWrapping, SRGBColorSpace, TextureLoader, type Texture } from 'three';
import { DX, DZ, EXTERIORS, type Exterior, type Tile } from '../game/house';
import { FLOOR_SPAN, wallTexture } from './surfaces';

/**
 * Indoor surfaces for the house builder: real FLOORS and WALLS, never mixed, never the outdoor ground set.
 *
 * Colour + normal maps are Poly Haven CC0 sets (and two procedural ones) baked by tools/surfaces.py into
 * public/surfaces/<tex>.webp and <tex>_n.webp; picker swatches are public/ui/surfaces/{sm,lg}/<id>.png.
 * `metres` is the real-world size of one texture repeat, measured from the source scan and enlarged ~1.3x to
 * match the room's furniture scale (the sofa is 2.3 m wide), so planks read plank-sized beside the cat.
 * Tintable bases (carpet pile, plaster for paint) are neutral grey at mean 0.86: the material colour is the swatch.
 * Keep this table in step with tools/surfaces.py.
 */
export interface SurfaceDef {
  label: string;
  /** Texture file id under public/surfaces/, or a canvas wallpaper kind (see surfaces.ts wallTexture). */
  tex: string;
  /** Multiplies the map (tintable bases); default white. */
  tint?: string;
  /** Metres per texture repeat [u, v]. */
  metres: [number, number];
  rough: number;
  /** normalScale; 0 = no normal map. */
  normal: number;
  /** Canvas wallpaper: painted at runtime in this colour instead of loading a file. */
  canvas?: string;
  /** v clamps instead of repeating (a full-height wall composite). */
  clampV?: boolean;
}

// ------------------------------------------------------------------------------------------------ floors
export type FloorId = 'Oak' | 'Pine' | 'Walnut' | 'Herringbone' | 'Checker' | 'SlateTile' | 'Terracotta' | 'Lino' | 'CarpetCream' | 'CarpetRose' | 'CarpetSage' | 'CarpetBlue' | 'RagRug' | 'Concrete';
const carpet = (label: string, tint: string): SurfaceDef => ({ label, tex: 'carpet', tint, metres: [.5, .5], rough: 1, normal: 1 });
export const FLOORS: Record<FloorId, SurfaceDef> = {
  Oak: { label: 'Honey oak', tex: 'oak', metres: [2.2, 2.2], rough: .62, normal: 1 },
  Pine: { label: 'Knotty pine', tex: 'pine', metres: [2.5, 2.5], rough: .7, normal: 1 },
  Walnut: { label: 'Walnut', tex: 'walnut', metres: [1.56, 1.56], rough: .58, normal: 1 },
  Herringbone: { label: 'Herringbone', tex: 'herringbone', metres: [3.4, 3.4], rough: .6, normal: .9 },
  Checker: { label: 'Checker tile', tex: 'checker', metres: [1.6, 1.6], rough: .45, normal: 1 },
  SlateTile: { label: 'Slate tile', tex: 'slate', metres: [2.0, 2.0], rough: .7, normal: 1 },
  Terracotta: { label: 'Terracotta', tex: 'terracotta', metres: [2.7, 2.7], rough: .78, normal: 1 },
  Lino: { label: 'Retro lino', tex: 'lino', metres: [2.4, 2.4], rough: .5, normal: .6 },
  CarpetCream: carpet('Cream carpet', '#f2e6d3'),
  CarpetRose: carpet('Rose carpet', '#e9a7b3'),
  CarpetSage: carpet('Sage carpet', '#a3ba98'),
  CarpetBlue: carpet('Blue carpet', '#8597b5'),
  RagRug: { label: 'Rag rug', tex: 'rag', metres: [1, 1], rough: .95, normal: 1 },
  Concrete: { label: 'Painted concrete', tex: 'concrete', metres: [3.3, 3.3], rough: .8, normal: .6 },
};
export const FLOOR_IDS = Object.keys(FLOORS) as FloorId[];
/** Outdoor ground ids (Slate flagstones, Clay pavers, stone path, lawn) are only ever laid OUTSIDE now. An older save's room
 *  floor that still uses one is drawn with the closest indoor floor; the saved id is untouched until the player repaints it. */
const LEGACY_FLOOR: Record<string, FloorId> = { Slate: 'SlateTile', Clay: 'Terracotta', Grass: 'Oak', Path: 'Pine' };
export const indoorFloor = (tile: Tile): FloorId => (tile in FLOORS ? tile as FloorId : LEGACY_FLOOR[tile] ?? 'Oak');
export const isIndoorFloor = (tile: string): tile is FloorId => tile in FLOORS;

// ------------------------------------------------------------------------------------------------- walls
export type WallId = 'cream' | 'sage' | 'navy' | 'rose' | 'stripe' | 'paint-cream' | 'paint-sage' | 'paint-rose' | 'paint-sky' | 'paint-navy' | 'panel-white' | 'panel-oak' | 'wainscot' | 'brick' | 'clay' | 'mosaic';
const paint = (label: string, tint: string): SurfaceDef => ({ label, tex: 'plaster', tint, metres: [3.2, 3.2], rough: .92, normal: .8 });
/** The four original canvas wallpapers keep their save ids ('cream' damask, 'sage' vine, 'navy' scallop, 'rose' blossom). */
const paper = (label: string, kind: string, hex: string): SurfaceDef => ({ label, tex: kind, canvas: hex, metres: [DX / 3, 1], rough: .88, normal: 0 });
export const WALLS: Record<WallId, SurfaceDef> = {
  'paint-cream': paint('Cream paint', '#f6e3c4'),
  'paint-sage': paint('Sage paint', '#b3c8a8'),
  'paint-rose': paint('Rose paint', '#eebcb9'),
  'paint-sky': paint('Sky paint', '#b6cfe0'),
  'paint-navy': paint('Navy paint', '#55668a'),
  cream: paper('Cream damask', 'cream', '#f1d9b7'),
  stripe: paper('Honey stripe', 'stripe', '#f2dcb4'),
  rose: paper('Rose floral', 'rose', '#e0a1a6'),
  sage: paper('Sage vine', 'sage', '#8fb197'),
  navy: paper('Navy scallop', 'navy', '#344565'),
  wainscot: { label: 'Wainscot', tex: 'wainscot', metres: [1.8, 3], rough: .85, normal: 1, clampV: true },
  'panel-white': { label: 'White panelling', tex: 'panel-white', metres: [1.8, 1.8], rough: .7, normal: 1 },
  'panel-oak': { label: 'Oak panelling', tex: 'panel-oak', metres: [3, 3], rough: .6, normal: 1 },
  brick: { label: 'Red brick', tex: 'brick', metres: [1.8, 1.8], rough: .9, normal: 1 },
  clay: { label: 'Lime plaster', tex: 'clay', metres: [2.4, 2.4], rough: .95, normal: .9 },
  mosaic: { label: 'Mosaic tile', tex: 'mosaic', metres: [3, 3], rough: .4, normal: 1 },
};
export const WALL_IDS = Object.keys(WALLS) as WallId[];
export const DEFAULT_WALL: WallId = 'cream';
export const wallDef = (id: string): SurfaceDef => WALLS[id as WallId] ?? WALLS[DEFAULT_WALL];
export const isWallId = (id: string): id is WallId => id in WALLS;

// ---------------------------------------------------------------------------------------------- outside walls
/**
 * The OUTSIDE face of the outer walls (owner: "we need the wall textures for OUTSIDE to be available too"). Poly Haven CC0 sets and
 * two procedural composites baked by tools/surfaces.py (`--exterior`) into public/surfaces/ext-*.webp; red brick reuses the indoor
 * brick file. Siding and stucco are neutral grey bases tinted by `tint`, so one file serves every paint colour. `metres` is one
 * texture repeat at true world size, enlarged ~1.3x like the indoor set so boards and stones read at the house's scale.
 * A house without an exterior finish shows its inside finish outside too (every save before 0.7).
 */
const siding = (label: string, tint: string): SurfaceDef => ({ label, tex: 'ext-siding', tint, metres: [2.05, 2.05], rough: .8, normal: 1 });
export const EXTERIOR: Record<Exterior, SurfaceDef> = {
  'siding-white': siding('White clapboard', '#f4efe6'),
  'siding-cream': siding('Cream siding', '#f2dcae'),
  'siding-sage': siding('Sage siding', '#a9c19d'),
  'siding-rose': siding('Rose siding', '#e9b1ae'),
  'siding-sky': siding('Sky siding', '#a8c5dc'),
  'siding-navy': siding('Navy siding', '#5a6b8f'),
  batten: { label: 'Board & batten', tex: 'ext-batten', tint: '#b0594b', metres: [1.8, 1.8], rough: .85, normal: 1 },
  brick: { label: 'Red brick', tex: 'brick', metres: [1.8, 1.8], rough: .9, normal: 1 },
  stone: { label: 'Fieldstone', tex: 'ext-stone', metres: [1.95, 1.95], rough: .9, normal: 1.1 },
  stucco: { label: 'Whitewash stucco', tex: 'ext-stucco', tint: '#f6f1e8', metres: [2.4, 2.4], rough: .95, normal: 1 },
  timber: { label: 'Cedar cladding', tex: 'ext-timber', metres: [1.5, 1.5], rough: .75, normal: 1 },
  shingle: { label: 'Cedar shingles', tex: 'ext-shingle', metres: [1.3, 1.3], rough: .85, normal: 1 },
  log: { label: 'Log cabin', tex: 'ext-log', metres: [2.3, 2.3], rough: .85, normal: 1.1 },
};
export const EXTERIOR_IDS = [...EXTERIORS];
/** Swatch file id of an outside finish (public/ui/surfaces/{sm,lg}/ext-<id>.png). */
export const exteriorSwatch = (id: Exterior) => `ext-${id}`;

// ------------------------------------------------------------------------------------------------ loading
const loader = new TextureLoader();
const files = new Map<string, Texture>();
/** One texture object per file and repeat (a shared map keeps one repeat), loaded once. */
function file(name: string, srgb: boolean, repeat: [number, number], clampV = false): Texture {
  const key = `${name}|${repeat.join(',')}|${clampV ? 1 : 0}`;
  let t = files.get(key);
  if (!t) {
    t = loader.load(`${import.meta.env.BASE_URL}surfaces/${name}.webp`);
    if (srgb) t.colorSpace = SRGBColorSpace;
    t.wrapS = RepeatWrapping; t.wrapT = clampV ? ClampToEdgeWrapping : RepeatWrapping;
    t.repeat.set(...repeat); t.anisotropy = 4;
    files.set(key, t);
  }
  return t;
}
const floorMats = new Map<FloorId, MeshStandardMaterial>();
/**
 * The shared material of one indoor floor. HouseView maps floor tops in world space with ONE texture span per FLOOR_SPAN
 * tiles (u = x / (3 DX)), so the repeat turns that span into the floor's real metres.
 */
export function floorMaterial(id: FloorId): MeshStandardMaterial {
  let m = floorMats.get(id);
  if (m) return m;
  const d = FLOORS[id], rep: [number, number] = [FLOOR_SPAN * DX / d.metres[0], FLOOR_SPAN * DZ / d.metres[1]];
  m = new MeshStandardMaterial({ map: file(d.tex, true, rep), vertexColors: true, roughness: d.rough, color: d.tint ?? '#ffffff' });
  if (d.normal) { m.normalMap = file(d.tex + '_n', false, rep); m.normalScale.set(d.normal, d.normal); }
  m.name = `floor-${id}`;
  floorMats.set(id, m);
  return m;
}

/**
 * Walls are boxes of every size (a full wall, a lintel above a door, the strip under a window) that share one material.
 * Their own UVs stretch the map over each box, squashing bricks on a lintel; this maps the wall material in WORLD space
 * instead (u along the wall, v = height in metres from the floor), so every piece continues the same pattern at true scale.
 */
function worldMapped(m: MeshStandardMaterial) {
  if (m.userData.worldUv) return;
  m.userData.worldUv = true;
  m.customProgramCacheKey = () => 'kindred-world-uv';
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
      vec3 kWp = (modelMatrix * vec4(position, 1.0)).xyz;
      vec3 kWn = abs(mat3(modelMatrix) * normal);
      vec2 kUv = kWn.y > max(kWn.x, kWn.z) ? kWp.xz : (kWn.x > kWn.z ? vec2(kWp.z, kWp.y) : kWp.xy);
      #ifdef USE_MAP
        vMapUv = (mapTransform * vec3(kUv, 1.0)).xy;
      #endif
      #ifdef USE_NORMALMAP
        vNormalMapUv = (normalMapTransform * vec3(kUv, 1.0)).xy;
      #endif`);
  };
  m.needsUpdate = true;
}
/** Dresses the shared wall material in one wall finish. Canvas wallpapers are painted per use and freed on change; files stay cached. */
export function applyWall(m: MeshStandardMaterial, id: string) {
  dress(m, wallDef(id));
}
/** Dresses the outside-wall material (never dimmed by the curtains: it is lit by the open sky). */
export function applyExterior(m: MeshStandardMaterial, id: Exterior) {
  m.userData.noCurtainDaylight = true;
  dress(m, EXTERIOR[id] ?? EXTERIOR['siding-white']);
}
function dress(m: MeshStandardMaterial, d: SurfaceDef) {
  worldMapped(m);
  const rep: [number, number] = [1 / d.metres[0], 1 / d.metres[1]];
  const old = m.map;
  if (d.canvas) {
    const t = wallTexture(d.tex, d.canvas); t.repeat.set(...rep); t.userData.canvas = true;
    m.map = t; m.normalMap = null;
  } else {
    m.map = file(d.tex, true, rep, d.clampV);
    m.normalMap = d.normal ? file(d.tex + '_n', false, rep, d.clampV) : null;
    m.normalScale.set(d.normal, d.normal);
  }
  if (old?.userData.canvas && old !== m.map) old.dispose();
  m.color.set(d.tint ?? '#ffffff'); m.roughness = d.rough; m.needsUpdate = true;
}

/** Picker swatch image (`sm` 26 px for the toolbar, `lg` 40 px for the cards); both include the 1 px ink outline. */
export const swatchUrl = (id: string, size: 'sm' | 'lg') => `${import.meta.env.BASE_URL}ui/surfaces/${size}/${id}.png`;

import {
  DoubleSide,
  BackSide,
  Box3,
  AnimationClip,
  Bone,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  SkinnedMesh,
  Vector3,
  type Texture,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { FaceConfig, FurConfig, MemoryDef, Point, PetData, PetTraits } from '../types';
import { applyCoatSheen } from './coat';
import { growWhiskers } from './whiskers';

const BASE = import.meta.env.BASE_URL || './';

const num = (v: unknown, d: number): number => (typeof v === 'number' && isFinite(v) ? v : d);
const str = (v: unknown, d: string): string => (typeof v === 'string' && v.length ? v : d);
const strArr = (v: unknown): string[] | undefined =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined;

/** Memory IDs are assigned once in pet.json: lowercase kebab-case, unique per pet. */
const MEMORY_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Normalise `memories` from pet.json: accept only complete, well-formed definitions with unique
 * lowercase kebab-case IDs — warn + skip anything malformed and any later duplicate ID — and
 * never read the old `text` field (an unlocked prompt is not a saved memory; owner answers live
 * in the save's `memoryEntries`). Required fields are validated BEFORE the ID is claimed, so a
 * malformed definition can never suppress a later valid one that reuses its ID.
 */
function normaliseMemories(raw: unknown, petId: string): MemoryDef[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: MemoryDef[] = [];
  raw.forEach((entry: unknown, i: number) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      console.warn(`[kindred] pet ${petId}: skipping memory #${i} (not an object)`);
      return;
    }
    const m = entry as Record<string, unknown>;
    const id = typeof m.id === 'string' ? m.id : '';
    if (!MEMORY_ID.test(id)) {
      console.warn(`[kindred] pet ${petId}: skipping memory #${i} (invalid id "${id}")`);
      return;
    }
    // Validate every required field before claiming the ID: a definition with a missing/invalid
    // level, title or prompt is malformed and must not block a valid later definition.
    const level = m.level;
    const title = m.title;
    const prompt = m.prompt;
    if (typeof level !== 'number' || !Number.isFinite(level) ||
        typeof title !== 'string' || !title.trim() ||
        typeof prompt !== 'string' || !prompt.trim()) {
      console.warn(`[kindred] pet ${petId}: skipping memory "${id}" (missing or invalid level/title/prompt)`);
      return;
    }
    if (seen.has(id)) {
      console.warn(`[kindred] pet ${petId}: skipping memory "${id}" (duplicate id)`);
      return;
    }
    seen.add(id);
    out.push({
      id,
      level: Math.max(1, Math.round(level)),
      type: str(m.type, 'story'),
      title,
      prompt,
      photo: typeof m.photo === 'string' ? m.photo : undefined,
    });
  });
  return out.sort((a, b) => a.level - b.level);
}

/** Cats on the dev server (public/pets/, from `npm run pet:prepare`). The real app has none: every cat arrives as a pack. */
export async function loadManifest(): Promise<string[]> {
  if (!import.meta.env.DEV) return [];
  const res = await fetch(`${BASE}pets/manifest.json`, { cache: 'no-cache' }).catch(() => null);
  return res?.ok ? strArr(((await res.json()) as { pets?: unknown }).pets) ?? [] : [];
}

/** Where one of a cat's own files is, whether it came with the app or was added with a code. */
export function petAsset(data: PetData, file: string): string {
  return data.files ? data.files[file] ?? '' : `${data.baseUrl}${file}`;
}
export const petPortrait = (data: PetData): string => petAsset(data, data.files ? 'portrait.webp' : 'portrait.png');

export async function loadPetData(id: string): Promise<PetData> {
  const baseUrl = `${BASE}pets/${id}/`;
  const res = await fetch(`${baseUrl}pet.json`, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`pet.json for ${id}: HTTP ${res.status}`);
  return normalisePet(await res.json(), id, baseUrl);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function normalisePet(raw: any, id: string, baseUrl: string): PetData {
  const r = raw ?? {};
  const t = r.traits ?? {};
  const traits: PetTraits = {
    energy: num(t.energy, 50),
    affection: num(t.affection, 50),
    appetite: num(t.appetite, 50),
    curiosity: num(t.curiosity, 50),
    sass: num(t.sass, 50),
  };
  const th = r.theme ?? {};
  const fav = r.favourites ?? {};
  const m = r.model ?? {};
  const name = str(r.name, 'Pet');
  return {
    id: str(r.id, id),
    name,
    species: str(r.species, 'cat'),
    speciesPack: str(r.speciesPack, str(r.species, 'cat')),
    pronoun: r.pronoun === 'he' || r.pronoun === 'they' ? r.pronoun : 'she',
    breed: str(r.breed, ''),
    birthday: typeof r.birthday === 'string' ? r.birthday : undefined,
    gotchaDay: typeof r.gotchaDay === 'string' ? r.gotchaDay : undefined,
    memorial: r.memorial === true,
    passedDate: typeof r.passedDate === 'string' ? r.passedDate : undefined,
    owners: strArr(r.owners) ?? [],
    tagline: str(r.tagline, `${name} is one of a kind.`),
    model: {
      file: str(m.file, 'model.glb'),
      rig: str(m.rig, 'meshy-quadruped'),
      scale: num(m.scale, 1),
      yawOffsetDeg: num(m.yawOffsetDeg, 0),
      bones: m.bones ?? {},
      animations: normaliseAnims(m.animations),
      sleepPose: normaliseSleepPose(m.sleepPose),
      scratch: normaliseScratch(m.scratch),
      face: normaliseFace(m.face),
      fur: normaliseFur(m.fur),
      sleepSpots: m.sleepSpots && typeof m.sleepSpots === 'object' ? m.sleepSpots : undefined,
    },
    theme: {
      cream: str(th.cream, '#FFF6EC'),
      ink: str(th.ink, '#1E1B2E'),
      blush: str(th.blush, '#F4A7B9'),
      accent: str(th.accent, '#E8B65A'),
      room: str(th.room, 'sunroom'),
    },
    traits,
    favourites: {
      food: str(fav.food, 'treats'),
      toy: str(fav.toy, 'feather wand'),
      napSpot: str(fav.napSpot, 'the sunniest spot'),
      timeOfDay: str(fav.timeOfDay, 'any time'),
    },
    quirks: strArr(r.quirks) ?? [],
    voice: { meowPitch: num(r.voice?.meowPitch, 1), purrDepth: num(r.voice?.purrDepth, 0.6) },
    catchphrases: strArr(r.catchphrases) ?? [],
    memories: normaliseMemories(r.memories, id),
    was: typeof r.was === 'string' && /^[a-z0-9-]{1,40}$/.test(r.was) ? r.was : undefined,
    baseUrl,
  };
}

function normaliseSleepPose(raw: unknown): PetData['model']['sleepPose'] {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as { clip?: unknown; time?: unknown; drop?: unknown; bones?: unknown };
  if (typeof o.clip !== 'string') return undefined;
  const bones: Record<string, [number, number, number]> = {};
  if (o.bones && typeof o.bones === 'object') {
    for (const [k, v] of Object.entries(o.bones as Record<string, unknown>)) {
      if (Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && isFinite(n))) bones[k] = [v[0], v[1], v[2]] as [number, number, number];
    }
  }
  return { clip: o.clip, time: num(o.time, 0), drop: num(o.drop, 0), bones };
}

const point = (v: unknown): Point | undefined =>
  Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && isFinite(n)) ? [v[0], v[1], v[2]] : undefined;

function normaliseFace(raw: unknown): FaceConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as { frame?: { scale?: unknown; offset?: unknown }; whiskers?: Record<string, unknown>; mouth?: { tongue?: unknown; fang?: unknown } };
  const w = o.whiskers;
  return {
    frame: { scale: num(o.frame?.scale, 1), offset: point(o.frame?.offset) ?? [0, 0, 0] },
    whiskers: w && ['muzzle', 'brow', 'cheek'].every((k) => typeof w[k] === 'number') ? { muzzle: num(w.muzzle, 0), brow: num(w.brow, 0), cheek: num(w.cheek, 0) } : undefined,
    mouth: o.mouth ? { tongue: point(o.mouth.tongue), fang: point(o.mouth.fang) } : undefined,
  };
}

function normaliseFur(raw: unknown): FurConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  const out: FurConfig = {};
  for (const k of ['length', 'strandScale', 'droop', 'sway', 'rootDark', 'clump', 'finDensity', 'eyeClear', 'bareBelow', 'finMinLength', 'face', 'lay', 'locks'] as const) {
    if (typeof o[k] === 'number' && isFinite(o[k] as number)) out[k] = o[k] as number;
  }
  if (o.regions && typeof o.regions === 'object') {
    const regions: NonNullable<FurConfig['regions']> = {};
    for (const [k, v] of Object.entries(o.regions as Record<string, unknown>)) {
      if (typeof v === 'number' && isFinite(v)) (regions as Record<string, number>)[k] = v;
    }
    out.regions = regions;
  }
  if (Array.isArray(o.eyeUV)) {
    out.eyeUV = o.eyeUV.filter((r): r is [number, number, number, number] => Array.isArray(r) && r.length === 4 && r.every((n) => typeof n === 'number' && isFinite(n)));
  }
  return out;
}

function normaliseScratch(raw: unknown): PetData['model']['scratch'] {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  return {
    standOff: num(o.standOff, 0.42),
    yawDeg: num(o.yawDeg, 0),
    sofaStandOff: typeof o.sofaStandOff === 'number' ? o.sofaStandOff : undefined,
    sofaYawDeg: typeof o.sofaYawDeg === 'number' ? o.sofaYawDeg : undefined,
  };
}

function normaliseAnims(raw: unknown): Record<string, { clip: string; loop: boolean }> {
  const out: Record<string, { clip: string; loop: boolean }> = {};
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === 'string') out[k] = { clip: v, loop: /idle|walk|run|sleep/.test(k) };
      else if (v && typeof v === 'object') {
        const o = v as { clip?: unknown; loop?: unknown };
        if (typeof o.clip === 'string') out[k] = { clip: o.clip, loop: o.loop !== false };
      }
    }
  }
  return out;
}

export interface LoadedModel {
  /** Pivot group: scaled, yaw-corrected, feet on y=0, centred on x/z. */
  pivot: Group;
  /** wet eye and eyelids, on cats built with real eyes */
  eyes: SkinnedMesh[];
  skinned: SkinnedMesh[];
  /** the glTF scene root the AnimationMixer should target */
  rootObject: Object3D;
  clips: AnimationClip[];
  bones: Map<string, Bone>;
  /** Height of the (scaled) model, metres-ish in scene units. */
  height: number;
  length: number;
  width: number;
}

/** Target standing height of every pet in scene units (keeps framing consistent). */
export const PET_TARGET_HEIGHT = 0.52;

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);

export async function loadPetModel(
  data: PetData,
  onProgress?: (frac: number) => void,
): Promise<LoadedModel> {
  const url = petAsset(data, data.model.file);
  const gltf = await new Promise<{ scene: Group; animations: AnimationClip[] }>((resolve, reject) => {
    loader.load(
      url,
      (g) => resolve(g),
      (ev) => {
        if (ev.lengthComputable && onProgress) onProgress(ev.loaded / ev.total);
      },
      (err) => reject(err instanceof Error ? err : new Error(String(err))),
    );
  });

  const scene = gltf.scene;
  const skinned: SkinnedMesh[] = [], eyes: SkinnedMesh[] = [];
  const bones = new Map<string, Bone>();
  scene.traverse((o: Object3D) => {
    if ((o as Bone).isBone) bones.set(o.name, o as Bone);
    if ((o as SkinnedMesh).isSkinnedMesh) {
      const sm = o as SkinnedMesh, part = (sm.material as MeshStandardMaterial).name;
      if (part === 'EyeWet' || part === 'EyeLids') { // real eyes (pipeline/motion/eyes.mjs): no fur, and the wet part keeps its shine
        eyes.push(sm);
        sm.frustumCulled = false;
        sm.receiveShadow = true;
        if (part === 'EyeLids') { sm.material = fixMaterial(sm.material as MeshStandardMaterial); sm.material.side = DoubleSide; }
        return;
      }
      skinned.push(sm);
      sm.frustumCulled = false;
      sm.castShadow = true;
      sm.receiveShadow = true;
      sm.material = fixMaterial(sm.material as MeshStandardMaterial);
    } else if ((o as Mesh).isMesh) {
      const m = o as Mesh;
      m.castShadow = true;
      m.receiveShadow = true;
      m.material = fixMaterial(m.material as MeshStandardMaterial);
    }
  });

  scene.updateMatrixWorld(true);
  const box = new Box3();
  for (const sm of skinned) {
    sm.skeleton.update();
    box.expandByObject(sm, true);
    growWhiskers(sm, data.model.face);
  }
  if (box.isEmpty()) box.setFromObject(scene);
  const size = box.getSize(new Vector3());
  const centre = box.getCenter(new Vector3());

  const scale = (PET_TARGET_HEIGHT / Math.max(size.y, 1e-3)) * data.model.scale;
  const pivot = new Group();
  pivot.name = 'pet-pivot';
  const holder = new Group();
  holder.add(scene);
  // move so the bbox bottom is at y=0 and x/z centred on the body
  scene.position.set(-centre.x, -box.min.y, -centre.z);
  holder.scale.setScalar(scale);
  pivot.add(holder);
  pivot.rotation.y = (data.model.yawOffsetDeg * Math.PI) / 180;

  return {
    pivot,
    skinned,
    eyes,
    rootObject: scene,
    clips: gltf.animations ?? [],
    bones,
    height: size.y * scale,
    length: size.z * scale,
    width: size.x * scale,
  };
}

/**
 * Meshy exports metallicFactor 1.0 which renders fur like chrome: force a soft matte fur look.
 * The fur "sheen" is a view-dependent rim light whose colour follows the coat (see coat.ts): a flat
 * cream sheen used to wash black coats to grey-brown.
 */
function fixMaterial(src: MeshStandardMaterial): MeshPhysicalMaterial {
  const m = new MeshPhysicalMaterial();
  const map = src.map as Texture | null;
  if (map) {
    map.anisotropy = 4;
    m.map = map;
  }
  m.normalMap = src.normalMap;
  if (src.normalScale) m.normalScale.copy(src.normalScale).multiplyScalar(0.7);
  m.aoMap = src.aoMap;
  m.color.copy(src.color);
  m.metalness = 0;
  m.metalnessMap = null;
  m.roughness = 0.82;
  m.roughnessMap = null;
  m.sheen = 1;
  m.sheenRoughness = 0.5;
  m.sheenColor.set('#ffffff');
  m.onBeforeCompile = applyCoatSheen;
  m.customProgramCacheKey = () => 'kindred-coat-sheen-v2';
  m.transparent = false;
  m.alphaTest = 0;
  // Render back faces into the shadow map: the coarse sun shadow map (~1 cm texels) otherwise lands
  // front-face self-shadow acne on the small face triangles, which read as dark facets and chips on
  // the muzzle, lip spot and brows. The coat is a closed mesh, so cast shadows are unchanged.
  m.shadowSide = BackSide;
  m.name = src.name || 'fur';
  return m;
}

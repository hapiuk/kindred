export interface PetTraits {
  energy: number;
  affection: number;
  appetite: number;
  curiosity: number;
  sass: number;
}

export interface MemoryDef {
  /** stable per-pet identity (e.g. "bond-3"); assigned once in pet.json, never derived or reused */
  id: string;
  level: number;
  type: string;
  title: string;
  /** the question the owner answers in the memory editor */
  prompt: string;
  /** optional bundled illustration (not a user attachment) */
  photo?: string;
}

export interface PetBonesMap {
  head?: string;
  neck?: string;
  chest?: string;
  spine?: string[];
  tail?: string[];
  earL?: string[];
  earR?: string[];
}

export interface PetTheme {
  cream: string;
  ink: string;
  blush: string;
  accent: string;
  room: string;
}

export interface SleepPoseDef {
  clip: string;
  time: number;
  /** pivot drop (scene units) so the belly rests on the surface */
  drop: number;
  /** bone name -> Euler offset [x, y, z] in radians (YXZ), layered on the held clip frame */
  bones: Record<string, [number, number, number]>;
}

export interface ScratchDef {
  /** distance from the pet root to the post axis (scene units) */
  standOff: number;
  /** extra yaw (degrees) added to the face-the-post yaw */
  yawDeg: number;
  /** same for scratching the sofa front */
  sofaStandOff?: number;
  sofaYawDeg?: number;
}

/** Per-pet shell-fur tuning (pet.json `model.fur`). Every field is optional; see src/pet/fur.ts for defaults. */
export interface FurConfig {
  /** shell thickness in model units (the longest region is length * its multiplier) */
  length?: number;
  /** strand cells per model unit (higher = finer fur) */
  strandScale?: number;
  /** gravity bend of the strand tips, 0..1 */
  droop?: number;
  /** wind / motion-drag sway strength, 0..1 */
  sway?: number;
  /** how dark the strand roots are vs the tips (ambient occlusion in depth), 0..1 */
  rootDark?: number;
  /** tuft clumping strength, 0..1 */
  clump?: number;
  /** share of eligible mesh edges that get a silhouette fin (0 = shells only), 0..1 */
  finDensity?: number;
  /** 0 stands out .. 1 lies flat along the body */
  lay?: number;
  /** 0..1 how strongly the coat parts into locks of different shades */
  locks?: number;
  /** coat (model units) below which a vertex gets no shells, so painted face detail stays crisp */
  bareBelow?: number;
  /** length of the velvet on the face (model units); 0 leaves the face painted only */
  face?: number;
  /** coat (model units) a silhouette fin needs; keeps fins off the face */
  finMinLength?: number;
  /** length multiplier by body region: body head cheek ear neck chest belly thigh leg paw tail */
  regions?: Partial<Record<'body' | 'head' | 'cheek' | 'ear' | 'neck' | 'chest' | 'belly' | 'thigh' | 'leg' | 'paw' | 'tail', number>>;
  /** UV rectangles [u0, v0, u1, v1] around the painted eyes; fur is cleared around the vertices inside (EYES.md Q2) */
  eyeUV?: [number, number, number, number][];
  /** radius (model units) around the eyes that stays free of fur */
  eyeClear?: number;
}

export type Point = [number, number, number];
export interface FaceConfig {
  /** written by the cat builder: model units = packed units * scale + offset */
  frame: { scale: number; offset: Point };
  whiskers?: { muzzle: number; brow: number; cheek: number };
  mouth?: { tongue?: Point; fang?: Point };
}

export interface PetData {
  id: string;
  name: string;
  species: string;
  speciesPack: string;
  pronoun: 'she' | 'he' | 'they';
  breed: string;
  birthday?: string;
  gotchaDay?: string;
  memorial: boolean;
  passedDate?: string;
  owners: string[];
  tagline: string;
  model: {
    file: string;
    rig: string;
    scale: number;
    yawOffsetDeg: number;
    bones: PetBonesMap;
    animations: Record<string, { clip: string; loop: boolean }>;
    /** Optional held lying-down pose (when no baked clip really sleeps): freeze `clip` at `time` and layer bone offsets on it. */
    sleepPose?: SleepPoseDef;
    /** Optional per-pet tunables for the scratch-post / sofa-scratch activity (see roomlife.ts). */
    scratch?: ScratchDef;
    /** Whiskers and mouth details, in the model's own units. */
    face?: FaceConfig;
    /** Shell-fur tuning: strand length/density, region lengths, droop, sway (src/pet/fur.ts). */
    fur?: FurConfig;
    /** Per-seat tuning of the sleeping root: lift (scene units) and yaw offset (degrees), by furniture piece. */
    sleepSpots?: Partial<Record<'sofa' | 'armchair' | 'bed', { lift?: number; yawDeg?: number; sideShift?: number; forwardShift?: number }>>;
  };
  theme: PetTheme;
  traits: PetTraits;
  favourites: { food: string; toy: string; napSpot: string; timeOfDay: string };
  quirks: string[];
  voice: { meowPitch: number; purrDepth: number };
  catchphrases: string[];
  memories: MemoryDef[];
  /** the id this cat had before, if it had one: its save is carried over (src/pet/packs.ts) */
  was?: string;
  /** resolved base url for this pet's assets, e.g. "./pets/<id>/" */
  baseUrl: string;
  /** set for a cat added with a code: file name -> object URL (src/pet/packs.ts). Use petAsset(), not baseUrl. */
  files?: Record<string, string>;
}

export type NeedKey = 'hunger' | 'energy' | 'fun' | 'affection';
export const NEED_KEYS: NeedKey[] = ['hunger', 'energy', 'fun', 'affection'];
export type Needs = Record<NeedKey, number>;

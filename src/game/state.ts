import { newGames, newToys, readGames, readToys, type GameSave, type ToySave } from './toys';
import { bounds, emptyHouse, hasFloor, readHouse, type House } from './house';
import type { Needs } from '../types';
import { fullNeeds } from './needs';
import { newStreak, type RitualState, type StreakState } from './ritual';
import { DEFAULT_LAYOUT, DEFAULT_LOOK, clampToRoom, wrapAngle, type PieceKey, type PieceLayout, type RoomLayout, type RoomLook } from '../scene/room';

export const SAVE_VERSION = 1;

/** One owner-written memory answer, keyed by `MemoryDef.id` in `SaveState.memoryEntries`. */
export interface MemoryEntry {
  text: string;
  /** id of the attached `kind: 'memory'` Moment; absent = no attachment */
  momentId?: string;
}

export interface SaveState {
  v: number;
  petId: string;
  createdAt: number;
  needs: Needs;
  lastTick: number;
  napping: boolean;
  /** Current sleeping anchor; absent while awake. */
  sleepSpot?: 'bed' | 'sofa' | 'chair' | 'floor';
  /** Selected moment id per built-in frame slot. */
  framePhotos?: Record<string, string>;
  /** Ordered moment ids available for random TV playback. */
  tvClips?: string[];
  bondXp: number;
  pawprints: number;
  streak: StreakState;
  ritual: RitualState;
  stamps: string[]; // days with a completed ritual
  firstRunDone: boolean;
  coachDone: boolean;
  seenLevel: number; // highest level whose celebration was shown
  /** the age prompt was presented (not necessarily answered) */
  ageAsked: boolean;
  /** Owner profile / celebration dates, entered optionally during onboarding (ISO YYYY-MM-DD). */
  ownerName: string;
  birthday: string;
  gotchaDay: string;
  /**
   * The cat as the player described it at onboarding (src/game/identity.ts). Empty = not told; pet.json's name is the
   * fallback for a skipped name. `profileV` 2 = onboarded with these questions (pet.json facts are never shown);
   * older saves migrate to 1 and keep pet.json's breed/tagline/owners/dates.
   */
  petName: string;
  petPronoun: '' | 'she' | 'he' | 'they';
  petCoat: string;
  petTags: string[];
  profileV: number;
  /** Owner-created calendar entries, keyed by stable id. */
  calendarNotes: { id: string; date: string; title: string; note: string }[];
  /** whole years 0–40 reported at onboarding; 0 = under one year; null = not answered */
  reportedAgeYears: number | null;
  /** epoch ms before which the "earliest photo" reminder stays quiet (0 = never asked) */
  photoNudgeAt: number;
  shop: { owned: string[]; hat: string | null; room: string; bowl: string };
  /** `curtains`: where each window's curtain pair is drawn to (window anchor key -> [left, right] closure 0..1); optional, added in 0.7. */
  room: { house: House; look: RoomLook; layout: RoomLayout; curtains?: Record<string, [number, number]>; furniture: { armchair: boolean; catTree: boolean; coffeeTable: boolean; tv: boolean; radio: boolean; toyBasket: boolean; water:boolean; coral:boolean; fountain:boolean; shelf:boolean; sink:boolean; bath:boolean } };
  litter: { box: number; potty: number; accidents: { x: number; z: number }[]; lastAccident: number };
  stats: { feeds: number; plays: number; cuddleSec: number; naps: number; snaps: number; laserBest: number; laserPlays: number };
  celebrated: { birthday: string; gotcha: string; xmas: string };
  cuddleCreditDay: string;
  cuddleCreditSec: number;
  /** owner-written memory answers, keyed by MemoryDef.id; absence = unwritten */
  memoryEntries: Record<string, MemoryEntry>;
  /** earned achievement ids (permanent; see docs/specs/achievements.md) */
  achievementIds: string[];
  /** toys are rounds to play (src/game/toys.ts) */
  toys: ToySave;
  minigames: GameSave;
}

export interface Settings {
  v: number;
  sound: boolean;
  haptics: boolean;
  fur: boolean;
  notifications: boolean;
  lastPet: string | null;
  reducedMotion: boolean | null;
}

const SETTINGS_KEY = 'kindred.settings.v1';
const saveKey = (id: string): string => `kindred.save.v${SAVE_VERSION}.${id}`;

/** Memory entry keys are the stable kebab-case `MemoryDef.id`s assigned in pet.json. */
const MEMORY_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Achievement ids share the same stable kebab-case shape as memory ids. */
const ACHIEVEMENT_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Rebuild `memoryEntries` from a parsed save: own properties of a non-array object only, keeping
 * valid IDs + entries with a nonempty trimmed `text`, and retaining `momentId` only when it is a
 * nonempty string. Entries for definitions that are no longer loaded are preserved (the map is
 * never filtered against the current pet data).
 */
function sanitiseMemoryEntries(raw: unknown): Record<string, MemoryEntry> {
  const out: Record<string, MemoryEntry> = Object.create(null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const key of Object.keys(raw as Record<string, unknown>)) {
    if (!MEMORY_ID.test(key)) continue;
    const v = (raw as Record<string, unknown>)[key];
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
    const e = v as Record<string, unknown>;
    const text = typeof e.text === 'string' ? e.text.trim() : '';
    if (!text) continue;
    const entry: MemoryEntry = { text };
    if (typeof e.momentId === 'string' && e.momentId) entry.momentId = e.momentId;
    out[key] = entry;
  }
  return out;
}

function sanitiseLayout(raw: unknown, level:number): RoomLayout {
  const result: RoomLayout = structuredClone(DEFAULT_LAYOUT);
  if (!raw || typeof raw !== 'object') return result;
  for (const key of Object.keys(DEFAULT_LAYOUT) as PieceKey[]) {
    const value = (raw as Record<string, unknown>)[key];
    if (!value || typeof value !== 'object') continue;
    const p = value as Partial<PieceLayout>;
    if (typeof p.x !== 'number' || typeof p.z !== 'number' || typeof p.face !== 'number') continue;
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z) || !Number.isFinite(p.face)) continue;
    // Keep the whole (rotated) footprint inside the walls; core care furniture can never be stored.
    result[key] = clampToRoom(key, {
      x: p.x,
      z: p.z,
      face: wrapAngle(p.face),
      ...(p.placed === false ? { placed: false } : p.placed === true ? { placed: true } : {}),
    }, bounds(level));
  }
  return result;
}

/** New homes begin uncluttered; all furniture is in storage until the owner places it. */
function initialLayout(): RoomLayout {
  const layout=structuredClone(DEFAULT_LAYOUT);
  for (const key of Object.keys(layout) as PieceKey[]) layout[key]={...layout[key],placed:false};
  return layout;
}

export function defaultSave(petId: string, now: number): SaveState {
  return {
    v: SAVE_VERSION,
    petId,
    createdAt: now,
    needs: fullNeeds(),
    lastTick: now,
    napping: false,
    framePhotos: {},
    tvClips: [],
    bondXp: 0,
    pawprints: 25,
    streak: newStreak(),
    ritual: { day: '', tasks: [], bonusClaimed: false },
    stamps: [],
    firstRunDone: false,
    coachDone: false,
    seenLevel: 0,
    ageAsked: false,
    ownerName: '',
    birthday: '',
    gotchaDay: '',
    petName: '',
    petPronoun: '',
    petCoat: '',
    petTags: [],
    profileV: 2,
    calendarNotes: [],
    reportedAgeYears: null,
    photoNudgeAt: 0,
    shop: { owned: ['wall-cream', 'carpet-blush', 'fabric-blush', 'wood-oak', 'light-lamp', 'bowl-blush'], hat: null, room: 'room-sunroom', bowl: 'bowl-blush' },
    room: { house: emptyHouse(), look: { ...DEFAULT_LOOK }, layout: initialLayout(), furniture: { armchair: false, catTree: false, coffeeTable: false, tv: false, radio: false, toyBasket: false, water:false, coral:false, fountain:false, shelf:false, sink:false, bath:false } },
    litter: { box: 0, potty: 0, accidents: [], lastAccident: now },
    stats: { feeds: 0, plays: 0, cuddleSec: 0, naps: 0, snaps: 0, laserBest: 0, laserPlays: 0 },
    celebrated: { birthday: '', gotcha: '', xmas: '' },
    cuddleCreditDay: '',
    cuddleCreditSec: 0,
    memoryEntries: {},
    achievementIds: [],
    toys: newToys(),
    minigames: newGames(),
  };
}

/** Merge a parsed save over the defaults so older saves tolerate new fields. */
function migrate(raw: unknown, petId: string, now: number): SaveState | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<SaveState>;
  if (typeof r.v !== 'number' || r.v > SAVE_VERSION) return null;
  const d = defaultSave(petId, now);
  const house = readHouse(r.room?.house);
  const merged: SaveState = {
    ...d,
    ...r,
    needs: { ...d.needs, ...(r.needs ?? {}) },
    streak: { ...d.streak, ...(r.streak ?? {}) },
    ritual: { ...d.ritual, ...(r.ritual ?? {}) },
    shop: { ...d.shop, ...(r.shop ?? {}) },
    room: {
      ...d.room,
      ...(r.room ?? {}),
      look: { ...d.room.look, ...(r.room?.look ?? {}) },
      furniture: { ...d.room.furniture, ...(r.room?.furniture ?? {}) },
      house,
      layout: sanitiseLayout(r.room?.layout, house.level),
    },
    litter: {
      ...d.litter,
      ...(r.litter ?? {}),
      box: Math.max(0, Math.min(3, Number(r.litter?.box ?? d.litter.box) || 0)),
      potty: Math.max(0, Math.min(1, Number(r.litter?.potty ?? d.litter.potty) || 0)),
      accidents: Array.isArray(r.litter?.accidents) ? r.litter.accidents.filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.z)).slice(0, 12) : [],
    },
    stats: { ...d.stats, ...(r.stats ?? {}) },
    celebrated: { ...d.celebrated, ...(r.celebrated ?? {}) },
    memoryEntries: sanitiseMemoryEntries(r.memoryEntries),
    // Additive field: normalise over the spread — non-arrays become [], keep only well-formed
    // ids (unknown ones are preserved for compat), deduplicate in input order.
    achievementIds: Array.isArray(r.achievementIds)
      ? [...new Set(r.achievementIds.filter((x): x is string => typeof x === 'string' && ACHIEVEMENT_ID.test(x)))]
      : [],
    // Additive field: fully normalised over the spread (never a bare `{...d, ...r}` shape).
    toys: readToys(r.toys),
    minigames: readGames(r.minigames),
    framePhotos: sanitiseMomentMap(r.framePhotos),
    tvClips: sanitiseMomentIds(r.tvClips),
    v: SAVE_VERSION,
    petId,
  };
  // Migration for the previous empty-onboarding save: it carried a pre-built home but was never
  // chosen. Replace only that known starter state; chosen/custom homes and all established layouts
  // remain exactly as saved. New saves already start from emptyHouse/initialLayout above.
  if (!hasFloor(merged.room.house) && r.room?.house && r.room.house.chosen === false &&
      !Object.values(r.room.layout ?? {}).some((piece: unknown) => !!piece && typeof piece === 'object' && (piece as Partial<PieceLayout>).placed === true)) {
    for (const key of Object.keys(merged.room.layout) as PieceKey[]) {
      const p=merged.room.layout[key] ?? DEFAULT_LAYOUT[key];
      merged.room.layout[key]={x:p.x,z:p.z,face:p.face,placed:false};
    }
  }
  if (!Array.isArray(merged.stamps)) merged.stamps = [];
  // Age-onboarding fields are additive: normalise over the defaults (older saves never had them).
  merged.ageAsked = r.ageAsked === true;
  merged.ownerName = typeof r.ownerName === 'string' ? r.ownerName.trim().slice(0, 48) : '';
  const validDate = (value: unknown): string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00`)) ? value : '';
  merged.birthday = validDate(r.birthday);
  merged.gotchaDay = validDate(r.gotchaDay);
  // Identity fields are additive (older saves never had them): a save without profileV is a legacy profile.
  merged.petName = typeof r.petName === 'string' ? r.petName.trim().slice(0, 32) : '';
  merged.petPronoun = r.petPronoun === 'she' || r.petPronoun === 'he' || r.petPronoun === 'they' ? r.petPronoun : '';
  merged.petCoat = typeof r.petCoat === 'string' ? r.petCoat.trim().slice(0, 48) : '';
  merged.petTags = Array.isArray(r.petTags) ? [...new Set(r.petTags.filter((t): t is string => typeof t === 'string' && t.length > 0 && t.length <= 24))].slice(0, 3) : [];
  merged.profileV = typeof r.profileV === 'number' && Number.isFinite(r.profileV) ? r.profileV : 1;
  merged.calendarNotes = Array.isArray(r.calendarNotes) ? r.calendarNotes.slice(0, 250).flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const n = entry as Partial<SaveState['calendarNotes'][number]>;
    const date = validDate(n.date);
    const title = typeof n.title === 'string' ? n.title.trim().slice(0, 80) : '';
    const note = typeof n.note === 'string' ? n.note.trim().slice(0, 500) : '';
    const id = typeof n.id === 'string' ? n.id.slice(0, 80) : '';
    return id && date && title ? [{ id, date, title, note }] : [];
  }) : [];
  const rawAge = r.reportedAgeYears;
  merged.reportedAgeYears = typeof rawAge === 'number' && Number.isInteger(rawAge) && rawAge >= 0 && rawAge <= 40 ? rawAge : null;
  merged.photoNudgeAt = typeof r.photoNudgeAt === 'number' && Number.isFinite(r.photoNudgeAt) && r.photoNudgeAt >= 0 ? r.photoNudgeAt : 0;
  merged.sleepSpot = r.sleepSpot === 'bed' || r.sleepSpot === 'sofa' || r.sleepSpot === 'chair' || r.sleepSpot === 'floor' ? r.sleepSpot : undefined;
  // Old room-theme ids are intentionally retired; default decor ownership is retained.
  const retired = new Set(['room-sunroom', 'room-cabin', 'room-garden']);
  merged.shop.owned = [...new Set([...d.shop.owned, ...(Array.isArray(r.shop?.owned) ? r.shop.owned : []).filter((id) => !retired.has(id))])];
  if (merged.litter.accidents.length > 0 && !merged.litter.lastAccident) merged.litter.lastAccident = now;
  return merged;
}

function sanitiseMomentIds(raw: unknown): string[] {
  return Array.isArray(raw) ? [...new Set(raw.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 160))].slice(0, 24) : [];
}

function sanitiseMomentMap(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [slot, id] of Object.entries(raw as Record<string, unknown>)) {
    if (/^[a-z0-9-]{1,40}$/.test(slot) && typeof id === 'string' && id.length > 0 && id.length <= 160) out[slot] = id;
  }
  return out;
}

export function loadSave(petId: string, now: number): { state: SaveState; fresh: boolean } {
  try {
    const txt = localStorage.getItem(saveKey(petId));
    if (txt) {
      const s = migrate(JSON.parse(txt), petId, now);
      if (s) return { state: s, fresh: false };
    }
  } catch (e) {
    console.warn('[kindred] save unreadable, starting fresh', e);
  }
  return { state: defaultSave(petId, now), fresh: true };
}

let saveTimer: number | undefined;
let saveTimerPet: string | null = null;
const suppressedSaves = new Set<string>();

/**
 * Block every persistence path for a pet and cancel its pending debounced write. Used while a
 * reset is in flight so a stale `writeSaveSoon` timer or a `visibilitychange`/`pagehide`
 * persist cannot write the OLD save back after `clearSave`.
 */
export function suppressSave(petId: string): void {
  suppressedSaves.add(petId);
  if (saveTimerPet === petId && saveTimer !== undefined) {
    window.clearTimeout(saveTimer);
    saveTimer = undefined;
    saveTimerPet = null;
  }
}
export function isSaveSuppressed(petId: string): boolean {
  return suppressedSaves.has(petId);
}

/** Persist the save synchronously. Returns false when suppressed or the write failed. */
export function writeSave(s: SaveState): boolean {
  if (suppressedSaves.has(s.petId)) return false;
  try {
    localStorage.setItem(saveKey(s.petId), JSON.stringify(s));
    return true;
  } catch (e) {
    console.warn('[kindred] could not persist', e);
    return false;
  }
}
export function writeSaveSoon(s: SaveState): void {
  if (suppressedSaves.has(s.petId)) return;
  window.clearTimeout(saveTimer);
  saveTimerPet = s.petId;
  saveTimer = window.setTimeout(() => writeSave(s), 400);
}

/** A cat that had another id before (it moved into the shared app) keeps its save. Copies; never overwrites, never deletes. */
export function adoptSave(from: string, to: string): void {
  const old = localStorage.getItem(saveKey(from));
  if (!old || localStorage.getItem(saveKey(to))) return;
  localStorage.setItem(saveKey(to), JSON.stringify({ ...JSON.parse(old), petId: to }));
}

export function clearSave(petId: string): void {
  try {
    localStorage.removeItem(saveKey(petId));
  } catch {
    /* ignore */
  }
}

export function loadSettings(): Settings {
  const d: Settings = { v: 1, sound: true, haptics: true, fur: true, notifications: true, lastPet: null, reducedMotion: null };
  try {
    const txt = localStorage.getItem(SETTINGS_KEY);
    if (txt) return { ...d, ...(JSON.parse(txt) as Partial<Settings>) };
  } catch {
    /* ignore */
  }
  return d;
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

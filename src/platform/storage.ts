/** Tiny IndexedDB key/value-list store for the Moments scrapbook, with a localStorage fallback. */
export interface Moment {
  id: string;
  petId: string;
  createdAt: number;
  dataUrl: string; // downscaled JPEG/PNG
  /** 'kitten' = imported during age onboarding; 'memory' = attached to an owner-written memory; absent = an ordinary Snap */
  kind?: 'kitten' | 'memory';
  /** The owner's own headline for the polaroid (ordinary Snaps only). */
  title?: string;
  /** a plain photo (the scrapbook draws the polaroid frame); absent = an older pre-framed image */
  plain?: boolean;
}

const DB = 'kindred';
const STORE = 'moments';
const CAP = 60;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('no idb'));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const lsKey = (petId: string): string => `kindred.moments.${petId}`;

function lsRead(petId: string): Moment[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(lsKey(petId)) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry: unknown): entry is Moment => {
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return false;
      const { id, petId: ownerPetId, createdAt, dataUrl, kind } = entry as Record<string, unknown>;
      // the record must belong to the pet actually being read, or it would show up in the wrong
      // book and end up in that pet's reset-deletion list
      return typeof id === 'string' && typeof ownerPetId === 'string' && ownerPetId === petId &&
        typeof createdAt === 'number' && Number.isFinite(createdAt) && typeof dataUrl === 'string' &&
        (kind === undefined || kind === 'kitten' || kind === 'memory');
    });
  } catch {
    return [];
  }
}

async function listAllMoments(petId: string): Promise<Moment[]> {
  let fromIdb: Moment[] = [];
  try {
    const db = await open();
    fromIdb = await new Promise<Moment[]>((resolve, reject) => {
      const r = db.transaction(STORE).objectStore(STORE).getAll();
      r.onsuccess = () => resolve(r.result as Moment[]);
      r.onerror = () => reject(r.error);
    });
  } catch {
    /* IndexedDB unavailable: fall through and serve the localStorage fallback */
  }
  // Merge both stores so fallback entries stay visible even when IndexedDB reads succeed;
  // for duplicate IDs IndexedDB wins (it is the primary backend).
  const byId = new Map<string, Moment>();
  for (const m of lsRead(petId)) byId.set(m.id, m);
  for (const m of fromIdb) if (m.petId === petId) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => b.createdAt - a.createdAt);
}

export const isClip = (m: Moment): boolean => m.dataUrl.startsWith('data:video/');
export async function listKeepsakes(petId: string): Promise<Moment[]> {
  // Memory photos sit OUTSIDE the rolling cap: all of them stay, ordinary snaps keep the newest CAP.
  const all = await listAllMoments(petId);
  const memories = all.filter((m) => m.kind === 'memory' || isClip(m));
  const ordinary = all.filter((m) => m.kind !== 'memory' && !isClip(m)).slice(0, CAP);
  return [...memories, ...ordinary].sort((a, b) => b.createdAt - a.createdAt);
}

export async function listMoments(petId: string): Promise<Moment[]> {
  return (await listKeepsakes(petId)).filter(m => !isClip(m));
}

/**
 * Persist one Moment to IndexedDB, falling back to localStorage. Returns true when either
 * backend committed, false when neither did (never throws for a save failure). `isActive`,
 * when given, is rechecked after the async open so a stale caller cannot write.
 */
export async function saveMoment(m: Moment, isActive: () => boolean = () => true): Promise<boolean> {
  let saved = false;
  try {
    const db = await open();
    if (!isActive()) return false; // stale activity: do not write to either backend
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(m);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    saved = true;
  } catch {
    /* fall through to the localStorage fallback below */
  }
  if (!saved) {
    try {
      if (!isActive()) return false;
      const list = lsRead(m.petId);
      list.push(m);
      // localStorage is tiny: keep the newest 8 ordinary snaps; memory photos are never evicted here
      const memories = list.filter((x) => x.kind === 'memory' || isClip(x));
      const ordinary = list
        .filter((x) => x.kind !== 'memory' && !isClip(x))
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 8);
      list.length = 0;
      list.push(...memories, ...ordinary);
      localStorage.setItem(lsKey(m.petId), JSON.stringify(list));
      saved = true;
    } catch {
      /* fallback unavailable (e.g. quota) */
    }
  }
  if (!saved) return false; // neither store took it: report failure, never claim success
  if (isActive()) {
    try {
      const mine = await listAllMoments(m.petId);
      // prune only ordinary snaps; memory photos are never evicted by the rolling cap
      const ordinary = mine.filter((x) => x.kind !== 'memory' && !isClip(x));
      for (const old of ordinary.slice(CAP)) await deleteMoment(old.id, m.petId);
    } catch {
      /* pruning is best effort; the save has already committed */
    }
  }
  return true;
}

export async function deleteMoment(id: string, petId: string): Promise<void> {
  try {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    /* ignore */
  }
  try {
    const list = lsRead(petId);
    const remaining = list.filter((m) => m.id !== id);
    if (remaining.length !== list.length) localStorage.setItem(lsKey(petId), JSON.stringify(remaining));
  } catch {
    /* ignore */
  }
}

/** Re-label a cat's photos and clips when its id changes. Ids stay, because memories point at them. All or nothing. */
export async function adoptMoments(from: string, to: string): Promise<void> {
  const list = await listAllMoments(from);
  if (!list.length) return;
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    for (const m of list) tx.objectStore(STORE).put({ ...m, petId: to });
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export async function clearMoments(petId: string): Promise<void> {
  for (const m of await listAllMoments(petId)) await deleteMoment(m.id, petId);
  try {
    localStorage.removeItem(lsKey(petId));
  } catch {
    /* ignore */
  }
}

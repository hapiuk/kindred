/**
 * Cats added with a code. Each is a signed pack: downloaded once, checked, then kept on the phone (IndexedDB) and played offline.
 * Format and signing: pipeline/cat/pack.mjs. The server hands packs out but cannot make one: only PACK_KEY's other half can.
 */
import type { PetData } from '../types';
import { normalisePet } from './loader';
import { adoptSave } from '../game/state';
import { adoptMoments } from '../platform/storage';
import { PACK_KEY } from './packKey';

const API = (import.meta.env.DEV && new URLSearchParams(location.search).get('api')) || 'https://hapitech.dev/kindred/api/app';
const DB = 'kindred-cats', STORE = 'cats';
const LIMIT = 16 * 1024 * 1024;

interface Stored { id: string; rev: number; name: string; token: string; files: Record<string, Blob> }
interface Card { id: string; name: string; rev: number; size: number }
/** A problem worded for the person holding the phone. */
export class PackError extends Error { constructor(message: string, readonly status = 0) { super(message); } }

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: 'id' }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode), r = work(t.objectStore(STORE));
      t.oncomplete = () => resolve(r.result);
      t.onerror = t.onabort = () => reject(t.error);
    });
  } finally { db.close(); }
}

const hex = (b: ArrayBuffer): string => [...new Uint8Array(b)].map((v) => v.toString(16).padStart(2, '0')).join('');

/** Checks the signature, then every file against the signed list. Anything unexpected throws. */
export async function openPack(buf: ArrayBuffer): Promise<Omit<Stored, 'token'>> {
  const bytes = new Uint8Array(buf);
  const bad = new PackError('That download was damaged. Please try again.');
  if (bytes.length < 80 || new TextDecoder().decode(bytes.subarray(0, 6)) !== 'KCAT1\n') throw bad;
  const end = 10 + new DataView(buf).getUint32(6);
  if (end + 64 > bytes.length) throw bad;
  const key = await crypto.subtle.importKey('raw', Uint8Array.from(atob(PACK_KEY), (c) => c.charCodeAt(0)), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  if (!(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, bytes.slice(end, end + 64), bytes.slice(0, end)))) throw bad;
  const info = JSON.parse(new TextDecoder().decode(bytes.subarray(10, end))) as { schema: number; id: string; rev: number; name: string; files: { name: string; type: string; size: number; sha256: string }[] };
  if (info.schema !== 1) throw new PackError('This cat needs a newer version of the app. Please update Kindred first.');
  const files: Record<string, Blob> = {};
  let at = end + 64;
  for (const f of info.files) {
    const part = bytes.slice(at, at + f.size);
    if (hex(await crypto.subtle.digest('SHA-256', part)) !== f.sha256) throw bad;
    files[f.name] = new Blob([part], { type: f.type });
    at += f.size;
  }
  if (at !== bytes.length || !files['pet.json'] || !files['model.glb']) throw bad;
  return { id: info.id, rev: info.rev, name: info.name, files };
}

async function ask(path: string, init: RequestInit = {}): Promise<Response> {
  let res: Response;
  try { res = await fetch(`${API}/${path}`, { ...init, cache: 'no-store', signal: AbortSignal.timeout(60_000) }); }
  catch { throw new PackError('Kindred couldn’t be reached. Check your connection and try again.'); }
  if (!res.ok) {
    const said = await res.json().then((j: { error?: unknown }) => j.error, () => null);
    throw new PackError(res.status < 500 && typeof said === 'string' ? said : 'Something went wrong at our end. Please try again soon.', res.status);
  }
  return res;
}
const bearer = (token: string): RequestInit => ({ headers: { Authorization: `Bearer ${token}` } });

async function fetchPack(card: Card, token: string): Promise<Stored> {
  if (card.size > LIMIT) throw new PackError('This cat needs a newer version of the app. Please update Kindred first.');
  const res = await ask(`cats/${card.id}/pack`, bearer(token));
  const pack = await openPack(await res.arrayBuffer().catch(() => { throw new PackError('The download stopped early. Please try again.'); }));
  if (pack.id !== card.id) throw new PackError('That download was damaged. Please try again.');
  return { ...pack, token };
}

/** Tells the server this cat lives here: the first time that uses the code up and moves the cat from its last phone. */
async function settle(id: string, token: string): Promise<Card> {
  return (await (await ask(`cats/${id}/home`, { method: 'POST', ...bearer(token) })).json() as { cat: Card }).cat;
}
/** Only this answer takes a cat off a phone. */
const hasMoved = (e: unknown): boolean => e instanceof PackError && e.status === 410;

const urls = new Map<string, string[]>();
async function toPet(s: Stored): Promise<PetData> {
  urls.get(s.id)?.forEach((u) => URL.revokeObjectURL(u));
  const made: Record<string, string> = {};
  for (const [name, blob] of Object.entries(s.files)) made[name] = URL.createObjectURL(blob);
  urls.set(s.id, Object.values(made));
  return { ...normalisePet(JSON.parse(await s.files['pet.json']!.text()), s.id, ''), id: s.id, files: made };
}

/** Every added cat that can be read; a broken one is left out rather than stopping the app. */
export async function addedCats(): Promise<PetData[]> {
  const all = await tx<Stored[]>('readonly', (s) => s.getAll()).catch((e) => { console.warn('[kindred] added cats unavailable', e); return []; });
  return (await Promise.all(all.map((s) => toPet(s).catch(() => null)))).filter((p): p is PetData => !!p);
}

export async function addCat(code: string, onStage: (text: string) => void): Promise<PetData> {
  const claim = await (await ask('claim', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) })).json() as { token: string; cat: Card };
  onStage(`Bringing ${claim.cat.name} home…`);
  const got = await fetchPack(claim.cat, claim.token);
  const before = await tx<Stored | undefined>('readonly', (s) => s.get(got.id)).catch(() => undefined);
  void navigator.storage?.persist?.().catch(() => false); // ask the phone not to clear it when space runs low
  try { await tx('readwrite', (s) => s.put(got)); }
  catch { throw new PackError('There isn’t enough free space on this phone.'); }
  const pet = await toPet(got);
  if (pet.was) {
    // Photos first: if they cannot move, the save has not been copied yet and adding the cat again retries both.
    try { await adoptMoments(pet.was, pet.id); adoptSave(pet.was, pet.id); }
    catch (e) { console.error(e); await removeCat(pet.id).catch(() => undefined); throw new PackError(`${pet.name}’s memories couldn’t be moved across. Nothing was lost. Please try again.`); }
  }
  // Kept first, then settled: if the connection drops here the cat stays and refreshCats settles it later.
  try { await settle(got.id, got.token); }
  catch (e) {
    if (hasMoved(e)) { await (before ? tx('readwrite', (s) => s.put(before)) : removeCat(got.id)); throw e; }
  }
  return pet;
}

/** Takes the cat off this phone. Its save and memories stay, so adding it again picks up where it left off. */
export async function removeCat(id: string): Promise<void> {
  await tx('readwrite', (s) => s.delete(id));
}

/**
 * Quietly fetch newer versions for next launch, and take off any cat that now lives on another phone (returns their ids).
 * Only a clear "moved" does that; being offline or any other refusal leaves the cat alone. Its save and photos always stay.
 */
export async function refreshCats(): Promise<string[]> {
  const all = await tx<Stored[]>('readonly', (s) => s.getAll()).catch(() => []), gone: string[] = [];
  const held = async (mine: Stored): Promise<boolean> => (await tx<Stored | undefined>('readonly', (s) => s.get(mine.id)))?.token === mine.token; // not removed or added again meanwhile
  for (const mine of all) {
    try {
      const cat = await settle(mine.id, mine.token);
      if (cat.id !== mine.id || !(cat.rev > mine.rev)) continue;
      const got = await fetchPack(cat, mine.token);
      if (got.rev > mine.rev && await held(mine)) await tx('readwrite', (s) => s.put(got));
    } catch (e) {
      if (hasMoved(e) && await held(mine).catch(() => false)) { await removeCat(mine.id); gone.push(mine.id); }
    }
  }
  return gone;
}

/** The cats an app without its own shows: ordinary signed packs that ship with it (npm run cat -- preview). */
export async function previewCats(): Promise<PetData[]> {
  const base = `${import.meta.env.BASE_URL}preview/`;
  const names = await fetch(`${base}cats.json`).then((r) => (r.ok ? r.json() : [])).catch(() => []) as string[];
  const cats = await Promise.all(names.map(async (n) => toPet({ ...await openPack(await (await fetch(base + n)).arrayBuffer()), token: '' }).catch(() => null)).map((p) => p.catch(() => null)));
  return cats.filter((p): p is PetData => !!p);
}

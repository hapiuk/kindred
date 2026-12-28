import type { Diorama } from '../scene/diorama';
import type { PetData } from '../types';
import { clock } from '../platform/clock';
import { saveMoment, type Moment } from '../platform/storage';

const W = 1080;
const PAD = 48;
const PH = Math.round((W - PAD * 2) * 1.22);
const CAP = 200;

/**
 * Frame `src` (a canvas or decoded image) into a polaroid canvas: cream paper, rounded photo,
 * name + date + "✦ Kindred". `fit: 'cover'` crops the source to fill the window (3D renders);
 * `fit: 'contain'` shows the whole image without cropping or upscaling, letterboxed on cream.
 */
async function makePolaroid(src: CanvasImageSource, sw: number, sh: number, data: PetData, fit: 'cover' | 'contain' = 'cover'): Promise<HTMLCanvasElement> {
  const pw = W - PAD * 2;
  // destination rect inside the photo window, and the source rect it is drawn from
  let sx = 0;
  let sy = 0;
  let sWidth = sw;
  let sHeight = sh;
  let dx = PAD;
  let dy = PAD;
  let dw = pw;
  let dh = PH;
  if (fit === 'cover') {
    const ratio = pw / PH;
    let cw = sw;
    let ch = sw / ratio;
    if (ch > sh) {
      ch = sh;
      cw = sh * ratio;
    }
    sx = (sw - cw) / 2;
    sy = (sh - ch) / 2;
    sWidth = cw;
    sHeight = ch;
  } else {
    // contain: whole image, never enlarged beyond its original size
    const scale = Math.min(1, pw / sw, PH / sh);
    dw = sw * scale;
    dh = sh * scale;
    dx = PAD + (pw - dw) / 2;
    dy = PAD + (PH - dh) / 2;
  }
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = PAD + PH + CAP;
  const c = cv.getContext('2d')!;
  await Promise.all([document.fonts.load('700 70px Caveat'), document.fonts.load('600 30px Nunito')]).catch(() => undefined);
  c.fillStyle = data.theme.cream;
  c.fillRect(0, 0, cv.width, cv.height);
  // soft paper grain edge
  const g = c.createLinearGradient(0, 0, 0, cv.height);
  g.addColorStop(0, 'rgba(255,255,255,.55)');
  g.addColorStop(1, 'rgba(232,182,90,.12)');
  c.fillStyle = g;
  c.fillRect(0, 0, cv.width, cv.height);
  c.save();
  c.beginPath();
  c.roundRect(PAD, PAD, pw, PH, 14);
  c.clip();
  c.drawImage(src, sx, sy, sWidth, sHeight, dx, dy, dw, dh);
  c.restore();
  c.strokeStyle = 'rgba(30,27,46,.12)';
  c.lineWidth = 3;
  c.beginPath();
  c.roundRect(PAD, PAD, pw, PH, 14);
  c.stroke();

  const date = clock.date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  c.fillStyle = data.theme.ink;
  c.textAlign = 'center';
  c.font = '700 84px Caveat, cursive';
  c.fillText(data.name, W / 2, PAD + PH + 92);
  c.font = '600 28px Nunito, sans-serif';
  c.globalAlpha = 0.7;
  c.fillText(date, W / 2, PAD + PH + 142);
  c.globalAlpha = 1;
  c.fillStyle = data.theme.accent;
  c.font = '700 26px Nunito, sans-serif';
  c.textAlign = 'right';
  c.fillText('✦ Kindred', W - PAD - 6, PAD + PH + CAP - 22);
  return cv;
}

/** Downscale the polaroid to a light scrapbook JPEG, persist it, and hand back the moment (optionally at full resolution for the viewer). */
async function savePolaroid(cv: HTMLCanvasElement, data: PetData, isActive: () => boolean, fullDataUrl?: string): Promise<Moment | undefined> {
  // scrapbook copy: smaller JPEG so 60 moments stay light
  const sm = document.createElement('canvas');
  sm.width = 720;
  sm.height = Math.round((720 * cv.height) / cv.width);
  sm.getContext('2d')!.drawImage(cv, 0, 0, sm.width, sm.height);
  const m: Moment = { id: `${data.id}-${Date.now()}`, petId: data.id, createdAt: clock.now(), dataUrl: sm.toDataURL('image/jpeg', 0.9) };
  if (!isActive()) return;
  const ok = await saveMoment(m, isActive);
  if (!ok) {
    if (!isActive()) return; // aborted before/while writing: not a save, not a failure
    throw new Error('could not save moment'); // neither backend took it
  }
  return fullDataUrl ? { ...m, dataUrl: fullDataUrl } : m;
}

/** Render the current 3D frame into a polaroid with name + date, and persist it. */
export async function captureMoment(dio: Diorama, data: PetData, isActive: () => boolean): Promise<Moment | undefined> {
  dio.render(); // preserveDrawingBuffer is off, so draw + read in the same task
  const gl = dio.canvas;
  // copy synchronously: the WebGL back buffer is cleared once this task ends
  const src = document.createElement('canvas');
  src.width = gl.width;
  src.height = gl.height;
  src.getContext('2d')!.drawImage(gl, 0, 0);
  const cv = await makePolaroid(src, src.width, src.height, data);
  return savePolaroid(cv, data, isActive, cv.toDataURL('image/png'));
}

/** Decode a picked image file via an object URL (revoked once decoded); rejects if undecodable. */
async function decodeImageFile(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('could not decode image'));
      im.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Snap a real photo: a plain downscaled JPEG. The scrapbook frames it as a polaroid with the owner's own title. */
export async function captureMomentFromFile(file: File, data: PetData, isActive: () => boolean): Promise<Moment | undefined> {
  return importPlainPhoto(file, data.id, 'snap', isActive);
}

// ---------------------------------------------------------------------------------------------
// Plain imported photos (age-onboarding kittens, Memory Book attachments): no polaroid frame.
// ---------------------------------------------------------------------------------------------
const KITTEN_MAX_EDGE = 720;
const KITTEN_MAX_BYTES = 20 * 1024 * 1024;
let kittenSeq = 0;

/**
 * Decode + downscale one picked photo (≤20 MB in, longest edge ≤720px, never cropping or
 * upscaling) and store it as a plain JPEG (quality 0.85) `Moment` tagged `kind`. Throws on
 * oversize/undecodable files or a storage failure; hands back `undefined` when `isActive()` went
 * false before the save.
 */
async function importPlainPhoto(file: File, petId: string, kind: 'kitten' | 'memory' | 'snap', isActive: () => boolean): Promise<Moment | undefined> {
  if (file.size > KITTEN_MAX_BYTES) throw new Error('photo is larger than 20 MB');
  const img = await decodeImageFile(file);
  if (!isActive()) return; // aborted during decode
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (!w || !h) throw new Error('could not decode image');
  const scale = Math.min(1, KITTEN_MAX_EDGE / Math.max(w, h));
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(w * scale));
  cv.height = Math.max(1, Math.round(h * scale));
  cv.getContext('2d')!.drawImage(img, 0, 0, cv.width, cv.height);
  const m: Moment = {
    // collision-resistant even when several photos are saved in the same millisecond
    id: `${petId}-${kind}-${Date.now()}-${(kittenSeq = (kittenSeq + 1) % 1e6)}-${Math.random().toString(36).slice(2, 8)}`,
    petId,
    createdAt: clock.now(),
    dataUrl: cv.toDataURL('image/jpeg', 0.85),
    plain: true,
  };
  if (kind !== 'snap') m.kind = kind;
  if (!isActive()) return;
  const ok = await saveMoment(m, isActive);
  if (!ok) {
    if (!isActive()) return; // aborted: neither success nor a retryable failure
    throw new Error('could not save moment');
  }
  return m;
}

/** Import one kitten photo picked during age onboarding (plain photo, `kind: 'kitten'`). */
export async function importKittenPhoto(file: File, petId: string, isActive: () => boolean = () => true): Promise<Moment | undefined> {
  return importPlainPhoto(file, petId, 'kitten', isActive);
}

/**
 * Import one photo attached to an owner-written memory (plain photo, `kind: 'memory'`, current
 * pet, unique id). Same decode/downscale path as kitten photos: no polaroid frame, ≤20 MB in,
 * longest edge ≤720px, JPEG quality 0.85. Throws on oversize/undecodable files or a storage
 * failure; hands back `undefined` when `isActive()` went false before the save.
 */
export async function importMemoryPhoto(file: File, petId: string, isActive: () => boolean = () => true): Promise<Moment | undefined> {
  return importPlainPhoto(file, petId, 'memory', isActive);
}

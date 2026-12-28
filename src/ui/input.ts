import { Vector3 } from 'three';
import type { Diorama } from '../scene/diorama';
import type { Game } from '../game/game';
import type { PlayHost } from '../game/minigames/host';
import type { Unbox } from '../game/unbox';
import { audio } from '../platform/audio';

export interface Active {
  game: Game;
  play: PlayHost;
  unbox: Unbox;
}

const _head = new Vector3();
const _c = new Vector3();
/** forgiving pick: skinned-mesh hit, or the ray passes close to the pet's body centre */
function pickPet(dio: Diorama, g: Game, x: number, y: number): { hit: boolean; point: Vector3 | null } {
  const ray = dio.rayFromClient(x, y);
  const h = g.pet.hit(ray);
  if (h) return { hit: true, point: h.point };
  const c = g.pet.centreWorld(_c);
  if (ray.ray.distanceSqToPoint(c) < 0.3 * 0.3) return { hit: true, point: c.clone() };
  return { hit: false, point: null };
}

/** Pointer handling on the 3D canvas: stroke, orbit, wake. Rounds of a game have their own (minigames/host.ts). */
export function bindInput(dio: Diorama, get: () => Active | null): void {
  const cv = dio.canvas;
  cv.style.touchAction = 'none';
  let id = -1;
  let kind: 'none' | 'pet' | 'orbit' = 'none';
  let sx = 0;
  let sy = 0;
  let lx = 0;
  let ly = 0;
  // Also stop the idle orbit when a HUD control is touched, not only the 3D canvas.
  window.addEventListener('pointerdown',()=>dio.touchOrbit(true),true);
  for(const name of ['pointerup','pointercancel','blur']) window.addEventListener(name,()=>dio.touchOrbit(false),true);
  let t0 = 0;
  let moved = 0;
  let hitOnDown = false;

  const lookAt = (a: Active, x: number, y: number): void => {
    const p = dio.planePoint(x, y, a.game.pet.headWorld(_head));
    a.game.look(p);
  };

  cv.addEventListener('pointerdown', (e) => {
    const a = get();
    if (!a || id !== -1) return;
    audio.unlock();
    id = e.pointerId;
    cv.setPointerCapture(id);
    sx = lx = e.clientX;
    sy = ly = e.clientY;
    t0 = performance.now();
    moved = 0;
    const g = a.game;
    if (g.mode === 'unbox') {
      a.unbox.open();
      kind = 'none';
      return;
    }
    if (g.mode === 'photo' || g.mode === 'feeding') {
      kind = 'orbit';
      return;
    }
    hitOnDown = pickPet(dio, g, e.clientX, e.clientY).hit;
    kind = hitOnDown && !g.napping ? 'pet' : 'orbit';
    lookAt(a, e.clientX, e.clientY);
  });

  cv.addEventListener('pointermove', (e) => {
    const a = get();
    if (!a) return;
    if (id !== e.pointerId) {
      // mouse hover: pet glances at the cursor
      if (e.pointerType === 'mouse' && a.game.mode === 'home' && !a.game.napping) lookAt(a, e.clientX, e.clientY);
      return;
    }
    const dx = e.clientX - lx;
    const dy = e.clientY - ly;
    ly = e.clientY;
    lx = e.clientX;
    moved = Math.max(moved, Math.hypot(e.clientX - sx, e.clientY - sy));
    const g = a.game;
    if(kind==='pet' && moved>6 && !g.stroking && Math.abs(e.clientX-sx)>Math.abs(e.clientY-sy)) kind='orbit';
    switch (kind) {
      case 'orbit':
        if(moved>6) dio.orbitBy(dx,dy);
        break;
      case 'pet': {
        lookAt(a, e.clientX, e.clientY);
        if (moved > 6) {
          g.strokeStart();
          const hit = pickPet(dio, g, e.clientX, e.clientY);
          if (hit.hit) g.strokeMoved(hit.point);
          else if (moved > 30 && !g.stroking) {
            // dragged off the pet entirely: become an orbit gesture
            g.strokeEnd();
            kind = 'orbit';
          }
        }
        break;
      }
    }
  });

  const end = (e: PointerEvent): void => {
    if (e.pointerId !== id) return;
    const a = get();
    id = -1;
    try {
      cv.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (!a) return;
    const g = a.game;
    const tap = moved < 9 && performance.now() - t0 < 450;
    if (kind === 'pet') {
      g.strokeEnd();
      if (tap) g.boop();
    } else if (kind === 'orbit' && tap && g.napping) g.wake();
    else if (kind === 'orbit' && tap && g.mode === 'home' && hitOnDown) g.boop();
    else if (kind === 'orbit' && tap && e.type === 'pointerup' && g.mode === 'home') {
      const trail=dio.tapTrail(e.clientX,e.clientY,()=>g.ev.emit('toast','Blossom Hollow · tap the scene to return home'));
      if(trail==='enter') g.ev.emit('toast', 'Lantern trail · tap the scene to return home');
    }
    kind = 'none';
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
  cv.addEventListener('lostpointercapture', (e) => end(e));
  // a nap can be ended by tapping anywhere on the dimmed scene
  cv.addEventListener('click', () => {
    const a = get();
    if (a?.game.napping) a.game.wake();
  });
}

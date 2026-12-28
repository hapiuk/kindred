/**
 * The app before anyone's cat has moved in: the preview cats share a ready-made home and nothing is saved.
 * The first cat runs the ordinary Game; the others are Companions, which only stroll about and rest.
 */
import { MathUtils, Vector3 } from 'three';
import type { Pet } from '../pet/pet';
import type { Diorama } from '../scene/diorama';
import { DEFAULT_LAYOUT, MOVABLE_PIECES } from '../scene/room';
import type { Game } from './game';
import { slide, type Point } from './house';
import { steer, walkRoute } from './walk';
import { readyHome } from './ready-homes';

const RADIUS = 0.2, SPACE = 0.62;
const RESTS = ['sit', 'groom', 'stretch', 'sniff', 'cute'];

/** Would this step bring a cat closer to another one it is already near? Cats on the furniture are out of reach. */
export function meets(from: Vector3, to: Point, others: Pet[]): boolean {
  return others.some(({ root: { position: o } }) => {
    const next = Math.hypot(o.x - to.x, o.z - to.z);
    return Math.abs(o.y - from.y) < 0.1 && next < 0.45 && next < Math.hypot(o.x - from.x, o.z - from.z);
  });
}

export class Companion {
  private path: Point[] = [];
  private wait = 1.5;
  private stall = 0;

  constructor(private dio: Diorama, readonly pet: Pet, private others: () => Pet[]) {
    const at = this.spot() ?? dio.room.nearestOpenFloor(0, 0.6, RADIUS);
    pet.root.position.set(at.x, 0, at.z);
    pet.root.rotation.y = Math.random() * 0.8 - 0.4;
  }

  private crowded(x: number, z: number, space = SPACE): boolean {
    return this.others().some((o) => o !== this.pet && Math.hypot(o.root.position.x - x, o.root.position.z - z) < space);
  }

  /** Open floor close to the first cat, so both are usually in the picture. */
  private spot(): Point | null {
    const c = this.others()[0]?.root.position ?? new Vector3();
    for (let i = 0; i < 12; i++) {
      const a = Math.random() * Math.PI * 2, r = 0.65 + Math.random() * 0.5;
      const p = this.dio.room.nearestOpenFloor(c.x + Math.sin(a) * r, c.z + Math.cos(a) * r, RADIUS);
      if (!this.crowded(p.x, p.z)) return p;
    }
    return null;
  }

  private walk(): void {
    const to = this.spot(), at = this.pet.root.position;
    if (to) this.path = walkRoute(this.dio.room, at, to);
    this.stall = 0;
  }

  update(dt: number): void {
    const { pet } = this, r = pet.root, goal = this.path[0];
    if (!goal) {
      pet.setLocomotion(0);
      this.wait -= dt;
      if (this.crowded(r.position.x, r.position.z, 0.5)) this.wait = Math.min(this.wait, 0.4); // somebody came too close: move over
      if (this.wait > 0) return;
      const rests = RESTS.filter((n) => pet.has(n));
      if (Math.random() < 0.5 && rests.length && !this.crowded(r.position.x, r.position.z, 0.5)) { pet.playOnce(rests[Math.floor(Math.random() * rests.length)]!, { maxSeconds: 7 }); this.wait = 8 + Math.random() * 4; }
      else { this.walk(); this.wait = 3 + Math.random() * 5; }
      return;
    }
    if (!pet.readyToWalk()) { pet.setLocomotion(0); return; }
    const dx = goal.x - r.position.x, dz = goal.z - r.position.z, d = Math.hypot(dx, dz);
    if (d < (this.path.length > 1 ? 0.12 : 0.05)) { this.path.shift(); return; }
    const { yaw, speed } = steer(r.rotation.y, Math.atan2(dx, dz), Math.min(0.42, 0.2 + d * 2), dt, d);
    r.rotation.y = yaw;
    const want = { x: r.position.x + (dx / d) * speed * dt, z: r.position.z + (dz / d) * speed * dt };
    if (meets(r.position, want, this.others().filter((o) => o !== pet))) { pet.setLocomotion(0); this.stall += dt; }
    else {
      const step = slide(this.dio.room.plan, r.position, want, RADIUS);
      this.stall = speed > 0 && Math.hypot(step.x - r.position.x, step.z - r.position.z) < speed * dt * 0.2 ? this.stall + dt : 0;
      r.position.x = step.x; r.position.z = step.z;
      pet.setLocomotion(speed);
    }
    if (this.stall > 1) { this.path = []; this.wait = 0.6; }
  }
}

/** Puts the first cat in a furnished home. The save behind it is suppressed, so none of this is kept. */
export function furnish(game: Game): void {
  const home = readyHome(0), { room } = game.dio, { save } = game;
  save.firstRunDone = save.coachDone = save.ageAsked = true;
  save.room.house = home.house;
  save.room.look = { ...save.room.look, ...home.look };
  room.setLook(save.room.look);
  room.setHouse(home.house);
  const layout = room.getLayout();
  for (const k of MOVABLE_PIECES) layout[k] = { ...(layout[k] ?? DEFAULT_LAYOUT[k]), ...(home.layout[k] ?? { placed: false }) };
  room.applyLayout(layout);
  save.room.layout = room.getLayout();
  game.settlePet(true);
}

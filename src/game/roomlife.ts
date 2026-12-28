import { MathUtils, Vector3 } from 'three';
import type { Game } from './game';
import { audio } from '../platform/audio';
import { clock } from '../platform/clock';
import type { FurnitureTarget, PieceKey } from '../scene/room';
import { clamp } from './needs';
import { DX, DZ, ROWS, BACK, frontDoorKey, plotRadius, segment } from './house';
import { outdoors } from './garden-route';
import { bodyFits, roomy, wanderSpot } from './walk';

/** Distance from the sofa seat anchor to the front edge of the sofa along its facing (seat is 0.12 in, depth 0.87). */
const SOFA_FRONT_EDGE = 0.315;

/** Where the cat sleeps. Persisted by name (anchors move with the furniture, so coordinates are read at use time). */
export type SleepKind = 'bed' | 'sofa' | 'chair' | 'floor';
export const SLEEP_KINDS: readonly SleepKind[] = ['bed', 'sofa', 'chair', 'floor'];

export type Activity = 'sofa' | 'chair' | 'scratch' | 'perch' | 'litter' | 'toy' | 'window' | 'rug' | 'bed' | 'bowl';
const ACTIVITY_PIECE = {
  sofa: 'sofa', chair: 'armchair', perch: 'catTree', litter: 'litter', toy: 'toyBasket', rug: 'rug', bed: 'bed', bowl: 'bowlDish',
} as const;

/** Lightweight, interruptible ambient behaviour for the home room. */
export class RoomLife {
  private wait = 5 + Math.random() * 5;
  private action = 0;
  private phase: 'idle' | 'moving' | 'acting' | 'down' = 'idle';
  private target: Activity | null = null;
  /** The same placed piece must survive the walk, hop, use and dismount. */
  private furnitureTarget: FurnitureTarget | null = null;
  /** the spot the cat is asleep on (or heading to); null when awake */
  private sleepKind: SleepKind | null = null;
  /** true once the cat is actually asleep on its spot (so its wake can be noticed and stepped down from) */
  private sleeping = false;
  /** the owner asked for sleep and the cat is still walking/stepping to its spot */
  private sleepWalking = false;
  /** short scripted hop between the floor and a seat/bed (no teleporting) */
  private step: { from: Vector3; to: Vector3; t: number; dur: number; arc: number; done: () => void } | null = null;
  /** scratch: seconds left to finish turning to face the post/sofa before the clip starts */
  private scratchWait = 0;
  private lastSec = clock.now();

  private gardenStops=0;
  private outsideTrip=false;
  constructor(private readonly g: Game) {
    g.dio.wildlife.onWildlife=e=>{ if(!e.leaving) this.onWildlife(e.pos); };
  }

  onWildlife(pos:Vector3) {
    const g=this.g, p=g.pet.root.position;
    if(g.mode==='home'&&!g.napping&&!g.stroking&&this.phase==='idle'&&!g.petBusyMoving&&outdoors(g.dio.room.plan,p)) {
      g.faceYaw(Math.atan2(pos.x-p.x,pos.z-p.z)); g.look(pos);
    }
  }
  private daylightWalk() {
    const g=this.g, hour=g.dio.lockHour??clock.hour(), n=g.save.needs;
    return hour>=7 && hour<20 && n.energy>28 && n.hunger>30 && g.save.litter.potty<1;
  }
  /** A few short stops on the lawn, then straight back through the same flap. */
  visitGarden(returning=false):boolean {
    const g=this.g, plan=g.dio.room.plan, key=plan.catFlap&&frontDoorKey(plan);
    if(!key || g.napping || g.mode!=='home' || g.pet.root.position.y>.01 || (!returning&&!this.daylightWalk())) return false;
    const door=segment(key), r=plotRadius(plan.level), out=outdoors(plan,g.pet.root.position);
    for(let i=0;i<9;i++) {
      const spot=returning ? {x:door.x,z:door.z-DZ/2} : {
        x:DX*(Math.floor(Math.random()*2*r)-r+.5),
        z:BACK+(Math.floor(Math.random()*Math.max(1,ROWS-Math.round((door.z-BACK)/DZ)))+.5)*DZ+(door.z-BACK),
      };
      if(!returning && (!outdoors(plan,spot) || Math.hypot(spot.x-g.pet.root.position.x,spot.z-g.pet.root.position.z)<1)) continue;
      if(!g.walkGarden(spot,()=>{
        this.phase='idle'; this.wait=returning?4:5+Math.random()*6;
        this.outsideTrip=false;
        if(!returning) {
          g.pet.playOnce(Math.random()<.5?'sit':'sniff');
        } else g.faceYaw(null);
      })) { if(returning) break; continue; }
      this.outsideTrip=!returning; this.phase='moving'; this.target=null;
      this.gardenStops=returning?0:out?this.gardenStops-1:1+Math.floor(Math.random()*2);
      return true;
    }
    return false;
  }

  update(dt: number): void {
    const g = this.g;
    const s = g.save;
    const now = clock.now();
    // Potty meter advances in real elapsed time, approximately once per 8 hours.
    const hrs = Math.min(24, Math.max(0, (now - this.lastSec) / 3_600_000));
    this.lastSec = now;
    if (!g.data.memorial && hrs > 0) {
      s.litter.potty = Math.min(1, s.litter.potty + hrs * (0.045 + g.data.traits.appetite / 100 * 0.025));
    }
    // In particular, check BEFORE advancing a hop or returning early for an ongoing nap/edit.
    if (!this.validateFurniture()) return;
    if (g.mode === 'edit' && (this.phase === 'moving' || (this.phase === 'down' && !this.step) || (this.step && this.furnitureTarget))) {
      this.recoverToFloor();
      return;
    }
    // Scripted step up onto / down from a seat or the bed.
    if (this.step) {
      if (g.petBusyMoving) {
        // the game took over movement (feeding, laser…): drop the script, the game puts the cat on the floor
        this.step = null;
        this.sleepWalking = false;
        if (!this.sleeping) this.sleepKind = null;
        this.phase = 'idle';
        this.target = null;
        this.furnitureTarget = null;
      } else {
        const st = this.step;
        st.t += dt;
        const k = Math.min(1, st.t / st.dur);
        const e = k * k * (3 - 2 * k);
        g.pet.root.position.set(MathUtils.lerp(st.from.x, st.to.x, e), MathUtils.lerp(st.from.y, st.to.y, e) + Math.sin(Math.PI * k) * st.arc, MathUtils.lerp(st.from.z, st.to.z, e));
        if (k >= 1) {
          this.step = null;
          g.pet.root.position.copy(st.to);
          st.done();
        }
        return;
      }
    }
    // Woken (by the owner or by itself) while asleep on a seat/bed: step down to the floor in front of it.
    if (this.sleeping && !g.napping) {
      this.sleeping = false;
      this.onWake();
    }
    if (g.mode !== 'home' || g.napping) {
      // An existing perched cat may stay on its unchanged piece while the editor is open.
      if (g.mode !== 'edit') this.cancelIfBusy();
      return;
    }
    if(this.outsideTrip && !this.daylightWalk()) { this.cancel(); this.wait=0; }
    if (this.phase === 'moving' || this.phase === 'down') return;
    if (this.phase === 'acting' && this.target === 'scratch' && this.scratchWait > 0) {
      // let the cat finish turning to the post before it rears up
      this.scratchWait -= dt;
      const err = Math.abs(MathUtils.euclideanModulo(this.scratchYaw() - g.pet.root.rotation.y + Math.PI, Math.PI * 2) - Math.PI);
      if (err < 0.1 || this.scratchWait <= 0) {
        this.scratchWait = 0;
        this.startScratch();
      }
      return;
    }
    if (this.phase === 'acting') {
      this.action -= dt;
      if (this.action > 0) return;
      this.finishActivity();
      return;
    }
    this.wait -= dt;
    if(g.dio.room.plan.catFlap && !g.petBusyMoving && !g.stroking && outdoors(g.dio.room.plan,g.pet.root.position)) {
      if(this.daylightWalk() && (this.wait>0 || (this.gardenStops>0 && this.visitGarden()))) return;
      if(!this.visitGarden(true)) g.settlePet(); // plot or doorway changed under us
      return;
    }
    if (this.wait > 0 || g.petBusyMoving || g.stroking) return;
    if (s.litter.potty >= 1 && g.dio.room.isPresent('litter')) {
      this.go('litter');
      return;
    }
    if(g.dio.room.plan.catFlap && Math.random()<.34 && this.visitGarden()) return;
    const activity = this.chooseActivity();
    if (activity) this.go(activity);
    else this.wait = 8;
  }

  /** Debug / QA hook: walk to the spot for an activity right now (home mode, awake). */
  forceActivity(activity: Activity): void {
    const g = this.g;
    if (g.mode !== 'home' || g.napping) return;
    this.cancel();
    this.go(activity);
  }

  /**
   * Where the cat stands to scratch and which way it faces. Always derived from the LIVE anchors (the player can
   * move furniture), never cached. Cat tree: stand `standOff` from the trunk axis (catTreeTop) on the side of the
   * catTree floor anchor, facing the trunk. No tree owned: stand `sofaStandOff` in front of the sofa's front edge
   * (measured from sofaSeat along the sofa's facing) facing the sofa. Per-pet tunables: pet.json model.scratch.
   */
  scratchSpot(onTree = this.g.dio.room.isPresent('catTree')): { x: number; z: number; yaw: number; onSofa: boolean; clear: boolean } {
    const g = this.g;
    const a = g.dio.room.anchors;
    const cfg = g.data.model.scratch;
    if (onTree) {
      const post = a.catTreeTop;
      let dx = a.catTree.x - post.x;
      let dz = a.catTree.z - post.z;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len; dz /= len;
      const off = cfg?.standOff ?? 0.42;
      // its usual side first, then further round the post until the whole cat has room beside the other furniture
      const at = (turn: number): { x: number; z: number; yaw: number; onSofa: boolean; clear: boolean } => {
        const s = Math.sin(turn), k = Math.cos(turn), c = g.clampSpot(post.x + (dx * k + dz * s) * off, post.z + (dz * k - dx * s) * off, 0.2);
        const yaw = Math.atan2(post.x - c.x, post.z - c.z) + MathUtils.degToRad(cfg?.yawDeg ?? 0);
        return { x: c.x, z: c.z, yaw, onSofa: false, clear: Math.abs(Math.hypot(post.x - c.x, post.z - c.z) - off) < 0.06 && bodyFits(g.dio.room, c.x, c.z, yaw, 'catTree') };
      };
      const usual = at(0);
      for (let i = 1; !usual.clear && i <= 6; i++) for (const side of [1, -1]) { const other = at(side * i * 0.5); if (other.clear) return other; }
      return usual;
    }
    const seat = a.sofaSeat;
    const face = seat.face ?? 0;
    const fx = Math.sin(face);
    const fz = Math.cos(face);
    const d = (a.sofa.x - seat.x) * fx + (a.sofa.z - seat.z) * fz;
    const want = SOFA_FRONT_EDGE + (cfg?.sofaStandOff ?? 0.4);
    const c = g.clampSpot(a.sofa.x + fx * (want - d), a.sofa.z + fz * (want - d), 0.2);
    const yaw = face + Math.PI + MathUtils.degToRad(cfg?.sofaYawDeg ?? 0);
    return { x: c.x, z: c.z, yaw, onSofa: true, clear: bodyFits(g.dio.room, c.x, c.z, yaw, 'sofa') };
  }

  private scratchYaw(): number {
    return this.scratchSpot(this.furnitureTarget?.key === 'catTree').yaw;
  }

  private startScratch(): void {
    const g = this.g;
    g.pet.root.position.y = 0;
    // cats with the shared movement library have a real scratch; older ones rear up with `cute`
    if (g.pet.library) g.pet.playOnce('scratch', { maxSeconds: 5.6 });
    else if (!g.pet.playOnce('cute', { timeScale: 1.25, maxSeconds: 5.4 })) g.pet.playOnce('stretch', { maxSeconds: 2.5 });
    g.dio.effects.heart(g.pet.headWorld(new Vector3()).add(new Vector3(0, 0.2, 0)));
    g.needs.fun = clamp(g.needs.fun + 2);
    this.action = 5.2;
  }

  forcePotty(): void {
    this.forceActivity('litter');
  }

  cancel(): void {
    this.outsideTrip=false;
    this.g.cancelRoomMove();
    this.g.faceYaw(null);
    if (this.step || this.sleepWalking) {
      this.step = null;
      this.sleepWalking = false;
      if (!this.sleeping) this.sleepKind = null;
      this.g.pet.root.position.y = 0;
    }
    if (this.target === 'perch' || this.target === 'sofa' || this.target === 'chair' || this.target === 'bed') this.g.pet.root.position.y = 0;
    this.scratchWait = 0;
    this.phase = 'idle';
    this.target = null;
    if (!this.sleeping) this.furnitureTarget = null;
    this.wait = 3;
  }

  private cancelIfBusy(): void {
    this.outsideTrip=false;
    if (this.phase === 'moving' || this.phase === 'acting') {
      this.g.cancelRoomMove();
      this.phase = 'idle';
      this.target = null;
      if (!this.sleeping) this.furnitureTarget = null;
      this.scratchWait = 0;
    }
    if (this.sleepWalking) {
      this.sleepWalking = false;
      this.step = null;
      if (!this.sleeping) this.sleepKind = null;
      this.furnitureTarget = null;
      this.phase = 'idle';
      this.g.cancelRoomMove();
    }
  }

  private activityPiece(activity: Activity): PieceKey | null {
    if (activity === 'window') return null;
    if (activity === 'scratch') return this.g.dio.room.isPresent('catTree') ? 'catTree' : 'sofa';
    return ACTIVITY_PIECE[activity];
  }

  private validateFurniture(): boolean {
    if (!this.furnitureTarget || this.g.dio.room.isTargetCurrent(this.furnitureTarget)) return true;
    this.recoverToFloor();
    return false;
  }

  /** Leave an invalid target without following its new pose or snapping out of an in-flight hop. */
  private recoverToFloor(): void {
    const g = this.g;
    const wasWalkingToSleep = this.sleepWalking;
    const wasSleeping = this.sleeping;
    g.cancelRoomMove();
    if (!wasSleeping && this.phase === 'acting') g.pet.cancelOnce();
    this.step = null;
    this.sleepWalking = false;
    this.sleeping = false;
    this.sleepKind = null;
    this.furnitureTarget = null;
    this.target = null;
    this.scratchWait = 0;
    this.action = 0;
    this.phase = 'idle';
    this.wait = 1.5;
    if (wasSleeping && g.napping) g.wake();
    else if (wasWalkingToSleep) g.ev.emit('changed', undefined);
    const p = g.pet.root.position;
    if (!g.petBusyMoving && (p.y > 0.001 || g.dio.room.blockerAt(p.x, p.z, 0.12))) {
      const floor = g.dio.room.nearestOpenFloor(p.x, p.z, 0.12);
      this.phase = 'down';
      this.stepTo(new Vector3(floor.x, 0, floor.z), MathUtils.clamp(0.28 + p.y * 0.17, 0.28, 0.6), () => {
        this.phase = 'idle';
        g.faceYaw(null);
      }, 0);
    } else {
      g.faceYaw(null);
    }
  }

  // ------------------------------------------------------------------ sleep routing
  /** The floor spot in front of the sofa/armchair (live anchors; the player can move furniture). */
  private standSpot(kind: 'sofa' | 'chair'): { x: number; z: number } {
    const a = this.g.dio.room.anchors;
    const spot = kind === 'sofa' ? a.sofa : a.armchair;
    const c = this.g.clampSpot(spot.x, spot.z, 0.28);
    return this.g.dio.room.nearestOpenFloor(c.x, c.z, 0.2);
  }

  /** A floor point beside the bed, on the side of `from` (or in front of it), pushed to open floor. */
  private bedFloor(from: { x: number; z: number } | null): { x: number; z: number } {
    const g = this.g;
    const bed = g.dio.room.anchors.bed;
    let dx = Math.sin(bed.face ?? 0);
    let dz = Math.cos(bed.face ?? 0);
    if (from) {
      const fx = from.x - bed.x;
      const fz = from.z - bed.z;
      const len = Math.hypot(fx, fz);
      if (len > 0.05) { dx = fx / len; dz = fz / len; }
    }
    const c = g.dio.room.nearestOpenFloor(bed.x + dx * 0.72, bed.z + dz * 0.72, 0.12);
    return g.clampSpot(c.x, c.z, 0.28);
  }

  /** Where the cat lies for a sleep kind (world position on top of the furniture + facing). */
  private sleepSeat(kind: 'sofa' | 'chair' | 'bed'): { x: number; y: number; z: number; face: number } {
    const a = this.g.dio.room.anchors;
    const s = kind === 'bed' ? a.bed : kind === 'chair' ? a.armchairSeat : a.sofaSeat;
    return { x: s.x, y: s.y ?? 0, z: s.z, face: s.face ?? 0 };
  }

  private floorSpot(kind: 'sofa' | 'chair' | 'bed', from: { x: number; z: number } | null): { x: number; z: number } {
    return kind === 'bed' ? this.bedFloor(from) : this.standSpot(kind);
  }

  /** Bed first; if there is no bed placed, the nearest sofa/armchair; otherwise `floor` (sleep where it stands). */
  private chooseSleepKind(): SleepKind {
    const g = this.g;
    const room = g.dio.room;
    if (room.isPresent('bed')) return 'bed';
    const p = g.pet.root.position;
    let best: SleepKind = 'floor';
    let bestD = Infinity;
    const cands: ('sofa' | 'chair')[] = [];
    if (room.isPresent('sofa')) cands.push('sofa');
    if (room.isPresent('armchair')) cands.push('chair');
    for (const k of cands) {
      const f = this.standSpot(k);
      const d = Math.hypot(f.x - p.x, f.z - p.z);
      if (d < bestD) { bestD = d; best = k; }
    }
    return best;
  }

  /** Tween the cat (arc + ease) to a point: stepping up onto / down from furniture without teleporting. */
  private stepTo(to: Vector3, dur: number, done: () => void, arc?: number): void {
    const g = this.g;
    g.cancelRoomMove();
    const from = g.pet.root.position.clone();
    const rise = Math.abs(to.y - from.y);
    this.step = { from, to: to.clone(), t: 0, dur, arc: arc ?? 0.06 + rise * 0.45, done };
    if (Math.hypot(to.x - from.x, to.z - from.z) > 0.05) g.faceYaw(Math.atan2(to.x - from.x, to.z - from.z));
  }

  private dropToFloor(): void {
    this.g.pet.root.position.y = 0;
    this.phase = 'idle';
    this.target = null;
    this.furnitureTarget = null;
    this.wait = 5;
  }

  /** The cat is on its spot: record it, lie down. */
  private beginSleep(kind: SleepKind): void {
    const g = this.g;
    if (!this.validateFurniture()) return;
    this.sleepKind = kind;
    this.sleeping = true;
    this.sleepWalking = false;
    this.phase = 'idle';
    g.setSleepSpot(kind);
    g.nap();
    if (!g.napping) { this.sleeping = false; this.sleepKind = null; this.furnitureTarget = null; g.setSleepSpot(null); }
  }

  /** Owner put the cat to sleep: walk to the bed (else nearest sofa/armchair), step up, sleep. Returns the spot, or null to sleep in place. */
  goToSleep(): SleepKind | null {
    const g = this.g;
    if (g.mode !== 'home' || g.napping) return null;
    const kind = this.chooseSleepKind();
    if (kind === 'floor') return null;
    const next = g.dio.room.captureTarget(ACTIVITY_PIECE[kind]);
    if (!next) return null;
    const prevPhase = this.phase;
    const wasStepping = this.step !== null;
    const prevTarget = this.furnitureTarget && g.dio.room.isTargetCurrent(this.furnitureTarget) ? this.target : null;
    g.cancelRoomMove();
    this.scratchWait = 0;
    this.step = null;
    this.sleepWalking = true;
    this.sleepKind = kind;
    this.furnitureTarget = next;
    const p = g.pet.root.position;
    const onSeat = p.y > 0.05;
    // already up on the chosen spot (e.g. dozing on the bed)? just lie down there
    if (onSeat && !wasStepping && prevPhase === 'acting' && prevTarget === kind) {
      const seat = this.sleepSeat(kind);
      g.faceYaw(seat.face);
      this.target = null;
      this.beginSleep(kind);
      return kind;
    }
    this.target = null;
    this.phase = 'moving';
    const walk = (): void => {
      if (!this.sleepWalking || !this.validateFurniture()) return;
      const f = this.floorSpot(kind, g.pet.root.position);
      this.phase = 'moving';
      g.moveRoomTo(new Vector3(f.x, 0, f.z), 0.5, () => {
        if (!this.sleepWalking || g.mode !== 'home' || g.napping || !this.validateFurniture()) return;
        const seat = this.sleepSeat(kind);
        this.phase = 'down';
        this.stepTo(new Vector3(seat.x, seat.y, seat.z), 0.85, () => {
          if (!this.sleepWalking) return;
          if (g.mode !== 'home' || g.napping) { this.sleepWalking = false; this.sleepKind = null; return this.dropToFloor(); }
          g.pet.root.position.set(seat.x, seat.y, seat.z);
          g.faceYaw(seat.face);
          audio.blip(330, 0.25, 0.06);
          this.beginSleep(kind);
        });
      });
    };
    if (onSeat) {
      // step down from whatever it is perched on first
      const f = prevTarget === 'sofa' || prevTarget === 'chair' ? this.standSpot(prevTarget)
        : prevTarget === 'bed' ? this.bedFloor(p)
        : prevTarget === 'perch' ? g.dio.room.nearestOpenFloor(g.dio.room.anchors.catTree.x, g.dio.room.anchors.catTree.z, 0.2)
        : g.dio.room.nearestOpenFloor(p.x, p.z);
      this.phase = 'down';
      this.stepTo(new Vector3(f.x, 0, f.z), 0.55, walk);
    } else {
      walk();
    }
    return kind;
  }

  /** In a scripted hop on or off something, or using it where it stands. */
  get stepping(): boolean { return this.step !== null || (this.phase === 'acting' && this.target !== 'rug' && this.target !== 'window'); }

  get walkingToSleep(): boolean {
    return this.sleepWalking;
  }

  /** The owner tapped nap again while the cat was still on its way: cancel. */
  abortSleepWalk(): void {
    if (!this.sleepWalking) return;
    this.recoverToFloor();
    this.wait = 4;
  }

  /** Awake again: step down from the bed/seat to the floor in front of it (no pop). */
  private onWake(): void {
    const g = this.g;
    const kind = this.sleepKind;
    this.sleepKind = null;
    this.sleepWalking = false;
    this.target = null;
    const p = g.pet.root.position;
    if (!kind || kind === 'floor' || p.y < 0.03) {
      p.y = 0;
      this.phase = 'idle';
      this.furnitureTarget = null;
      this.wait = 5 + Math.random() * 4;
      return;
    }
    const f = this.floorSpot(kind, null);
    const to = new Vector3(f.x, 0, f.z);
    const finish = (): void => {
      g.faceYaw(null);
      this.phase = 'idle';
      this.furnitureTarget = null;
      this.wait = 5 + Math.random() * 4;
    };
    this.phase = 'down';
    if (g.mode === 'home') {
      this.stepTo(to, 0.8, finish);
    } else {
      p.copy(to);
      finish();
    }
  }

  /** Reload while asleep: put the cat back on its saved spot and keep it asleep. */
  resumeSleep(): void {
    const g = this.g;
    let kind = g.sleepSpot ?? 'floor';
    this.furnitureTarget = kind === 'floor' ? null : g.dio.room.captureTarget(ACTIVITY_PIECE[kind]);
    if (kind !== 'floor' && !this.furnitureTarget) {
      kind = 'floor';
      g.setSleepSpot(kind);
    }
    this.sleepKind = kind;
    this.sleeping = true;
    this.phase = 'idle';
    const p = g.pet.root.position;
    if (kind === 'floor') {
      const floor = g.dio.room.nearestOpenFloor(p.x, p.z);
      p.set(floor.x, 0, floor.z);
      g.faceYaw(null);
    } else {
      const seat = this.sleepSeat(kind);
      p.set(seat.x, seat.y, seat.z);
      g.faceYaw(seat.face);
      g.pet.root.rotation.y = seat.face;
    }
    g.pet.setBase('sleep', 0);
    g.dio.setMode('sleep');
    g.dio.dim = 1;
  }

  private chooseActivity(): Activity | null {
    const g = this.g;
    const room = g.dio.room;
    const hasTree = room.isPresent('catTree');
    const choices: { id: Activity; weight: number }[] = [
      { id: 'sofa', weight: 2.4 }, { id: 'window', weight: 1.5 }, { id: 'toy', weight: 0.7 + g.data.traits.curiosity / 45 },
      { id: 'rug', weight: 1.3 }, { id: 'bed', weight: 0.7 }, { id: 'bowl', weight: g.needs.hunger < 45 ? 2.6 : 0.35 },
    ];
    choices.push({ id: 'chair', weight: 1.8 }, { id: 'scratch', weight: hasTree ? 2 : 1.2 }, { id: 'perch', weight: 0.8 });
    const available = choices.filter(({ id }) => {
      const key = this.activityPiece(id);
      return key === null || (room.isPresent(key) && (id !== 'scratch' || this.scratchSpot().clear));
    });
    const total = available.reduce((sum, c) => sum + c.weight, 0);
    let roll = Math.random() * total;
    for (const c of available) { roll -= c.weight; if (roll <= 0) return c.id; }
    return null;
  }

  private go(activity: Activity): void {
    const g = this.g;
    const room = g.dio.room;
    const a = room.anchors;
    const key = this.activityPiece(activity);
    const furniture = key ? room.captureTarget(key) : null;
    if (key && !furniture) return;
    let spot = a.rug;
    if (activity === 'sofa') spot = a.sofa;
    else if (activity === 'chair') spot = a.armchair;
    else if (activity === 'perch') spot = a.catTree;
    else if (activity === 'litter') spot = a.litter;
    else if (activity === 'toy') spot = a.toy;
    else if (activity === 'window') spot = a.window;
    else if (activity === 'bed') spot = a.bed;
    else if (activity === 'bowl') spot = a.bowl;
    const p = activity === 'scratch' ? this.scratchSpot(key === 'catTree') : activity === 'bed' ? this.bedFloor(g.pet.root.position) : this.standBy(spot.x, spot.z, activity);
    this.furnitureTarget = furniture;
    this.target = activity;
    this.phase = 'moving';
    g.moveRoomTo(new Vector3(p.x, 0, p.z), 0.42 + Math.random() * 0.16, () => {
      if (this.phase !== 'moving' || g.mode !== 'home' || g.napping || !this.validateFurniture()) return;
      this.beginActivity(activity);
    });
  }

  /** Where to stop for something: its own spot, moved off any other furniture that is in the way. */
  private standBy(x: number, z: number, activity: Activity): { x: number; z: number } {
    const { room } = this.g.dio, c = this.g.clampSpot(x, z, 0.28);
    if (activity === 'litter' || activity === 'bowl') return c;
    if (activity === 'rug' || activity === 'window') return roomy(room, c.x, c.z) ? c : wanderSpot(room, c, 0.2, 1.2) ?? room.nearestOpenFloor(c.x, c.z, 0.2);
    return room.nearestOpenFloor(c.x, c.z, 0.2);
  }

  private beginActivity(activity: Activity): void {
    const g = this.g;
    const a = g.dio.room.anchors;
    const seat = activity === 'chair' ? a.armchairSeat : a.sofaSeat;
    this.phase = 'acting';
    this.target = activity;
    if (activity === 'sofa' || activity === 'chair') {
      // hop up onto the seat (no teleport), then sit / doze
      this.stepTo(new Vector3(seat.x, seat.y ?? 0, seat.z), 0.75, () => {
        if (g.mode !== 'home' || g.napping) return this.dropToFloor();
        if (seat.face !== undefined) g.faceYaw(seat.face);
        g.pet.playOnce('sit', { maxSeconds: 3.2 });
        if (g.needs.energy <= 45 && !g.napping) {
          this.beginSleep(activity);
          return;
        }
        this.action = 3 + Math.random() * 4;
        if (Math.random() < 0.45) g.pet.playOnce('cute', { maxSeconds: 2.5 });
      });
    } else if (activity === 'scratch') {
      g.pet.root.position.y = 0;
      g.faceYaw(this.scratchYaw());
      this.scratchWait = 1.6;
      this.action = 99;
    } else if (activity === 'perch') {
      const top = a.catTreeTop;
      this.stepTo(new Vector3(top.x, top.y ?? 0, top.z), 0.8, () => {
        if (g.mode !== 'home' || g.napping) return this.dropToFloor();
        if (top.face !== undefined) g.faceYaw(top.face);
        g.pet.playOnce('sit', { maxSeconds: 2.8 });
        this.action = 3.5;
      });
    } else if (activity === 'litter') {
      g.pet.root.position.y = 0;
      this.action = 2.6;
    } else if (activity === 'toy') {
      g.pet.root.position.y = 0;
      g.pet.hop(0.55);
      g.pet.playOnce('cute', { maxSeconds: 2.4 });
      g.needs.fun = clamp(g.needs.fun + 2);
      this.action = 2.5;
    } else if (activity === 'window') {
      g.pet.root.position.y = 0;
      g.pet.playOnce('sit', { maxSeconds: 3.5 });
      this.action = 4.5;
    } else if (activity === 'bowl') {
      g.pet.playOnce('sit', { maxSeconds: 2.3 });
      this.action = 2.3;
    } else {
      if (activity === 'bed') {
        const bed = this.sleepSeat('bed');
        this.stepTo(new Vector3(bed.x, bed.y, bed.z), 0.7, () => {
          if (g.mode !== 'home' || g.napping) return this.dropToFloor();
          g.faceYaw(bed.face);
          if (Math.random() < 0.5) g.pet.playOnce('cute', { maxSeconds: 2.2 });
          this.action = 3 + Math.random() * 4;
        });
        return;
      }
      g.pet.root.position.y = 0;
      if (Math.random() < 0.5) g.pet.playOnce('cute', { maxSeconds: 2.2 });
      this.action = 3 + Math.random() * 4;
    }
  }

  private finishActivity(): void {
    const g = this.g;
    const activity = this.target;
    const anchors = g.dio.room.anchors;
    const finish = (): void => {
      this.phase = 'idle'; this.target = null; this.furnitureTarget = null; this.wait = 8 + Math.random() * 10;
    };
    if ((activity === 'sofa' || activity === 'chair' || activity === 'bed' || activity === 'perch') && g.pet.root.position.y > 0.03) {
      // step down (no pop to the floor)
      const f = activity === 'perch' ? g.dio.room.nearestOpenFloor(anchors.catTree.x, anchors.catTree.z, 0.2) : activity === 'bed' ? this.bedFloor(g.pet.root.position) : this.standSpot(activity);
      this.phase = 'down';
      this.stepTo(new Vector3(f.x, 0, f.z), 0.65, () => {
        g.faceYaw(null);
        finish();
      });
      return;
    }
    g.pet.root.position.y = 0;
    if (activity === 'litter') {
      const l = g.save.litter;
      l.potty = 0;
      l.lastAccident = clock.now();
      const n = g.save.needs;
      const unhappy = (n.hunger + n.energy + n.fun + n.affection) / 4 < 42 || Math.min(n.fun, n.affection) < 25;
      if (l.box < 3 && !(unhappy && Math.random() < 0.55)) {
        l.box++;
        g.dio.room.setLitter(l.box, l.accidents);
        g.addXp(2);
      } else {
        // Near the cat, on open floor inside the house (never in a wall or out on the lawn).
        const pr = g.pet.root.position;
        const { x, z } = g.dio.room.nearestOpenFloor(pr.x + (Math.random() - 0.5) * 1.2, pr.z + (Math.random() - 0.5) * 1.0, 0.12);
        if (l.accidents.length < 6) l.accidents.push({ x, z });
        g.needs.affection = clamp(g.needs.affection - 2);
        g.dio.room.setLitter(l.box, l.accidents);
        g.ev.emit('toast', unhappy ? `${g.data.name} left you a “special” gift. Maybe they want some attention? Clean it up for 6 ✦.` : `${g.data.name} left you a “special” gift. Clean it up for 6 ✦.`);
      }
      g.persist(true);
      g.ev.emit('changed', undefined);
    }
    this.phase = 'down';
    g.faceYaw(null);
    // step back to open floor (not out and in again, which is what walking to a tight spot would do)
    const at = g.pet.root.position, off = activity === 'litter' || activity === 'bowl' ? at : g.dio.room.nearestOpenFloor(at.x, at.z, 0.2);
    g.moveRoomTo(new Vector3(off.x, 0, off.z), 0.42, finish);
    if (activity !== 'litter') audio.blip(390, 0.1, 0.025, 'sine');
  }
}

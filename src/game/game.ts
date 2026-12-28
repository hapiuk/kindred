import { Vector3, MathUtils } from 'three';
import type { Diorama } from '../scene/diorama';
import { FoodBowl, PetCrate, BOWL_COLOURS } from '../scene/props';
import type { Pet } from '../pet/pet';
import type { MemoryDef, PetData } from '../types';
import { NEED_KEYS } from '../types';
import { clock } from '../platform/clock';
import { audio } from '../platform/audio';
import { haptics, setHapticsEnabled } from '../platform/haptics';
import { cancelAll as cancelAllNotifications, schedule as scheduleNotifications, setNotificationsEnabled } from '../platform/notifications';
import { Emitter } from './events';
import { advanceNeeds, clamp, happiness, moodOf, type MoodKind } from './needs';
import { levelFromXp, levelProgress, MAX_LEVEL } from './bond';
import { loadSave, loadSettings, saveSettings, writeSave, writeSaveSoon, clearSave, suppressSave, isSaveSuppressed, type SaveState, type Settings } from './state';
import { generateRitual, swapToyTasks, touchStreak, type RitualKind } from './ritual';
import { ACHIEVEMENTS, unlockToastText, type AchievementDef } from './achievements';
import { seasonOf, type SeasonInfo } from './seasonal';
import { applyIdentity } from './identity';
import { foodChoices, type FoodDef } from './packs';
import { clearMoments } from '../platform/storage';
import { RoomLife, SLEEP_KINDS, type SleepKind } from './roomlife';
import { homeSpot, keepIn, slide, walkable } from './house';
import { bodyFits, roomy, steer, turnTo, walkRoute } from './walk';
import { gardenRoute, outdoors } from './garden-route';
import { SHOP, FURNITURE_ITEMS } from './shop';
import { FLOOR_Y, type FurnitureTarget, type Spot } from '../scene/room';

export type GameMode = 'home' | 'play' | 'photo' | 'unbox' | 'feeding' | 'edit';

export interface Banner {
  title: string;
  text: string;
  kind: 'xmas' | 'birthday' | 'gotcha';
}

export interface GameEvents {
  changed: void;
  toast: string;
  gain: { paws: number; xp: number };
  level: { level: number; memories: MemoryDef[] };
  mode: GameMode;
  banner: Banner;
}

const _v = new Vector3();
/** Body radius the cat keeps from walls. */
export const CAT_RADIUS = .2;
const _w = new Vector3();

/** The per-pet game controller: needs, care actions, ritual, bond. */
export class Game {
  readonly ev = new Emitter<GameEvents>();
  readonly save: SaveState;
  readonly fresh: boolean;
  readonly settings: Settings;
  readonly bowl = new FoodBowl();
  readonly crate = new PetCrate();
  season: SeasonInfo;
  readonly foods: FoodDef[];
  mode: GameMode = 'home';
  /** pet may react to pointer look-at */
  lookPoint: Vector3 | null = null;
  lookTimer = 0;
  /** internal flags */
  private tickAcc = 0;
  /** set while another controller (laser dashes) drives the cat's position and animation */
  externalMotion = false;
  private waypoints: Vector3[] = [];
  private crossing: ReturnType<typeof gardenRoute> = null;
  private duck = 0;
  /** Explicit garden destination; only this path may leave the house. */
  walkGarden(p:{x:number;z:number}, done:()=>void):boolean {
    const trip=gardenRoute(this.dio.room,this.pet.root.position,p);
    if(!trip) return false;
    this.crossing=trip;
    this.waypoints=trip.turns.map(q=>new Vector3(q.x,0,q.z));
    this.moveDest=this.waypoints.shift()!;
    this.moveSpeed=.8; this.stall=0; this.moveOwner='room'; this.moveDone=done;
    return true;
  }
  private startRoute(p:Vector3 | null) {
    if (p && this.moveDest && !this.crossing) { const end=this.waypoints.at(-1) ?? this.moveDest; if (Math.hypot(end.x-p.x,end.z-p.z)<.06) return; } // already on its way there
    // The destination is made legal first (inside the house, clear of walls), then reached through doors cell by cell.
    const plan=this.dio.room.plan, to=p ? keepIn(plan,p.x,p.z,CAT_RADIUS+.02) : null;
    const pos=this.pet.root.position;
    this.crossing=to && plan.catFlap && !walkable(plan,pos.x,pos.z,CAT_RADIUS) ? gardenRoute(this.dio.room,pos,to) : null;
    if (to && !this.crossing && outdoors(plan,pos)) this.settlePet();
    const path=this.crossing?.turns ?? (to ? walkRoute(this.dio.room,pos,to) : []);
    this.waypoints=path.map(q=>new Vector3(q.x,0,q.z));
    this.moveDest=this.waypoints.shift() ?? null;
    this.stall=0;
  }
  private moveDest: Vector3 | null = null;
  /** Another cat in the room (the preview home): true when this step would walk into it. */
  inTheWay: ((from: Vector3, to: { x: number; z: number }) => boolean) | null = null;
  /** Seconds the cat has been pushing against something without getting closer: it gives up on that leg. */
  private stall = 0;
  private moveSpeed = 0.6;
  private moveDone: (() => void) | null = null;
  private moveOwner: 'game' | 'room' = 'game';
  private yawGoal: number | null = 0;
  private strokeActive = false;
  private strokeIdle = 0;
  private strokeTime = 0;
  private strokeHeartIn = 0;
  private strokeHapticIn = 0;
  private strokeCuteCd = 0;
  private awayUntil = 0;
  private purr = 0;
  private purrOn = false;
  private excite = 0;
  private zzzIn = 1;
  private eating = 0; // fallback timer
  private nowSec = 0;
  /** hook set by the unboxing */
  tickers: ((dt: number, t: number) => void)[] = [];
  banners: Banner[] = [];
  /** transient startup unlock notice, drained once by the startup continuation in main.ts */
  pendingUnlocks: AchievementDef[] | null = null;
  readonly roomLife: RoomLife;

  constructor(readonly dio: Diorama, readonly pet: Pet, readonly data: PetData) {
    const now = clock.now();
    const loaded = loadSave(data.id, now);
    this.save = loaded.state;
    this.fresh = loaded.fresh || !this.save.firstRunDone;
    // The player's own answers (name, pronoun, coat, dates, owner) over pet.json; see src/game/identity.ts.
    applyIdentity(data, this.save);
    this.settings = loadSettings();
    this.pet.setFur(this.settings.fur);
    this.season = seasonOf(clock.date(), data);
    this.foods = foodChoices(data.favourites.food);
    audio.setPurrDepth(data.voice.purrDepth);
    audio.setEnabled(this.settings.sound);
    setHapticsEnabled(this.settings.haptics);
    setNotificationsEnabled(this.settings.notifications);

    const w = dio.world;
    w.add(this.bowl.group, this.crate.group);
    this.crate.group.visible = false;
    this.bowl.setColour(this.save.shop.bowl);
    dio.room.house.restoreCurtains(this.save.room.curtains);
    dio.room.setHouse(this.save.room.house);
    dio.room.applyLayout(this.save.room.layout);
    dio.room.setLook(this.save.room.look);
    dio.room.setFurniture(this.save.room.furniture);
    this.syncFoodBowl();
    dio.room.setLitter(this.save.litter.box, this.save.litter.accidents);
    dio.setChristmas(this.season.christmas);

    this.catchUpStart(now);
    this.refreshDaily();
    this.syncPetFeel();
    this.roomLife = new RoomLife(this);
    if (this.save.napping) this.roomLife.resumeSleep();
    else this.settlePet(true);
  }

  /** The middle of the house, clear of walls and furniture: where the cat settles by default. */
  homePoint(): Vector3 {
    const h = homeSpot(this.dio.room.plan), c = this.dio.room.nearestOpenFloor(h.x, h.z, .16);
    return new Vector3(c.x, 0, c.z);
  }

  /**
   * Make sure the cat stands somewhere legal: inside the house, not in a wall, not inside furniture. Used on load (the cat used to
   * spawn at the world origin, which can be a wall line or the lawn) and whenever the house changes under it. `spawn` = fresh start.
   */
  settlePet(spawn = false): void {
    const p = this.pet.root.position, room = this.dio.room, plan = room.plan;
    if (p.y > .05 && !spawn) return; // perched on furniture: the editor/room life handle that
    if (!spawn && walkable(plan, p.x, p.z, CAT_RADIUS) && room.blockerAt(p.x, p.z, .1) === null) return;
    const c = spawn ? this.homePoint() : room.nearestOpenFloor(p.x, p.z, .16);
    p.set(c.x, 0, c.z);
    this.moveDest = null; this.waypoints = [];
  }

  /**
   * Where the cat is sleeping (bed/sofa/chair/floor), persisted next to the save so a reload mid-nap puts it back.
   * Stored as a typed additive field on SaveState; null when awake.
   */
  get sleepSpot(): SleepKind | null {
    const v = this.save.sleepSpot;
    return v && SLEEP_KINDS.includes(v) ? v : null;
  }
  setSleepSpot(k: SleepKind | null): void {
    if (k) this.save.sleepSpot = k;
    else delete this.save.sleepSpot;
    this.persist(true);
  }

  // ------------------------------------------------------------------ getters
  get needs() {
    return this.save.needs;
  }
  get napping(): boolean {
    return this.save.napping;
  }
  get mood(): { kind: MoodKind; word: string } {
    if (this.data.memorial) return { kind: 'blissful', word: 'Forever loved' };
    return moodOf(this.save.needs, this.save.napping);
  }
  get level(): number {
    return levelFromXp(this.save.bondXp);
  }
  get bond() {
    return levelProgress(this.save.bondXp);
  }
  get busy(): boolean {
    return this.mode !== 'home' || this.save.napping;
  }

  // ------------------------------------------------------------------ lifecycle
  private catchUpStart(now: number): void {
    // Silent backfill from loaded data (legacy saves); the result is discarded — only the 2nd
    // pass below (after streak + seasonal updates) feeds the startup notice.
    this.awardPass();
    const s = this.save;
    const hrs = Math.min(24, Math.max(0, (now - s.lastTick) / 3.6e6));
    if (s.napping) {
      const gain = Math.min(60, hrs * 22);
      // A quick reload mid-nap resumes the nap on its saved spot; a longer absence: she woke up on her own.
      const resume = this.sleepSpot !== null && hrs < 0.5 && s.needs.energy + gain < 100;
      s.needs.energy = clamp(s.needs.energy + gain);
      if (!resume) {
        s.napping = false;
        delete s.sleepSpot;
      }
    } else if (this.sleepSpot) {
      delete s.sleepSpot;
    }
    s.litter.potty = Math.min(1, s.litter.potty + hrs * (0.085 + this.data.traits.appetite / 100 * 0.045));
    if (!this.data.memorial) advanceNeeds(s.needs, this.data.traits, hrs);
    s.lastTick = now;
    // reflect streak + day presence
    const day = clock.dayKey();
    const r = touchStreak(s.streak, day, clock.date());
    if (r.graceUsed) setTimeout(() => this.ev.emit('toast', `A cosy day was used to keep your streak safe (${s.streak.graceLeft} left this week).`), 2500);
    if (r.softened) setTimeout(() => this.ev.emit('toast', 'Welcome back. Your flame is a bit smaller, but still warm.'), 2500);
    const d = clock.date();
    const yr = String(d.getFullYear());
    const se = this.season;
    if (se.christmasDays && s.celebrated.xmas !== yr) {
      s.celebrated.xmas = yr;
      s.pawprints += 15;
      this.banners.push({ kind: 'xmas', title: `Merry Christmas from ${this.data.name}!`, text: `${this.data.name} is dreaming of ${this.data.favourites.food} and wishes you a very merry Christmas. Here are 15 Pawprints for being lovely.` });
    }
    if (se.birthday && s.celebrated.birthday !== yr) {
      s.celebrated.birthday = yr;
      s.pawprints += 20;
      this.banners.push({ kind: 'birthday', title: `Happy Birthday, ${this.data.name}!`, text: se.age ? `${this.data.name} is ${se.age} today. Cake? Fish cake, obviously. +20 Pawprints.` : '+20 Pawprints.' });
    }
    if (se.gotcha && s.celebrated.gotcha !== yr) {
      s.celebrated.gotcha = yr;
      s.pawprints += 20;
      this.banners.push({ kind: 'gotcha', title: 'Happy Gotcha Day!', text: `${se.gotchaYears ? se.gotchaYears + ' years' : 'Another year'} since ${this.data.name} chose you. +20 Pawprints.` });
    }
    // 2nd award pass: catches streak/celebration updates; keep only these results as the notice.
    const startup = this.awardPass();
    writeSave(s);
    if (startup.length) this.pendingUnlocks = startup;
  }

  private refreshDaily(): void {
    const day = clock.dayKey();
    if (this.save.ritual.day !== day) {
      this.save.ritual = generateRitual(day, this.data.id);
    }
    swapToyTasks(this.save.ritual, (id) => id === 'laser' ? !!this.save.toys.counts['laser-pointer'] : Object.values(this.save.toys.counts).some((n) => n > 0));
  }

  setSetting<K extends keyof Settings>(k: K, v: Settings[K]): void {
    this.settings[k] = v;
    saveSettings(this.settings);
    if (k === 'sound') audio.setEnabled(v as boolean);
    if (k === 'haptics') setHapticsEnabled(v as boolean);
    if (k === 'fur') this.pet.setFur(v as boolean);
    if (k === 'notifications') {
      setNotificationsEnabled(v as boolean);
      void (v ? scheduleNotifications(this.data.name) : cancelAllNotifications());
    }
    this.ev.emit('changed', undefined);
  }

  async resetAll(): Promise<void> {
    // Suppress persistence first: pending debounced writes and the reload's persist handlers
    // must not write the OLD save back after clearSave.
    suppressSave(this.data.id);
    clearSave(this.data.id);
    await clearMoments(this.data.id);
    location.reload();
  }

  /** Re-apply the player's answers (onboarding just saved some): name, pronoun, dates and the celebrations they drive. */
  refreshIdentity(): void {
    applyIdentity(this.data, this.save);
    this.season = seasonOf(clock.date(), this.data);
    this.ev.emit('changed', undefined);
  }

  persist(now = false): void {
    // Award pass at the start of every persist: IDs + qualifying data are written together
    // before any toast; with no new IDs the existing sync/debounce choice stands.
    const fresh = this.awardPass();
    if (fresh.length) {
      writeSave(this.save);
      this.ev.emit('toast', unlockToastText(fresh));
      return;
    }
    if (now) writeSave(this.save);
    else writeSaveSoon(this.save);
  }

  /**
   * One award pass: appends newly qualifying IDs to `save.achievementIds` (catalog order) and
   * returns the newly awarded definitions. Never removes an ID when progress falls, never writes
   * and never emits. Skips memorial pets and suppressed saves.
   */
  private awardPass(): AchievementDef[] {
    if (this.data.memorial || isSaveSuppressed(this.data.id)) return [];
    const earned = new Set(this.save.achievementIds);
    const fresh: AchievementDef[] = [];
    for (const def of ACHIEVEMENTS) {
      if (earned.has(def.id)) continue;
      if (def.value(this.save) >= def.target) {
        this.save.achievementIds.push(def.id);
        this.save.pawprints += def.reward;
        fresh.push(def);
      }
    }
    return fresh;
  }

  /** Emit the one-time startup unlock notice (drained once from the startup continuation). */
  drainUnlockNotice(): void {
    const list = this.pendingUnlocks;
    this.pendingUnlocks = null;
    if (list && list.length) this.ev.emit('toast', unlockToastText(list));
  }

  // ------------------------------------------------------------------ rewards
  addXp(n: number, silent = false): void {
    if (n <= 0) return;
    const before = levelFromXp(this.save.bondXp);
    this.save.bondXp = Math.min(this.save.bondXp + n, 1e6);
    const after = levelFromXp(this.save.bondXp);
    if (after > before) this.levelUp(after);
    if (!silent) this.persist();
  }

  addPaws(n: number): void {
    this.save.pawprints = Math.max(0, this.save.pawprints + n);
    this.persist();
  }

  memoriesFor(level: number): MemoryDef[] {
    return this.data.memories.filter((m) => m.level <= level);
  }

  private levelUp(level: number): void {
    const s = this.save;
    const fresh = this.data.memories.filter((m) => m.level > s.seenLevel && m.level <= level);
    s.seenLevel = Math.max(s.seenLevel, level);
    this.dio.effects.burstConfetti(this.pet.headWorld(_v).clone(), 150, 1.1);
    audio.levelUp();
    haptics.burst();
    this.pet.playOnce('cute', { maxSeconds: 3.6 });
    this.pet.hop(1.1);
    this.excite = 1;
    this.ev.emit('level', { level, memories: fresh });
  }

  gain(paws: number, xp: number): void {
    this.addPaws(paws);
    this.addXp(xp);
    this.ev.emit('gain', { paws, xp });
  }

  ritual(kind: RitualKind, amount = 1): void {
    this.refreshDaily();
    const r = this.save.ritual;
    let finished = false;
    const kinds: RitualKind[] = kind === 'feedFav' ? ['feedFav', 'feedAny'] : [kind];
    for (const t of r.tasks) {
      if (t.done || !kinds.includes(t.id)) continue;
      t.progress = Math.min(t.target, t.progress + amount);
      if (t.progress >= t.target) {
        t.done = true;
        finished = true;
        this.addPaws(5);
        audio.chime();
        this.ev.emit('toast', 'Ritual task done: +5 ✦');
      }
    }
    if (finished && r.tasks.every((t) => t.done) && !r.bonusClaimed) {
      r.bonusClaimed = true;
      if (!this.save.stamps.includes(r.day)) this.save.stamps.push(r.day);
      this.addPaws(20);
      this.addXp(30);
      this.dio.effects.burstConfetti(this.pet.headWorld(_v).clone(), 90);
      haptics.success();
      this.ev.emit('toast', 'Daily Ritual complete! +20 ✦ and a stamp in the calendar.');
    }
    this.ev.emit('changed', undefined);
  }

  // ------------------------------------------------------------------ input from pointer
  look(p: Vector3 | null): void {
    this.lookPoint = p;
    this.lookTimer = p ? 3.5 : 0;
  }

  /** tap on the pet */
  boop(): void {
    if (this.save.napping) return void this.wake();
    audio.meow(this.data.voice.meowPitch, true);
    haptics.tick();
    this.pet.rig.twitchEars();
    this.excite = Math.max(this.excite, 0.6);
    if (Math.random() < 0.55) this.pet.hop(0.45);
  }

  strokeStart(): void {
    if (this.save.napping || this.mode !== 'home') return;
    if (this.nowSec < this.awayUntil) return;
    this.strokeActive = true;
    this.strokeIdle = 0;
  }

  strokeMoved(at: Vector3 | null): void {
    if (!this.strokeActive) return;
    this.strokeIdle = 0;
    if (at && this.strokeHeartIn <= 0) {
      this.strokeHeartIn = 0.5;
      this.dio.effects.heart(at.clone().add(_w.set(0, 0.22, 0)));
    }
  }

  strokeEnd(): void {
    this.strokeActive = false;
    this.strokeTime = 0;
  }

  get stroking(): boolean {
    return this.strokeActive && this.strokeIdle < 0.3;
  }

  // ------------------------------------------------------------------ care actions
  private feeding: { target: FurnitureTarget; price: number } | null = null;

  private syncFoodBowl(): void {
    const room = this.dio.room;
    const dish = room.anchors.bowlDish;
    this.bowl.group.visible = room.isPresent('bowlDish');
    this.bowl.group.position.set(dish.x, dish.y ?? FLOOR_Y, dish.z);
  }

  private interruptFeeding(): void {
    const feeding = this.feeding;
    if (!feeding) return;
    this.feeding = null;
    this.moveTo(null);
    this.pet.cancelOnce();
    this.pet.rig.eat = 0;
    this.eating = 0;
    this.fallbackDone = null;
    this.bowl.setAmount(0);
    if (feeding.price > 0) this.addPaws(feeding.price);
  }

  feed(food: FoodDef): 'ok' | 'refused' | 'full' | 'broke' {
    if (this.mode !== 'home') return 'refused';
    const target = this.dio.room.captureTarget('bowlDish');
    if (!target) return 'refused';
    if (this.save.napping) this.wake();
    const n = this.save.needs;
    if (this.data.memorial) {
      this.ev.emit('toast', `${this.data.name} is resting peacefully.`);
      return 'refused';
    }
    if (n.hunger > 94) {
      this.pet.rig.turnAway = 1;
      setTimeout(() => (this.pet.rig.turnAway = 0), 1800);
      return 'full';
    }
    if (this.save.pawprints < food.price) {
      this.ev.emit('toast', `${food.name} costs ${food.price} ✦ — you're ${food.price - this.save.pawprints} short.`);
      return 'broke';
    }
    const sass = this.data.traits.sass / 100;
    if (!food.fav && !food.bland && Math.random() < sass * 0.45) {
      audio.meow(this.data.voice.meowPitch * 0.9);
      this.pet.rig.turnAway = 1;
      this.pet.playOnce('sniff', { maxSeconds: 2.2 });
      setTimeout(() => (this.pet.rig.turnAway = 0), 2400);
      return 'refused';
    }
    if (food.price > 0) this.addPaws(-food.price);
    const feeding = { target, price: food.price };
    this.feeding = feeding;
    this.setMode('feeding');
    this.bowl.fill(food.hue);
    this.bowl.setAmount(1);
    this.syncFoodBowl();
    const bowlSpot = this.dio.room.anchors.bowl;
    const dish = this.dio.room.anchors.bowlDish;
    const dur = 4.2;
    let munch = 0;
    const stillFeeding = (): boolean => {
      if (this.feeding !== feeding || this.mode !== 'feeding') return false;
      if (this.dio.room.isTargetCurrent(feeding.target)) return true;
      this.setMode('home');
      return false;
    };
    const done = (): void => {
      if (!stillFeeding()) return;
      this.feeding = null;
      this.bowl.setAmount(0);
      n.hunger = clamp(n.hunger + (food.fav ? 46 : food.bland ? 22 : 32));
      n.affection = clamp(n.affection + 2);
      this.save.stats.feeds++;
      this.ritual('feedFav', 0); // no-op helper to ensure the day exists
      if (food.fav) this.ritual('feedFav');
      else this.ritual('feedAny');
      this.gain(food.fav ? 4 : food.bland ? 0 : 2, food.fav ? 18 : food.bland ? 6 : 12);
      this.pet.rig.eat = 0;
      this.excite = 0.8;
      audio.chime();
      this.setMode('home');
      this.ev.emit('changed', undefined);
    };
    this.moveTo(new Vector3(bowlSpot.x, 0, bowlSpot.z), 0.9, () => {
      if (!stillFeeding()) return;
      this.faceYaw(Math.atan2(dish.x - bowlSpot.x, dish.z - bowlSpot.z));
      if (!this.pet.playOnce('eat', { maxSeconds: dur, timeScale: 1, onDone: done })) {
        this.eating = 3;
        this.fallbackDone = done;
      }
      const start = this.nowSec;
      const tick = (): void => {
        if (!stillFeeding()) return;
        const f = Math.min(1, (this.nowSec - start) / dur);
        this.bowl.setAmount(1 - f * 0.97);
        if (Math.floor(f * 10) !== munch) {
          munch = Math.floor(f * 10);
          if (munch > 1 && munch < 9) audio.munch();
        }
        setTimeout(tick, 180);
      };
      tick();
    });
    return 'ok';
  }
  private fallbackDone: (() => void) | null = null;

  nap(): void {
    if (this.save.napping || this.mode !== 'home') return;
    this.save.napping = true;
    this.save.stats.naps++;
    this.pet.setBase('sleep', 0.8);
    this.dio.setMode('sleep');
    this.ritual('nap');
    this.addXp(8);
    this.ev.emit('changed', undefined);
    this.persist();
  }

  toggleNap(): void {
    if (this.save.napping) return void this.wake();
    if (this.mode !== 'home') return;
    if (this.roomLife.walkingToSleep) {
      this.roomLife.abortSleepWalk();
      this.ev.emit('toast', `${this.data.name} changed ${this.data.pronoun === 'he' ? 'his' : this.data.pronoun === 'they' ? 'their' : 'her'} mind.`);
      return;
    }
    if (this.save.needs.energy > 96) {
      this.ev.emit('toast', `${this.data.name} isn't sleepy right now.`);
      return;
    }
    // Walk to the bed (else the nearest sofa/armchair) and fall asleep there; with no spot, drop off in the middle.
    const spot = this.roomLife.goToSleep();
    if (spot) {
      const where = spot === 'bed' ? 'the cat bed' : spot === 'sofa' ? 'the sofa' : 'the armchair';
      this.ev.emit('toast', `${this.data.name} is heading to ${where} for a sleep.`);
      this.ev.emit('changed', undefined);
      return;
    }
    this.save.napping = true;
    this.save.stats.naps++;
    this.moveTo(this.homePoint(), 0.7);
    this.yawGoal = null;
    this.pet.setBase('sleep', 0.8);
    this.dio.setMode('sleep');
    this.ritual('nap');
    this.addXp(8);
    audio.blip(330, 0.25, 0.06);
    this.setSleepSpot('floor');
    this.ev.emit('changed', undefined);
    this.persist();
  }

  wake(): void {
    if (!this.save.napping) return;
    this.save.napping = false;
    this.setSleepSpot(null);
    this.pet.setBase('idle', 0.5);
    this.pet.playOnce('getup', { maxSeconds: 3.4 });
    if (this.mode === 'home') this.dio.setMode('home');
    this.yawGoal = null;
    audio.meow(this.data.voice.meowPitch, true);
    this.ev.emit('changed', undefined);
    this.persist();
  }

  setMode(m: GameMode): void {
    if (this.mode === m) return;
    const wasFeeding = this.mode === 'feeding';
    this.mode = m;
    this.dio.autoOrbitAllowed=m==='home';
    if (m==='edit' && this.dio.room.plan.catFlap) {
      this.cancelRoomMove(); this.settlePet();
    }
    if (wasFeeding) this.interruptFeeding();
    this.ev.emit('mode', m);
  }

  // ------------------------------------------------------------------ movement
  moveTo(p: Vector3 | null, speed = 0.6, done?: () => void): void {
    if (this.moveOwner === 'room' && p) this.roomLife?.cancel();
    // Game-driven movement always starts from the floor (leave any seat/perch).
    if (this.pet.root.position.y > 0) this.pet.root.position.y = 0;
    this.startRoute(p);
    this.moveSpeed = speed;
    this.moveDone = done ?? null;
    this.moveOwner = 'game';
    if (!p) this.moveOwner = 'game';
  }
  moveRoomTo(p: Vector3, speed = 0.45, done?: () => void): void {
    this.startRoute(p);
    this.moveSpeed = speed;
    this.moveDone = done ?? null;
    this.moveOwner = 'room';
  }
  cancelRoomMove(): void {
    if (this.moveOwner !== 'room') return;
    this.crossing=null;
    this.moveDest = null;
    this.moveDone = null;
  }
  faceYaw(y: number | null): void {
    this.yawGoal = y;
  }
  get isMoving(): boolean {
    return this.pet.speed > 0.05;
  }
  get petBusyMoving(): boolean {
    return this.moveDest !== null && this.moveOwner !== 'room';
  }

  /** Nearest spot inside the house (on a room cell, `margin` clear of every wall) - never just the plot rectangle. */
  clampSpot(x: number, z: number, margin = 0.25): { x: number; z: number } {
    return keepIn(this.dio.room.plan, x, z, MathUtils.clamp(margin, CAT_RADIUS, .35));
  }

  applyRoomLook(): void {
    this.dio.room.setLook(this.save.room.look);
    this.persist(true);
    this.ev.emit('changed', undefined);
  }

  applyRoomFurniture(): void {
    this.dio.room.setFurniture(this.save.room.furniture);
    this.persist(true);
    this.ev.emit('changed', undefined);
  }

  /** Clean the tray as a care action. */
  emptyLitter(): void {
    if (this.save.litter.box <= 0) return void this.ev.emit('toast', 'The litter tray is already fresh and clean.');
    this.save.litter.box = 0;
    this.dio.room.setLitter(0, this.save.litter.accidents);
    this.gain(3, 8);
    this.ev.emit('toast', 'Litter tray emptied. +3 ✦');
    this.ev.emit('changed', undefined);
    this.persist(true);
  }

  cleanAccidents(): void {
    const count = this.save.litter.accidents.length;
    if (!count) return void this.ev.emit('toast', 'No smelly presents to clean up.');
    const cost = count * 6;
    if (this.save.pawprints < cost) return void this.ev.emit('toast', `Cleaning costs ${cost} ✦. Earn a few more Pawprints first.`);
    this.save.pawprints -= cost;
    this.save.litter.accidents = [];
    this.save.needs.affection = clamp(this.save.needs.affection + 1);
    this.dio.room.setLitter(this.save.litter.box, []);
    this.addXp(5 * count);
    this.ev.emit('toast', `All clean. ${cost} ✦ spent; thanks for taking care of it.`);
    this.ev.emit('changed', undefined);
    this.persist(true);
  }

  fillPottyDebug(): void {
    this.save.litter.potty = 1;
    this.save.litter.lastAccident = clock.now() - 8 * 3600_000;
    this.roomLife.forcePotty();
    this.persist(true);
  }

  buyShopItem(id: string): boolean {
    const it = SHOP.find((x) => x.id === id);
    if (!it) return false;
    const owned = this.save.shop.owned.includes(id);
    if (!owned && this.level < (it.level ?? 0)) return false;
    if (!owned) {
      if (this.save.pawprints < it.price) {
        this.ev.emit('toast', `Not enough Pawprints yet (${it.price} ✦ needed).`);
        return false;
      }
      this.save.pawprints -= it.price;
      this.save.shop.owned.push(id);
      audio.chime();
      haptics.success();
    } else audio.click();
    const value = id.slice(id.indexOf('-') + 1);
    if (it.kind === 'wallpaper') this.save.room.look.wallpaper = value as typeof this.save.room.look.wallpaper;
    else if (it.kind === 'carpet') this.save.room.look.carpet = value as typeof this.save.room.look.carpet;
    else if (it.kind === 'fabric') this.save.room.look.fabric = value as typeof this.save.room.look.fabric;
    else if (it.kind === 'wood') this.save.room.look.wood = value as typeof this.save.room.look.wood;
    else if (it.kind === 'light') this.save.room.look.light = value as typeof this.save.room.look.light;
    else if (it.kind === 'furniture') {
      const prop = FURNITURE_ITEMS[id as keyof typeof FURNITURE_ITEMS];
      if (prop) {
        if(!owned) this.dio.room.setPiecePosition(prop,{...this.dio.room.layoutOf(prop),placed:false});
        this.save.room.furniture[prop] = true;
        this.save.room.layout=this.dio.room.getLayout();
      }
    } else if (it.kind === 'bowl') {
      this.save.shop.bowl = id;
      this.bowl.setColour(id);
    }
    this.dio.room.setLook(this.save.room.look);
    this.dio.room.setFurniture(this.save.room.furniture);
    this.persist(true);
    this.ev.emit('changed', undefined);
    return true;
  }

  private settleIn = 0;
  /** Standing with its nose in the furniture is not comfortable: turn the least it takes to fit, or step out to open floor. */
  private makeRoom(): void {
    const { position: p, rotation } = this.pet.root, room = this.dio.room;
    if (this.mode !== 'home' || this.save.napping || p.y > 0.01 || this.crossing || this.roomLife.stepping || outdoors(room.plan, p) || bodyFits(room, p.x, p.z, rotation.y)) return;
    if (room.blockerAt(p.x, p.z, 0.05) === null) for (let k = 1; k <= 12; k++) for (const side of [1, -1]) {
      const yaw = rotation.y + side * k * 0.26;
      if (bodyFits(room, p.x, p.z, yaw)) { this.yawGoal = yaw; return; }
    }
    let best: Vector3 | null = null;
    for (let r = 0.2; r < 1.5 && !best; r += 0.15) for (let a = 0; a < 6.28; a += 0.4) {
      const x = p.x + Math.sin(a) * r, z = p.z + Math.cos(a) * r;
      if (roomy(room, x, z)) { best = new Vector3(x, 0, z); break; }
    }
    if (best) this.moveTo(best, 0.45);
  }

  private updateMove(dt: number): void {
    if (this.moveDest || this.pet.busyOnce) this.settleIn = 0.4;
    else if ((this.settleIn -= dt) <= 0) { this.settleIn = 1; this.makeRoom(); }
    const r = this.pet.root;
    let speed = 0;
    if (this.moveDest && !this.save.napping && !this.pet.readyToWalk()) { this.pet.setLocomotion(0); return; }
    if (this.moveDest) {
      while (this.waypoints.length && Math.hypot(this.moveDest.x - r.position.x, this.moveDest.z - r.position.z) < (this.crossing ? 0.04 : 0.12)) this.moveDest = this.waypoints.shift()!; // round the corner without a pause
      const dx = this.moveDest.x - r.position.x;
      const dz = this.moveDest.z - r.position.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.04) {
        this.moveDest = null;
        const cb = this.moveDone;
        this.moveDone = null;
        cb?.();
      } else {
        const want = Math.atan2(dx, dz), head = steer(r.rotation.y, want, Math.min(this.moveSpeed, 0.25 + d * 2.2), dt, d);
        speed = head.speed; r.rotation.y = head.yaw;
        // Every step is checked against the walls: the cat slides along them and can only pass through doors.
        const go = Math.min(1, 1.5 * Math.abs(turnTo(r.rotation.y, want))), fx = MathUtils.lerp(dx / d, Math.sin(r.rotation.y), go), fz = MathUtils.lerp(dz / d, Math.cos(r.rotation.y), go); // along its nose, so the curve is walked and not slid
        const step = slide(this.crossing?.plan ?? this.dio.room.plan, r.position, { x: r.position.x + fx * speed * dt, z: r.position.z + fz * speed * dt }, CAT_RADIUS);
        if (!this.crossing && this.dio.room.blockerAt(step.x, step.z, 0.06) && !this.dio.room.blockerAt(r.position.x, r.position.z, 0.06)) { // the curve would brush the furniture: keep to the path
          step.x = r.position.x + (dx / d) * speed * dt; step.z = r.position.z + (dz / d) * speed * dt;
        }
        if (this.inTheWay?.(r.position, step)) { step.x = r.position.x; step.z = r.position.z; speed = 0; }
        const gained = d - Math.hypot(this.moveDest.x - step.x, this.moveDest.z - step.z);
        r.position.x = step.x; r.position.z = step.z;
        this.stall = speed > 0 && gained < speed * dt * .2 ? this.stall + dt : 0;
        if (this.stall > 1.2) { // blocked (furniture moved, a wall in the way): skip this leg rather than walk on the spot forever
          this.stall = 0;
          if (this.waypoints.length) this.moveDest = this.waypoints.shift()!;
          else { this.moveDest = null; const cb = this.moveDone; this.moveDone = null; cb?.(); }
        }
      }
    } else if (this.yawGoal !== null) {
      this.turn(this.yawGoal, dt, 2.3);
    }
    if (this.crossing || this.duck>0) {
      const flap=this.crossing?.flap, dz=flap ? r.position.z-flap.z : 2;
      const near=flap && Math.abs(r.position.x-flap.x)<.18 ? 1-MathUtils.smoothstep(Math.abs(dz),.38,.66) : 0;
      if(near && this.moveDest) this.dio.room.house.pushFlap(Math.sign(this.moveDest.z-r.position.z), near);
      this.duck=MathUtils.lerp(this.duck,near,1-Math.exp(-16*dt));
      if(this.duck<.001) this.duck=0;
      r.scale.y=1-.19*this.duck;
      if(!this.moveDest) this.crossing=null;
    }
    if (this.externalMotion) return;
    if (!this.save.napping) this.pet.setLocomotion(speed);
    else this.pet.speed = 0;
  }

  turn(goal: number, dt: number, rate: number): void {
    const r = this.pet.root;
    const diff = MathUtils.euclideanModulo(goal - r.rotation.y + Math.PI, Math.PI * 2) - Math.PI;
    const step = Math.min(Math.abs(diff), rate * dt);
    r.rotation.y += Math.sign(diff) * step;
  }

  // ------------------------------------------------------------------ frame
  private syncPetFeel(): void {
    const rig = this.pet.rig;
    rig.happy = happiness(this.save.needs);
    rig.energy = this.data.traits.energy / 100 * 0.7 + (this.save.needs.energy / 100) * 0.3;
  }

  update(dt: number, t: number): void {
    this.nowSec = t;
    this.roomLife.update(dt);
    this.syncFoodBowl();
    if (this.feeding && !this.dio.room.isTargetCurrent(this.feeding.target)) this.setMode('home');
    const s = this.save;
    const rig = this.pet.rig;

    // ---- needs by timestamp (once a second)
    this.tickAcc += dt;
    if (this.tickAcc >= 1) {
      const sec = this.tickAcc;
      this.tickAcc = 0;
      const now = clock.now();
      const hrs = Math.max(0, (now - s.lastTick) / 3.6e6);
      s.lastTick = now;
      if (!this.data.memorial) {
        advanceNeeds(s.needs, this.data.traits, hrs, { napping: s.napping, playing: false });
        if (s.napping) {
          s.needs.energy = clamp(s.needs.energy + (this.dio.room.isPresent('fountain') ? .4 : .32) * sec);
          if (s.needs.energy >= 100) {
            this.ev.emit('toast', `${this.data.name} woke up all by herself.`.replace('herself', this.data.pronoun === 'he' ? 'himself' : this.data.pronoun === 'they' ? 'themself' : 'herself'));
            this.wake();
          }
        }
      }
      this.refreshDaily();
      this.syncPetFeel();
      this.persist();
      this.ev.emit('changed', undefined);
    }

    // ---- nap dimming + zzz
    const dimGoal = s.napping ? 1 : 0;
    this.dio.dim += (dimGoal - this.dio.dim) * (1 - Math.exp(-2.6 * dt));
    if (s.napping) {
      this.zzzIn -= dt;
      if (this.zzzIn <= 0) {
        this.zzzIn = 1.7;
        this.dio.effects.zzz(this.pet.headWorld(_v).add(_w.set(0.12, 0.12, 0.1)));
      }
    }

    // ---- fallback eat (no clip)
    if (this.eating > 0) {
      rig.eat = Math.min(1, rig.eat + dt * 3);
      this.eating -= dt;
      if (this.eating <= 0 && this.fallbackDone) {
        const d = this.fallbackDone;
        this.fallbackDone = null;
        d();
      }
    }

    // ---- stroking → affection
    this.strokeIdle += dt;
    this.strokeHeartIn -= dt;
    this.strokeHapticIn -= dt;
    this.strokeCuteCd -= dt;
    const stroking = this.stroking;
    if (stroking) {
      this.strokeTime += dt;
      const aff = this.data.traits.affection / 100;
      s.needs.affection = clamp(s.needs.affection + (2.2 + aff * 1.6) * dt);
      s.stats.cuddleSec += dt;
      if (this.strokeHapticIn <= 0) {
        this.strokeHapticIn = 0.45;
        haptics.soft();
      }
      // capped daily XP for cuddles so it never becomes a chore
      const day = clock.dayKey();
      if (s.cuddleCreditDay !== day) {
        s.cuddleCreditDay = day;
        s.cuddleCreditSec = 0;
      }
      if (s.cuddleCreditSec < 90) {
        s.cuddleCreditSec += dt;
        this.cuddleXpAcc += dt * 0.9;
        if (this.cuddleXpAcc >= 1) {
          const whole = Math.floor(this.cuddleXpAcc);
          this.cuddleXpAcc -= whole;
          this.addXp(whole, true);
        }
      }
      this.cuddleRitAcc += dt;
      if (this.cuddleRitAcc >= 1) {
        const w = Math.floor(this.cuddleRitAcc);
        this.cuddleRitAcc -= w;
        this.ritual('cuddle', w);
      }
      if (this.strokeTime > 3 && this.strokeCuteCd <= 0 && !this.pet.busyOnce) {
        this.strokeCuteCd = 14;
        this.pet.playOnce('cute', { maxSeconds: 3.5 });
      }
      // aloof cats sometimes wander off mid-cuddle
      if (this.strokeTime > 7 && this.data.traits.affection < 50 && Math.random() < dt * 0.1) {
        this.strokeActive = false;
        this.awayUntil = t + 4;
        const pr = this.pet.root.position, back = pr.clone();
        this.moveTo(new Vector3(pr.x + (Math.random() - 0.5) * 1.4, 0, pr.z + (Math.random() - 0.3) * 1.2), 0.7, () => this.moveTo(back, 0.6));
      }
    }
    const purrGoal = stroking ? 1 : s.napping ? 0.35 : 0;
    this.purr += (purrGoal - this.purr) * (1 - Math.exp(-3 * dt));
    if (this.purr > 0.02) { audio.purr(this.purr); this.purrOn = true; } else if (this.purrOn) { audio.purr(0); this.purrOn = false; }
    rig.stroke += ((stroking ? 1 : 0) - rig.stroke) * (1 - Math.exp(-5 * dt));

    if (this.mode === 'home') {
      // look toward the pointer a little, otherwise ahead
      this.lookTimer -= dt;
      rig.lookTarget = this.lookTimer > 0 ? this.lookPoint : null;
    } else if (this.mode === 'feeding') {
      rig.lookTarget = null;
    }

    // ---- excite envelope for wiggle
    this.excite = Math.max(0, this.excite - dt * 0.5);
    this.pet.light = (1 - this.dio.night) * (1 - this.dio.dim * 0.7);
    // pupils open for whatever matters to a cat: a toy most of all, then dinner, then somebody's attention
    this.pet.interest = this.mode === 'feeding' ? 0.8 : stroking ? 0.5 : rig.lookTarget ? 0.3 : 0;
    rig.excite = Math.max(this.excite, rig.excite * 0.0, stroking ? 0.35 : 0);
    rig.tailBoost = this.excite * 0.5;

    this.updateMove(dt);
    for (const f of this.tickers) f(dt, t);
    for (const k of NEED_KEYS) void k;
  }
  private cuddleXpAcc = 0;
  private cuddleRitAcc = 0;

  /** store one finished Moment */
  recordSnap(): void {
    this.save.stats.snaps++;
    this.ritual('snap');
    this.gain(2, 15);
    this.persist(true);
  }

  dispose(): void {
    this.persist(true);
    audio.purr(0);
    this.dio.dim = 0;
    for (const o of [this.bowl.group, this.crate.group]) o.parent?.remove(o);
    this.dio.setPet(null);
  }

  bowlColours(): string[] {
    return Object.keys(BOWL_COLOURS);
  }
}

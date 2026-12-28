import {
  ACESFilmicToneMapping,
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  LatheGeometry,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Plane,
  Points,
  PointsMaterial,
  Raycaster,
  Scene,
  SRGBColorSpace,
  Sprite,
  SpriteMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
  AdditiveBlending,
} from 'three';
import type { Pet } from '../pet/pet';
import { ChristmasDecor, buildCushion, buildPlant } from './props';
import { Effects, textures } from './effects';
import { FLOOR_Y, Room } from './room';
import { FallingLeaves, WindowLight, patchScenerySway, swayUniforms } from './ambience';
import { InteriorDaylight } from './curtains';
import { GroundMist, mistDensity } from './mist';
import { Wildlife } from './wildlife';
import { BACK, DX, DZ, tileKey } from '../game/house';
import { GROUND, TRAILHEAD, trail, trailDistance } from './ground';

interface SkyKey {
  h: number;
  top: string;
  mid: string;
  bot: string;
  key: string;
  keyI: number;
  hemiS: string;
  hemiG: string;
  hemiI: number;
  rim: string;
  night: number;
}

const KEYS: SkyKey[] = [
  { h: 0, top: '#0c1130', mid: '#1f2556', bot: '#3a3470', key: '#8fa4ff', keyI: 0.9, hemiS: '#5b6bb0', hemiG: '#2a2540', hemiI: 0.75, rim: '#7d8cff', night: 1 },
  { h: 5, top: '#101638', mid: '#2a2d62', bot: '#46407a', key: '#9fb0ff', keyI: 1.0, hemiS: '#6070b4', hemiG: '#2c2742', hemiI: 0.75, rim: '#8190ff', night: 1 },
  { h: 6.3, top: '#5560a0', mid: '#c18fb0', bot: '#f8b9a4', key: '#ffc4a0', keyI: 1.9, hemiS: '#a8a4d8', hemiG: '#e0a8a0', hemiI: 0.8, rim: '#ffb8c8', night: 0.35 },
  { h: 8.5, top: '#7fb8ec', mid: '#c0dcf4', bot: '#fde8d4', key: '#fff0da', keyI: 2.5, hemiS: '#cfe6ff', hemiG: '#f3d9bd', hemiI: 0.95, rim: '#fff0e6', night: 0 },
  { h: 13, top: '#68b2ea', mid: '#b3d8f2', bot: '#f8f0e0', key: '#fff4e4', keyI: 2.7, hemiS: '#d6ecff', hemiG: '#f0dcc0', hemiI: 1.0, rim: '#ffffff', night: 0 },
  { h: 16.2, top: '#7ab0e4', mid: '#e0cfc8', bot: '#fbe0b8', key: '#ffe0b0', keyI: 2.6, hemiS: '#e0e6f6', hemiG: '#e6c498', hemiI: 0.95, rim: '#ffe6c8', night: 0 },
  { h: 17.8, top: '#e79a74', mid: '#f4b58a', bot: '#ffdca8', key: '#ffc888', keyI: 2.5, hemiS: '#ffd9b0', hemiG: '#d49868', hemiI: 0.9, rim: '#ffb59a', night: 0.05 },
  { h: 19.3, top: '#454588', mid: '#a0668e', bot: '#ee8f9c', key: '#ffa890', keyI: 1.5, hemiS: '#9a8cc8', hemiG: '#b0707e', hemiI: 0.8, rim: '#ff9ab0', night: 0.55 },
  { h: 21, top: '#12183c', mid: '#262b5e', bot: '#443d78', key: '#98a8ff', keyI: 1.0, hemiS: '#5f6fb4', hemiG: '#2c2742', hemiI: 0.75, rim: '#8190ff', night: 1 },
  { h: 24, top: '#0c1130', mid: '#1f2556', bot: '#3a3470', key: '#8fa4ff', keyI: 0.9, hemiS: '#5b6bb0', hemiG: '#2a2540', hemiI: 0.75, rim: '#7d8cff', night: 1 },
];

interface SkyState {
  top: Color; mid: Color; bot: Color; key: Color; keyI: number; hemiS: Color; hemiG: Color; hemiI: number; rim: Color; night: number;
}

const tmpA = new Color();
function sampleSky(hour: number): SkyState {
  let i = 0;
  while (i < KEYS.length - 2 && hour >= KEYS[i + 1]!.h) i++;
  const a = KEYS[i]!;
  const b = KEYS[i + 1]!;
  const t = MathUtils.clamp((hour - a.h) / (b.h - a.h), 0, 1);
  const s = t * t * (3 - 2 * t);
  const c = (x: string, y: string): Color => new Color(x).lerp(tmpA.set(y), s);
  return {
    top: c(a.top, b.top), mid: c(a.mid, b.mid), bot: c(a.bot, b.bot), key: c(a.key, b.key),
    keyI: MathUtils.lerp(a.keyI, b.keyI, s), hemiS: c(a.hemiS, b.hemiS), hemiG: c(a.hemiG, b.hemiG),
    hemiI: MathUtils.lerp(a.hemiI, b.hemiI, s), rim: c(a.rim, b.rim), night: MathUtils.lerp(a.night, b.night, s),
  };
}

export type ViewMode = 'home' | 'photo' | 'laser' | 'sleep' | 'edit' | 'manual';

export interface RoomTheme {
  platTop: string; platSide: string; platBottom: string; rugA: string; rugB: string; rugC: string;
}
export const ROOMS: Record<string, RoomTheme> = {
  'room-sunroom': { platTop: '#fff3e2', platSide: '#f6dcc6', platBottom: '#e3b9ae', rugA: '#f4a7b9', rugB: '#fff6ec', rugC: '#e8b65a' },
  'room-cabin': { platTop: '#e6c9a2', platSide: '#c99a6c', platBottom: '#9a6a46', rugA: '#b94a4a', rugB: '#f1e2c8', rugC: '#2f6f55' },
  'room-garden': { platTop: '#e4efc9', platSide: '#bcd89c', platBottom: '#86b070', rugA: '#9fcf8d', rugB: '#fff6ec', rugC: '#f4a7b9' },
};

export const PLATFORM_R = 1.55;

export class Diorama {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(42, 1, 0.1, 80);
  readonly effects = new Effects();
  readonly world = new Group(); // platform + props + pet (floats gently)
  readonly room = new Room();
  readonly xmas = new ChristmasDecor();
  readonly raycaster = new Raycaster();
  readonly canvas: HTMLCanvasElement;

  private hemi = new HemisphereLight('#ffffff', '#ffffff', 1);
  private key = new DirectionalLight('#ffffff', 2.4);
  private rim = new DirectionalLight('#ffffff', 1.2);
  private fill = new DirectionalLight('#ffe6d0', 0.35);
  private amb = new AmbientLight('#ffffff', 0.12);
  private platformMat: MeshStandardMaterial;
  private platform!: Mesh;
  private rug: Mesh;
  private rugMat: MeshBasicMaterial | MeshStandardMaterial;
  private shadow: Mesh;
  private cushion: Group;
  private plant: Group;
  private skyTex: CanvasTexture;
  private skyCtx: CanvasRenderingContext2D;
  private stars: Points;
  private moon: Sprite;
  private lastSkyKey = '';
  private pet: Pet | null = null;
  private guests: { pet: Pet; shadow: Mesh }[] = [];
  private legacyRoom = 'room-sunroom';
  private rugTex: CanvasTexture | null = null;
  private windowLight = new WindowLight();
  private interiorDaylight = new InteriorDaylight();
  private petDaylight = new InteriorDaylight();
  private curtainClosure = (edge:string)=>this.room.house.curtainPanels(edge);
  private leaves = new FallingLeaves();
  private fogCol = new Color();
  private swayScan = 0;
  readonly mist = new GroundMist();
  /** Rare forest visitors. Hook `dio.wildlife.onWildlife = e => ...` for cat reactions (see wildlife.ts). */
  readonly wildlife = new Wildlife();
  private wildLevel = -1;
  private wildPoint = new Vector3();
  private mistCol = new Color();
  private white = new Color('#ffffff');

  // ---- camera rig ----
  mode: ViewMode = 'home';
  az = 0;
  azVel = 0;
  pol = 1.3;
  dist = 6;
  target = new Vector3(0, 0.5, 0);
  private tPol = 1.3;
  private tDist = 6;
  private tTarget = new Vector3(0, 0.5, 0);
  private forestAt: number | null = null;
  private forestArrival: (()=>void) | null = null;
  private readonly reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private trailPick = new Vector3();
  private idleFor = 0;
  driftEnabled = true;
  /** when true, caller sets az/pol/dist/target directly */
  manual = false;
  private width = 1;
  private height = 1;
  private floatT = 0;
  dim = 0; // 0..1 nap dimming
  /** 0..1 how close the home view comes to the cat (the crate scene) */
  closeUp = 0;
  lockHour: number | null = null;
  portrait = false;
  night = 0;
  readonly skyColours = { top: new Color(), bot: new Color() };

  constructor(stage: HTMLElement) {
    const renderer = new WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    this.renderer = renderer;
    this.canvas = renderer.domElement;
    this.canvas.style.touchAction = 'none';
    stage.appendChild(this.canvas);

    // sky
    const cv = document.createElement('canvas');
    cv.width = 4;
    cv.height = 256;
    this.skyCtx = cv.getContext('2d')!;
    this.skyTex = new CanvasTexture(cv);
    this.skyTex.colorSpace = SRGBColorSpace;
    this.scene.background = this.skyTex;

    // stars + moon
    const sp = new Float32Array(220 * 3);
    for (let i = 0; i < 220; i++) {
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(0.15 + Math.random() * 0.85);
      sp[i * 3] = Math.sin(ph) * Math.cos(th) * 40;
      sp[i * 3 + 1] = Math.cos(ph) * 40;
      sp[i * 3 + 2] = -Math.abs(Math.sin(ph) * Math.sin(th)) * 40 - 4;
    }
    const sg = new BufferGeometry();
    sg.setAttribute('position', new BufferAttribute(sp, 3));
    this.stars = new Points(sg, new PointsMaterial({ color: '#fff7e0', size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, map: textures.soft(), fog: false }));
    this.stars.frustumCulled = false;
    this.scene.add(this.stars);
    this.moon = new Sprite(new SpriteMaterial({ map: textures.soft(), color: '#fff2c8', transparent: true, depthWrite: false, blending: AdditiveBlending, opacity: 0.8, fog: false }));
    this.moon.scale.setScalar(5);
    this.moon.position.set(-8, 14, -26);
    this.scene.add(this.moon);

    // lights
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(1024, 1024);
    this.key.shadow.camera.left = -4.7;
    this.key.shadow.camera.right = 4.7;
    this.key.shadow.camera.top = 4.7;
    this.key.shadow.camera.bottom = -4.7;
    this.key.shadow.camera.near = 1;
    this.key.shadow.camera.far = 10;
    this.key.shadow.bias = -0.0006;
    this.key.shadow.normalBias = 0.02;
    this.key.shadow.radius = 4;
    this.key.position.set(2.4, 4.2, 3.0);
    this.rim.position.set(-2.6, 2.2, -3.2);
    this.fill.position.set(-2.2, 1.4, 3.6);
    this.scene.add(this.hemi, this.key, this.key.target, this.rim, this.fill, this.amb);

    this.scene.add(this.world);
    this.world.add(this.room.group);
    this.room.group.add(this.windowLight.group);
    this.scene.add(this.leaves.points);
    this.scene.add(this.mist.mesh);
    this.scene.add(this.wildlife.group);
    void this.wildlife.load(import.meta.env.BASE_URL);
    this.scene.fog = new Fog('#ffffff', 7, 42);
    this.world.add(this.effects.group);
    this.room.group.visible = true;

    // platform (lathe: soft rounded dish)
    const R = PLATFORM_R;
    const prof: Vector2[] = [new Vector2(0.001, 0)];
    prof.push(new Vector2(R - 0.2, 0));
    for (let i = 1; i <= 8; i++) {
      const a = (i / 8) * (Math.PI / 2);
      prof.push(new Vector2(R - 0.2 + Math.sin(a) * 0.2, -0.2 + Math.cos(a) * 0.2));
    }
    prof.push(new Vector2(R, -0.28));
    for (let i = 1; i <= 10; i++) {
      const a = (i / 10) * (Math.PI / 2);
      prof.push(new Vector2(R * (0.5 + 0.5 * Math.cos(a)), -0.28 - Math.sin(a) * 0.4));
    }
    prof.push(new Vector2(0.001, -0.68));
    const geo = new LatheGeometry(prof.reverse(), 72); // bottom -> top so normals face outward
    const pos = geo.attributes.position as BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    geo.setAttribute('color', new BufferAttribute(colors, 3));
    this.platformMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
    this.platform = new Mesh(geo, this.platformMat);
    this.platform.receiveShadow = true;
    this.platform.castShadow = false;
    this.world.add(this.platform);

    // rug
    this.rugMat = new MeshStandardMaterial({ roughness: 1, metalness: 0 });
    this.rug = new Mesh(new CircleGeometry(1.0, 56), this.rugMat);
    this.rug.rotation.x = -Math.PI / 2;
    this.rug.position.y = 0.004;
    this.rug.receiveShadow = true;
    this.world.add(this.rug);

    // contact shadow blob
    this.shadow = new Mesh(
      new PlaneGeometry(1.5, 1.5),
      new MeshBasicMaterial({ map: textures.shadow(), transparent: true, depthWrite: false, opacity: 0.8 }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.008;
    this.shadow.renderOrder = 1;
    this.world.add(this.shadow);

    // decor
    this.cushion = buildCushion();
    this.cushion.position.set(-0.98, 0, 0.55);
    this.cushion.rotation.y = 0.5;
    this.plant = buildPlant();
    this.plant.position.set(-1.0, 0, -0.78);
    this.plant.scale.setScalar(1.2);
    this.world.add(this.cushion, this.plant);

    this.xmas.group.visible = false;
    // Reuse just the tree and gifts. The old arch belonged to the platform.
    for (const child of this.xmas.group.children) if (!(child instanceof Group)) child.visible = false;
    this.xmas.group.position.set(-.98, 0, .78);
    this.room.group.getObjectByName('christmas')!.add(this.xmas.group);

    this.setRoom('room-sunroom');
    // The generated room is the home scene; retain old objects only as hidden legacy assets.
    for (const o of [this.platform, this.rug, this.shadow, this.cushion, this.plant]) o.visible = false;
    this.resize();
  }

  // ---------------------------------------------------------------- setup
  setPet(pet: Pet | null): void {
    if (this.pet) this.world.remove(this.pet.root);
    this.pet = pet;
    if (pet) this.world.add(pet.root);
  }

  /** Cats in the room besides the one being looked after (the preview home). An empty list takes them out again. */
  setGuests(pets: Pet[]): void {
    for (const g of this.guests) { this.world.remove(g.pet.root, g.shadow); (g.shadow.material as MeshBasicMaterial).dispose(); }
    this.guests = pets.map((pet) => {
      const shadow = this.shadow.clone(); shadow.material = (this.shadow.material as MeshBasicMaterial).clone();
      this.world.add(pet.root, shadow);
      return { pet, shadow };
    });
  }

  /** The cat has been taken out to the play mat: indoor shade no longer falls on it. */
  petInOpen(): void { this.petDaylight.factor.value = 1; }

  setRoom(id: string): void {
    if (this.room?.group) {
      // Compatibility with legacy theme ids; room styling is owned by Room.setLook.
      this.room.group.userData.themeId = id;
      return;
    }
    const r = ROOMS[id] ?? ROOMS['room-sunroom']!;
    this.legacyRoom = ROOMS[id] ? id : 'room-sunroom';
    const geo = this.platform.geometry as BufferGeometry;
    const pos = geo.attributes.position as BufferAttribute;
    const col = geo.attributes.color as BufferAttribute;
    const top = new Color(r.platTop);
    const side = new Color(r.platSide);
    const bot = new Color(r.platBottom);
    const c = new Color();
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y > -0.01) c.copy(top);
      else if (y > -0.28) c.copy(top).lerp(side, MathUtils.smoothstep(-y, 0.02, 0.22));
      else c.copy(side).lerp(bot, MathUtils.smoothstep(-y, 0.28, 0.68));
      col.setXYZ(i, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
    this.rugTex?.dispose();
    this.rugTex = this.makeRug(r);
    (this.rugMat as MeshStandardMaterial).map = this.rugTex;
    this.rugMat.needsUpdate = true;
    this.plant.visible = id !== 'room-cabin';
  }

  private makeRug(r: RoomTheme): CanvasTexture {
    const s = 512;
    const cv = document.createElement('canvas');
    cv.width = cv.height = s;
    const c = cv.getContext('2d')!;
    const mid = s / 2;
    c.fillStyle = r.rugA;
    c.beginPath(); c.arc(mid, mid, mid, 0, Math.PI * 2); c.fill();
    c.strokeStyle = r.rugB; c.lineWidth = 14;
    c.beginPath(); c.arc(mid, mid, mid * 0.86, 0, Math.PI * 2); c.stroke();
    c.strokeStyle = r.rugC; c.lineWidth = 6; c.setLineDash([10, 14]);
    c.beginPath(); c.arc(mid, mid, mid * 0.72, 0, Math.PI * 2); c.stroke();
    c.setLineDash([]);
    c.fillStyle = 'rgba(255,255,255,.14)';
    c.beginPath(); c.arc(mid, mid, mid * 0.55, 0, Math.PI * 2); c.fill();
    c.strokeStyle = r.rugB; c.lineWidth = 3;
    c.beginPath(); c.arc(mid, mid, mid * 0.55, 0, Math.PI * 2); c.stroke();
    const t = new CanvasTexture(cv);
    t.colorSpace = SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }

  /** Launcher-icon capture: no platform/props/sky, cream→blush radial backdrop. */
  setPortrait(cream: string, blush: string): void {
    this.portrait = true;
    this.room.group.visible = false;
    for (const o of [this.platform, this.rug, this.shadow, this.cushion, this.plant, this.xmas.group, this.stars, this.moon]) o.visible = false;
    this.effects.setSnow(false);
    const s = 512;
    const cv = document.createElement('canvas');
    cv.width = cv.height = s;
    const c = cv.getContext('2d')!;
    const g = c.createRadialGradient(s / 2, s * 0.42, s * 0.05, s / 2, s / 2, s * 0.75);
    g.addColorStop(0, cream);
    g.addColorStop(0.55, '#fbd9d6');
    g.addColorStop(1, blush);
    c.fillStyle = g;
    c.fillRect(0, 0, s, s);
    const t = new CanvasTexture(cv);
    t.colorSpace = SRGBColorSpace;
    this.scene.background = t;
    this.lockHour = 13;
    this.scene.fog = null;
    this.leaves.setVisible(false);
    this.mist.mesh.visible = false;
    this.wildlife.enabled = false; this.wildlife.group.visible = false;
  }

  setChristmas(on: boolean): void {
    this.xmas.group.visible = on;
    this.room.setChristmas(on);
    this.effects.setSnow(on);
  }

  // ---------------------------------------------------------------- camera
  resize(): void {
    const el = this.canvas.parentElement!;
    const w = Math.max(1, el.clientWidth);
    const h = Math.max(1, el.clientHeight);
    this.width = w;
    this.height = h;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.camera.aspect = w / h;
    this.camera.fov = w / h < 0.75 ? 50 : 34;
    this.camera.updateProjectionMatrix();
    this.applyPreset();
  }

  /** distance so that a given world width fits the screen (and a min height) */
  private fit(visW: number, minH: number): number {
    const tv = Math.tan(MathUtils.degToRad(this.camera.fov) / 2);
    const dW = visW / (2 * tv * this.camera.aspect);
    const dH = minH / (2 * tv);
    return Math.max(dW, dH);
  }

  setMode(m: ViewMode): void {
    this.forestAt = null;
    this.forestArrival = null;
    this.mode = m;
    this.applyPreset();
  }

  private applyPreset(): void {
    switch (this.mode) {
      case 'home':
    this.tPol = 1.05;
        this.tDist = this.fit(2.8, 1.65);
        this.tTarget.set(0, 0.8, -0.72);
        break;
      case 'sleep':
        this.tPol = 1.22;
        this.tDist = this.fit(5.0, 3.5);
        this.tTarget.set(-0.45, 1.15, -0.25);
        break;
      case 'photo':
        this.tPol = 1.36;
        this.tDist = this.fit(1.35, 2.2);
        this.tTarget.set(0, 0.48, 0.2);
        break;
      case 'edit':
        // Whole room, slightly more top-down than home so the floor (where pieces are dragged) gets bigger.
        this.tPol = .9;
        this.tDist = this.fit(6.75, 5.6);
        this.tTarget.set(0, .55, .45);
        break;
      case 'laser':
        this.tPol = 0.78;
        this.tDist = this.fit(5.0, 3.5);
        this.tTarget.set(0, 0, 0.25);
        break;
      case 'manual':
        break;
    }
  }

  private holding=false;
  private homeTilt=1.08;
  autoOrbitAllowed=true;
  touchOrbit(held:boolean){
    this.holding=held; this.idleFor=0;
    if(held) this.azVel=0;
  }
  orbitBy(dxPx: number, dyPx=0): void {
    if (this.mode === 'edit') return; // the edit view is a fixed, level view of the whole room
    if(this.mode==='home' && this.forestAt===null) {
      this.az-=dxPx*.009;
      this.homeTilt=MathUtils.clamp(this.homeTilt-dyPx*.003,.79,1.31);
      this.azVel=this.reduceMotion.matches?0:MathUtils.clamp(-dxPx*.27,-2.6,2.6);
    } else {
      const limit=this.forestAt===null ? .5 : .72;
      this.az = MathUtils.clamp(this.az - dxPx * 0.0065, -limit, limit);
    }
    this.idleFor = 0;
  }

  /** The open woodland is scenery, not extra buildable land. Tap the trailhead to wander the view, tap again to come home. */
  tapTrail(x:number,y:number,onArrival?:()=>void): 'enter'|'return'|null {
    if(this.mode!=='home' || this.manual) return null;
    if(this.forestAt!==null){ this.forestAt=null; this.forestArrival=null; this.applyPreset(); return 'return'; }
    const p=this.floorPoint(x,y,GROUND), ray=this.raycaster.ray;
    const [tx,tz]=TRAILHEAD, lamp=this.trailPick.set(tx-.5,1.34,tz-.36);
    const lampHit=ray.distanceSqToPoint(lamp)<.25*.25;
    if(!lampHit && (!p || p.z>BACK || p.z<-6.2 || trailDistance(p.x,p.z)>.49)) return null;
    // A tap on a wall in front of the path should not accidentally launch a trip.
    const distance=ray.origin.distanceTo(lampHit ? lamp : p!);
    const walls=this.room.house.group.children.filter(o=>o.type==='Group' && /^-?\d+,\d+,[01]$/.test(o.name));
    if(this.raycaster.intersectObjects(walls,true).some(hit=>hit.distance<distance)) return null;
    this.forestAt=this.reduceMotion.matches ? trail.length-1 : 0;
    this.forestArrival=onArrival??null; return 'enter';
  }

  private updateCamera(dt: number): void {
    if (!this.manual) {
      this.idleFor += dt;
      const portrait = this.width / Math.max(1, this.height) < 0.75;
      if(this.forestAt!==null) {
        this.forestAt=Math.min(trail.length-1,this.forestAt+dt*14);
        const i=Math.floor(this.forestAt), u=this.forestAt-i, [x,z]=trail[i], [nx,nz]=trail[Math.min(i+1,trail.length-1)];
        const end=MathUtils.smoothstep(this.forestAt,trail.length-19,trail.length-1), k=this.reduceMotion.matches ? 1 : 1-Math.exp(-2.6*dt);
        this.target.lerp(this.tTarget.set(MathUtils.lerp(x,nx,u)-end*.12,.20+end*.45,MathUtils.lerp(z,nz,u)-end*.72),k);
        this.pol=MathUtils.lerp(this.pol,.35+end*.30,k);
        this.dist=MathUtils.lerp(this.dist,this.fit(4.55+end*.30,5.0),k);
        if(this.idleFor>2.15 && this.forestAt<trail.length-1) this.az*=Math.exp(-2.1*dt);
        if(this.forestAt===trail.length-1 && this.target.distanceToSquared(this.tTarget)<.08 && this.forestArrival){
          const arrive=this.forestArrival; this.forestArrival=null; arrive();
        }
      } else if (this.mode === 'home' || (portrait && this.mode === 'sleep')) {
        // Portrait phone: a warm room view that follows the pet — the back
        // wall/window sits high in frame and the floor fills the bottom.
        const p = this.pet?.root.position;
        const k = 1 - Math.exp(-4 * dt);
        const fx = p?.x??0, fz=p?.z??-.2;
        const near = this.closeUp, fy = MathUtils.lerp(p ? MathUtils.clamp(.8 + p.y * .52, .74, 1.82) : .8, -.05, near);
        this.target.lerp(this.tTarget.set(fx, fy, fz), k);
        this.pol += ((this.mode === 'sleep' ? 1.18 : this.homeTilt) - this.pol) * k;
        const tv = Math.tan(MathUtils.degToRad(this.camera.fov) / 2);
        const desired = portrait ? (this.mode === 'sleep' ? 2.5 : 2.7) / (2 * tv * this.camera.aspect) : this.fit(4.6,3.5);
        this.dist += (desired * (1 - .5 * near) - this.dist) * k;
        if(this.mode==='home'&&!this.holding&&!this.reduceMotion.matches) {
          this.az+=this.azVel*dt;
          if(this.driftEnabled && this.autoOrbitAllowed && this.idleFor>12) this.az+=dt*.051*Math.min(1,this.idleFor-12);
        }
        this.azVel*=Math.exp(-6*dt);
      } else {
      // inertia then slow drift home
      this.az = MathUtils.clamp(this.az + this.azVel * dt * 0.0, -0.5, 0.5);
      this.azVel *= Math.exp(-6 * dt);
      if (this.mode === 'edit') {
        const {building,preview}=this.room.house;
        const {minX,maxX,minZ,maxZ}=this.room.anchors.bounds;
        this.tPol=preview ? .86 : building ? .32 : .78;
        const depth=maxZ-minZ, margin=this.height<540 ? 2.5 : 1.9;
        // The front row is closer than the focus plane: include the projected half-depth, not just the plot's width.
        this.tDist=this.fit(maxX-minX+(building ? 1.65 : 1.25),depth*Math.cos(this.tPol)+margin)+depth*.5*Math.sin(this.tPol)+(preview ? 3 : 0);
        // Building: look a little south, so the front garden's near corners clear the bottom bar.
        this.tTarget.set((minX+maxX)*.5,building?.2:.55,(minZ+maxZ)*.5+(building && !preview ? .35 : 0));
        this.az *= Math.exp(-8 * dt); this.azVel = 0;
      }
      else if (this.driftEnabled && this.idleFor > 2.2) this.az *= Math.exp(-0.55 * dt);
      const k = 1 - Math.exp(-4 * dt);
      this.pol += (this.tPol - this.pol) * k;
      this.dist += (this.tDist - this.dist) * k;
      this.target.lerp(this.tTarget, k);
      }
    }
    const breath = Math.sin(this.floatT * 0.5) * 0.012;
    const sp = Math.sin(this.pol + breath);
    this.camera.position.set(
      this.target.x + this.dist * sp * Math.sin(this.az),
      this.target.y + this.dist * Math.cos(this.pol + breath),
      this.target.z + this.dist * sp * Math.cos(this.az),
    );
    this.camera.lookAt(this.target);
  }

  // ---------------------------------------------------------------- picking
  rayFromClient(clientX: number, clientY: number): Raycaster {
    const r = this.canvas.getBoundingClientRect();
    const x = ((clientX - r.left) / r.width) * 2 - 1;
    const y = -(((clientY - r.top) / r.height) * 2 - 1);
    this.raycaster.setFromCamera(new Vector2(x, y), this.camera);
    return this.raycaster;
  }

  private floorPlane = new Plane(new Vector3(0, 1, 0), 0);
  floorPoint(clientX: number, clientY: number, height = FLOOR_Y): Vector3 | null {
    const ray = this.rayFromClient(clientX, clientY);
    this.floorPlane.constant = -height;
    const out = new Vector3();
    return ray.ray.intersectPlane(this.floorPlane, out) ? out : null;
  }

  /** point on a camera-facing plane through `through` (for the dangling toy) */
  planePoint(clientX: number, clientY: number, through: Vector3): Vector3 | null {
    const ray = this.rayFromClient(clientX, clientY);
    const n = this.camera.getWorldDirection(new Vector3()).negate();
    const pl = new Plane().setFromNormalAndCoplanarPoint(n, through);
    const out = new Vector3();
    return ray.ray.intersectPlane(pl, out) ? out : null;
  }

  worldToScreen(p: Vector3): { x: number; y: number; visible: boolean } {
    const v = p.clone().project(this.camera);
    return { x: ((v.x + 1) / 2) * this.width, y: ((1 - v.y) / 2) * this.height, visible: v.z < 1 };
  }

  // ---------------------------------------------------------------- frame
  private paintSky(top: Color, mid: Color, bot: Color): void {
    const key = top.getHexString() + mid.getHexString() + bot.getHexString();
    if (key === this.lastSkyKey) return;
    this.lastSkyKey = key;
    const c = this.skyCtx;
    const g = c.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, '#' + top.getHexString());
    g.addColorStop(0.55, '#' + mid.getHexString());
    g.addColorStop(1, '#' + bot.getHexString());
    c.fillStyle = g;
    c.fillRect(0, 0, 4, 256);
    this.skyTex.needsUpdate = true;
  }

  update(dt: number, time: number, hour: number): void {
    this.floatT += dt;
    const s = sampleSky(this.lockHour ?? hour);
    this.night = s.night;
    const dim = this.dim;
    const dark = new Color('#0e1230');
    const top = s.top.clone().lerp(dark, dim * 0.75);
    const mid = s.mid.clone().lerp(dark, dim * 0.7);
    const bot = s.bot.clone().lerp(new Color('#262a58'), dim * 0.7);
    this.skyColours.top.copy(top);
    this.skyColours.bot.copy(bot);
    // quantise to avoid repainting every frame
    const q = (c: Color): Color => new Color().setRGB(Math.round(c.r * 64) / 64, Math.round(c.g * 64) / 64, Math.round(c.b * 64) / 64);
    if (!this.portrait) this.paintSky(q(top), q(mid), q(bot));

    const dimK = 1 - dim * 0.62;
    this.key.color.copy(s.key).lerp(new Color('#ffd7af'), s.night).lerp(new Color('#9aa8ff'), dim * 0.5);
    this.key.intensity = (s.keyI * .83 + .48 * s.night) * dimK;
    this.hemi.color.copy(s.hemiS);
    this.hemi.groundColor.copy(s.hemiG);
    this.hemi.intensity = s.hemiI * (1 - dim * 0.4) * 0.76;
    this.rim.color.copy(s.rim);
    this.rim.intensity = .85 * dimK;
    this.fill.intensity = .55 * dimK;
    this.amb.intensity = .24 * dimK;

    if (!this.portrait) (this.stars.material as PointsMaterial).opacity = Math.max(0, s.night - 0.2) * 1.1 + dim * 0.3;
    (this.moon.material as SpriteMaterial).opacity = 0.25 + s.night * 0.65;
    (this.moon.material as SpriteMaterial).color.set(s.night > 0.5 ? '#fff2c8' : '#ffd6a0');

    // The room is grounded, unlike the retired floating diorama platform.
    this.world.position.y = 0;

    // shadow blob under each cat
    for (const { pet, shadow } of this.pet ? [{ pet: this.pet, shadow: this.shadow }, ...this.guests] : this.guests) {
      const p = pet.root.position;
      shadow.visible = !this.manual && p.y < FLOOR_Y+.02;
      shadow.position.set(p.x, FLOOR_Y+.009, p.z);
      const h = pet.hopY;
      const sc = (1 - Math.min(0.5, h * 1.2)) * (1 + dim * 0.2);
      shadow.scale.set(1.05 * sc, 1.05 * sc, 1);
      shadow.rotation.z = pet.root.rotation.y;
      (shadow.material as MeshBasicMaterial).opacity = 0.85 * (1 - Math.min(0.6, h * 1.5));
    }

    this.updateAmbience(dt, time, this.lockHour ?? hour, s, mid, bot);
    this.xmas.update(time, Math.max(s.night, dim));
    this.room.update(dt, time, this.lockHour ?? hour, top, bot, s.night, dim);
    // Indoor room: keep outdoor weather and stars out of the living space.
    this.effects.setSnow(false);
    this.effects.update(dt, this.camera.position);
    this.updateCamera(dt);
    this.room.house.update(this.pet?.root.position ?? this.target, this.mode==='edit', dt, this.forestAt===null ? this.camera.position : undefined);
  }

  /**
   * Fog, canopy sway, window light and leaves. All of it is a handful of uniforms/uploads per frame: the sway lives in a vertex shader
   * (see ambience.ts), so the ~320 instanced trees cost no CPU here.
   */
  private updateAmbience(dt: number, time: number, hour: number, s: SkyState, mid: Color, bot: Color): void {
    if (this.portrait) return;
    // Distance fog tinted to the live sky: horizon colour mostly, a little of the mid sky, darkened after dusk so far trees do not glow.
    const fogColor = this.fogCol.copy(bot).lerp(mid, .45).multiplyScalar(1 - .32 * s.night);
    const fog = this.scene.fog as Fog | null;
    // Morning/evening density curve (mist.ts): thicker distance haze and ground mist at dawn and dusk, thin at midday.
    const md = mistDensity(hour);
    if (fog) {
      fog.color.copy(fogColor).lerp(this.white, .14 * md * (1 - s.night));
      // Relative to the camera's orbit distance, so the near garden stays crisp and the build view (far camera) is not hazed.
      fog.near = this.dist + 2.5 - md * .8;
      fog.far = this.dist + 31 - md * 11;
    }
    this.mistCol.copy(fogColor).lerp(this.white, .42 * (1 - s.night)).lerp(s.key, .12);
    this.mist.setLevel(this.room.plan.level);
    this.mist.update(time, md * (1 - this.dim * .5), this.mistCol, this.camera.position, this.reduceMotion.matches);
    swayUniforms.uTime.value = time;
    // Slow gust envelope: calm spells and breezier spells, never still.
    swayUniforms.uGust.value = this.reduceMotion.matches ? .2 : .5 + .3 * Math.sin(time * .13) * Math.sin(time * .051 + 1.3) + .2 * Math.max(0, Math.sin(time * .29 + 2));
    swayUniforms.uWind.value = this.reduceMotion.matches ? .35 : 1;
    this.room.house.pond.update(time,s.night,mid,this.reduceMotion.matches);
    this.room.house.hollow.update(time,s.night,this.reduceMotion.matches);
    // Materials of rebuilt/late-loaded instanced scenery need the sway patch; walk the scene graph twice a second, not the instances.
    this.swayScan -= dt;
    if (this.swayScan <= 0) {
      this.swayScan = .5;
      patchScenerySway(this.room.house.group);
      this.interiorDaylight.scan(this.room.group);
      if(this.pet) this.petDaylight.scan(this.pet.root);
      for(const g of this.guests) this.petDaylight.scan(g.pet.root);
    }
    const showLight = this.mode !== 'edit' && !this.room.house.building && !this.room.house.preview;
    const daylight=showLight ? this.room.house.daylight : 1;
    this.interiorDaylight.factor.value=1-(1-daylight)*(.58-.27*s.night);
    const at=this.pet?.root.position;
    const cell=at ? tileKey(Math.floor(at.x/DX),Math.floor((at.z-BACK)/DZ)) : '';
    const plan=this.room.plan;
    this.petDaylight.factor.value=plan.tiles[cell] && !plan.yard?.[cell] ? this.interiorDaylight.factor.value : 1;
    this.windowLight.update(time, plan, hour, s.key, s.night, this.dim, showLight, this.curtainClosure);
    this.leaves.setVisible(!this.manual);
    this.leaves.update(dt, time);
    if (this.wildLevel !== plan.level) { this.wildLevel = plan.level; this.wildlife.setWorld(this.room.house.treeSpots(), plan.level); }
    this.wildlife.update(dt, time, s.night, this.reduceMotion.matches, (p) => {
      const v = this.wildPoint.copy(p).project(this.camera);
      return v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1;
    });
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }
}

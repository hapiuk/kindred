import { CircleGeometry, Group, Mesh, MeshBasicMaterial, Object3D, PerspectiveCamera, PlaneGeometry, Plane, Raycaster, Vector2, Vector3 } from 'three';
import type { Game } from '../game/game';
import {
  CORE_PIECES, DEFAULT_LAYOUT, FOOTPRINT, MOVABLE_PIECES, PIECE_LABEL, snapToGrid, wrapAngle,
  type PieceKey, type PieceLayout, type RoomLayout,
} from '../scene/room';
import { h, icon, pip, sprite, toast } from './dom';
import { audio } from '../platform/audio';
import { haptics } from '../platform/haptics';
import { confirmDialog, openModal } from './modal';
import { keepsakesSheet, shopSheet } from './sheets';
import {
  BACK, DX, DZ, GUIDES, ROWS, drawRoom, edgeKind, eraseRoomCells, eraseYard, emptyHouse, floorEdges, frontDoorKey, hasFloor, paintYard, plotRadius, recolorRoomCells,
  rectCells, removeOpening, reshapeRoom, roomAt, roomCells, segment, setOpening, withSouthDoor, type Edge, type Guide, type House, type Rect, type Tile,
  cellOf, cellsRect, keepIn, resizeRoom, tileKey, walkable, type Reshaped,
  placeWindow, runCentre, windowAt, windowName, type Exterior,
} from '../game/house';

interface Cell { i: number; j: number }
type Brush = Tile | 'Draw' | 'Move' | 'Erase' | 'Roof' | 'Door' | 'Flap' | 'Window' | 'Wall';
/** What a drag on the ground does in each planner mode. */
type DragKind = 'draw' | 'move' | 'resize' | 'erase' | 'recolor' | 'yard' | 'lift';
/** `handle` (resize): which sides move, -1/0/+1 on x and z. `layout`: the furniture before the drag (a moving room carries it, live). */
interface PaintDrag { id: number; kind: DragKind; from: Cell; to: Cell; before: House; moved: boolean; room?: string[]; handle?: [number, number]; layout?: RoomLayout; line?: [number, number] }
/** One Blueprint undo step: the shell AND what lives in it (a moved room carries its furniture, so undo must put that back too). */
interface Snap { house: House; layout: RoomLayout; accidents: { x: number; z: number }[]; pet: { x: number; z: number } }
/** Resize handles: 4 corners then 4 side midpoints, as [x, z] in -1..1 of the room rectangle. */
const HANDLES: [number, number][] = [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]];
const HANDLE_PX = 22;
import { FURNITURE_ITEMS, SHOP } from '../game/shop';
import { EXTERIOR, EXTERIOR_IDS, FLOORS, FLOOR_IDS, WALLS, WALL_IDS, exteriorSwatch, indoorFloor, swatchUrl, wallDef, type FloorId, type WallId } from '../scene/materials';
import { readyHome } from '../game/ready-homes';
import { pickHome } from './home-choice';
import { coachTour } from './coach';

const STORE_ICON: Partial<Record<PieceKey, 'shop-bowl' | 'shop-light' | 'shop-carpet' | 'shop-fabric' | 'shop-furniture'>> = {
  bowlDish: 'shop-bowl', lamp: 'shop-light', rug: 'shop-carpet', sofa: 'shop-fabric', armchair: 'shop-fabric', catTree: 'shop-furniture',
  tv:'shop-furniture',radio:'shop-furniture',bed:'shop-furniture',litter:'shop-bowl',toyBasket:'shop-furniture',plant:'shop-furniture',
};
const LIFT = .12;
const COL_SELECT = 0xe8b65a, COL_OK = 0x6fc1a4, COL_BAD = 0xd9534f;
const STEP = Math.PI / 4;
const MAX_UNDO = 40;
const DRAG_PX = 5;
const UP = new Vector3(0, 1, 0);
/** Captured on the canvas so the normal pet-petting / orbit / wake-on-tap input never sees edit-mode touches. */
const EVENTS = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'click', 'lostpointercapture'] as const;

interface Tween { key: PieceKey; t0: number; dur: number; kind: 'settle' | 'spring' | 'turn' | 'drop'; fx: number; fz: number; fy: number; fr: number }
interface Drag { key: PieceKey; id: number; sx: number; sy: number; planeY: number; gx: number; gz: number; before: RoomLayout; start: PieceLayout; moved: boolean; ride: Ride | null }
/** A cat sleeping on a piece rides along with it, in the piece's local space. */
interface Ride { lx: number; lz: number }

const easeOutBack = (t: number): number => { const c = 1.9; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };
const easeOut = (t: number): number => 1 - Math.pow(1 - t, 3);

/** Sims-style furniture editor: tap to select, drag to move (grid + wall snap), rotate 45°, store/place, undo, reset. */
export class EditMode {
  private host = h('div', { class: 'edit-ui', 'aria-hidden': 'true' });
  private pill = h('div', { class: 'edit-pill' });
  private pillCount = h('small');
  private selLabel = h('div', { class: 'edit-sel' });
  private panel = h('div', { class: 'edit-storage panel', role: 'dialog', 'aria-label': 'Storage' });
  private panelGrid = h('div', { class: 'edit-grid' });
  private scrim = h('div', { class: 'edit-scrim' });
  private badge = h('i', { class: 'edit-badge' });
  private bar = h('div', { class: 'edit-bar' });
  private bottom = h('div', { class: 'edit-bottom' });
  private btnUndo: HTMLButtonElement;
  private btnRotate: HTMLButtonElement;
  private btnStore: HTMLButtonElement;
  private btnStorage: HTMLButtonElement;
  private storageOpen = false;
  private tools=h('div',{class:'house-tools'});
  private sellButton=this.button('Sell',null,'text',()=>void this.sell());
  private brush: Brush = 'Draw';
  /** Planner toolbar: which of Build rooms / Openings / Floor / Outside is open, plus the last material and opening picked. */
  private mode: 'build' | 'openings' | 'surfaces' | 'outside' = 'build';
  private floor: Tile = 'Oak';
  /** Floors & walls picker (Blueprint > Floor): which category the swatch strip above the dock shows. */
  private surfTab: 'floors' | 'walls' | 'outside' = 'floors';
  private surfScroll = { floors: 0, walls: 0, outside: 0 };
  /** Width (cells) of the Window tool: Window S / M / L. */
  private winW = 1;
  /** A window being placed with a finger still down: the span is shown green (fits) or red (with the reason) until release. */
  private winDrag: { id: number; p: Vector3 } | null = null;
  private ground: Tile = 'Grass';
  private opening: 'Door' | 'Flap' | 'Window' | 'Wall' = 'Door';
  /** The room last drawn or tapped (its cells): it can be dragged to move and turned with Rotate. */
  private roomSel: string[] | null = null;
  /** A door or window picked up to be moved (its edge key). */
  private held: string | null = null;
  private edgeAnchor: { x:number; z:number } | null = null;
  private history: Snap[]=[];
  /** Resize handles shown on the selected room in Blueprint (drawn over everything, like the selection ring). */
  private handles = new Group();
  /** Materials and geometries of the handles (kept apart from ringMats: the ring's tint must not recolour them). */
  private handleParts: { dispose(): void }[] = [];
  private essentials: PieceKey[]=[];
  private finished?: ()=>void;

  private active = false;
  private selected: PieceKey | null = null;
  private undoStack: RoomLayout[] = [];
  private drag: Drag | null = null;
  private paintDrag: PaintDrag | null = null;
  private tween: Tween | null = null;
  private raf = 0;
  private busy = false;

  // 3D helpers (allocated once)
  private ring = new Group();
  private ringFill: Mesh;
  private ringEdges: Mesh[] = [];
  private ringMats: MeshBasicMaterial[] = [];
  private ringGeo = new PlaneGeometry(1, 1);
  private ray = new Raycaster();
  private ndc = new Vector2();
  private plane = new Plane(UP, 0);
  private hit = new Vector3();

  constructor(private game: Game, private canvas: HTMLCanvasElement) {
    const mk = (opacity: number): MeshBasicMaterial => {
      const m = new MeshBasicMaterial({ color: COL_SELECT, transparent: true, opacity, depthTest: false, depthWrite: false });
      this.ringMats.push(m);
      return m;
    };
    this.ringFill = new Mesh(this.ringGeo, mk(.34));
    this.ringFill.rotation.x = -Math.PI / 2;
    this.ring.add(this.ringFill);
    for (let i = 0; i < 4; i++) {
      const e = new Mesh(this.ringGeo, mk(.95));
      e.rotation.x = -Math.PI / 2;
      e.position.y = .002;
      this.ringEdges.push(e);
      this.ring.add(e);
    }
    for (const m of [this.ringFill, ...this.ringEdges]) m.renderOrder = 999;
    this.ring.visible = false;
    game.dio.world.add(this.ring);
    const rim = new MeshBasicMaterial({ color: 0x1e1b2e, depthTest: false, depthWrite: false }), dot = new MeshBasicMaterial({ color: COL_SELECT, depthTest: false, depthWrite: false });
    this.handleParts.push(rim, dot);
    const rimGeo = new CircleGeometry(.27, 24), dotGeo = new CircleGeometry(.19, 24);
    this.handleParts.push(rimGeo, dotGeo);
    for (const [hx, hz] of HANDLES) {
      const g = new Group(); g.userData.side = [hx, hz];
      const a = new Mesh(rimGeo, rim), b = new Mesh(dotGeo, dot);
      for (const m of [a, b]) { m.rotation.x = -Math.PI / 2; m.renderOrder = 1000; g.add(m); }
      b.position.y = .002; b.renderOrder = 1001;
      this.handles.add(g);
    }
    this.handles.visible = false;
    game.dio.world.add(this.handles);

    this.btnRotate = this.button('Rotate', 'rotate', '', () => this.rotate());
    this.btnStore = this.button('Store', 'store', '', () => this.store());
    this.btnUndo = this.button('Undo', 'rotate', 'flip', () => this.undo());
    this.btnStorage = this.button('Storage', 'store', 'storage', () => this.toggleStorage());
    this.btnStorage.append(this.badge);
    const reset = this.button('Reset', null, 'text', () => void this.reset());
    const done = this.button('Done', 'check', 'done', () => this.done());
    this.bar.append(this.btnRotate, this.btnStore, this.btnUndo, this.btnStorage, done);
    this.pill.innerHTML = `${sprite('sm', 'edit')}<span>Build mode</span>`;
    this.pill.append(this.pillCount);
    // Decorate mode's top row: the permanent Blueprint toggle (text), then icon-only Shop / Keepsakes, Sell (only with a bought piece selected) and Reset.
    const art = (name: string): string => `<img class="px-ico sm" src="${import.meta.env.BASE_URL}ui/editor/${name}.png" alt="" draggable="false" width="24" height="24">`;
    const topBtn = (label: string, html: string, fn: () => void, cls: string): HTMLButtonElement => h('button', { class: `edit-btn text ${cls}`, type: 'button', 'aria-label': label, title: label, html, on: { click: () => { audio.click(); fn(); } } }) as HTMLButtonElement;
    const top = h('div', { class: 'edit-top' }, this.pill,
      topBtn('Blueprint', `${art('blueprint')}<span>Blueprint</span>`, () => this.build(true), 'blueprint'),
      h('span', { class: 'spacer' }),
      topBtn('Shop', sprite('sm', 'shop'), () => { this.build(false); shopSheet(game, k => this.focusPiece(k)); }, 'ico'),
      topBtn('Keepsakes', art('keepsake'), () => { this.build(false); keepsakesSheet(game); }, 'ico'),
      this.sellButton, reset);
    this.panel.append(
      h('div', { class: 'edit-storage-head' }, h('b', null, 'Storage'), h('button', { class: 'x', type: 'button', 'aria-label': 'Close storage', html: icon('close'), on: { click: () => { audio.click(); this.toggleStorage(false); } } })),
      this.panelGrid,
    );
    this.bottom.append(this.panel, this.selLabel, this.bar, this.tools);
    this.scrim.addEventListener('pointerdown', () => this.toggleStorage(false));
    this.host.append(top, this.scrim, this.bottom);
    document.querySelector('#ui')?.append(this.host);
    // A piece bought in the shop (or a light change) that lands on an occupied spot is moved by the room itself.
    game.dio.room.onAutoMove = (layout) => { game.save.room.layout = layout; this.afterLayout(); game.persist(true); };
    this.afterLayout(); // the bowl is created before the saved layout is applied: line it up with its dish
    game.save.room.layout = game.dio.room.getLayout();
  }

  private button(label: string, ic: 'rotate' | 'store' | 'check' | null, cls: string, fn: () => void): HTMLButtonElement {
    return h('button', {
      class: `edit-btn ${cls}`, type: 'button', 'aria-label': label, title: label,
      html: `${ic ? sprite('sm', ic) : ''}<span>${label}</span>`,
      on: { click: () => { audio.click(); fn(); } },
    });
  }

  private get room() { return this.game.dio.room; }

  chooseHome(): Promise<void> {
    return new Promise(resolve=>{
      const resume=hasFloor(this.room.plan);
      // First-run choice (src/ui/home-choice.ts): move into a ready-made home, or build in the guided Blueprint.
      void pickHome(this.game,resume).then(choice=>{
        if(choice!=='build'){this.moveIn(choice.ready);void this.tour().then(resolve);return;}
        this.enter(); this.finished=resolve;
        if(!resume){this.saveHouse(emptyHouse());this.settle();}
        this.essentials=[]; this.select(null); this.build(true);
      });
    });
  }
  /** A ready-made home: finished shell (guide 'done', chosen) with the starter furniture placed and the cat inside. */
  private moveIn(index:number) {
    const home=readyHome(index), g=this.game;
    this.history=[];
    this.saveHouse(home.house);
    // the home comes in its own colours, and they are the player's to keep
    g.save.room.look={...g.save.room.look,...home.look}; this.room.setLook(g.save.room.look);
    for(const [kind,value] of Object.entries(home.look)) { const id=`${kind}-${value}`; if(SHOP.some(x=>x.id===id) && !g.save.shop.owned.includes(id)) g.save.shop.owned.push(id); }
    const layout=this.room.getLayout();
    for(const k of MOVABLE_PIECES) layout[k]={...(layout[k]??DEFAULT_LAYOUT[k]),...(home.layout[k]??{placed:false})};
    this.room.applyLayout(layout);
    this.settle();
    const rug=this.room.layoutOf('rug');
    this.catInside({x:rug.x,z:rug.z+.35});
    g.persist(true);
  }
  /**
   * First-run tour after moving into a ready-made home (owner, Dec 2026): straight into Blueprint to show the home is
   * the player's to change (rooms, doors and windows, floors and walls, then Decorate), back Home, then one tip on where
   * the editor lives. Skippable at any step; resolves once the player is back Home.
   */
  private async tour():Promise<void> {
    const g=this.game, ui=document.querySelector('#ui') as HTMLElement|null;
    this.enter(); if(!this.active||!ui) return;
    this.build(true);
    await new Promise(r=>setTimeout(r,650)); // the camera glides up to the plan view
    const tool=(label:string)=>`.house-tools .tool[aria-label="${label}"]`;
    const open=(label:string)=>()=>{(document.querySelector(tool(label)) as HTMLElement|null)?.click();};
    const name=g.data.name;
    /** Ring the whole builder dock (both tool rows) plus the swatch strip above it when it is open, so the tip never covers them. */
    const dock=()=>{
      const rs=['.house-tools','.house-tools .surf-panel'].map(q=>document.querySelector(q)?.getBoundingClientRect()).filter((r):r is DOMRect=>!!r&&r.width>0);
      if(!rs.length) return null;
      const l=Math.min(...rs.map(r=>r.left)),t=Math.min(...rs.map(r=>r.top)),r=Math.max(...rs.map(r=>r.right)),b=Math.max(...rs.map(r=>r.bottom));
      return {left:l,top:t,width:r-l,height:b-t};
    };
    const finished=await coachTour(ui,[
      {title:'Your home is yours to change',text:`Welcome to Blueprint mode, where ${name}'s home is planned. Here's a quick look at what you can change.`},
      {target:dock,pad:4,before:open('Build rooms'),title:'Walls & rooms',text:'Drag on the grass to add a room. Tap a room to move it, or pull its dots to resize it.'},
      {target:dock,pad:4,before:open('Openings'),title:'Doors & windows',text:'Tap any wall to add a window or a door. Tap one to move it somewhere new.'},
      {target:dock,pad:4,before:open('Floor'),title:'Floors & walls',text:'Pick a floor and tap a room, or switch to Walls to dress every wall at once.'},
      {target:tool('Decorate'),before:open('Build rooms'),title:'Then decorate',text:'Decorate is where the furniture lives: drag pieces, turn them, or visit the shop for more.'},
    ],{isActive:()=>this.active,skipLabel:'Skip tour',doneLabel:'Back home'});
    if(this.active){this.build(false,true);this.done();}
    if(g.mode!=='home') return;
    if(!finished){toast('Change your home anytime: Menu, then Edit room.',4200);return;}
    await new Promise(r=>setTimeout(r,700)); // camera back to the living room
    await coachTour(ui,[{target:'.menu-btn',title:'Edit anytime',text:'Open the menu and tap Edit room to change your home whenever you like.'}],{isActive:()=>g.mode==='home'});
  }
  /** Both first-run paths end with the cat on open floor INSIDE the house, never on the lawn or in a wall. */
  private catInside(prefer?:{x:number;z:number}) {
    const cells=roomCells(this.room.plan); if(!cells.length) return;
    const g=this.game, p=g.pet.root.position, cell=(x:number,z:number)=>`${Math.floor(x/DX)},${Math.floor((z-BACK)/DZ)}`;
    if(!prefer && cells.includes(cell(p.x,p.z))) return;
    const pts=cells.map(c=>c.split(',').map(Number)), mx=pts.reduce((a,q)=>a+q[0],0)/pts.length, mz=pts.reduce((a,q)=>a+q[1],0)/pts.length;
    const [ci,cj]=pts.reduce((b,q)=>(q[0]-mx)**2+(q[1]-mz)**2<(b[0]-mx)**2+(b[1]-mz)**2?q:b);
    const want=prefer && cells.includes(cell(prefer.x,prefer.z))?prefer:{x:(ci+.5)*DX,z:BACK+(cj+.5)*DZ};
    const spot=this.room.nearestOpenFloor(want.x,want.z,.18);
    g.cancelRoomMove(); p.set(spot.x,0,spot.z);
  }
  private settle() {
    for(const k of MOVABLE_PIECES) if(this.room.isPresent(k) && this.room.problem(k,this.room.layoutOf(k))) {
      const free=this.room.nearestFree(k,this.room.layoutOf(k));
      if(free) this.room.setPiecePosition(k,free);
    }
    this.afterLayout(); this.commit();
  }
  focusPiece(key:PieceKey) {
    this.enter(); if(!this.active) return;
    if(this.guide!=='done'){toast('Finish your house first: walls, floor, front door, windows.');return;}
    this.build(false); this.undoStack=[];
    if(this.room.isPresent(key)) this.select(key); else this.place(key);
  }
  private sale() {
    return SHOP.find(it=>it.kind==='furniture' && FURNITURE_ITEMS[it.id as keyof typeof FURNITURE_ITEMS]===this.selected && this.game.save.shop.owned.includes(it.id));
  }
  private async sell() {
    const it=this.sale(); if(!it) return;
    const key=FURNITURE_ITEMS[it.id as keyof typeof FURNITURE_ITEMS], refund=Math.floor(it.price*.6);
    if(this.game.napping && this.rideOf(key)) {toast('Wake your pet first.');return;}
    if(!await confirmDialog(`Sell ${it.name}?`,`Get ${refund} Pawprints back (60%). Sales cannot be undone.`,'Sell',true) || !this.active || this.sale()!==it) return;
    const s=this.game.save;
    s.shop.owned=s.shop.owned.filter(id=>id!==it.id); s.pawprints+=refund;
    s.room.furniture[key]=false; this.room.setFurniture(s.room.furniture);
    this.undoStack=[];this.select(null);this.commit();this.game.ev.emit('changed',undefined);
    toast(`+${refund} Pawprints`);
  }
  private saveHouse(next:House) {
    // `chosen` (the startup chooser's "already started") only flips once the guided shell is finished; a half-built house resumes instead.
    next={...next,chosen:hasFloor(next)&&(next.guide??'done')==='done'};
    this.game.save.room.house=next;this.room.setHouse(next);this.commit();
  }
  private get guide():Guide {return this.room.plan.guide??'done';}
  private get guideIdx():number {return GUIDES.indexOf(this.guide);}
  /** Which step of the walls -> floor -> front door -> windows sequence the open tool belongs to (4 = a tool outside it). */
  private stepNow():number {
    if(this.mode==='build')return 0;
    if(this.mode==='surfaces')return 1;
    if(this.mode==='openings')return this.guide==='windows'||this.brush==='Window'?3:2;
    return 4;
  }
  private openStep(i:number) {
    this.edgeAnchor=null;this.clearSelection();
    if(i<=0){this.mode='build';this.brush='Draw';}
    else if(i===1){this.mode='surfaces';this.brush=this.floor;}
    else {this.mode='openings';this.opening=i===3?'Window':'Door';this.brush=this.opening;}
    this.renderTools();
  }
  private clearSelection() {this.roomSel=null;this.held=null;this.handles.visible=false;if(!this.selected)this.ring.visible=false;}
  /** Blueprint = the shell (walls, doors, windows, floor type, outside tiles). Decorate = furniture. */
  private build(on:boolean,force=false) {
    if(this.drag || this.paintDrag || this.essentials.length) return;
    if(!on&&!force&&this.guide!=='done'){toast('Finish your walls, floor, front door and windows first.');return;}
    this.toggleStorage(false);this.select(null);this.history=[];this.undoStack=[];this.clearSelection();
    this.room.house.building=on;this.room.house.preview=false;
    this.host.classList.toggle('planning',on);
    if(on)this.openStep(this.guideIdx>=4?0:this.guideIdx); else this.refreshUi();
  }
  /** The permanent toggle back to Decorate. A house with no front door gets one on the south wall first. */
  private leaveBlueprint() {
    const plan=this.room.plan;
    if(hasFloor(plan)&&!frontDoorKey(plan)){this.saveHouse(withSouthDoor(plan));toast('Added a front door on the south wall.');}
    this.build(false);
  }
  private next() {
    const cur=Math.min(this.stepNow(),3), g=this.guideIdx, plan=this.room.plan;
    if(cur===0&&!hasFloor(plan)){toast('Draw a room first: drag across the ground.');haptics.tick();return;}
    if(cur===2&&!frontDoorKey(plan)){toast('Tap a south wall to place your front door.');haptics.tick();return;}
    if(cur<g){this.openStep(g);return;}
    if(cur>=3){this.finish();return;}
    this.saveHouse({...plan,guide:GUIDES[cur+1]});
    this.openStep(cur+1);
  }
  /** Shell finished: only now does the player get to furnish it. */
  private finish() {
    this.saveHouse({...withSouthDoor(this.room.plan),guide:'done'});
    this.history=[];this.build(false,true);this.catInside();
    toast('Your home is ready! Your food dish, bed and litter tray are in Storage. Tap Place to put them on your floor.',6500);
    this.toggleStorage(true);
  }
  private say(text:string) {
    const step=this.guideIdx<4?this.stepNow():-1;
    this.selLabel.classList.remove('none');
    this.selLabel.innerHTML=(step>=0?`<span class="steps" aria-hidden="true">${[0,1,2,3].map(i=>pip(i<=step)).join('')}</span>`:'')+`<span class="msg"></span>`;
    this.selLabel.querySelector('.msg')!.textContent=text;
  }
  private hint():string {
    const plan=this.room.plan, count=roomCells(plan).length, erase=this.brush==='Erase', guided=this.guideIdx<4;
    if(this.brush==='Roof')return 'Tap a roof colour';
    if(this.mode==='build') {
      if(erase)return 'Drag over a room to erase it';
      if(this.roomSel)return 'Drag to move · pull a dot to resize';
      if(this.brush==='Move')return 'Tap a room, then drag it';
      return guided?'Walls · drag out a room, then Next':`${count} floor tiles · drag out a room`;
    }
    if(this.mode==='surfaces') {
      if(this.surfTab==='walls')return `Walls · ${wallDef(this.game.save.room.look.wallpaper).label} · every room`;
      if(this.surfTab==='outside'){const x=this.room.plan.exterior;return `Outside walls · ${x?EXTERIOR[x].label:'same as inside'} · whole house`;}
      const name=FLOORS[indoorFloor(this.floor)].label;
      return guided?`Floor · ${name} · pick a style, then Next`:`${name} · tap a room, or drag over tiles`;
    }
    if(this.mode==='outside')return erase?'Drag over outside tiles to lift them':'Drag to lay tiles outside your house';
    if(erase)return 'Tap a door or window to remove it';
    if(this.held){const g=windowAt(this.room.plan,this.held);return g?`Tap a wall to move it · S M L to resize`:`Tap a wall to move the ${this.room.plan.edges[this.held]?.toLowerCase()??'opening'} there`;}
    if(guided)return this.brush==='Window'?`Windows · tap a wall for a ${windowName(this.winW)}, then Finish`:'Front door · tap a south wall, then Next';
    if(this.brush==='Window')return `Tap a wall for a ${windowName(this.winW)}`;
    return `Tap a wall to place a ${this.brush.toLowerCase()}`;
  }
  private renderTools() {
    const plan=this.room.plan, g=this.guideIdx, guided=g<4, roof=this.brush==='Roof', erase=this.brush==='Erase';
    // The roof preview shows the whole house from outside: also used while picking an outside wall finish.
    this.room.house.preview=roof||(this.mode==='surfaces'&&this.surfTab==='outside');
    this.say(this.hint());
    // Icon buttons: every one carries the original word as BOTH aria-label and title. `lock` = why it cannot be used yet.
    const tool=(label:string,art:string,fn:()=>void,on=false,cls='',lock='')=>h('button',{class:`tool${on?' on':''}${cls?' '+cls:''}${lock?' locked':''}`,type:'button','aria-label':label,'aria-pressed':on?'true':'false','aria-disabled':lock?'true':null,title:label,html:art,on:{click:()=>{audio.click();if(lock){toast(lock);haptics.tick();return;}fn();}}});
    const art=(name:string)=>`<img class="px-ico" src="${import.meta.env.BASE_URL}ui/editor/${name}.png" alt="" draggable="false" width="24" height="24">`;
    const NEED=['','Draw your walls first, then tap Next.','Choose your floor first, then tap Next.','Place your front door first, then tap Next.','Finish the walls, floor, front door and windows first.'];
    const lockFor=(step:number)=>step>g?NEED[Math.min(step,4)]:'';
    const pick=(b:Brush)=>{this.brush=b;this.edgeAnchor=null;this.clearSelection();this.renderTools();};
    const openMode=(m:typeof this.mode)=>{
      this.mode=m;this.edgeAnchor=null;this.clearSelection();
      this.brush=m==='build'?'Draw':m==='openings'?this.opening:m==='outside'?this.ground:this.floor;
      this.renderTools();
    };
    const inMode=(m:typeof this.mode)=>this.mode===m&&this.brush!=='Erase';
    // Outside ground only: indoor floors and walls have their own picker (surfacePanel) with real-material swatches.
    const FLOOR_ART={Slate:'floor-slate',Clay:'floor-clay',Path:'floor-path',Grass:'floor-grass'} as const;
    const OUTSIDE={Grass:'Lawn',Path:'Stone path',Slate:'Slate paving',Clay:'Clay paving'} as const;
    const swatch=(src:string)=>`<img class="px-ico surf-sw" src="${src}" alt="" draggable="false" width="26" height="26">`;
    let panel:HTMLElement|null=null;
    this.room.house.wallsUp=this.mode==='surfaces'&&this.surfTab==='walls'&&!roof;
    const sub:HTMLElement[]=[];
    const eraser=(label='Erase')=>this.mode==='build'&&this.roomSel
      ? tool('Delete room',sprite('sm','close'),()=>this.deleteRoom())
      : tool(label,sprite('sm','close'),()=>{if(this.held){this.removeHeld();return;}if(erase)openMode(this.mode);else pick('Erase');},erase);
    if(this.mode==='build') {
      sub.push(tool('Draw room',art('wall'),()=>pick('Draw'),this.brush==='Draw'));
      sub.push(tool('Move room',art('move'),()=>pick('Move'),this.brush==='Move'));
      sub.push(tool('Rotate room',sprite('sm','rotate'),()=>this.turnRoom(),false,this.roomSel?'':'dim'));
      sub.push(h('i',{class:'tool-sep','aria-hidden':'true'}));
      sub.push(eraser());
    } else if(this.mode==='openings') {
      sub.push(tool('Door',art('door'),()=>{this.opening='Door';pick('Door');},this.brush==='Door'));
      sub.push(tool('Cat flap door',art('cat-flap'),()=>{this.opening='Flap';pick('Flap');},this.brush==='Flap'));
      // Windows 1, 2 and 3 tiles wide. With a window picked up, the size buttons resize it where it is.
      for(const [n,label] of [[1,'Window S'],[2,'Window M'],[3,'Window L']] as const) sub.push(tool(label,art(`window-${'sml'[n-1]}`),()=>{
        if(this.held&&windowAt(this.room.plan,this.held)){this.resizeHeld(n);return;}
        this.opening='Window';this.winW=n;pick('Window');},this.brush==='Window'&&this.winW===n,'',lockFor(3)));
      sub.push(tool('Wall',art('wall'),()=>{this.opening='Wall';pick('Wall');},this.brush==='Wall'));
      sub.push(h('i',{class:'tool-sep','aria-hidden':'true'}));
      sub.push(eraser());
    } else if(this.mode==='surfaces') {
      // Category tabs as text pills (the words ARE the categories), then the strip of that category's swatches above the dock.
      const tab=(t:'floors'|'walls'|'outside',label:string)=>{const on=this.surfTab===t&&!roof;return h('button',{class:`surf-tab${on?' on':''}`,type:'button','aria-pressed':on?'true':'false',title:label,
        on:{click:()=>{audio.click();this.surfTab=t;if(this.brush==='Roof')this.brush=this.floor;this.renderTools();}}},label);};
      sub.push(tab('floors','Floors'),tab('walls','Walls'),tab('outside','Outside'));
      if(!roof) panel=this.surfacePanel(this.surfTab);
      if(!guided) {
        sub.push(h('i',{class:'tool-sep','aria-hidden':'true'}));
        sub.push(tool('Roof',art('roof'),()=>{this.room.house.wallsUp=false;pick('Roof');},roof));
        if(roof) {
          const dot={Berry:'#9b4546',Pine:'#386c5c',Slate:'#4a5875'}[plan.roof];
          sub.push(tool('Rotate roof',sprite('sm','rotate'),()=>this.change({...plan,turned:!plan.turned})));
          sub.push(tool(`Roof: ${plan.roof}`,`<i class="roof-dot" style="background:${dot}"></i>`,()=>this.change({...plan,roof:plan.roof==='Pine'?'Slate':plan.roof==='Slate'?'Berry':'Pine'})));
        }
      }
    } else {
      for(const t of ['Grass','Path','Slate','Clay'] as const) sub.push(tool(OUTSIDE[t],art(FLOOR_ART[t]),()=>{this.ground=t;pick(t);},this.brush===t));
      sub.push(h('i',{class:'tool-sep','aria-hidden':'true'}));
      sub.push(eraser());
    }
    const cur=Math.min(this.stepNow(),3);
    this.tools.classList.toggle('has-sub',sub.length>0);
    this.tools.replaceChildren(
      ...(panel?[panel]:[]),
      ...(sub.length?[h('div',{class:'tools-row tools-sub',role:'group','aria-label':{build:'Build rooms',openings:'Openings',surfaces:'Floors and walls',outside:'Outside'}[this.mode]},...sub),h('i',{class:'tools-div','aria-hidden':'true'})]:[]),
      h('div',{class:'tools-row tools-main',role:'toolbar','aria-label':'House builder'},
        tool('Build rooms',art('build'),()=>openMode('build'),inMode('build')),
        tool('Openings',art('door'),()=>openMode('openings'),inMode('openings'),'',lockFor(2)),
        tool('Floor',swatch(swatchUrl(indoorFloor(this.floor),'sm')),()=>openMode('surfaces'),inMode('surfaces'),'',lockFor(1)),
        tool('Outside',art('outside'),()=>openMode('outside'),inMode('outside'),'',lockFor(4)),
        h('i',{class:'tool-gap','aria-hidden':'true'}),
        tool('Undo',sprite('sm','refresh'),()=>this.undoHouse()),
        guided
          ? tool(cur>=3?'Finish':'Next',sprite('sm','check'),()=>this.next(),false,'go')
          : tool('Decorate',art('decorate'),()=>this.leaveBlueprint(),false,'back')));
  }
  /**
   * Floors & walls picker: a kit panel above the dock with one scrolling row of real-material swatch cards for the tab picked in the dock
   * (card / card_on frames). A floor goes into the selected room, or straight into the house when it has one room; otherwise
   * it becomes the brush (tap a room, or drag over tiles). A wall finish dresses every wall at once (one finish per house).
   */
  private surfacePanel(tab:'floors'|'walls'|'outside'):HTMLElement {
    const s=this.game.save, wall=wallDef(s.room.look.wallpaper), cur=indoorFloor(this.floor);
    const card=(id:string,label:string,on:boolean,fn:()=>void)=>h('button',{class:`surf-card${on?' on':''}`,type:'button','aria-label':label,'aria-pressed':on?'true':'false',title:label,on:{click:()=>{audio.click();fn();}}},
      h('img',{class:'px-ico',src:swatchUrl(id,'lg'),alt:'',draggable:'false',width:'40',height:'40'}),h('b',null,label));
    const layFloor=(id:FloorId)=>{
      this.floor=id; if(this.brush!=='Erase')this.brush=id;
      const plan=this.room.plan, all=roomCells(plan);
      const target=this.roomSel ?? (all.length && roomAt(plan,all[0]).length===all.length ? all : null);
      const next=target && recolorRoomCells(plan,target,id);
      if(next && this.change(next)){audio.blip(520,.08,.05,'sine');haptics.soft();return;}
      this.renderTools();
    };
    const dressWalls=(id:WallId)=>{
      s.room.look={...s.room.look,wallpaper:id}; this.room.setLook(s.room.look); this.game.persist(true);
      audio.blip(520,.08,.05,'sine'); haptics.soft(); this.renderTools();
    };
    // Outside walls: the house's exterior finish (one per house, undoable like any shell edit). "Same as inside" = no finish of its own.
    const dressOutside=(id:Exterior|undefined)=>{
      const plan=this.room.plan; if(plan.exterior===id)return;
      const next={...plan,exterior:id}; if(!id)delete next.exterior;
      if(this.change(next)){audio.blip(520,.08,.05,'sine');haptics.soft();}
    };
    const ext=this.room.plan.exterior, label=tab==='floors'?'Floors':tab==='walls'?'Walls':'Outside walls';
    const grid=h('div',{class:'surf-grid',role:'group','aria-label':label},
      ...(tab==='floors'
        ? FLOOR_IDS.map(id=>card(id,FLOORS[id].label,id===cur,()=>layFloor(id)))
        : tab==='walls' ? WALL_IDS.map(id=>card(id,WALLS[id].label,WALLS[id]===wall,()=>dressWalls(id)))
        : [card(s.room.look.wallpaper,'Same as inside',!ext,()=>dressOutside(undefined)),
          ...EXTERIOR_IDS.map(id=>card(exteriorSwatch(id),EXTERIOR[id].label,id===ext,()=>dressOutside(id)))]));
    grid.addEventListener('scroll',()=>{this.surfScroll[tab]=grid.scrollLeft;},{passive:true});
    requestAnimationFrame(()=>{grid.scrollLeft=this.surfScroll[tab];});
    return h('div',{class:'surf-panel panel',role:'group','aria-label':label},
      grid);
  }
  private undoHouse() {
    const last=this.history.pop();
    if(!last){toast('Nothing to undo yet.');return;}
    this.clearSelection();
    this.saveHouse({...last.house,guide:this.guide}); // undo never steps the guided sequence backwards
    this.room.applyLayout(last.layout);this.afterLayout();
    this.game.save.litter.accidents=last.accidents;this.room.setLitter(this.game.save.litter.box,last.accidents);
    this.game.pet.root.position.x=last.pet.x;this.game.pet.root.position.z=last.pet.z;
    this.commit();this.renderTools();
  }
  private async expand() {
    const plan=this.room.plan, cost=60*(1+plan.level), s=this.game.save;
    if(plan.level>=2 || !await confirmDialog('Expand the plot?',`Add 10 tiles for ${cost} Pawprints. You have ${s.pawprints}. Existing walls stay in place.`,'Expand') || !this.active || plan!==this.room.plan) return;
    if(s.pawprints<cost){toast('Not enough Pawprints yet.');return;}
    const next=structuredClone(plan);next.level++;
    s.pawprints-=cost; this.history=[]; this.saveHouse(next); this.renderTools();this.game.ev.emit('changed',undefined);
  }
  /**
   * Commit a new shell as ONE undo step, optionally with the furniture it carries (`carry`: a moved/turned room's contents).
   * False (and a toast naming the piece and why) when a piece that fits now would no longer fit - pieces that were already
   * misplaced in an old save never block an edit.
   */
  private change(next:House,carry?:{layout:RoomLayout;accidents?:{x:number;z:number}[];pet?:{x:number;z:number}}):boolean {
    const old=this.room.plan, oldLayout=this.room.getLayout(), room=this.room;
    const bad=(k:PieceKey)=>room.isPresent(k)&&room.problem(k,room.layoutOf(k))==='bounds';
    const already=new Set(MOVABLE_PIECES.filter(bad));
    room.plan=next; if(carry) room.applyLayout(carry.layout);
    const blocked=MOVABLE_PIECES.find(k=>!already.has(k)&&bad(k));
    const why=blocked?room.problemText(blocked,room.layoutOf(blocked)):null;
    room.plan=old; if(carry) room.applyLayout(oldLayout);
    if(blocked){toast(`Move the ${PIECE_LABEL[blocked].toLowerCase()} first: ${why??'it would not fit.'}`.replace(': The',': the'));haptics.tick();return false;}
    const s=this.game.save, pet=this.game.pet.root.position;
    this.history.push({house:old,layout:oldLayout,accidents:structuredClone(s.litter.accidents),pet:{x:pet.x,z:pet.z}});if(this.history.length>MAX_UNDO)this.history.shift();
    this.saveHouse(next);
    if(carry){
      room.applyLayout(carry.layout);this.afterLayout();
      if(carry.accidents){s.litter.accidents=carry.accidents;room.setLitter(s.litter.box,carry.accidents);}
      if(carry.pet){pet.x=carry.pet.x;pet.z=carry.pet.z;}
      this.commit();
    }
    this.renderTools();return true;
  }
  /**
   * Everything that lives in a room travels with it when it is moved or turned (owner: "moving a room should move the items placed
   * inside it too"): furniture whose centre is on the room's floor, the rug, litter "gifts" and the cat. A piece that would not land
   * cleanly (the grid is not square, so a turn can nudge it) is settled on the nearest free spot close by.
   */
  private carried(set:string[],res:Reshaped,base:RoomLayout=this.room.getLayout()):{layout:RoomLayout;accidents:{x:number;z:number}[];pet?:{x:number;z:number}} {
    const S=new Set(set), inside=(x:number,z:number)=>{const [i,j]=cellOf(x,z);return S.has(tileKey(i,j));};
    const layout=structuredClone(base);
    for(const k of MOVABLE_PIECES){
      const l=layout[k];
      if(!l||!this.room.isOwned(k)||l.placed===false||!inside(l.x,l.z))continue;
      const q=res.point(l.x,l.z);layout[k]={...l,x:+q.x.toFixed(3),z:+q.z.toFixed(3),face:wrapAngle(l.face+res.turn)};
    }
    const accidents=this.game.save.litter.accidents.map(a=>inside(a.x,a.z)?res.point(a.x,a.z):{...a});
    const p=this.game.pet.root.position, pet=inside(p.x,p.z)?res.point(p.x,p.z):undefined;
    return {layout,accidents,pet};
  }
  /** Validate and settle a carried layout against the new shell: nudged pieces go to the nearest free spot within reach. */
  private settleCarried(next:House,carry:{layout:RoomLayout},moved:PieceKey[]):string|null {
    const room=this.room, old=room.plan, oldLayout=room.getLayout();
    room.plan=next;room.applyLayout(carry.layout);
    let fail:string|null=null;
    for(const k of moved){
      if(!room.isPresent(k)||room.problem(k,room.layoutOf(k))===null)continue;
      const free=room.nearestFree(k,room.layoutOf(k));
      if(free&&Math.hypot(free.x-room.layoutOf(k).x,free.z-room.layoutOf(k).z)<.9){room.setPiecePosition(k,free);continue;}
      fail=`The ${PIECE_LABEL[k].toLowerCase()} would not fit there.`;break;
    }
    carry.layout=room.getLayout();
    room.plan=old;room.applyLayout(oldLayout);
    return fail;
  }
  private movedPieces(before:RoomLayout,after:RoomLayout):PieceKey[] {
    return MOVABLE_PIECES.filter(k=>{const a=before[k],b=after[k];return !!a&&!!b&&(a.x!==b.x||a.z!==b.z||a.face!==b.face);});
  }
  /** Apply a move/turn result with its contents as one undoable step. */
  private commitReshape(set:string[],res:Reshaped):boolean {
    const base=this.room.getLayout(), carry=this.carried(set,res,base);
    const fail=this.settleCarried(res.house,carry,this.movedPieces(base,carry.layout));
    if(fail){toast(fail);haptics.tick();return false;}
    if(carry.pet){const c=keepIn(res.house,carry.pet.x,carry.pet.z,.22);carry.pet=c;}
    return this.change(res.house,carry);
  }
  private deleteRoom() {
    const set=this.roomSel;if(!set)return;
    const out=eraseRoomCells(this.room.plan,set);
    if(!hasFloor(out)){toast('Keep at least one room for your pet.');haptics.tick();return;}
    const gone=new Set(set), rooms=(out.rooms??[]).filter(r=>!rectCells(r).every(c=>gone.has(c)));
    if(!this.change({...out,rooms:rooms.length?rooms:undefined}))return;
    audio.blip(380,.09,.05,'triangle');this.selectRoom(null);this.renderTools();
  }

  // ------------------------------------------------------------------ rooms (drag, move, rotate) and openings (place, move, remove)
  private ringCells(cells:string[],color:number) {
    if(!cells.length){this.ring.visible=false;return;}
    const pts=cells.map(c=>c.split(',').map(Number));
    const i0=Math.min(...pts.map(p=>p[0])),i1=Math.max(...pts.map(p=>p[0])),j0=Math.min(...pts.map(p=>p[1])),j1=Math.max(...pts.map(p=>p[1]));
    this.setRing((i1-i0+1)*DX,(j1-j0+1)*DZ);
    this.ring.position.set((i0+i1+1)/2*DX,.03,BACK+(j0+j1+1)/2*DZ);this.ring.rotation.y=0;
    this.tint(color);this.ring.visible=true;
  }
  private selectRoom(cells:string[]|null) {
    this.roomSel=cells&&cells.length?cells:null;this.held=null;
    this.ringCells(this.roomSel??[],COL_SELECT);
    this.placeHandles(this.roomSel?cellsRect(this.roomSel):null);
  }
  /** Resize dots on the corners and side midpoints of a room rectangle (only for rectangular rooms: those are the resizable ones). */
  private placeHandles(r:Rect|null) {
    const ok=!!r&&!!this.roomSel&&this.roomSel.length===r.w*r.d&&this.room.house.building;
    this.handles.visible=ok;
    if(!ok||!r)return;
    const cx=(r.i+r.w/2)*DX, cz=BACK+(r.j+r.d/2)*DZ, hw=r.w*DX/2, hd=r.d*DZ/2;
    for(const g of this.handles.children){const [sx,sz]=g.userData.side as [number,number];g.position.set(cx+sx*hw,.05,cz+sz*hd);}
  }
  /** The resize dot under a touch (screen distance), if any. */
  private handleAt(cx:number,cy:number):[number,number]|null {
    if(!this.handles.visible)return null;
    const r=this.canvas.getBoundingClientRect(), cam=this.game.dio.camera as PerspectiveCamera, v=new Vector3();
    let best:[number,number]|null=null, bestD=HANDLE_PX;
    for(const g of this.handles.children){
      v.copy(g.position).project(cam);
      const d=Math.hypot(r.left+(v.x+1)/2*r.width-cx,r.top+(1-v.y)/2*r.height-cy);
      if(d<bestD){bestD=d;best=g.userData.side as [number,number];}
    }
    return best;
  }
  private turnRoom() {
    if(!this.roomSel){toast('Tap a room first, then Rotate.');return;}
    const res=reshapeRoom(this.room.plan,this.roomSel,{kind:'turn'});
    if(typeof res==='string'){toast(res);haptics.tick();return;}
    if(!this.commitReshape(this.roomSel,res))return;
    audio.blip(520,.08,.05,'sine');haptics.soft();
    this.selectRoom(res.cells);this.renderTools();
  }
  /** The wall edge under a ground point and where along it (0..1) the finger is; null off the plot. */
  private edgeAt(p:Vector3):{key:string;frac:number}|null {
    const plan=this.room.plan, limit=plotRadius(plan.level), x=p.x/DX, z=(p.z-BACK)/DZ;
    if(Math.abs(x)>limit+.42 || z<-.42 || z>ROWS+.42)return null;
    const fx=x-Math.floor(x),fz=z-Math.floor(z),vertical=Math.min(fx,1-fx)<Math.min(fz,1-fz);
    const i=vertical?Math.round(x):Math.floor(x),j=vertical?Math.floor(z):Math.round(z);
    return {key:`${i},${j},${vertical?1:0}`,frac:vertical?fz:fx};
  }
  /** Gold/green/red outline along a run of wall edges (a picked-up or would-be window). */
  private ringRun(keys:string[],color:number) {
    const s=segment(keys[0]), c=runCentre(keys), len=s.width*keys.length;
    this.setRing(s.vertical?.22:len,s.vertical?len:.22);
    this.ring.position.set(c.x,.03,c.z);this.ring.rotation.y=0;this.tint(color);this.ring.visible=true;
  }
  /**
   * What a Window-tool tap at `key` would do: pick up the window there (same size as the tool), cancel a held one (tapped again),
   * or place/move/resize one - with the new plan, or the reason it does not fit. Pure.
   */
  private windowTry(key:string,frac:number):{pick:string[]}|{cancel:true}|{house:House;keys:string[]}|{error:string;keys:string[]} {
    const plan=this.room.plan;
    if(this.held){
      const g=windowAt(plan,this.held);
      if(g){
        if(g.keys.includes(key))return {cancel:true};
        const out=removeOpening(plan,this.held);
        if('error' in out)return {error:out.error,keys:[key]};
        return placeWindow(out.house,key,g.w,frac);
      }
    }
    const here=floorEdges(plan)[key]==='Window'?windowAt(plan,key):null;
    if(here&&here.w===this.winW)return {pick:here.keys};
    return placeWindow(plan,key,this.winW,frac);
  }
  /** Live placement feedback while the finger is down: the span lights green, or red with the reason in the status line. */
  private previewWindow(p:Vector3) {
    const at=this.edgeAt(p);
    if(!at){this.say(this.hint());this.selLabel.classList.remove('bad');return;}
    const res=this.windowTry(at.key,at.frac);
    if('pick' in res){this.ringRun(res.pick,COL_SELECT);this.say(`Let go to pick up this ${windowName(res.pick.length)}`);this.selLabel.classList.remove('bad');return;}
    if('cancel' in res){this.ringRun(windowAt(this.room.plan,this.held!)!.keys,COL_SELECT);return;}
    const bad='error' in res;
    this.ringRun(res.keys,bad?COL_BAD:COL_OK);
    this.say(bad?res.error:`${windowName(res.keys.length)[0].toUpperCase()+windowName(res.keys.length).slice(1)} · fits here · let go to place`);
    this.selLabel.classList.toggle('bad',bad);
  }
  private commitWindow(p:Vector3) {
    const at=this.edgeAt(p);
    this.selLabel.classList.remove('bad');
    if(!at){this.renderTools();return;}
    const res=this.windowTry(at.key,at.frac);
    if('pick' in res){this.held=res.pick[0];this.ringRun(res.pick,COL_SELECT);haptics.tick();this.renderTools();return;}
    if('cancel' in res){this.held=null;this.ring.visible=false;this.renderTools();return;}
    if('error' in res){
      haptics.tick();toast(res.error);this.ringRun(res.keys,COL_BAD);this.say(res.error);this.selLabel.classList.add('bad');
      const keep=this.held;setTimeout(()=>{if(this.held===keep&&!this.winDrag){if(keep)this.ringRun(windowAt(this.room.plan,keep)?.keys??[keep],COL_SELECT);else this.ring.visible=false;this.selLabel.classList.remove('bad');this.say(this.hint());}},1100);
      return;
    }
    if(this.change(res.house)){this.held=null;this.ring.visible=false;audio.blip(520,.08,.05,'sine');haptics.soft();}
  }
  /** S / M / L while a window is picked up: resize it in place (centred where it was), or say why not. */
  private resizeHeld(w:number) {
    const plan=this.room.plan, g=this.held?windowAt(plan,this.held):null;
    if(!g)return;
    this.winW=w;
    if(g.w===w){this.renderTools();this.ringRun(g.keys,COL_SELECT);return;}
    const [i,j,v]=g.key.split(',').map(Number), c=(v?j:i)+g.w/2, t=Math.min(Math.floor(c),(v?j:i)+g.w-1);
    const key=v?`${i},${t},1`:`${t},${j},0`, out=removeOpening(plan,g.key);
    const res='error' in out?out:placeWindow(out.house,key,w,c-t);
    if('error' in res){toast(res.error);haptics.tick();this.renderTools();this.ringRun(g.keys,COL_SELECT);return;}
    if(this.change(res.house)){this.held=res.key;audio.blip(520,.08,.05,'sine');haptics.soft();this.renderTools();this.ringRun(res.keys,COL_SELECT);}
  }
  /** Tap on a wall: place the brush there; tap a door/window with the same brush to pick it up and move it; Erase removes. */
  private paintEdge(p:Vector3) {
    const plan=this.room.plan, at=this.edgeAt(p);
    if(!at || this.brush==='Roof')return;
    const key=at.key, here=floorEdges(plan)[key];
    const fail=(msg:string)=>{haptics.tick();toast(msg);};
    if(this.brush==='Erase') {
      const res=removeOpening(plan,key);
      if('error' in res){fail(res.error);return;}
      if(this.change(res.house)){this.held=null;this.ring.visible=false;audio.blip(380,.09,.05,'triangle');}
      return;
    }
    if(this.brush==='Window'){this.commitWindow(p);return;}
    const flap=this.brush==='Flap', kind=flap?'Door':this.brush as Edge;
    if(flap && edgeKind(plan,key)!=='south'){fail('Put the cat flap on a south-facing front door.');return;}
    if(this.held) {
      const from=this.held, moving=floorEdges(plan)[from] as Edge|undefined;
      if(key===from){this.held=null;this.ring.visible=false;this.renderTools();return;}
      if(!moving){this.held=null;this.ring.visible=false;return;}
      const res=setOpening(plan,key,moving);
      if('error' in res){fail(res.error);return;}
      const edges={...res.house.edges};
      if(edges[from]===moving)edges[from]='Wall'; // the old spot closes up (a moved front door already did)
      if(this.change({...res.house,edges})){this.held=null;this.ring.visible=false;audio.blip(520,.08,.05,'sine');haptics.soft();}
      return;
    }
    const front=kind==='Door' && edgeKind(plan,key)==='south';
    if(here===kind&&kind==='Door'&&(!front||flap===!!plan.catFlap)) {
      this.held=key;
      this.ringRun([key],COL_SELECT);
      haptics.tick();this.renderTools();
      return;
    }
    const res=setOpening(plan,key,kind);
    if('error' in res){fail(res.error);return;}
    if(this.change(front?{...res.house,catFlap:flap}:res.house)){audio.blip(520,.08,.05,'sine');haptics.soft();}
  }
  private removeHeld() {
    const key=this.held;if(!key)return;
    const res=removeOpening(this.room.plan,key);
    this.held=null;this.ring.visible=false;
    if('error' in res){this.renderTools();return;}
    this.change(res.house);
  }

  // ------------------------------------------------------------------ enter / exit
  enter(): void {
    const g = this.game;
    if (this.active || g.mode !== 'home') return;
    // No roomLife.cancel() here: it would drop a cat that is asleep on the sofa or perched on the tree to the floor.
    // RoomLife stops by itself while the mode is not 'home'; the cat rides along with its piece while editing.
    g.cancelRoomMove();
    g.setMode('edit');
    g.dio.setMode('edit');
    this.active = true;
    this.undoStack = [];
    this.select(null);
    this.toggleStorage(false);
    this.host.classList.add('active');
    this.host.setAttribute('aria-hidden', 'false');
    document.documentElement.dataset.editing = '1';
    for (const t of EVENTS) this.canvas.addEventListener(t, this.onPointer, true);
    this.rescuePet();
    this.refreshUi();
    this.raf = requestAnimationFrame(this.frame);
    if (this.guide !== 'done') this.build(true); // an unfinished house always reopens its blueprint at the current step
  }

  /** Called whenever the game leaves edit mode (Done, or any other mode change). Safe to call repeatedly. */
  exit(): void {
    if (!this.active) return;
    this.active = false;
    cancelAnimationFrame(this.raf);
    for (const t of EVENTS) this.canvas.removeEventListener(t, this.onPointer, true);
    this.endDrag(true);
    this.cancelPaintDrag();
    this.essentials=[];this.build(false,true);this.finished?.();this.finished=undefined;
    this.finishTween();
    this.selected = null;
    this.ring.visible = false;
    this.toggleStorage(false);
    this.host.classList.remove('active');
    this.host.setAttribute('aria-hidden', 'true');
    delete document.documentElement.dataset.editing;
    this.rescuePet(true);
    this.commit();
    if (this.game.mode === 'home') this.game.dio.setMode(this.game.napping ? 'sleep' : 'home');
  }

  dispose(): void {
    this.exit();
    this.room.onAutoMove = null;
    this.host.remove();
    this.ring.removeFromParent();
    this.handles.removeFromParent(); for (const x of this.handleParts) x.dispose();
    this.ringGeo.dispose();
    for (const m of this.ringMats) m.dispose();
  }

  private done(): void {
    if(this.finished && !hasFloor(this.room.plan)){toast('Add a floor tile before finishing your home.');return;}
    if (this.game.mode === 'edit') this.game.setMode('home'); // HUD calls exit() from the mode event
    else this.exit();
  }

  // ------------------------------------------------------------------ picking
  private aim(cx: number, cy: number): Raycaster {
    const r = this.canvas.getBoundingClientRect();
    this.ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.ndc, this.game.dio.camera as PerspectiveCamera);
    return this.ray;
  }
  private floorAt(cx: number, cy: number, y: number): Vector3 | null {
    this.plane.constant = -y;
    return this.aim(cx, cy).ray.intersectPlane(this.plane, this.hit);
  }
  private seen(o: Object3D, root: Object3D): boolean {
    for (let n: Object3D | null = o; n && n !== root.parent; n = n.parent) if (!n.visible) return false;
    return true;
  }
  /** Only furniture can be picked: walls, window, floor and the cat are never candidates. */
  private pick(cx: number, cy: number): { key: PieceKey; y: number } | null {
    const ray = this.aim(cx, cy);
    let best: { key: PieceKey; y: number } | null = null, bestD = Infinity;
    for (const key of MOVABLE_PIECES) {
      if (key === 'rug' || !this.room.isPresent(key)) continue;
      const root = this.room.getPiece(key);
      for (const hit of ray.intersectObject(root, true)) {
        if ((hit.object as Object3D & { isSprite?: boolean }).isSprite || !this.seen(hit.object, root)) continue;
        if (hit.distance < bestD) { bestD = hit.distance; best = { key, y: hit.point.y }; }
        break;
      }
    }
    if (best) return best;
    // Thin or small pieces are hard to hit with a finger: fall back to the floor footprint under the touch.
    const f = this.floorAt(cx, cy, 0);
    if (!f) return null;
    let near: PieceKey | null = null, nearD = Infinity;
    for (const key of MOVABLE_PIECES) {
      if (key === 'rug' || !this.room.isPresent(key)) continue;
      const p = this.room.layoutOf(key);
      if (!this.contains(key, p, f.x, f.z, .06)) continue;
      const d = (p.x - f.x) ** 2 + (p.z - f.z) ** 2;
      if (d < nearD) { nearD = d; near = key; }
    }
    if (near) return { key: near, y: 0 };
    if (this.room.isPresent('rug') && this.contains('rug', this.room.layoutOf('rug'), f.x, f.z, 0)) return { key: 'rug', y: 0 };
    return null;
  }
  private contains(key: PieceKey, p: PieceLayout, x: number, z: number, pad: number): boolean {
    const [w, d] = FOOTPRINT[key], dx = x - p.x, dz = z - p.z;
    const lx = dx * Math.cos(p.face) - dz * Math.sin(p.face), lz = dx * Math.sin(p.face) + dz * Math.cos(p.face);
    return Math.abs(lx) <= w / 2 + pad && Math.abs(lz) <= d / 2 + pad;
  }

  // ------------------------------------------------------------------ pointer (capture phase: nothing else may react while editing)
  private onPointer = (e: PointerEvent): void => {
    if (!this.active) return;
    e.stopImmediatePropagation();
    if (e.type === 'click') return;
    if (e.type === 'pointerdown') this.down(e);
    else if (e.type === 'pointermove') this.move(e);
    else if (e.type === 'pointerup') this.up(e);
    else if (e.type === 'pointercancel' || e.type === 'lostpointercapture') {
      if (this.winDrag?.id === e.pointerId) {
        this.winDrag = null; this.selLabel.classList.remove('bad');
        if (this.held) this.ringRun(windowAt(this.room.plan, this.held)?.keys ?? [this.held], COL_SELECT); else this.ring.visible = false;
        this.renderTools();
      } else if (this.paintDrag?.id === e.pointerId) {
        this.cancelPaintDrag();
        this.ringCells(this.roomSel ?? [], COL_SELECT);
        this.renderTools();
      } else if (this.drag?.id === e.pointerId) this.endDrag(true);
    }
  };

  private cancelPaintDrag(): void {
    const pd = this.paintDrag;
    if (!pd) return;
    this.paintDrag = null;
    if (this.canvas.hasPointerCapture(pd.id)) this.canvas.releasePointerCapture(pd.id);
    this.room.setHouse(pd.before);
    if (pd.layout) { this.room.applyLayout(pd.layout); this.afterLayout(); }
    this.placeHandles(this.roomSel ? cellsRect(this.roomSel) : null);
  }

  private down(e: PointerEvent): void {
    if (this.drag || this.paintDrag || this.winDrag || this.busy || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if(this.room.house.building || this.essentials.length) {
      const p=this.floorAt(e.clientX,e.clientY,0);if(!p)return;
      if(this.room.house.building){
        const b=this.brush;
        if(b==='Window'){ // finger down: show where the window would go (green) or why not (red); it is placed on release
          this.winDrag={id:e.pointerId,p:p.clone()};
          try { this.canvas.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
          this.previewWindow(p);return;
        }
        if(b==='Door'||b==='Flap'||b==='Wall'||b==='Roof'||(b==='Erase'&&this.mode==='openings')){this.paintEdge(p);return;}
        const c=this.cellAt(p);
        if(!c)return;
        const key=`${c.i},${c.j}`;
        let kind:DragKind, room:string[]|undefined;
        const grab=this.mode==='build'&&b!=='Erase'&&this.roomSel?this.handleAt(e.clientX,e.clientY):null;
        if(grab){ // pull a wall of the selected room: Sims-style resize
          this.paintDrag={id:e.pointerId,kind:'resize',from:c,to:c,before:structuredClone(this.room.plan),moved:false,room:this.roomSel!,handle:grab,layout:this.room.getLayout()};
          try { this.canvas.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
          haptics.tick();this.previewRect();return;
        }
        if(this.mode==='build') {
          // A drag that starts ON a room moves it; one that starts on empty ground draws a new rectangle (or erases, with Erase).
          const hit=b==='Erase'?[]:roomAt(this.room.plan,key);
          if(hit.length){kind='move';room=hit;this.selectRoom(hit);}
          else if(b==='Move'){this.selectRoom(null);this.renderTools();return;}
          else kind=b==='Erase'?'erase':'draw';
        } else if(this.mode==='surfaces') kind='recolor';
        else kind=b==='Erase'?'lift':'yard';
        this.paintDrag={id:e.pointerId,kind,from:c,to:c,before:structuredClone(this.room.plan),moved:false,room,layout:kind==='move'?this.room.getLayout():undefined};
        try { this.canvas.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
        this.previewRect();
        return;
      }
      const k=this.essentials[0], spot=this.room.nearestFree(k,{...this.room.layoutOf(k),x:p.x,z:p.z});
      if(!spot)return;
      this.room.setPiecePosition(k,spot); this.afterLayout(); this.commit();this.essentials.shift();this.select(this.essentials[0]??null);
      if(!this.essentials.length)toast('All set! Drag to adjust or tap Done.');return;
    }
    const found = this.pick(e.clientX, e.clientY);
    if (!found) { if (this.selected) this.select(null); return; }
    this.finishTween();
    this.select(found.key);
    const start = this.room.layoutOf(found.key);
    const f = this.floorAt(e.clientX, e.clientY, found.y);
    const g = this.room.getPiece(found.key).position;
    this.drag = {
      key: found.key, id: e.pointerId, sx: e.clientX, sy: e.clientY, planeY: found.y,
      gx: f ? f.x - g.x : 0, gz: f ? f.z - g.z : 0, before: this.room.getLayout(), start: { ...start }, moved: false, ride: this.rideOf(found.key),
    };
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
  }

  private move(e: PointerEvent): void {
    if (this.winDrag && e.pointerId === this.winDrag.id) {
      const p = this.floorAt(e.clientX, e.clientY, 0);
      if (p) { this.winDrag.p.copy(p); this.previewWindow(p); }
      return;
    }
    const pd = this.paintDrag;
    if (pd) {
      if (e.pointerId !== pd.id) return;
      const p = this.floorAt(e.clientX, e.clientY, 0);
      if (pd.kind === 'resize') { // the grabbed wall snaps to the grid line nearest the finger, clamped to the plot
        if (!p) return;
        const lim = plotRadius(this.room.plan.level);
        const line: [number, number] = [Math.max(-lim, Math.min(lim, Math.round(p.x / DX))), Math.max(0, Math.min(ROWS, Math.round((p.z - BACK) / DZ)))];
        if (pd.line && line[0] === pd.line[0] && line[1] === pd.line[1]) return;
        pd.line = line; pd.moved = true; haptics.tick(); this.previewRect();
        return;
      }
      const c = p && this.cellAt(p);
      if (!c || (c.i === pd.to.i && c.j === pd.to.j)) return;
      pd.to = c;
      pd.moved = true;
      haptics.tick();
      this.previewRect();
      return;
    }
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    if (!d.moved) {
      if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < DRAG_PX) return;
      d.moved = true;
      haptics.tick();
    }
    const f = this.floorAt(e.clientX, e.clientY, d.planeY);
    if (!f) return;
    const cur = this.room.layoutOf(d.key);
    const next = snapToGrid(d.key, { ...cur, x: f.x - d.gx, z: f.z - d.gz },this.room.anchors.bounds);
    if (next.x !== cur.x || next.z !== cur.z) {
      this.room.setPiecePosition(d.key, next);
      this.carryRide(d.key, d.ride);
      this.afterLayout();
      haptics.soft();
    }
    this.room.getPiece(d.key).position.y = LIFT;
    const why = this.room.problemText(d.key, next);
    this.tint(why === null ? COL_OK : COL_BAD);
    // The reason travels with the red ghost, so a refusal never feels arbitrary.
    this.selLabel.classList.remove('none'); this.selLabel.classList.toggle('bad', !!why);
    this.selLabel.textContent = why ?? `${PIECE_LABEL[d.key]} · fits here`;
  }

  /** Ground point -> clamped grid cell, or null when the touch is off the plot. */
  private cellAt(p: Vector3): Cell | null {
    const limit = plotRadius(this.room.plan.level), x = p.x / DX, z = (p.z - BACK) / DZ;
    if (Math.abs(x) > limit + .42 || z < -.42 || z > ROWS + .42) return null;
    return { i: Math.max(-limit, Math.min(limit - 1, Math.floor(x))), j: Math.max(0, Math.min(ROWS - 1, Math.floor(z))) };
  }

  /** The room rectangle a handle drag asks for: the grabbed sides follow the finger, cell by cell, never past the opposite side. */
  private resizeRect(pd: PaintDrag): Rect {
    const r = cellsRect(pd.room!), [hx, hz] = pd.handle!;
    let i0 = r.i, i1 = r.i + r.w - 1, j0 = r.j, j1 = r.j + r.d - 1;
    if (pd.line) {
      const [gx, gz] = pd.line;
      if (hx < 0) i0 = Math.min(i1, gx); else if (hx > 0) i1 = Math.max(i0, gx - 1);
      if (hz < 0) j0 = Math.min(j1, gz); else if (hz > 0) j1 = Math.max(j0, gz - 1);
    }
    return { i: i0, j: j0, w: i1 - i0 + 1, d: j1 - j0 + 1 };
  }
  private dragRect(pd: { from: Cell; to: Cell }): Rect {
    return { i: Math.min(pd.from.i, pd.to.i), j: Math.min(pd.from.j, pd.to.j), w: Math.abs(pd.from.i - pd.to.i) + 1, d: Math.abs(pd.from.j - pd.to.j) + 1 };
  }

  /** What the drag would do to the plan: the new house, an explanation of why not, or null when nothing would change. Pure: the plan itself is untouched. */
  private applyDrag(pd: PaintDrag): { house: House; cells?: string[] } | { error: string } | null {
    const b = pd.before, r = this.dragRect(pd), cells = rectCells(r);
    switch (pd.kind) {
      case 'draw': { const out = drawRoom(b, r, this.floor); return typeof out === 'string' ? { error: out } : { house: out, cells }; }
      case 'move': { const out = reshapeRoom(b, pd.room!, { kind: 'move', di: pd.to.i - pd.from.i, dj: pd.to.j - pd.from.j }); return typeof out === 'string' ? { error: out } : out; }
      case 'resize': { const out = resizeRoom(b, pd.room!, this.resizeRect(pd)); return typeof out === 'string' ? { error: out } : out; }
      case 'erase': {
        const out = eraseRoomCells(b, cells);
        if (out === b) return null;
        return hasFloor(out) ? { house: out } : { error: 'Keep at least one room for your pet.' };
      }
      case 'recolor': {
        // A tap lays the floor in the whole room under it (per-room floors); a drag paints just the tiles it covers.
        const room = pd.moved ? [] : roomAt(b, `${pd.from.i},${pd.from.j}`);
        const out = recolorRoomCells(b, room.length ? room : cells, this.floor);
        if (out) return { house: out };
        return cells.some(c => b.tiles[c] && !b.yard?.[c]) ? null : { error: 'Drag over a room to change its floor.' };
      }
      case 'yard': {
        const out = paintYard(b, cells, this.ground);
        if (out) return { house: out };
        return cells.every(c => b.tiles[c] && !b.yard?.[c]) ? { error: 'Outside tiles go outside the house.' } : null;
      }
      default: { const out = eraseYard(b, cells); return out ? { house: out } : null; }
    }
  }

  /** Live outline while dragging: the room renders the would-be plan, and a ring shows the area (green = fine, red = not allowed / erasing). */
  private previewRect(): void {
    const pd = this.paintDrag;
    if (!pd) return;
    const res = this.applyDrag(pd), ok = !!res && !('error' in res);
    const next = ok ? (res as { house: House }).house : pd.before;
    this.room.plan = next;
    this.room.setHouse(next);
    let shown = rectCells(this.dragRect(pd));
    if (pd.kind === 'move') {
      shown = ok && (res as { cells?: string[] }).cells ? (res as { cells: string[] }).cells : pd.room!.map(c => { const [i, j] = c.split(',').map(Number); return `${i + pd.to.i - pd.from.i},${j + pd.to.j - pd.from.j}`; });
      // The room's furniture rides along live, so the player sees exactly what moves.
      if (pd.layout) { this.room.applyLayout(ok ? this.carried(pd.room!, res as Reshaped, pd.layout).layout : pd.layout); this.afterLayout(); }
      if (pd.moved) this.handles.visible = false;
    }
    if (pd.kind === 'resize') { const r = this.resizeRect(pd); shown = rectCells(r); this.placeHandles(r); }
    const bad = pd.kind === 'erase' || pd.kind === 'lift' || (!!res && 'error' in res);
    this.ringCells(shown, bad ? COL_BAD : COL_OK);
    // Say why while the finger is still down (red ring + reason), or what the drag will do.
    if (res && 'error' in res) this.say(res.error);
    else if (pd.kind === 'resize') { const r = this.resizeRect(pd); this.say(`${r.w} x ${r.d} room · let go to resize`); }
    else if (pd.kind === 'move' && pd.moved) this.say('Let go to move the room and everything in it');
    else if (pd.kind === 'draw' && pd.moved) { const r = this.dragRect(pd); this.say(`${r.w} x ${r.d} room`); }
    this.selLabel.classList.toggle('bad', !!res && 'error' in res);
  }

  /** Drop the drag: validate, then save it as one undoable step. */
  private commitRect(): void {
    const pd = this.paintDrag;
    if (!pd) return;
    this.paintDrag = null;
    try { this.canvas.releasePointerCapture(pd.id); } catch { /* already released */ }
    // Restore the pre-drag plan so saveHouse records exactly one history entry.
    this.room.plan = pd.before;
    this.room.setHouse(pd.before);
    if (pd.layout) { this.room.applyLayout(pd.layout); this.afterLayout(); }
    this.selLabel.classList.remove('bad');
    if ((pd.kind === 'move' || pd.kind === 'resize') && !pd.moved) { this.selectRoom(pd.room!); this.renderTools(); return; }
    const res = this.applyDrag(pd);
    if (!res) { this.ringCells(this.roomSel ?? [], COL_SELECT); this.renderTools(); return; }
    if ('error' in res) {
      toast(res.error); haptics.tick();
      this.ringCells(this.roomSel ?? [], COL_SELECT); this.renderTools();
      return;
    }
    const done = pd.kind === 'move' ? this.commitReshape(pd.room!, res as Reshaped) : this.change(res.house);
    if (!done) { this.selectRoom(this.roomSel); this.renderTools(); return; }
    if (pd.kind === 'draw' || pd.kind === 'move' || pd.kind === 'resize') { this.selectRoom(res.cells ?? null); this.renderTools(); } else this.ring.visible = false;
    if (pd.kind === 'move' || pd.kind === 'resize') { audio.blip(520, .08, .05, 'sine'); haptics.soft(); }
    if (pd.kind === 'draw' && (res.cells?.length ?? 0) > 1) { audio.blip(520, .08, .05, 'sine'); haptics.soft(); }
  }

  private up(e: PointerEvent): void {
    if (this.winDrag && e.pointerId === this.winDrag.id) {
      const p = this.winDrag.p; this.winDrag = null;
      try { this.canvas.releasePointerCapture(e.pointerId); } catch { /* already released */ }
      this.commitWindow(p); return;
    }
    if (this.paintDrag && e.pointerId === this.paintDrag.id) { this.commitRect(); return; }
    if (this.drag && e.pointerId === this.drag.id) this.endDrag(false);
  }

  /** Drop (valid -> settles and is saved; invalid or cancelled -> springs back). */
  private endDrag(cancelled: boolean): void {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    try { this.canvas.releasePointerCapture(d.id); } catch { /* already released */ }
    const room = this.room, key = d.key, cur = { ...room.layoutOf(key) };
    this.tint(COL_SELECT); this.selLabel.classList.remove('bad');
    if (!d.moved) { this.refreshUi(); return; }
    const problem = room.problem(key, cur);
    if (cancelled || problem !== null) {
      const from = room.getPiece(key).position;
      const fx = from.x, fz = from.z;
      room.applyLayout(d.before);
      this.carryRide(key, d.ride);
      this.afterLayout();
      this.startTween({ key, kind: 'spring', dur: 260, fx, fz, fy: LIFT, fr: 0 });
      if (!cancelled) {
        haptics.tick();
        toast(room.problemText(key, cur) ?? 'That does not fit there.');
      }
    } else if (cur.x === d.start.x && cur.z === d.start.z) {
      this.startTween({ key, kind: 'settle', dur: 140, fx: cur.x, fz: cur.z, fy: LIFT, fr: 0 });
    } else {
      this.pushUndo(d.before);
      this.startTween({ key, kind: 'settle', dur: 200, fx: cur.x, fz: cur.z, fy: LIFT, fr: 0 });
      audio.blip(520, .08, .05, 'sine');
      haptics.tick();
      this.rescuePet();
      this.commit();
    }
    this.refreshUi();
  }

  // ------------------------------------------------------------------ actions
  private select(key: PieceKey | null): void {
    this.selected = key;
    this.tint(COL_SELECT);
    if (key) {
      const [w, d] = FOOTPRINT[key];
      this.setRing(w, d);
    }
    this.ring.visible = !!key;
    this.refreshUi();
  }

  private rotate(): void {
    const key = this.selected;
    if (!key || this.drag || this.busy) return;
    const room = this.room, cur = { ...room.layoutOf(key) };
    const before = room.getLayout();
    const wanted: PieceLayout = { ...cur, face: wrapAngle(cur.face + STEP) };
    let next: PieceLayout | null = room.problem(key, wanted) === null ? wanted : room.nearestFree(key, wanted);
    if (next && Math.hypot(next.x - cur.x, next.z - cur.z) > 1.1) next = null;
    if (!next) { haptics.tick(); toast('No room to turn it here. Try a clearer spot.'); return; }
    const ride = this.rideOf(key);
    this.finishTween();
    room.setPiecePosition(key, next);
    this.carryRide(key, ride);
    this.afterLayout();
    this.pushUndo(before);
    this.setRing(...FOOTPRINT[key]);
    this.startTween({ key, kind: 'turn', dur: 150, fx: cur.x, fz: cur.z, fy: 0, fr: Math.atan2(Math.sin(cur.face - next.face), Math.cos(cur.face - next.face)) });
    this.rescuePet();
    this.commit();
    this.refreshUi();
    haptics.tick();
  }

  private store(): void {
    const key = this.selected;
    if (!key || this.drag || this.busy) return;
    if (CORE_PIECES.has(key)) { toast(`${this.game.data.name} needs the ${PIECE_LABEL[key].toLowerCase()}. Move it instead.`); haptics.tick(); return; }
    const room = this.room, before = room.getLayout();
    this.finishTween();
    room.setPiecePosition(key, { ...before[key]!, placed: false });
    this.pushUndo(before);
    this.select(null);
    this.afterLayout();
    this.rescuePet();
    this.commit();
    audio.blip(380, .09, .05, 'triangle');
    haptics.tick();
  }

  private place(key: PieceKey): void {
    if (this.drag || this.busy) return;
    const room = this.room, before = room.getLayout();
    const want: PieceLayout = { ...DEFAULT_LAYOUT[key] };
    // Prefer the piece's original corner, else the closest free spot to it.
    const spot = room.nearestFree(key, { ...want, placed: true } as PieceLayout, new Set([...MOVABLE_PIECES].filter((k) => room.isPresent(k) && k !== key)));
    if (!spot) { toast('The room is full. Store something first.'); return; }
    this.finishTween();
    room.setPiecePosition(key, { ...spot, placed: true });
    this.pushUndo(before);
    this.afterLayout();
    this.select(key);
    this.startTween({ key, kind: 'drop', dur: 320, fx: spot.x, fz: spot.z, fy: .7, fr: 0 });
    this.rescuePet();
    this.commit();
    this.toggleStorage(false);
    audio.blip(560, .09, .05, 'sine');
    haptics.tick();
  }

  private undo(): void {
    const snap = this.undoStack.pop();
    if (!snap || this.drag) return;
    this.finishTween();
    this.room.applyLayout(snap);
    if (this.selected && !this.room.isPresent(this.selected)) this.select(null);
    else if (this.selected) this.setRing(...FOOTPRINT[this.selected]);
    this.afterLayout();
    this.rescuePet();
    this.commit();
    this.refreshUi();
    haptics.tick();
  }

  private async reset(): Promise<void> {
    if (this.busy || this.drag) return;
    this.busy = true;
    let ok = false;
    try { ok = await confirmDialog('Reset the room?', 'Every piece goes back to its original place. You can still undo.', 'Reset', true); } finally { this.busy = false; }
    if (!ok || !this.active) return;
    const before = this.room.getLayout();
    this.finishTween();
    this.room.applyLayout(this.room.getLayoutDefaults());
    this.settle();
    this.pushUndo(before);
    this.select(null);
    this.afterLayout();
    this.rescuePet();
    this.commit();
  }

  private pushUndo(snapshot: RoomLayout): void {
    this.undoStack.push(snapshot);
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
  }

  // ------------------------------------------------------------------ world sync
  /** Things that live outside the Room but must follow its furniture. */
  private afterLayout(): void {
    const dish = this.room.anchors.bowlDish;
    this.game.bowl.group.position.set(dish.x, .02, dish.z);
  }
  private commit(): void {
    this.game.save.room.layout = this.room.getLayout();
    this.game.persist(true);
  }

  private riding(key: PieceKey, pad = .1): boolean {
    const g = this.game, p = g.pet.root.position;
    return (g.napping || p.y > .05) && this.contains(key, this.room.layoutOf(key), p.x, p.z, pad);
  }
  private rideOf(key: PieceKey): Ride | null {
    if (key === 'rug' || !this.riding(key)) return null;
    const l = this.room.layoutOf(key), p = this.game.pet.root.position, dx = p.x - l.x, dz = p.z - l.z;
    return { lx: dx * Math.cos(l.face) - dz * Math.sin(l.face), lz: dx * Math.sin(l.face) + dz * Math.cos(l.face) };
  }
  private carryRide(key: PieceKey, ride: Ride | null): void {
    if (!ride) return;
    const l = this.room.layoutOf(key), p = this.game.pet.root.position;
    p.x = l.x + ride.lx * Math.cos(l.face) + ride.lz * Math.sin(l.face);
    p.z = l.z - ride.lx * Math.sin(l.face) + ride.lz * Math.cos(l.face);
    this.game.faceYaw(l.face + (this.game.napping ? .3 : 0));
  }
  /**
   * The cat is never left standing inside furniture: it hops to the nearest open floor.
   * While editing, a cat asleep on (or perched on) a piece stays with it; `final` (leaving edit mode) puts an awake perched cat back on the floor.
   */
  private rescuePet(final = false): void {
    const g = this.game, p = g.pet.root.position, room = this.room;
    if (p.y > .05 && !(final && !g.napping)) {
      for (const k of MOVABLE_PIECES) if (k !== 'rug' && room.isPresent(k) && this.contains(k, room.layoutOf(k), p.x, p.z, .1)) return; // on top of a piece
    }
    if (room.blockerAt(p.x, p.z, .1) === null && walkable(room.plan, p.x, p.z, .19)) { if (p.y > .05 && !g.napping) p.y = 0; return; }
    const c = room.nearestOpenFloor(p.x, p.z, .16);
    p.set(c.x, 0, c.z);
    if (!g.napping) g.pet.hop(.3);
  }

  // ------------------------------------------------------------------ visuals
  private tint(color: number): void { for (const m of this.ringMats) m.color.setHex(color); }
  private setRing(w: number, d: number): void {
    const t = .06;
    this.ringFill.scale.set(w, d, 1);
    const place = (i: number, sx: number, sz: number, px: number, pz: number): void => { const e = this.ringEdges[i]; e.scale.set(sx, sz, 1); e.position.set(px, .002, pz); };
    place(0, w, t, 0, -d / 2 + t / 2); place(1, w, t, 0, d / 2 - t / 2);
    place(2, t, d, -w / 2 + t / 2, 0); place(3, t, d, w / 2 - t / 2, 0);
  }
  private startTween(t: Omit<Tween, 't0'>): void {
    this.tween = { ...t, t0: performance.now() };
    this.applyTween(performance.now());
  }
  private finishTween(): void {
    const t = this.tween;
    if (!t) return;
    this.tween = null;
    const l = this.room.layoutOf(t.key);
    if (l) { const g = this.room.getPiece(t.key); g.position.set(l.x, 0, l.z); g.rotation.y = l.face; }
  }
  private applyTween(now: number): void {
    const t = this.tween;
    if (!t) return;
    const k = Math.min(1, (now - t.t0) / t.dur), l = this.room.layoutOf(t.key);
    const g = this.room.getPiece(t.key);
    const e = t.kind === 'turn' ? easeOut(k) : t.kind === 'spring' ? easeOutBack(k) : easeOut(k);
    g.position.x = l.x + (t.fx - l.x) * (1 - e);
    g.position.z = l.z + (t.fz - l.z) * (1 - e);
    g.rotation.y = l.face + t.fr * (1 - easeOut(k));
    g.position.y = t.kind === 'drop' ? t.fy * (1 - easeOutBack(k)) : t.kind === 'turn' ? 0 : t.fy * (1 - easeOut(k));
    g.position.y = Math.max(0, g.position.y);
    if (k >= 1) this.finishTween();
  }

  private toggleStorage(open = !this.storageOpen): void {
    this.storageOpen = open && this.active;
    this.host.classList.toggle('storage-open', this.storageOpen);
    this.btnStorage.classList.toggle('on', this.storageOpen);
    if (this.storageOpen) this.refreshUi();
  }

  /** Re-render the DOM parts that depend on selection / stored pieces / undo. */
  private refreshUi(): void {
    const room = this.room, layout = room.getLayout(), key = this.selected;
    const stored = MOVABLE_PIECES.filter((k) => room.isOwned(k) && layout[k]?.placed === false);
    const placed = MOVABLE_PIECES.filter((k) => room.isPresent(k)).length;
    this.pillCount.textContent = `${placed} pieces`;
    this.selLabel.textContent = key ? PIECE_LABEL[key] : 'Tap a piece to select it';
    if(this.essentials.length)this.selLabel.textContent=`Tap floor to place: ${PIECE_LABEL[this.essentials[0]]}`;
    this.host.classList.toggle('placing',!!this.essentials.length);
    this.sellButton.style.display=this.sale()?'':'none';
    this.selLabel.classList.toggle('none', !key);
    this.btnRotate.disabled = !key;
    this.btnStore.disabled = !key;
    this.btnStore.classList.toggle('dim', !!key && CORE_PIECES.has(key)); // still tappable: explains why it cannot be stored
    this.btnUndo.disabled = !this.undoStack.length;
    this.badge.textContent = String(stored.length);
    this.badge.classList.toggle('show', stored.length > 0);
    this.btnStorage.setAttribute('aria-label', `Storage, ${stored.length} stored`);
    if (!room.house.building) room.house.wallsUp = false; // the Walls picker raises the walls only while blueprinting
    if (room.house.building) this.renderTools(); // keeps the planner status line (tile count) from being overwritten by the furniture label
    this.panelGrid.replaceChildren();
    if (!stored.length) this.panelGrid.append(h('p', { class: 'edit-empty' }, 'Nothing in storage. Store a piece from the room to keep it safe.'));
    for (const k of stored) {
      this.panelGrid.append(h('div', { class: 'edit-card' },
        h('span', { class: 'edit-card-ico', html: STORE_ICON[k] ? sprite('lg', STORE_ICON[k]!) : sprite('sm', 'store') }),
        h('b', null, PIECE_LABEL[k]),
        h('button', { class: 'edit-place', type: 'button', 'aria-label': `Place ${PIECE_LABEL[k]}`, on: { click: () => { audio.click(); this.place(k); } } }, 'Place'),
      ));
    }
  }

  /** Per frame while editing: keep the floor ring on its piece and follow tweens (no allocations). */
  private frame = (now: number): void => {
    if (!this.active) return;
    this.raf = requestAnimationFrame(this.frame);
    this.applyTween(now);
    const key = this.selected;
    if (!key) return;
    const g = this.room.getPiece(key);
    this.ring.position.set(g.position.x, .03, g.position.z);
    this.ring.rotation.y = g.rotation.y;
  };
}

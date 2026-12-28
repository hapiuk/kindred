import { BoxGeometry, BufferGeometry, Color, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group, IcosahedronGeometry, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, Quaternion, SphereGeometry, Vector3, type Material, type Raycaster } from 'three';
import { BACK, DX, DZ, ROWS, bounds, edgeCells, floorEdges, frontDoorKey, plotRadius, roofRects, roomCells, runCentre, segment, windowGroups, type House, type Tile, type WindowGroup } from '../game/house';
import { FLOOR_SPAN, floorTexture, type FloorKind } from './surfaces';
import { GRASS, bladeMaterial, patchLawn, tuftGeometry } from './grass';
import { LANE_PROPS, gardenPlants, laneClear, vergePlants } from './garden';
import { floorMaterial, indoorFloor, isIndoorFloor } from './materials';
import { WindowCurtain, windowInward } from './curtains';
import { JOINERY, Joinery, TILE_SPAN, doorLeaf, flowerBox, picture, porch, roofMaterial } from './dressing';
import { GDEPTH, GROUND, GX0, GZ0, GSIZE, HOLLOW, POND, TRAILHEAD, groundTexture, pondDistance, rnd, trail, trailDistance, woodlandCell } from './ground';
import { textures } from './effects';
import { GardenPond } from './pond';
import { BLOSSOM, HollowAmbience } from './hollow';

/** Forest scenery under public/room/, normalized to these world-space heights on load. */
export const SCENERY_HEIGHTS = {forest_tree_a:1.31,forest_tree_b:1.78,forest_tree_c:1.45,blossom_tree:1.45,hollow_bench:.87,flower_pink:.28,flower_gold:.28,
  flower_lilac:.28,flower_cream:.28,garden_bush:.63,garden_bush_flower:.6,forest_tree_lod:1.31,woodland_pine:2.33,
  woodland_fern:.31,woodland_spire:.58,woodland_stone:.23,garden_hedge:.62,mailbox:1.12,signpost:1.55} as const;
/** Template behind each placement kind that does not share its name with a GLB. */
const TEMPLATE_OF: Record<string,SceneryName> = {blossom:'blossom_tree',bush:'garden_bush',bush_flower:'garden_bush_flower',trailstone:'woodland_stone',hedge:'garden_hedge'};
const treeHeight=(kind:string)=>kind.endsWith('forest_tree_b')?1.78:kind.endsWith('forest_tree_c')||kind.endsWith('blossom')?1.45:1.31;
/** Per-tree canopy hue families (multipliers on the leaf colour): neutral, sun-yellowed, blue-green, russet-tinged. Breaks up the repeat of a few shapes. */
const CANOPY_HUES:[number,number,number][] = [[1,1,1],[1.1,1.05,.82],[.88,.99,1.06],[1.06,.95,.9],[.96,1.03,.94]];
export type SceneryName = keyof typeof SCENERY_HEIGHTS;
export const SCENERY = Object.keys(SCENERY_HEIGHTS) as SceneryName[];
/** The room's motion/IK datum is y=0. Keep slab tops, furniture and grounded cat poses on that same datum. */
export const FLOOR_Y = 0;
const SLAB_DEPTH = .2; // tile slab thickness; its underside is buried in the lawn
/** Roof: eaves sit on the wall cap (walls are 3 m, the cap trim tops out at 3.074), with this pitch and overhang. */
const ROOF_COLOR: Record<House['roof'], [string,string]> = {Berry:['#b5504f','#8d3c3d'],Pine:['#47806c','#326152'],Slate:['#5d6e90','#46546f']};
const ROOF_EAVE = 3.07, ROOF_PITCH = .42, ROOF_OVERHANG = .23;
/**
 * A right-triangle prism (legs 1 x 1 along +x and +y, 0.095 thick): a half gable end, scaled per wing. With `outside` (+1/-1: the
 * face on that z side is outdoors) the inner face is group 0 and the outer face + edges group 1, for an [inside, outside] material pair.
 */
function gableGeometry(outside = 0) {
  const t=.0475, p=[[0,0],[1,0],[0,1]], pos:number[]=[];
  const tri=(a:number[],b:number[],c:number[])=>pos.push(...a,...b,...c);
  const v=(i:number,z:number)=>[p[i][0],p[i][1],z];
  const front=()=>tri(v(0,t),v(1,t),v(2,t)), back=()=>tri(v(0,-t),v(2,-t),v(1,-t));
  if (outside>0) { back(); front(); } else { front(); back(); }
  for(const [a,b] of [[0,1],[1,2],[2,0]]){ tri(v(a,t),v(a,-t),v(b,-t)); tri(v(a,t),v(b,-t),v(b,t)); }
  const geo=new BufferGeometry(); geo.setAttribute('position',new Float32BufferAttribute(pos,3)); geo.computeVertexNormals();
  if (outside) { geo.addGroup(0,3,0); geo.addGroup(3,pos.length/3-3,1); }
  return geo;
}
/** Unit box whose `outside` z face (+1/-1) is group 1 and every other face group 0: an outer-wall piece with [inside, outside] materials. */
function skinBox(outside: number) {
  const g=new BoxGeometry(), idx=Array.from(g.index!.array), face=(f:number)=>idx.slice(f*6,f*6+6); // px nx py ny pz nz
  g.setIndex([...face(0),...face(1),...face(2),...face(3),...face(outside>0?5:4),...face(outside>0?4:5)]);
  g.clearGroups(); g.addGroup(0,30,0); g.addGroup(30,6,1);
  return g;
}
/** One instanced mesh layer of a scenery kind: geometry+material are SHARED with the loaded template (or the primitive fallback). */
type Part = {geo:BufferGeometry; mat:Material; m:Matrix4; amp:number; hue?:boolean};
/** One placement. `rot` overrides the random yaw and `len` stretches the template along its local x (hedge runs). */
type Plant = {kind:string; x:number; y:number; z:number; s:number; seed:number; rot?:number; len?:number};
/** Modular dollhouse. All repeated parts share buffers and materials, including the clock-driven view. */
export class HouseView {
  readonly group = new Group();
  private cube = new BoxGeometry();
  private ball = new SphereGeometry(.5, 9, 7);
  private pane = new PlaneGeometry();
  private views = [0,1].map(side=>{
    const plane=new PlaneGeometry(), uv=plane.attributes.uv;
    for(let i=0;i<uv.count;i++)uv.setX(i,(uv.getX(i)+side)/2);
    return plane;
  });
  private materials = new Map<string,Material>();
  private windows: MeshBasicMaterial;
  private walls: Group[] = [];
  private curtains = new Map<string,WindowCurtain>();
  private roof = new Group();
  private gableGeo = gableGeometry();
  private gableSkin = [gableGeometry(1), gableGeometry(-1)];
  private skin = [skinBox(1), skinBox(-1)];
  /** Curtain positions to restore by window key (from the save, and kept across rebuilds). */
  private curtainMemory: Record<string,[number,number]> = {};
  private grid = new Group();
  private garden = new Group();
  readonly pond = new GardenPond();
  readonly hollow = new HollowAmbience();
  private seat = new Group();
  private laneProps = new Group();
  private foundation = new Group();
  building = false;
  preview = false;
  /** Blueprint's Walls picker: walls stand full height (south walls stay cut so the camera sees in), no roof. Set by editmode. */
  wallsUp = false;
  /** `outside`: the outer walls' outside face when the house has an exterior finish (House.exterior); otherwise walls are `wallpaper` both sides. */
  constructor(private wallpaper: MeshStandardMaterial, private outside: MeshStandardMaterial = wallpaper) {
    this.windows = new MeshBasicMaterial({color:'#b9eaff',transparent:true,opacity:.16,depthWrite:false,side:DoubleSide});
    this.garden.name='house-garden';
    // The far ground under everything: the lawn's base colour with the same blade detail as the lawn (grass.ts), so where the painted
    // decal fades out there is no change of grass.
    this.block(this.garden, patchLawn(new MeshStandardMaterial({color:GRASS.base,roughness:.95}),'plain'),0,GROUND-.06,0,120,.1,120);
    // Use actual height separation. A negative slope bias pushed this decal in front
    // of the room floor from the high Blueprint camera and hid the selected surface.
    const lawn=new Mesh(this.pane,patchLawn(new MeshStandardMaterial({map:groundTexture(),transparent:true,depthWrite:false,roughness:.95}),'decal'));
    lawn.rotation.x=-Math.PI/2; lawn.position.set(GX0+GSIZE/2,GROUND,GZ0+GDEPTH/2); lawn.scale.set(GSIZE,GDEPTH,1); lawn.receiveShadow=true;
    lawn.renderOrder=-2; this.garden.add(lawn,this.pond.group,this.hollow.group);
    this.edgeProps();
    this.layout(0);
    this.initTufts();
    this.group.add(this.garden,this.grid,this.roof,this.foundation);
  }
  /** Trunk positions of the forest (wildlife steers around them). */
  treeSpots(): [number,number][] { return this.mass.filter(p=>/tree|blossom|pine/.test(p.kind)).map(p=>[p.x,p.z]); }
  /** Missing assets still get instanced primitives. */
  useScenery(templates: Partial<Record<SceneryName,Group>>) {
    this.templates=templates;
    this.buildMass();
    const bench=templates.hollow_bench;
    if(bench){ // the modelled bench replaces the box placeholder, which stays as the fallback
      for(const c of this.seat.children) c.visible=false;
      const b=bench.clone(); b.rotation.y=Math.PI; this.seat.add(b); // Blender front (+Y) exports to -Z; the seat faces +Z
      const lb=bench.clone(); lb.name='lane-bench'; lb.position.set(LANE_PROPS.bench.x,GROUND,LANE_PROPS.bench.z); lb.rotation.y=LANE_PROPS.bench.face; this.laneProps.add(lb);
    }
    // Modelled mailbox and signpost replace their block fallbacks.
    for(const name of ['mailbox','signpost'] as const){
      const tpl=templates[name], spot=this.laneProps.getObjectByName(name);
      if(!tpl || !spot) continue;
      for(const c of spot.children) c.visible=false;
      spot.add(tpl.clone());
    }
  }
  private templates: Partial<Record<SceneryName,Group>> = {};
  private level = -1;
  private mass: Plant[] = [];
  private massMeshes: InstancedMesh[] = [];
  /** Plan-dependent garden decorations (flower beds, hedges, stepping stones): rebuilt with the plan, separately from the forest. */
  private gardenMass: Plant[] = [];
  private gardenMeshes: InstancedMesh[] = [];
  private gardenSig = '';
  private bushGeo = new SphereGeometry(.5,6,4);
  private trunkGeo = new CylinderGeometry(.32,.54,1,6,1,true);
  private rockGeo = new IcosahedronGeometry(.5,0);
  private stemGeo = new CylinderGeometry(.5,.5,1,6);
  private capGeo = new SphereGeometry(.5,8,4,0,Math.PI*2,0,Math.PI/2);
  private crownGeo = new SphereGeometry(.5,6,4);
  /** Stepping stone: a smooth, slightly irregular cream slab (the same stone as the Path tile's painted stones). */
  private stepGeo = (()=>{
    const g=new SphereGeometry(.5,16,6,0,Math.PI*2,0,Math.PI/2), p=g.attributes.position;
    for(let i=0;i<p.count;i++){
      const x=p.getX(i), y=p.getY(i), z=p.getZ(i), a=Math.atan2(z,x), k=1+.09*Math.sin(3*a+.7)+.05*Math.cos(5*a);
      p.setXYZ(i,x*k*.4,Math.min(y,.32)*.12-.012,z*k*.3); // flat top, rounded rim, sunk 1 cm
    }
    g.computeVertexNormals(); return g;
  })();
  private lodMaterials = new Map<string,MeshStandardMaterial>();
  private blossomMat(src:MeshStandardMaterial) { const key='blossom-leaf'; if(!this.materials.has(key)){ const c=src.clone(); c.color.set('#f2a6c4'); this.materials.set(key,c); } return this.materials.get(key) as MeshStandardMaterial; }
  private tuftGeo = tuftGeometry();
  private longTurfGeo = tuftGeometry(true);
  private groveShade = new MeshBasicMaterial({map:textures.shadow(),transparent:true,depthWrite:false,opacity:.56});
  private tufts!: InstancedMesh;
  private tuftBloom!: InstancedMesh;
  private edgeL = new Group();
  private edgeR = new Group();
  private color(c:string) { if(!this.materials.has(c)) this.materials.set(c,new MeshStandardMaterial({color:c})); return this.materials.get(c)!; }
  private plant(kind:string,x:number,z:number,s:number,seed?:number,y=0,rot?:number,len?:number) {
    if(Math.abs(x-POND[0])<2.7 && Math.abs(z-POND[1])<2.2 && pondDistance(x,z)<1.34+(kind==='shade'?.31:Math.min(.32,s*.23))) return;
    const sd=seed ?? Math.floor((x+40)*131.7+(z+40)*57.3);
    if(kind==='bush' && rnd(sd,13)<.34) kind='bush_flower'; // flowering variant: same footprint, different read
    this.mass.push({kind,x,y,z,s,seed:sd,rot,len});
  }
  /**
   * The forest, hedge and dressing that wrap the plot. Everything here is INSTANCED (one draw call per mesh layer per kind, however many
   * plants). The side and front margins follow the plot, while the winding woodland stays put.
   */
  private layout(level:number) {
    this.level=level; this.mass=[];
    const {maxX:half,maxZ:front}=bounds(level);
    const hollow=(x:number,z:number)=>Math.hypot(x-HOLLOW[0],(z-HOLLOW[1])*1.16);
    // Distant trees retain the previous inexpensive opaque LOD. Near trees get an irregular edge and mixed silhouettes.
    for(let gi=-17;gi<=17;gi++) for(let gj=-19;gj<=15;gj++){
      const {seed:sd,x,z}=woodlandCell(gi,gj);
      const back=z<BACK-1.75, beside=Math.abs(x)>half+1.5+.32*Math.sin(z*1.25), beyond=z>front+2.1+.45*Math.cos(x*.7);
      if(!(back||beside||beyond)) continue;
      if(laneClear(x,z,level)) continue; // the verge and the lane south of the plot stay open
      const td=back && z>HOLLOW[1]-2 ? trailDistance(x,z) : Infinity;
      const pondView=z>=POND[1] && z<=BACK-.6 && Math.abs(x-POND[0]+.4)<1.4;
      if(td<.98 || pondView || pondDistance(x,z)<1.83 || hollow(x,z)<1.94 || Math.hypot(x-HOLLOW[0]+.7,z-HOLLOW[1]+1.56)<1.15) continue;
      const d=Math.hypot(x*.85,z-.9);
      if(d>9 && td>2.55 && rnd(sd,3)>(d>18?.12:d>14?.23:.50)) continue;
      const pick=rnd(sd,4), base=pick<.045?'blossom':pick<.36?'forest_tree_a':pick<.62?'forest_tree_c':'forest_tree_b';
      const near=(Math.abs(x)<half+2.55 && z>BACK-2.45 && z<front+5.2) || td<2.15 || hollow(x,z)<4.6; // the hollow is a close-up destination: no LOD there
      const kind=near ? (pick>.8?'woodland_pine':base) : 'far_'+base;
      const s=Math.min(2.15,(1.05+rnd(sd,5)*.63)*(1+Math.max(0,d-8)*.05));
      this.plant(kind,x,z,s,sd);
      if(near || td<3.5) this.plant('shade',x-.15*s,z-.11*s,s*1.43,sd);
      if(near && rnd(sd,6)<.55){
        const bx=x+(rnd(sd,7)-.5)*1.5, bz=z+.35+rnd(sd,8)*.58;
        if(trailDistance(bx,bz)>.86 && hollow(bx,bz)>1.5) this.plant(rnd(sd,11)<.20?'woodland_fern':'bush',bx,bz,.87+rnd(sd,9)*.67,sd+1);
      }
    }
    const clump=(kind:string,cx:number,cz:number,n:number,spread:number,s0:number,s1:number,tag:number)=>{
      for(let k=0;k<n;k++){ const a=rnd(tag+k,1)*6.283, r=Math.sqrt(rnd(tag+k,2))*spread; this.plant(kind,cx+Math.cos(a)*r,cz+Math.sin(a)*r,s0+rnd(tag+k,3)*(s1-s0),tag*31+k); }
    };
    const daisies=['flower_cream','flower_pink','flower_gold','flower_lilac'];
    // Thick islands behind sparse lawn tufts: match the meadow with an uneven, permeable edge instead of another fence.
    for(let n=0;n<78;n++) {
      const sd=3900+n*21, sg=n%2?1:-1, d=.54+rnd(sd,1)*1.57;
      const x=n<42 ? sg*(half+d) : (rnd(sd,2)*2-1)*(half+1.4);
      const z=n<42 ? BACK-1+rnd(sd,3)*(front-BACK+1.1) : n%2 ? BACK-d : front+d;
      if(z<BACK && trailDistance(x,z)<1.03) continue;
      if(z>front-.3 && Math.abs(x)<half+.6) continue; // the south front is the verge hedge and the lane (garden.ts)
      const f=rnd(sd,4);
      clump(f<.42?'turf':'sedge',x,z,3+Math.floor(rnd(sd,5)*5),.42,.52,1.46,sd);
      if(d>1.1 && f<.38) { this.plant('bush',x,z,.83+rnd(sd,6)*.88,sd); this.plant('shade',x,z,1.4,sd+1); }
      else if(f<.65) clump('woodland_fern',x,z,2,.32,.68,1.18,sd+6);
      else if(f<.75) this.plant(n%3?'woodland_stone':'rock',x,z,.62+rnd(sd,7)*.83,sd);
      else clump(n%4===1?'woodland_spire':daisies[n%4],x,z,3,.26,.71,1.12,sd+2);
    }
    // Uneven stone fragments and low verge plants guide the eye into the first bend without revealing the hollow.
    for(let n=5;n<trail.length-2;n+=6){
      const [x,z]=trail[n], [nx,nz]=trail[n+1], [px,pz]=trail[n-1];
      const len=Math.hypot(nx-px,nz-pz), dx=(nz-pz)/len, dz=(px-nx)/len, sd=5600+n;
      const fragment=rnd(sd,1);
      if(fragment>.16) this.plant(fragment>.49?'trailstone':'trailchip',x+dx*(rnd(sd,2)-.5)*.24,z+dz*(rnd(sd,2)-.5)*.24,.65+rnd(sd,3)*.6,sd);
      for(const s of [-1,1]){
        const r=s*(.57+rnd(sd,s+6)*.42), bx=x+dx*r, bz=z+dz*r;
        clump(n%2?'turf':'sedge',bx,bz,3,.2,.64,1.12,sd+s*325);
        if(n%4===1) clump(n%3?'woodland_fern':'mush',bx,bz,2,.21,.72,1.13,sd+s*42);
      }
    }
    // Anchored edge clusters rather than evenly spaced pebbles down the tread.
    for(const [x,z,s] of [[-.85,-5.46,.67],[2.62,-6.76,.9],[-.47,-8.51,.8],[-3.3,-10.84,.89],[.48,-11.76,1.02]]) {
      if(trailDistance(x,z)<.80) continue;
      this.plant('woodland_stone',x,z,s);
      this.plant('rock',x-.29,z+.18,s*.52);
    }
    this.plant('blossom',BLOSSOM[0],BLOSSOM[1],2.12,917);
    this.plant('shade',BLOSSOM[0]-.13,BLOSSOM[1]-.11,3.35,917);
    this.plant('shade',HOLLOW[0]-.05,HOLLOW[1]-.6,1.25,918); // grounds the bench
    for(let n=0;n<12;n++) {
      const a=(n*.173+.1)*Math.PI, r=1.05+rnd(n,83)*.67;
      const x=HOLLOW[0]+Math.cos(a)*r, z=HOLLOW[1]+Math.sin(a)*r;
      if(trailDistance(x,z)>.61) clump(n%3===0?'woodland_spire':daisies[n%4],x,z,3,.32,.78,1.22,7010+n*41);
    }
    for(const [dx,dz,s] of [[-1.25,-.55,1.55],[1.25,-.42,1.67],[1.53,.37,.84],[-.84,.97,.68]]) this.plant('woodland_stone',HOLLOW[0]+dx,HOLLOW[1]+dz,s);
    for(const p of vergePlants(level)) this.plant(p.kind,p.x,p.z,p.s,p.seed,p.y,p.rot,p.len);
    // Edge props follow the plot edge.
    this.edgeL.position.x=-(half+.8); this.edgeR.position.x=half+.75;
    this.buildMass();
  }
  /** (Re)creates every instanced layer from the placement list, using the loaded templates when there are any, primitives otherwise. */
  private buildMass() { this.massMeshes=this.instance(this.mass,this.massMeshes); this.gardenMeshes=this.instance(this.gardenMass,this.gardenMeshes,'garden:'); }
  private instance(plants:Plant[],old:InstancedMesh[],prefix='scenery:'):InstancedMesh[] {
    for(const m of old){ m.removeFromParent(); m.dispose(); }
    const meshes:InstancedMesh[]=[];
    const by=new Map<string,Plant[]>();
    const add=(p:Plant)=>{ if(!by.has(p.kind)) by.set(p.kind,[]); by.get(p.kind)!.push(p); };
    for(const p of plants) add(p);
    const pos=new Vector3(), scl=new Vector3(), q=new Quaternion(), up=new Vector3(0,1,0), mat=new Matrix4(), col=new Color();
    for(const [kind,list] of by) for(const part of this.parts(kind)){
      const im=new InstancedMesh(part.geo,part.mat,list.length);
      im.name=`${prefix}${kind}`;
      list.forEach((p,n)=>{
        q.setFromAxisAngle(up,p.rot ?? rnd(p.seed,1)*Math.PI*2);
        scl.set(p.len ?? p.s*(.9+rnd(p.seed,2)*.2),p.s,p.len ? p.s : p.s*(.9+rnd(p.seed,10)*.2));
        pos.set(p.x,GROUND+p.y,p.z);
        mat.compose(pos,q,scl).multiply(part.m); im.setMatrixAt(n,mat);
        const a=part.amp; col.setRGB(1+(rnd(p.seed,5)-.5)*a,1+(rnd(p.seed,6)-.5)*a*.7,1+(rnd(p.seed,7)-.5)*a);
        if(part.hue){ const h=CANOPY_HUES[Math.floor(rnd(p.seed,14)*CANOPY_HUES.length)]; col.r*=h[0]; col.g*=h[1]; col.b*=h[2]; }
        im.setColorAt(n,col);
      });
      im.castShadow=false; im.receiveShadow=false; // far outside the shadow map; skipping it keeps the shadow pass cheap
      this.garden.add(im); meshes.push(im);
    }
    return meshes;
  }
  /** Instanced layers for one kind: the shared GLB template meshes when loaded, else shared primitives (the existing fallback pattern). */
  private parts(kind:string):Part[] {
    const M=(c:string,x:number,y:number,z:number,w:number,h:number,d:number,geo:BufferGeometry,amp:number):Part=>({geo,mat:this.color(c),m:new Matrix4().compose(new Vector3(x,y,z),new Quaternion(),new Vector3(w,h,d)),amp});
    if(kind==='shade'){
      const m=new Matrix4().makeRotationX(-Math.PI/2); m.setPosition(0,.004,0);
      return [{geo:this.pane,mat:this.groveShade,m,amp:0}];
    }
    if(kind.startsWith('far_')){
      const base=kind.slice(4), H=treeHeight(base);
      const leaf=base==='blossom'?'#e79ab8':base==='forest_tree_a'?'#598861':'#84a85b';
      const tpl=this.templates.forest_tree_lod;
      if(tpl){
        const out:Part[]=[];
        const size=new Matrix4().makeScale(H/1.31,H/1.31,H/1.31);
        tpl.updateMatrixWorld(true);
        tpl.traverse(o=>{
          if(!(o instanceof Mesh)) return;
          const bark=o.name==='Bark', color=bark?'#8f6145':leaf;
          if(!this.lodMaterials.has(color)) this.lodMaterials.set(color,new MeshStandardMaterial({color,vertexColors:true,roughness:.91}));
          out.push({geo:o.geometry,mat:this.lodMaterials.get(color)!,m:size.clone().multiply(o.matrixWorld),amp:bark?.1:.16,hue:!bark && base!=='blossom'});
        });
        return out;
      }
      return [M('#8f6145',0,.3*H,0,.14*H,.6*H,.14*H,this.trunkGeo,.1),
        M(leaf,0,.68*H,0,H,.85*H,H,this.crownGeo,.4)];
    }
    const own=this.templates[TEMPLATE_OF[kind] ?? kind as SceneryName];
    const tpl=own ?? (kind==='blossom' ? this.templates.forest_tree_c : undefined); // blossom falls back to a recoloured broadleaf
    if(tpl){
      tpl.updateMatrixWorld(true); const out:Part[]=[];
      tpl.traverse(o=>{
        if(!(o instanceof Mesh)) return;
        let mat=o.material as MeshStandardMaterial; const bark=mat.name==='Bark';
        if(kind==='blossom' && !bark && !own) mat=this.blossomMat(mat);
        const m=o.matrixWorld.clone();
        if(kind==='trailstone') m.premultiply(new Matrix4().makeScale(1,.18,.86));
        const tree=/^(forest_tree_[abc])$/.test(kind);
        out.push({geo:o.geometry,mat,m,amp:bark?.1:tree?.14:kind==='blossom'||kind.startsWith('bush')?.18:kind.startsWith('flower')?.12:kind==='hedge'?.08:kind==='mailbox'||kind==='signpost'?0:.4,hue:tree && !bark});
      });
      return out;
    }
    const H=treeHeight(kind);
    switch(kind){
      case 'forest_tree_a': case 'forest_tree_b': case 'forest_tree_c': case 'blossom': return [
        M('#8f6145',0,.32*H,0,.12*H,.64*H,.12*H,this.trunkGeo,.1),
        M(kind==='blossom'?'#e79ab8':kind==='forest_tree_a'?'#598861':'#84a85b',0,.65*H,0,.85*H,.75*H,.85*H,this.ball,.35)];
      case 'flower_pink': case 'flower_gold': case 'flower_lilac': case 'flower_cream': {
        const c={flower_pink:'#e46a8a',flower_gold:'#f2c14e',flower_lilac:'#b57edc',flower_cream:'#f3ecd0'}[kind];
        return [M('#4c7a45',0,.12,0,.03,.24,.03,this.cube,.1),M(c,0,.25,0,.14,.14,.14,this.ball,.1)];
      }
      case 'woodland_pine': return [M('#805b45',0,.6,0,.24,1.3,.24,this.trunkGeo,.16),M('#507852',0,1.25,0,1.25,1.8,1.22,this.crownGeo,.28)];
      case 'woodland_fern': return [M('#8cad62',0,0,0,1,1,1,this.longTurfGeo,.45)];
      case 'sedge': return [{geo:this.longTurfGeo,mat:bladeMaterial(GRASS.tints[0]),m:new Matrix4(),amp:.22}];
      case 'turf': return [{geo:this.tuftGeo,mat:bladeMaterial(GRASS.tints[1]),m:new Matrix4(),amp:.22}];
      case 'hedge': return [M('#4f8453',0,.3,0,1,.6,.5,this.bushGeo,.12)];
      case 'gardenstone': return [M('#ddd0ae',0,0,0,1,1,1,this.stepGeo,.14)];
      case 'woodland_spire': return [M('#699154',0,.23,0,.034,.44,.034,this.stemGeo,.1),M('#b985b6',0,.43,0,.14,.24,.14,this.ball,.2)];
      case 'bush': case 'bush_flower': return [M('#4f8453',0,.24,0,1,.75,.9,this.bushGeo,.4)];
      case 'woodland_stone': case 'rock': return [M('#9a9b90',0,.12,0,.64,.46,.56,this.rockGeo,.25)];
      case 'trailstone': return [M('#b5aa93',0,.015,0,.58,.05,.43,this.rockGeo,.24)];
      case 'trailchip': return [M('#a9a492',0,.022,0,.41,.075,.26,this.rockGeo,.34)];
      default: return [M('#f1e6cf',0,.07,0,.06,.14,.06,this.stemGeo,0),M('#d9534f',0,.13,0,.22,.16,.22,this.capGeo,0)];
    }
  }
  /** Familiar garden props and a handmade resting spot in the hollow. */
  private edgeProps() {
    const bird=(g:Group,x:number,z:number,face:number)=>{
      const b=new Group(); b.position.set(x,0,z); b.rotation.y=face; g.add(b);
      this.block(b,'#7a5a43',0,.5,0,.07,1.3,.07);
      this.block(b,'#c4623f',0,1.28,0,.34,.28,.3);
      for(const s of [-1,1]) this.block(b,'#6e3b2b',s*.1,1.5,0,.26,.05,.38).rotation.z=-s*.62;
      this.block(b,'#2a1c16',0,1.28,.155,.08,.08,.02,true);
    };
    const lantern=(g:Group,x:number,z:number)=>{
      const l=new Group(); l.position.set(x,0,z); g.add(l);
      this.block(l,'#7a5f42',0,.75,0,.07,1.8,.07);
      this.block(l,'#7a5f42',.14,1.62,0,.32,.05,.05);
      this.block(l,'#33291f',.3,1.3,0,.2,.04,.2);
      this.block(l,this.glow,.3,1.46,0,.17,.28,.17);
      this.block(l,'#33291f',.3,1.64,0,.22,.05,.22);
    };
    bird(this.edgeL,0,-2.34,Math.PI/2); bird(this.edgeR,0,4.35,-Math.PI/2);
    // The gate onto the lane: a lantern by the hedge gap, the mailbox and a signpost on the verge (garden.ts LANE_PROPS).
    const lp=this.laneProps; lp.name='lane-props'; this.garden.add(lp);
    lantern(lp,LANE_PROPS.lantern.x,LANE_PROPS.lantern.z);
    const mb=new Group(); mb.name='mailbox'; mb.position.set(LANE_PROPS.mailbox.x,GROUND,LANE_PROPS.mailbox.z); mb.rotation.y=LANE_PROPS.mailbox.face; lp.add(mb);
    this.block(mb,'#7a5f42',0,.5,0,.08,1,.08); this.block(mb,'#3f6f8f',0,1.03,0,.24,.2,.36); this.block(mb,'#c4623f',.13,1.1,-.08,.02,.16,.05);
    const sp=new Group(); sp.name='signpost'; sp.position.set(LANE_PROPS.signpost.x,GROUND,LANE_PROPS.signpost.z); sp.rotation.y=LANE_PROPS.signpost.face; lp.add(sp);
    this.block(sp,'#7a5f42',0,.75,0,.09,1.5,.09); this.block(sp,'#c9a273',.28,1.3,0,.56,.15,.04).rotation.z=.06; this.block(sp,'#b88f62',-.26,1.08,0,.5,.14,.04).rotation.z=-.05;
    lantern(this.edgeL,0,3.94);
    lantern(this.garden,TRAILHEAD[0]-.75,TRAILHEAD[1]-.36);
    lantern(this.garden,HOLLOW[0]+1.16,HOLLOW[1]-.66);
    const seat=this.seat; seat.position.set(HOLLOW[0]-.05,GROUND,HOLLOW[1]-.56); seat.rotation.y=-.22;
    this.garden.add(seat);
    for(const x of [-.48,.48]){
      this.block(seat,'#6f5541',x,.20,0,.135,.43,.44);
      this.block(seat,'#6f5541',x,.46,-.21,.08,.62,.072).rotation.x=-.07;
    }
    for(const z of [-.17,0,.17]) this.block(seat,'#aa754e',0,.41,z,1.25,.075,.159);
    this.block(seat,'#bb8a5e',0,.68,-.23,1.21,.14,.065).rotation.x=-.07;
    this.block(seat,'#916040',0,.80,-.24,1.25,.085,.082);
    this.garden.add(this.edgeL,this.edgeR);
  }
  private glow = new MeshBasicMaterial({color:'#ffd98a'});
  /** Grass tufts and tiny blooms on the plot's unbuilt cells: the empty plot reads as a lawn, not bare ground, and the grid stays obvious. Hidden on built tiles. */
  private initTufts() {
    const cap=2*plotRadius(2)*ROWS*2;
    this.tufts=new InstancedMesh(this.tuftGeo,bladeMaterial(),cap);
    this.tuftBloom=new InstancedMesh(this.crownGeo,new MeshStandardMaterial({color:'#ffffff',roughness:.8}),cap);
    for(const m of [this.tufts,this.tuftBloom]){ m.castShadow=false; m.receiveShadow=false; m.count=0; m.frustumCulled=false; this.garden.add(m); }
  }
  private syncTufts(h:House) {
    const pos=new Vector3(), q=new Quaternion(), up=new Vector3(0,1,0), scl=new Vector3(), mat=new Matrix4(), col=new Color();
    const greens=GRASS.tints, blooms=['#f6efd6','#f4c2d3','#f5d36b','#d2b4ea'];
    let nt=0, nb=0;
    const r=plotRadius(h.level);
    for(let i=-r;i<r;i++) for(let j=0;j<ROWS;j++){
      const t=h.tiles[`${i},${j}`];
      if(t && !(t==='Grass' && h.yard?.[`${i},${j}`])) continue; // a painted Grass tile is lawn: same tufts as untouched lawn
      for(let t=0;t<2;t++){
        const sd=Math.abs(i*131+j*17+t*7)+1+(i<0?500:0);
        pos.set((i+.14+rnd(sd,1)*.72)*DX,GROUND,BACK+(j+.14+rnd(sd,2)*.72)*DZ);
        q.setFromAxisAngle(up,rnd(sd,3)*6.283); const s=1.2+rnd(sd,4)*.9; scl.set(s,s*(.8+rnd(sd,5)*.5),s);
        this.tufts.setMatrixAt(nt,mat.compose(pos,q,scl)); this.tufts.setColorAt(nt,col.set(greens[Math.floor(rnd(sd,6)*greens.length)])); nt++;
        if(rnd(sd,7)<.3){
          pos.y=GROUND+.1; scl.setScalar(.04+rnd(sd,8)*.02);
          this.tuftBloom.setMatrixAt(nb,mat.compose(pos,q,scl)); this.tuftBloom.setColorAt(nb,col.set(blooms[Math.floor(rnd(sd,9)*4)])); nb++;
        }
      }
    }
    this.tufts.count=nt; this.tuftBloom.count=nb;
    for(const m of [this.tufts,this.tuftBloom]){ m.instanceMatrix.needsUpdate=true; if(m.instanceColor) m.instanceColor.needsUpdate=true; }
  }
  /** Flower beds, hedges and the stepping stones from the gate to the front door (garden.ts), re-instanced only when they change. */
  private syncGarden(h:House) {
    const list=gardenPlants(h), sig=list.map(p=>`${p.kind}${p.x.toFixed(2)}${p.z.toFixed(2)}`).join('|');
    if(sig===this.gardenSig) return;
    this.gardenSig=sig; this.gardenMass=list.map(p=>({...p,y:p.y+FLOOR_Y-GROUND}));
    this.gardenMeshes=this.instance(this.gardenMass,this.gardenMeshes,'garden:');
  }
  private block(parent:Group, color:string|Material,x:number,y:number,z:number,w:number,h:number,d:number,round=false) {
    if (typeof color==='string' && !this.materials.has(color)) this.materials.set(color,new MeshStandardMaterial({color}));
    const mesh = new Mesh(round?this.ball:this.cube,typeof color==='string'?this.materials.get(color)!:color);
    mesh.position.set(x,y,z); mesh.scale.set(w,h,d); mesh.receiveShadow=true; parent.add(mesh); return mesh;
  }
  /** One shared material per floor type, created on first use: its texture is painted once and used by every tile of that type. */
  private floorMats: Partial<Record<Tile,MeshStandardMaterial>> = {};
  private yardMats: Partial<Record<Tile,MeshStandardMaterial>> = {};
  /** Room floors always get an INDOOR material (older saves' outdoor ids map to the closest one); outside tiles keep the painted ground set. */
  private floorMat(tile:Tile,yard:boolean) {
    if(!yard || isIndoorFloor(tile)) return floorMaterial(indoorFloor(tile));
    // Outside tiles are drawn ON the shared lawn (grass.ts): Grass/Hedge show it as is, Path/Bed lay stones/soil over it, Slate/Clay cover it.
    const overlay=tile==='Grass'||tile==='Hedge' ? null : floorTexture(tile as FloorKind);
    return this.yardMats[tile] ??= patchLawn(new MeshStandardMaterial({map:overlay,vertexColors:true,roughness:tile==='Clay'?.78:tile==='Slate'?.86:.95}),'tile');
  }
  /**
   * All tiles of one type as a SINGLE mesh (one draw call per type, not one per tile). Tops are mapped in WORLD space onto the shared
   * texture, so neighbouring tiles continue the same pattern with no seam, and the pattern only repeats every FLOOR_SPAN tiles. A per-tile
   * vertex-colour tint (about +/-5%) breaks that repeat up further. Slabs touch (no gap); only faces not shared with another tile are emitted.
   */
  private floorMesh(tile:Tile, cells:[number,number][], all:Record<string,Tile>,yard:boolean) {
    const pos:number[]=[], nrm:number[]=[], uv:number[]=[], col:number[]=[], idx:number[]=[];
    const us=1/(FLOOR_SPAN*DX), vs=1/(FLOOR_SPAN*DZ), y0=FLOOR_Y-SLAB_DEPTH, amp=!yard?0:tile==='Slate'||tile==='Clay'?.1:0; // indoor planks/tiles run across cells: a per-cell tint would show every cell edge; lawn-based tiles must match the lawn exactly
    const quad=(p:number[][], n:number[], t:number[][], k:number)=>{
      const base=pos.length/3;
      for(let a=0;a<4;a++){ pos.push(...p[a]); nrm.push(...n); uv.push(...t[a]); col.push(k,k,k); }
      const e1=[p[1][0]-p[0][0],p[1][1]-p[0][1],p[1][2]-p[0][2]], e2=[p[2][0]-p[0][0],p[2][1]-p[0][1],p[2][2]-p[0][2]];
      const facing=(e1[1]*e2[2]-e1[2]*e2[1])*n[0]+(e1[2]*e2[0]-e1[0]*e2[2])*n[1]+(e1[0]*e2[1]-e1[1]*e2[0])*n[2];
      idx.push(...(facing>0?[0,1,2,0,2,3]:[0,2,1,0,3,2]).map(a=>base+a));
    };
    for(const [i,j] of cells){
      const x0=i*DX, x1=x0+DX, z0=BACK+j*DZ, z1=z0+DZ, k=1-amp/2+amp*rnd(i*31+j*17+7,3);
      const tu=(x:number)=>x*us, tv=(z:number)=>1-(z-BACK)*vs;
      quad([[x0,FLOOR_Y,z0],[x0,FLOOR_Y,z1],[x1,FLOOR_Y,z1],[x1,FLOOR_Y,z0]],[0,1,0],[[tu(x0),tv(z0)],[tu(x0),tv(z1)],[tu(x1),tv(z1)],[tu(x1),tv(z0)]],k);
      const side=(dx:number,dz:number)=>{ // slab faces on the outside of the floor only
        if(all[`${i+dx},${j+dz}`]) return;
        const along=dx?[z0,z1]:[x0,x1], fixed=dx?(dx>0?x1:x0):(dz>0?z1:z0), s=dx?vs:us;
        const at=(a:number,y:number):number[]=>dx?[fixed,y,a]:[a,y,fixed];
        const edgeUv=(a:number)=>dx?[tu(fixed),tv(a)]:[tu(a),tv(fixed)]; // garden tiles that lie on the lawn: their edge is lawn too
        if(yard && tile!=='Slate' && tile!=='Clay') return quad([at(along[0],FLOOR_Y),at(along[0],y0),at(along[1],y0),at(along[1],FLOOR_Y)],[dx,0,dz],[edgeUv(along[0]),edgeUv(along[0]),edgeUv(along[1]),edgeUv(along[1])],k);
        quad([at(along[0],FLOOR_Y),at(along[0],y0),at(along[1],y0),at(along[1],FLOOR_Y)],[dx,0,dz],[[along[0]*s,.5],[along[0]*s,.5-SLAB_DEPTH*us],[along[1]*s,.5-SLAB_DEPTH*us],[along[1]*s,.5]],k*.85);
      };
      side(-1,0); side(1,0); side(0,-1); side(0,1);
    }
    const geo=new BufferGeometry();
    geo.setAttribute('position',new Float32BufferAttribute(pos,3)); geo.setAttribute('normal',new Float32BufferAttribute(nrm,3));
    geo.setAttribute('uv',new Float32BufferAttribute(uv,2)); geo.setAttribute('color',new Float32BufferAttribute(col,3)); geo.setIndex(idx);
    const mesh=new Mesh(geo,this.floorMat(tile,yard)); mesh.name=`floor-${tile}${yard ? '-yard' : ''}`; mesh.receiveShadow=true; return mesh;
  }
  rebuild(h: House) {
    if (h.level!==this.level) this.layout(h.level); // forest edge follows the plot as it expands
    this.syncTufts(h);
    this.syncGarden(h);
    for (const wall of this.walls) { wall.removeFromParent(); wall.traverse(o=>{ if(o instanceof Mesh && o.userData.ownGeometry) o.geometry.dispose(); }); }
    this.roof.traverse(o=>{ if(o instanceof Mesh && o.userData.ownGeometry) o.geometry.dispose(); });
    for(const m of this.foundation.children) (m as Mesh).geometry.dispose(); // floor meshes own their geometry; materials/textures are shared and kept
    for (const c of this.curtains.values()) { this.curtainMemory[c.key]=[...c.target]; c.dispose(); }
    this.curtains=new Map(); this.walls=[]; this.roof.clear(); this.grid.clear(); this.foundation.clear();
    this.flap=null; this.flapSpeed=0; this.flapDemand=0;
    const petDoor=h.catFlap&&frontDoorKey(h);
    const r=plotRadius(h.level), half=r*DX, depth=DZ*ROWS, middle=BACK+depth/2;
    const byType=new Map<string,{tile:Tile;yard:boolean;cells:[number,number][]}>();
    for (const [key,tile] of Object.entries(h.tiles)) {
      const [i,j]=key.split(',').map(Number);
      const yard=!!h.yard?.[key], batch=tile+(yard?'-yard':'');
      if(!byType.has(batch)) byType.set(batch,{tile,yard,cells:[]});
      byType.get(batch)!.cells.push([i,j]);
    }
    for (const {tile,cells,yard} of byType.values()) this.foundation.add(this.floorMesh(tile,cells,h.tiles,yard));
    for (let i=-r;i<=r;i++) this.block(this.grid,'#d7c583',i*DX,FLOOR_Y+.01,middle,.019,.010,depth);
    for (let j=0;j<=ROWS;j++) this.block(this.grid,'#d7c583',0,FLOOR_Y+.01,BACK+j*DZ,half*2,.010,.019);
    const trim=JOINERY.trim, roofC=ROOF_COLOR[h.roof];
    const rooms=new Set(roomCells(h));
    const posts=new Set<string>(); // house corners already given a post
    const edges=floorEdges(h), groupAt=new Map<string,WindowGroup>();
    for (const g of windowGroups(h,edges)) for (const k of g.keys) groupAt.set(k,g);
    const skinned=!!h.exterior && this.outside!==this.wallpaper, pair=[this.wallpaper,this.outside];
    for (const [key,kind] of Object.entries(edges)) {
      // A wide window is ONE wall piece spanning its whole run (one frame, one curtain pair), built at its anchor edge.
      const group=kind==='Window' ? groupAt.get(key) : undefined;
      if (group && group.key!==key) continue;
      const cells=group?.w ?? 1, s=segment(key), w=s.width*cells, at=runCentre(group?.keys ?? [key]), wall=new Group();
      this.group.add(wall); this.walls.push(wall);
      wall.name=key; wall.position.set(at.x,0,at.z); wall.rotation.y=s.vertical ? Math.PI/2 : 0;
      const [a,b]=edgeCells(key), before=rooms.has(a), after=rooms.has(b);
      wall.userData = { exterior: before!==after, front: !s.vertical && before && !after, vertical:s.vertical, cells };
      // Everything painted is one mesh per wall; `extra` is what stands proud of it and is put away while the wall is cut down.
      const j=new Joinery(), more=new Joinery(), extra=new Group(); wall.add(extra); wall.userData.extra=extra;
      const box=(c:string|Material,x:number,y:number,a:number,b:number,d=.095)=>{ if(typeof c==='string') j.box(c,x,y,0,a,b,d); else this.block(wall,c,x,y,0,a,b,d); };
      const seed=Math.abs(s.x*37+s.z*91+(s.vertical?500:0)|0)+1;
      // Wall surface: an outer wall of a house with an exterior finish carries it on its outdoor face (local +z when the room is behind).
      const outward=before===after ? 0 : before ? 1 : -1;
      const face=(x:number,y:number,a:number,b:number)=>{
        if (!skinned || !outward) return box(this.wallpaper,x,y,a,b);
        const m=new Mesh(this.skin[outward>0?0:1],pair); m.position.set(x,y,0); m.scale.set(a,b,.095); m.receiveShadow=true; wall.add(m); return m;
      };
      if (kind==='Wall') face(0,1.5,w,3);
      else {
        face(0,2.715,w,.57);
        for (const sign of [-1,1]) box(trim,sign*(w/2-.055),1.215,.11,2.43,.15);
        box(trim,0,2.42,w,.1,.18); box(JOINERY.shade,0,2.475,w+.02,.03,.21);
        if (kind==='Window') {
          face(0,.485,w,.97);
          const view = new Mesh(this.views[s.x<0?0:1],this.windows); view.position.y=1.68; view.scale.set(w-.2,1.47,1); wall.add(view);
          this.mullions(box,trim,w,cells);
          const inward=windowInward(h,key);
          const side=inward ? (s.vertical ? inward.x : inward.z) : 1;
          const curtain=new WindowCurtain(key,wall,w,side,!!inward && !wall.userData.front,cells,cells===3?.3:cells===2?.24:.22);
          curtain.set(this.curtainMemory[key] ?? [0,0]);
          this.curtains.set(key,curtain);
        } else {
          // At crossings the paw plane remains level: show the sill as a 3 mm trim strip.
          box(JOINERY.wood,0,FLOOR_Y-.015,w,.036,.21);
          if(key===petDoor) {
            // A real opening under the panel, not a decal. Both faces have brass hardware.
            const leaf='#426960', brass='#efbc67', edge='#254c46';
            box(leaf,0,1.62,.88,1.54,.092);
            for(const side of [-1,1]) {
              box(leaf,side*.392,.425,.096,.85,.092);
              box(trim,side*.36,.425,.05,.85,.13);
              box(edge,side*.187,1.77,.32,.92,.105);
              box(leaf,side*.187,1.77,.266,.85,.116);
              this.block(wall,brass,.31,1.12,side*.083,.103,.103,.103,true);
            }
            box(trim,0,.867,.77,.063,.145);
            const hinge=this.flap=new Group(); hinge.name='Cat flap'; hinge.position.y=.825; wall.add(hinge);
            this.block(hinge,'#a86b42',0,-.402,0,.65,.795,.033);
            this.block(hinge,brass,0,-.04,0,.65,.07,.05);
            this.block(hinge,edge,0,-.773,0,.65,.05,.044);
            this.block(hinge,brass,0,-.46,0,.17,.145,.053,true);
            for(let i=-1;i<=1;i++) this.block(hinge,brass,i*.091,-.32-Math.abs(i)*.032,0,.067,.086,.049,true);
          } else {
            // Standing open. An outside door is painted like the front door, a room door like the joinery; it steps aside for the camera.
            const leaf=doorLeaf(.84,2.3,outward?JOINERY.door:trim,outward?JOINERY.doorDark:JOINERY.shade);
            leaf.position.set(-w/2+.12,.02,0); leaf.rotation.y=outward>0?1.42:-1.42; wall.add(leaf); wall.userData.leaf=leaf;
          }
        }
      }
      if (kind!=='Door') { box(trim,0,.075,w,.15,.135); box(JOINERY.shade,0,.158,w,.022,.118); }
      box(trim,0,3,w,.075,.17); box(trim,0,2.945,w,.05,.135); box(JOINERY.shade,0,3.055,w,.038,.135); // cornice
      for (const f of outward ? [-outward] : [-1,1]) if (kind==='Wall' && rnd(seed,f+9)<.5) extra.add(picture(more,seed*3+f,f));
      if (outward) {
        const z=outward*.062;
        if (kind!=='Door') more.box(JOINERY.stone,0,.1,z,w,.24,.05).box(JOINERY.stoneDark,0,.225,z*1.06,w,.03,.056);
        more.box(trim,0,2.87,z,w,.14,.04);
        if (kind==='Window') {
          more.box(trim,0,2.5,z*1.2,w+.04,.13,.07).box(JOINERY.shade,0,2.575,z*1.35,w+.1,.035,.11);
          if (cells>1 || rnd(seed,31)<.75) flowerBox(more,w,outward,seed);
        } else if (key===frontDoorKey(h)) extra.add(porch(more,w,outward,roofC[0],roofC[1]));
        // a post where two outer walls meet at a corner
        const [ci,cj]=key.split(',').map(Number);
        for (const end of [-1,1]) {
          const vi=ci+(s.vertical||end<0?0:cells), vj=cj+(s.vertical&&end>0?cells:0), v=`${vi},${vj}`;
          const across=s.vertical ? [`${vi-1},${vj},0`,`${vi},${vj},0`] : [`${vi},${vj-1},1`,`${vi},${vj},1`];
          if (posts.has(v) || !across.some(k=>edges[k])) continue;
          posts.add(v); j.box(trim,(s.vertical?-1:1)*end*w/2,1.5,0,.17,3.02,.17); // local x runs north on a turned wall
        }
      }
      const body=j.mesh(), proud=more.mesh(); if(body) wall.add(body); if(proud) extra.add(proud);
    }
    if (rooms.size) this.buildRoof(h);
  }
  /**
   * Glazing bars and sill for a window `cells` wide. 1: the original cross. 2: three equal lights under a high transom. 3: a big
   * picture window - one wide fixed light between two narrow casements with their own transoms - on a deeper sill.
   */
  private mullions(box:(c:string,x:number,y:number,a:number,b:number,d?:number)=>void,trim:string,w:number,cells:number) {
    if (cells<=1) { box(trim,0,1.69,.042,1.43,.065); box(trim,0,1.71,w-.22,.042,.065); box(trim,0,.98,w,.085,.22); return; }
    if (cells===2) {
      for (const s of [-1,1]) box(trim,s*w/6,1.69,.05,1.43,.07);
      box(trim,0,2.05,w-.22,.042,.065);
    } else {
      const post=w/2-.6, light=.6-.11-.03;
      for (const s of [-1,1]) { box(trim,s*post,1.69,.065,1.43,.08); box(trim,s*(post+.03+light/2),2.0,light,.042,.065); }
    }
    box(trim,0,.98,w+.06,.085,cells===3?.3:.24);
  }
  /**
   * The roof, built per rectangle of floor (one gable each: a square house gets one roof, an L or a room+corridor+room gets one per
   * wing) so it always sits ON the walls - eaves on the wall tops, gable ends filled in - instead of one box over the whole bounding
   * rectangle floating over lawn. Every part is tagged `front` when it is on the camera side of its ridge: the inside views cut those
   * away and keep the back half, so the roof still reads as attached to the house while you look in (owner: "the roof isn't attached
   * when inside the house"). The underside is boarded so the kept half reads as a ceiling from inside.
   */
  private buildRoof(h: House) {
    const [color,batten]=ROOF_COLOR[h.roof], under='#b98a5e';
    let chimney=false;
    this.roof.position.set(0,0,0); this.roof.rotation.set(0,0,0);
    for (const r of roofRects(h)) {
      const x0=r.i*DX, x1=(r.i+r.w)*DX, z0=BACK+r.j*DZ, z1=BACK+(r.j+r.d)*DZ, W=x1-x0, D=z1-z0;
      const alongX=(W>=D)!==h.turned; // ridge along the long side; Rotate roof flips every wing
      const span=alongX?D:W, length=alongX?W:D, half=span/2, rise=half*ROOF_PITCH, run=half+ROOF_OVERHANG;
      const part=new Group(); part.name=`roof-${r.i},${r.j},${r.w}x${r.d}`;
      // Local frame: x across the ridge, z along it. Turned so local -x is always the BACK (north or west) side.
      part.position.set((x0+x1)/2,ROOF_EAVE,(z0+z1)/2); part.rotation.y=alongX?-Math.PI/2:0;
      this.roof.add(part);
      const angle=Math.atan(ROOF_PITCH), L=run*Math.hypot(1,ROOF_PITCH), T=.14;
      // Along-ridge pieces: one for an X ridge (its front is the whole south slope), two halves for a Z ridge (front = south half).
      const pieces:[number,number,boolean][] = alongX ? [[0,length+2*ROOF_OVERHANG,false]] : [[-(length/2+ROOF_OVERHANG)/2,length/2+ROOF_OVERHANG,false],[(length/2+ROOF_OVERHANG)/2,length/2+ROOF_OVERHANG,true]];
      for (const side of [-1,1]) for (const [zc,len,southHalf] of pieces) {
        const slope=new Group(); slope.rotation.z=-side*angle; slope.position.set(0,rise,zc); part.add(slope);
        // x ridge: local +x maps to world +z (south) -> side +1 is the front slope. z ridge: front = the south half of both slopes.
        slope.userData.front = alongX ? side>0 : southHalf;
        const tile=new BoxGeometry(L,T,len), at=tile.attributes.position, uv=tile.attributes.uv; // tiles laid in courses down the slope
        for(let k=0;k<uv.count;k++) uv.setXY(k,at.getZ(k)/TILE_SPAN,-side*at.getX(k)/TILE_SPAN);
        const slab=new Mesh(tile,roofMaterial(color)); slab.position.set(side*L/2,T/2,0); slab.receiveShadow=true; slab.userData.ownGeometry=true; slope.add(slab);
        const edge=new Joinery().box(JOINERY.trim,side*(L-.012),T/2-.02,0,.05,T+.06,len+.02); // fascia along the eaves, bargeboards up the gables
        for(const e of alongX ? [-1,1] : [southHalf?1:-1]) edge.box(JOINERY.trim,side*L/2,T/2-.015,e*(len/2+.012),L,T+.05,.045);
        slope.add(edge.mesh()!);
        this.block(slope,under,side*(L/2-.04),-.012,0,L-.12,.024,len-.06); // boarded underside: the ceiling seen from inside
      }
      for (const [zc,len,southHalf] of pieces) { // rounded ridge tiles
        const ridge=new Joinery(), n=Math.max(2,Math.round(len/.3)); for(let k=0;k<n;k++) ridge.box(k%2?batten:color,0,rise+.125,zc-len/2+(k+.5)*len/n,.17,.075,len/n+.012);
        const m=ridge.mesh()!; m.userData.front=southHalf; part.add(m);
      }
      if(!chimney && length>2.5) { // one chimney, on the back slope of the first wing
        chimney=true; const cx=-half*.52, cz=alongX?length*.27:-length*.27, base=rise*(1-.52)-.1, c=new Joinery(), top=rise+.62;
        c.box('#a45c4a',0,(base+top)/2,0,.4,top-base,.4);
        for(let y=base+.09,k=0;y<top-.04;y+=.085,k++) for(const s of [-1,1]) for(const q of [-1,0,1]) { const o=(q+(k%2?.25:-.1))*.135; if(Math.abs(o)<.17) c.box(k*3+q&1?'#b86a55':'#93503f',o,y,s*.198,.118,.066,.02).box(k*3+q&2?'#b86a55':'#93503f',s*.198,y,o,.02,.066,.118); }
        c.box(JOINERY.stone,0,top+.02,0,.5,.07,.5).box('#8a4a3b',-.09,top+.13,0,.13,.17,.13).box('#8a4a3b',.09,top+.11,0,.13,.13,.13);
        const m=c.mesh()!; m.position.set(cx,0,cz); m.userData.front=false; m.castShadow=true; part.add(m);
      }
      // Gable ends fill the triangle between the end walls and the roof, half by half, in the wall material.
      for (const end of [-1,1]) for (const side of [-1,1]) {
        const skinned=!!h.exterior && this.outside!==this.wallpaper; // gable ends are outer walls: outside finish on the outdoor face
        const tri=skinned ? new Mesh(this.gableSkin[end>0?0:1],[this.wallpaper,this.outside]) : new Mesh(this.gableGeo,this.wallpaper); tri.receiveShadow=true;
        tri.position.set(0,0,end*length/2); tri.scale.set(side*half,rise,1); part.add(tri);
        tri.userData.front = alongX ? side>0 : end>0;
        if(side>0 && rise>.5) { // a small round window up in the gable
          const eye=new Joinery().blob(JOINERY.trim,0,rise*.42,end*(length/2+.05),.44,.44,.07,16).blob('#7fa9bf',0,rise*.42,end*(length/2+.07),.33,.33,.06,16).box(JOINERY.trim,0,rise*.42,end*(length/2+.09),.34,.03,.03).box(JOINERY.trim,0,rise*.42,end*(length/2+.09),.03,.34,.03);
          const m=eye.mesh()!; m.userData.front=tri.userData.front; part.add(m);
        }
      }
    }
  }
  /** How much of a window its curtains cover, 0..1 (window anchor key). */
  curtainClosure(key:string) { return this.curtains.get(key)?.coverage ?? 0; }
  /** Left/right panel positions of one window's curtains. */
  curtainPanels(key:string): [number,number]|null { const c=this.curtains.get(key); return c ? [...c.closed] : null; }
  curtain(key:string) { return this.curtains.get(key) ?? null; }
  /** Every window's curtain position, for the save (only windows that exist; fully open ones are left out). */
  curtainState(): Record<string,[number,number]> {
    const out: Record<string,[number,number]> = {};
    for (const c of this.curtains.values()) if (c.target[0]>.001 || c.target[1]>.001) out[c.key]=[+c.target[0].toFixed(3),+c.target[1].toFixed(3)];
    return out;
  }
  /** Restore saved curtain positions (sanitised: unknown keys are kept for windows built later, values clamped). */
  restoreCurtains(saved?: Record<string,[number,number]>) {
    this.curtainMemory={};
    for (const [k,v] of Object.entries(saved ?? {}).slice(0,64)) if (Array.isArray(v) && /^-?\d+,-?\d+,[01]$/.test(k)) this.curtainMemory[k]=[Math.min(1,Math.max(0,+v[0]||0)),Math.min(1,Math.max(0,+v[1]||0))];
    for (const c of this.curtains.values()) c.set(this.curtainMemory[c.key] ?? [0,0]);
  }
  /** Daylight reaching the rooms: 1 minus the curtain coverage, averaged over the windows that light the room, weighted by width. */
  get daylight() {
    let total=0, count=0;
    for(const curtain of this.curtains.values()) if(curtain.lightsRoom) { total+=curtain.coverage*curtain.cells; count+=curtain.cells; }
    return count ? 1-total/count : 1;
  }
  pickCurtain(ray:Raycaster) {
    let best:{curtain:WindowCurtain;side:number;distance:number;grab:number}|null=null;
    for(const curtain of this.curtains.values()) {
      const hit=curtain.pick(ray);
      if(hit && (!best || hit.distance<best.distance)) best={curtain,...hit};
    }
    return best;
  }
  private flap:Group|null=null;
  private flapSpeed=0;
  private flapDemand=0;
  pushFlap(direction:number,contact:number){ this.flapDemand=-direction*contact*1.51; }
  get flapAngle(){ return this.flap?.rotation.x??0; }
  update(target: Vector3, edit: boolean, dt: number, eye?:Vector3) {
    if(this.flap) {
      const hinge=this.flap.rotation;
      // Fast on contact, lightly underdamped as it swings back to the sill.
      const w=this.flapDemand?29:10;
      for(let t=0;t<dt;t+=.008){
        const step=Math.min(.008,dt-t);
        this.flapSpeed+=((this.flapDemand-hinge.x)*w*w-this.flapSpeed*w*1.5)*step;
        hinge.x+=this.flapSpeed*step;
      }
      this.flapDemand=0;
    }
    this.grid.visible=this.building && !this.preview;
    // In Home, cut a corridor as wide as the frame between the eye and the cat,
    // including the near half of the roof whenever the camera looks through it.
    const vx=(eye?.x??target.x)-target.x, vz=(eye?.z??target.z+5)-target.z;
    const length=Math.max(.001,Math.hypot(vx,vz)), nx=vx/length,nz=vz/length;
    this.roof.visible=(this.preview || (!this.building && !edit)) && !this.wallsUp;
    if(this.roof.visible) for(const part of this.roof.children) for(const piece of part.children) {
      const c=Math.cos(part.rotation.y),s=Math.sin(part.rotation.y), {x,z}=piece.position;
      const depth=(part.position.x+x*c+z*s-target.x)*nx+(part.position.z+z*c-x*s-target.z)*nz;
      piece.visible=this.preview || (eye ? depth<-.35 || depth>length+2 : !piece.userData.front);
    }
    for (const wall of this.walls) {
      const {exterior,front,vertical}=wall.userData;
      const dx=wall.position.x-target.x,dz=wall.position.z-target.z;
      const depth=dx*nx+dz*nz, offset=Math.abs(dx*nz-dz*nx);
      const cut=eye ? depth>.02 && depth<length+1 && offset<2.1 && ((vertical?dx*nx:dz*nz)>0 || offset<.8)
        : front || (!exterior && (vertical ? Math.abs(dx)<.7 : dz>0));
      // Keep the hinged panel intact during the crossing itself.
      const crossing=wall===this.flap?.parent && Math.abs(dx)<.44 && Math.abs(dz)<.64;
      const height=this.preview ? 1 : this.wallsUp ? (front ? .07 : 1) : this.building ? .12 : edit ? .07 : cut&&!crossing ? .035 : 1;
      const {extra,leaf}=wall.userData as {extra?:Group;leaf?:Mesh};
      if(extra) extra.visible=wall.scale.y>.5;
      if(leaf) leaf.visible=wall.scale.y>.5 && (this.preview || this.wallsUp || !eye || depth<-.25); // an open door never stands between you and the cat
      wall.scale.y=edit || this.preview || this.building || !eye ? height : height+(wall.scale.y-height)*Math.exp(-dt*22);
    }
    for(const curtain of this.curtains.values()) {
      curtain.group.visible=!edit && !this.building && !this.preview && curtain.parent.scale.y>.5;
      curtain.update(dt,curtain.group.visible); // the cloth only simulates while it can be seen
    }
  }
}

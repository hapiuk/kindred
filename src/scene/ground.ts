import { CanvasTexture, SRGBColorSpace } from 'three';
import { BACK, DX, DZ, ROWS, plotRadius } from '../game/house';
import { GRASS, LAWN_RECT, setLawnMap } from './grass';

// The yard and the paw datum are effectively flush. This also avoids floating paws on unbuilt cells.
export const GROUND = -.017;
/** The painted lawn: x GX0..GX0+GSIZE, z GZ0..GZ0+GDEPTH (deeper than wide since 0.7: it reaches past the south lane). */
export const GX0 = -15, GZ0 = -19, GSIZE = 32, GDEPTH = 38;
Object.assign(LAWN_RECT, { x0: GX0, z0: GZ0, w: GSIZE, d: GDEPTH });
export const rnd = (seed:number,k:number)=>{const v=Math.sin(seed*12.9898+k*78.233)*43758.5453; return v-Math.floor(v);};

export type XZ = readonly [number,number];
export const TRAILHEAD: XZ = [-.95, BACK-.4];
export const HOLLOW: XZ = [-1.15,-12.95];
// North of every buildable parcel and east of the winding track. The same contour
// drives the bank and placement exclusions so there are no trees growing in the water.
export const POND: XZ = [3.79,-5.77];
export const POND_RADII: XZ = [1.29,.89];
export const pondContour = (a:number) => 1+.105*Math.sin(3*a+.85)+.047*Math.cos(5*a+.45);
export function pondDistance(x:number,z:number) {
  const u=(x-POND[0])/POND_RADII[0], v=(z-POND[1])/POND_RADII[1];
  return Math.hypot(u,v)/pondContour(Math.atan2(v,u));
}
export function woodlandCell(i:number,j:number) {
  const seed=5000+i*97+j;
  return {seed,x:i*1.25+(rnd(seed,1)-.5)*.95,z:j*1.25-.6+(rnd(seed,2)-.5)*.95};
}
const nodes: XZ[] = [TRAILHEAD, [-.72,-4], [.12,-5.04], [1.33,-6.19], [1.7,-7.37], [1.15,-8.5],
  [.1,-9.23], [-1.36,-9.87], [-2.15,-10.82], [-2.09,-11.87], HOLLOW];
const sample = (i:number,t:number,k:0|1) => {
  const a=nodes[Math.max(0,i-1)][k], b=nodes[i][k], c=nodes[i+1][k], d=nodes[Math.min(nodes.length-1,i+2)][k];
  return .5*(2*b+(-a+c)*t+(2*a-5*b+4*c-d)*t*t+(-a+3*b-3*c+d)*t*t*t);
};
/** South edge of the plot (front of the front garden) and the plot's entrance in the verge hedge. */
export const PLOT_FRONT = BACK + ROWS * DZ;
export const GATE: XZ = [0, PLOT_FRONT];
/** The dirt lane that passes the plot to the south, east-west, gently winding; it runs off into the forest on both sides. */
export const LANE_Z = PLOT_FRONT + 1.75, LANE_HALF = .74;
export const laneZ = (x: number) => LANE_Z + .32 * Math.sin(x * .21 + .7) + .12 * Math.sin(x * .57 + 2.1);
/** Distance from the lane's centreline (the curve is gentle, so the vertical offset is a good enough distance). */
export const laneDistance = (x: number, z: number) => Math.abs(z - laneZ(x)) / Math.hypot(1, .067 * Math.cos(x * .21 + .7) + .068 * Math.cos(x * .57 + 2.1));
/** The short worn approach from the lane to the gate (x from z). */
export const approachX = (z: number) => GATE[0] + .16 * Math.sin((z - PLOT_FRONT) * 2.1);
export const trail: XZ[] = [...nodes.slice(0,-1).flatMap((_,i)=>Array.from({length:12},(_,j):XZ=>[sample(i,j/12,0),sample(i,j/12,1)])),HOLLOW];
/** One centreline for painting, scattering and keeping the corridor free of trunks. */
export function trailDistance(x:number,z:number) {
  let d=Infinity;
  for(const [px,pz] of trail) d=Math.min(d,(x-px)**2+(z-pz)**2);
  return Math.sqrt(d);
}

/** World-aligned terrain paint. Dirt and grit share world-size coordinates in both axes, independent of path direction. */
export function groundTexture() {
  const S=1536, m=S/GSIZE, SD=Math.round(GDEPTH*m), c=document.createElement('canvas'); c.width=S; c.height=SD;
  const g=c.getContext('2d')!, px=(x:number)=>(x-GX0)*m, pz=(z:number)=>(z-GZ0)*m;
  g.fillStyle=GRASS.base; g.fillRect(0,0,S,SD);
  const blob=(x:number,z:number,r:number,rgb:string,a:number)=>{
    const gr=g.createRadialGradient(px(x),pz(z),0,px(x),pz(z),r*m);
    gr.addColorStop(0,`rgba(${rgb},${a})`); gr.addColorStop(1,`rgba(${rgb},0)`);
    g.fillStyle=gr; g.fillRect(px(x)-r*m,pz(z)-r*m,2*r*m,2*r*m);
  };
  for(let n=0;n<150;n++) blob(GX0+rnd(n,1)*GSIZE,GZ0+rnd(n,2)*GDEPTH,.5+rnd(n,3)*2.6,rnd(n,4)>.5?GRASS.light:GRASS.dark,.27);
  const max=plotRadius(2), plotDepth=DZ*ROWS;
  for(let i=-max;i<max;i+=2){ g.fillStyle='rgba(247,240,173,.032)'; g.fillRect(px(i*DX),pz(BACK),DX*m,plotDepth*m); }
  // Woodland litter gathers in little drifts away from the tread of the track.
  // Broad earth/lichen washes first, then low-contrast leaves and exposed roots.
  for(let i=0;i<103;i++) {
    const seed=4100+i, x=(rnd(seed,1)-.5)*16, z=BACK-.65-rnd(seed,2)*12.8;
    const td=trailDistance(x,z);
    if(td<.92 || pondDistance(x,z)<1.28 || Math.hypot(x-HOLLOW[0],z-HOLLOW[1])<1.4) continue;
    const r=.29+.76*rnd(seed,3), moss=i%3===0;
    blob(x,z,r*1.36,moss?'130,151,72':'110,100,60',.58);
    blob(x+.2,z-.09,r*.78,moss?'167,173,92':'151,123,78',.49);
    for(let j=0;j<4+i%4;j++) {
      const id=seed*13+j, a=rnd(id,4)*Math.PI*2, d=r*Math.sqrt(rnd(id,5))*.8;
      const u=x+d*Math.cos(a),v=z+d*Math.sin(a);
      if(trailDistance(u,v)<.7 || pondDistance(u,v)<1.23) continue;
      const len=(.027+.077*rnd(id,6))*m, wid=len*(.31+.24*rnd(id,7));
      g.save(); g.translate(px(u),pz(v)); g.rotate(rnd(id,8)*Math.PI);
      g.fillStyle=moss ? ['#a2ab64','#9b9c56','#798447'][j%3] : ['#8f673e','#a67648','#80613d','#a88b52'][j%4];
      g.globalAlpha=moss?.39:.50;
      g.beginPath(); g.moveTo(-len,0); g.quadraticCurveTo(-len*.13,-wid*2,len,0); g.quadraticCurveTo(.08*len,wid*1.75,-len,0); g.fill();
      if(len>3.6 && !moss) {
        g.strokeStyle='#d3b376'; g.globalAlpha=.28; g.lineWidth=.6;
        g.beginPath(); g.moveTo(-len*.76,0); g.quadraticCurveTo(0,-wid*.28,len*.70,0); g.stroke();
      }
      g.restore();
    }
  }
  // Root ends grow from the same deterministic tree origins as the meshes,
  // not from a second independent scatter (which reads as sticks on the path).
  for(let i=-5;i<=5;i++) for(let j=-11;j<=-3;j++) {
    const {seed,x,z}=woodlandCell(i,j), td=trailDistance(x,z);
    const inPondView=z>=POND[1] && z<=BACK-.6 && Math.abs(x-POND[0]+.4)<1.4;
    if(z>=BACK-1.75 || td<1.06 || td>2.04 || inPondView || pondDistance(x,z)<1.83 ||
       Math.hypot(x-HOLLOW[0],(z-HOLLOW[1])*1.16)<2.06 || Math.hypot(x-HOLLOW[0]+.7,z-HOLLOW[1]+1.56)<1.18) continue;
    blob(x,z,.48,'101,90,65',.28);
    for(let k=0;k<3;k++) {
      const a=rnd(seed,52)*6.283+k*2.09, l=.41+.28*rnd(seed,61+k), cx=Math.cos(a),cz=Math.sin(a);
      if(trailDistance(x+cx*l,z+cz*l)<.63 || pondDistance(x+cx*l,z+cz*l)<1.28) continue;
      g.save(); g.translate(px(x),pz(z)); g.rotate(a);
      const length=l*m, breadth=1.85+1.45*rnd(seed,77+k), skew=(rnd(seed,83+k)-.5)*7;
      g.fillStyle=k%2?'rgba(114,85,55,.54)':'rgba(136,108,69,.58)';
      g.beginPath(); g.moveTo(0,-breadth); g.quadraticCurveTo(length*.46,skew-2,length,skew*.2);
      g.quadraticCurveTo(length*.52,skew+2.5,0,breadth); g.fill(); g.restore();
    }
  }
  for(let j=0;j<trail.length;j+=2) {
    const [x,z]=trail[j], r=.50+.11*Math.sin(j*.22)+.045*Math.sin(j*1.7);
    const weight=Math.min(1,.35+j*.08);
    blob(x,z,r*1.45,'144,135,79',.28*weight);
    blob(x,z,r,'174,143,98',.63*weight);
  }
  blob(...HOLLOW,1.62,'171,151,104',.54);
  for(let i=0;i<1850;i++){
    const j=Math.floor(rnd(i,21)*trail.length), [tx,tz]=trail[j], a=rnd(i,23)*6.283, r=Math.sqrt(rnd(i,24))*.66;
    const x=tx+Math.cos(a)*r,z=tz+Math.sin(a)*r;
    if(trailDistance(x,z)>.53 || (j<8 && rnd(i,29)>.23)) continue;
    g.fillStyle=['rgba(113,98,74,.17)','rgba(210,180,126,.17)','rgba(229,213,155,.16)'][i%3];
    g.beginPath(); g.ellipse(px(x),pz(z),(.008+.028*rnd(i,26))*m,(.008+.016*rnd(i,27))*m,a,0,6.283); g.fill();
  }
  // The lane: a broad worn band with two wheel ruts and a grassy crown, damp darker verges, then the approach to the gate.
  const lanePath=(off:number)=>{ g.beginPath(); for(let x=GX0;x<=GX0+GSIZE+.01;x+=.1){ const z=laneZ(x)+off; if(x===GX0) g.moveTo(px(x),pz(z)); else g.lineTo(px(x),pz(z)); } };
  const approach=(w:number)=>{ g.beginPath(); for(let z=PLOT_FRONT-.15;z<=laneZ(GATE[0])+.05;z+=.05){ const x=approachX(z); if(z<=PLOT_FRONT-.1) g.moveTo(px(x),pz(z)); else g.lineTo(px(x),pz(z)); } g.lineWidth=w*m; g.stroke(); };
  g.lineCap='round'; g.lineJoin='round';
  for(const [w,a] of [[2.5,.10],[2.15,.12],[1.85,.16]] as const){ g.strokeStyle=`rgba(104,104,62,${a})`; lanePath(0); g.lineWidth=w*m; g.stroke(); }
  for(const [w,a] of [[1.0,.16],[.86,.2]] as const){ g.strokeStyle=`rgba(118,112,66,${a})`; approach(w); }
  for(const [w,a] of [[1.62,.38],[1.48,.36],[1.36,.4]] as const){ g.strokeStyle=`rgba(172,142,98,${a})`; lanePath(0); g.lineWidth=w*m; g.stroke(); }
  for(const [w,a] of [[.74,.36],[.62,.4]] as const){ g.strokeStyle=`rgba(168,138,96,${a})`; approach(w); }
  for(const side of [-1,1]){ // wheel ruts: darker, compacted, a little damp
    for(const [w,a] of [[.3,.22],[.2,.26]] as const){ g.strokeStyle=`rgba(128,100,66,${a})`; lanePath(side*.37); g.lineWidth=w*m; g.stroke(); }
  }
  g.strokeStyle='rgba(127,169,114,.55)'; lanePath(0); g.lineWidth=.2*m; g.stroke(); // grassy crown between the ruts
  g.strokeStyle='rgba(150,175,104,.35)'; lanePath(0); g.lineWidth=.09*m; g.stroke();
  for(let i=0;i<5200;i++){ // grit and pebbles on the lane and the approach
    const onLane=i<4300, x=onLane?GX0+rnd(i,61)*GSIZE:approachX(PLOT_FRONT+rnd(i,62)*1.3)+(rnd(i,63)-.5)*.6;
    const z=onLane?laneZ(x)+(rnd(i,64)-.5)*1.45:PLOT_FRONT+rnd(i,62)*1.3;
    g.fillStyle=['rgba(113,98,74,.24)','rgba(214,186,134,.26)','rgba(232,218,170,.22)','rgba(96,84,62,.2)'][i%4];
    g.beginPath(); g.ellipse(px(x),pz(z),(.008+.03*rnd(i,65))*m,(.008+.02*rnd(i,66))*m,rnd(i,67)*3,0,6.283); g.fill();
  }
  for(let n=0;n<5900;n++){
    const x=GX0+rnd(n,11)*GSIZE, z=GZ0+rnd(n,12)*GDEPTH;
    if(z<BACK && z>HOLLOW[1]-.6 && trailDistance(x,z)<.34) continue;
    if(laneDistance(x,z)<.62) continue;
    const grit=z<BACK?.085:.2;
    g.fillStyle=rnd(n,13)>.5?`rgba(198,219,138,${grit})`:`rgba(63,110,70,${grit})`;
    g.fillRect(px(x),pz(z),1+rnd(n,16),1+rnd(n,14)*2.8);
  }
  // Small, grouped blades beneath the actual tufts: quieter in the centre, busier near the woodland.
  for(let n=0;n<3000;n++){
    const x=(rnd(n,33)-.5)*19, z=(rnd(n,34)-.5)*30;
    if(z<BACK && trailDistance(x,z)<.55) continue;
    if(laneDistance(x,z)<.66) continue;
    const a=(.06+rnd(n,35)*.09)*(z<BACK?.53:1);
    g.strokeStyle=n%3 ? `rgba(79,117,75,${a})` : `rgba(202,211,142,${a})`;
    g.lineWidth=.65; g.beginPath();
    const u=px(x), v=pz(z);
    for(let k=-1;k<=1;k++){
      g.moveTo(u+k*.38,v);
      g.quadraticCurveTo(u+k*1.0,v-1.2,u+k*1.8,v-2.4-rnd(n,k+37)*1.25);
    }
    g.stroke();
  }
  // Soft-print the woodland before fading the decal edges. Blending back a
  // half-resolution copy tames single-texel grit without painting the leaf
  // drifts or the track flat. Feather to zero before the buildable lawn.
  const print=document.createElement('canvas'); print.width=S/2; print.height=Math.ceil(pz(BACK)/2);
  const ink=print.getContext('2d')!;
  ink.drawImage(c,0,0,S,print.height*2,0,0,print.width,print.height);
  ink.globalCompositeOperation='destination-in';
  const feather=ink.createLinearGradient(0,print.height-27,0,print.height);
  feather.addColorStop(0,'#fff'); feather.addColorStop(1,'rgba(255,255,255,0)');
  ink.fillStyle=feather; ink.fillRect(0,0,print.width,print.height);
  g.globalAlpha=.60; g.drawImage(print,0,0,S,print.height*2); g.globalAlpha=1;
  g.globalCompositeOperation='destination-out';
  // The lawn decal uses polygon offset. Punch its wet footprint so it cannot
  // win the depth test against water when the builder camera pulls far back.
  g.fillStyle='#000'; g.beginPath();
  for(let i=0;i<48;i++) {
    const a=i*Math.PI/24, r=pondContour(a)*.995;
    const x=px(POND[0]+Math.cos(a)*POND_RADII[0]*r), z=pz(POND[1]+Math.sin(a)*POND_RADII[1]*r);
    if(i===0) g.moveTo(x,z); else g.lineTo(x,z);
  }
  g.closePath(); g.fill();
  const fade=(x0:number,y0:number,x1:number,y1:number,w:number,h:number)=>{
    const gr=g.createLinearGradient(x0,y0,x1,y1); gr.addColorStop(0,'rgba(0,0,0,1)'); gr.addColorStop(1,'rgba(0,0,0,0)');
    g.fillStyle=gr; g.fillRect(Math.min(x0,x1),Math.min(y0,y1),w,h);
  };
  const f=S*.12, fs=2.2*m; fade(0,0,f,0,f,SD); fade(S,0,S-f,0,f,SD); fade(0,0,0,f,S,f); fade(0,SD,0,SD-fs,S,fs);
  const tex=new CanvasTexture(c); tex.colorSpace=SRGBColorSpace; tex.anisotropy=8; setLawnMap(tex); return tex;
}

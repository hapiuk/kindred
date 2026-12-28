import {
  BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group, IcosahedronGeometry,
  InstancedMesh, Mesh, MeshStandardMaterial, Object3D, ShaderMaterial, Vector3, UniformsLib, UniformsUtils,
} from 'three';
import { GROUND, POND, POND_RADII, pondContour, rnd } from './ground';

const N=48, TAU=Math.PI*2, WATER_Y=GROUND+.018;
const [rx,rz]=POND_RADII;
function point(a:number,r:number,y:number):[number,number,number] {
  const k=r*pondContour(a);
  return [k*rx*Math.cos(a),y,k*rz*Math.sin(a)];
}
function geometry(pos:number[], idx:number[], colors?:number[]) {
  const g=new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute(pos,3));
  g.setIndex(idx); g.computeVertexNormals();
  if(colors) g.setAttribute('color',new Float32BufferAttribute(colors,3));
  return g;
}

export class GardenPond {
  readonly group = new Group();
  private waveTime = {value:0};
  private sunlight = {value:1};
  private sky = {value:new Color('#a4c5c4')};

  constructor() {
    this.group.name='garden-pond';
    this.group.position.set(POND[0],0,POND[1]);
    this.group.add(this.bank(),this.water(),this.stones(),this.plants());
  }

  update(time:number, night:number, sky:Color, reducedMotion:boolean) {
    this.waveTime.value=reducedMotion ? 0 : time;
    this.sunlight.value=1-.68*night;
    this.sky.value.copy(sky);
  }

  private bank() {
    const vertices:number[]=[], colors:number[]=[], indices:number[]=[];
    // An irregular crown of moss drops into a thin wet/sand line. The outer
    // edge sinks just under the lawn decal, so the water doesn't float on top.
    const levels:Array<[number,number,string,string]> = [
      [.978,GROUND+.011,'#6a8270','#8a8965'], [1.034,GROUND+.040,'#8b7e61','#ac956e'],
      [1.10,GROUND+.062,'#718a59','#99a770'], [1.22,GROUND+.023,'#74965f','#8ead6f'],
      [1.34,GROUND-.006,'#7fa972','#86ab73'],
    ];
    const tmp=new Color(), to=new Color();
    for(let i=0;i<levels.length;i++) {
      const [r,y,c,d]=levels[i];
      for(let j=0;j<N;j++) {
        vertices.push(...point(j*TAU/N,r,y+(rnd(j,91)-.5)*.02*(i===2?1:0)));
        tmp.set(c).lerp(to.set(d),rnd(j,61)*.75); colors.push(tmp.r,tmp.g,tmp.b);
        if(i<levels.length-1) {
          const next=(j+1)%N, a=i*N+j,b=i*N+next;
          indices.push(a,b,b+N,a,b+N,a+N);
        }
      }
    }
    const m=new Mesh(geometry(vertices,indices,colors),new MeshStandardMaterial({vertexColors:true,roughness:.94}));
    m.name='pond:bank'; m.receiveShadow=true;
    return m;
  }

  private water() {
    const verts=[0,WATER_Y,0], edge=[0], idx:number[]=[];
    for(let i=0;i<N;i++) {verts.push(...point(i*TAU/N,1.015,WATER_Y)); edge.push(1); idx.push(0,(i+1)%N+1,i+1);}
    const g=geometry(verts,idx); g.setAttribute('edge',new Float32BufferAttribute(edge,1));
    const mat=new ShaderMaterial({
      fog:true,
      uniforms:{...UniformsUtils.clone(UniformsLib.fog), t:this.waveTime, sun:this.sunlight, skyTint:this.sky,
        deep:{value:new Color('#356966')}, shallow:{value:new Color('#75a389')},},
      vertexShader:`
        #include <fog_pars_vertex>
        attribute float edge;
        varying float vEdge;
        varying vec2 shape;
        varying vec3 vWorld;
        void main(){
          vEdge=edge; shape=position.xz;
          vWorld=(modelMatrix*vec4(position,1.)).xyz;
          vec4 mvPosition=modelViewMatrix*vec4(position,1.);
          gl_Position=projectionMatrix*mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader:`
        #include <fog_pars_fragment>
        varying float vEdge;
        varying vec2 shape;
        varying vec3 vWorld;
        uniform float t,sun;
        uniform vec3 deep,shallow,skyTint;
        void main(){
          float a=dot(shape,vec2(17.,29.))+t*1.52;
          float b=dot(shape,vec2(32.,-7.))-t*1.35;
          float c=dot(shape,vec2(5.,12.))+t*.82;
          // Analytic wave gradients: a moving normal without a texture or extra geometry.
          vec3 n=normalize(vec3(.049*cos(a)+.032*cos(b),1.,.076*cos(a)-.024*cos(b)+.041*cos(c)));
          vec3 eye=normalize(cameraPosition-vWorld);
          float fresnel=pow(1.-max(0.,dot(n,eye)),3.);
          float bed=smoothstep(.37,.99,vEdge+.033*cos(a)*sin(b));
          float reflection=.18+.66*fresnel+.057*cos(c);
          vec3 water=mix(deep,shallow,bed);
          water=mix(water,skyTint,reflection)*sun;
          float fleck=smoothstep(.86,1.,sin(a+sin(c)*.89))*smoothstep(.18,.85,sin(b*.47+sin(c)*1.6));
          float ring=length((shape-vec2(-.37,.24))*vec2(.77,1.));
          float ripples=smoothstep(.82,1.,sin(ring*51.-t*2.2))*(1.-smoothstep(.08,.38,ring));
          water+=vec3(.102,.146,.132)*(fleck+.33*ripples)*sun;
          // The last few centimetres catch the sand-coloured shallows before the bank.
          water+=vec3(.038,.036,.013)*smoothstep(.90,1.,vEdge)*sun;
          gl_FragColor=vec4(water,1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
    const m=new Mesh(g,mat); m.name='pond:water'; return m;
  }

  private stones() {
    const h=new IcosahedronGeometry(1,1);
    const p=h.attributes.position;
    for(let i=0;i<p.count;i++) {
      const x=p.getX(i),z=p.getZ(i),y=p.getY(i), r=1+.14*Math.cos(8*x+4*z)*Math.sin(y*8);
      p.setXYZ(i,r*x,r*y,r*z);
    }
    h.computeVertexNormals();
    // Use radial normals for soft, river-worn shoulders rather than faceted shale.
    const normal=h.attributes.normal, v=new Vector3();
    for(let i=0;i<p.count;i++) {v.fromBufferAttribute(p,i).normalize(); normal.setXYZ(i,v.x,v.y,v.z);}
    const m=new InstancedMesh(h,new MeshStandardMaterial({roughness:.85}),12), o=new Object3D(), co=new Color();
    const positions=[1.04,1.28,1.47,1.77,2.16,2.28,3.64,3.78,4.73,4.94,5.13,5.64];
    positions.forEach((a,j)=>{
      const s=.075+.122*rnd(j,72), r=1.047+(rnd(j,71)-.5)*.18;
      o.position.set(...point(a,r,GROUND+.043));
      o.scale.set(s*(1.08+rnd(j,76)*.55),s*(.59+rnd(j,75)*.33),s);
      o.rotation.set(.12*rnd(j,72),j*1.3,.25*(rnd(j,79)-.5)); o.updateMatrix(); m.setMatrixAt(j,o.matrix);
      m.setColorAt(j,co.set(['#858b76','#9b9a80','#7b897b','#a7a28b'][j%4]));
    });
    m.name='pond:river stones'; m.receiveShadow=true;
    return m;
  }

  private plants() {
    const vs:number[]=[], is:number[]=[], cs:number[]=[], col=new Color();
    const add=(p:number[],c:string)=>{col.set(c); vs.push(...p); cs.push(col.r,col.g,col.b); return vs.length/3-1;};
    // Curved rushes: five ribbon blades and a couple of dark seed heads per clump.
    for(let i=0;i<11;i++) {
      const a=[.43,.58,1.12,1.7,2.38,3.09,3.49,4.16,4.69,5.26,5.58][i],
        [x,y,z]=point(a,1.055,GROUND+.039);
      for(let j=0;j<5;j++) {
        const b=i*2.37+j*TAU/5, sn=Math.sin(b),co=Math.cos(b),s=i*5+j;
        const h=.17+.24*rnd(s,12), bend=.05+.107*rnd(s,19), width=.011+.013*rnd(s,42), k=vs.length/3;
        for(let k=0;k<4;k++) {
          const t=k/3, w=width*(1-t*.93), l=.023+bend*t*t;
          const tint=['#536e43','#6c8e47','#97ab53','#7b9a52'][k];
          add([x+co*l-sn*w,y+h*t,z+sn*l+co*w],tint); add([x+co*l+sn*w,y+h*t,z+sn*l-co*w],tint);
        }
        for(let s=0;s<6;s+=2) is.push(k+s,k+s+1,k+s+2,k+s+1,k+s+3,k+s+2);
        if(i%2===0 && j===1) {
          const cx=x+co*(.023+bend)*.96,cz=z+sn*(.023+bend)*.96,bottom=y+h*.88;
          const kk=vs.length/3,palette=['#5e5538','#8f7949','#726140'];
          for(let r=0;r<3;r++) for(let n=0;n<5;n++) {
            const a=n*TAU/5,w=r===1?.017:.008;
            add([cx+Math.cos(a)*w,bottom+r*.033,cz+Math.sin(a)*w],palette[r]);
          }
          for(let r=0;r<2;r++) for(let n=0;n<5;n++) {
            const a=kk+r*5+n,b=kk+r*5+(n+1)%5; is.push(a,a+5,b,b,a+5,b+5);
          }
          is.push(kk+10,kk+12,kk+11,kk+10,kk+13,kk+12,kk+10,kk+14,kk+13);
        }
      }
    }
    // Paired pad clusters, asymmetrical wedge cuts, ribs and two cupped flowers.
    const pads=[[-.51,.37,.141,0],[-.28,.47,.115,1],[-.36,.21,.105,0],[.53,-.27,.152,2],[.72,-.35,.118,0],
      [.61,-.075,.126,0],[.17,.10,.118,0],[-.16,-.43,.119,0],[.02,-.49,.083,0]];
    pads.forEach(([x,z,s,bloom],id)=>{
      const k=add([x,WATER_Y+.012,z],id%2?'#7d9d4b':'#729350'), angle=id*2.35;
      for(let i=0;i<=13;i++) {
        const a=angle+.17+5.94*i/13, r=s*(1+.075*Math.sin(i*2.73));
        add([x+Math.cos(a)*r,WATER_Y+.009+.002*Math.cos(i*.9), z+Math.sin(a)*r],i%3===1?'#85a054':'#7a9a51');
        if(i>0) is.push(k,k+i+1,k+i);
      }
      if(!bloom) return;
      for(let row=0;row<2;row++) for(let j=0;j<6;j++) {
        const a=(j+row*.5)*TAU/6, sn=Math.sin(a), co=Math.cos(a), r=row?.053:.078,w=row?.017:.027, y=WATER_Y+.036+row*.016;
        const base=add([x,y,z],bloom===1?'#e7a2aa':'#dfbe7b');
        add([x+co*r*.52+sn*w,y+.009,z+sn*r*.52-co*w],bloom===1?'#f5cdd3':'#fff4ce');
        add([x+co*r,y+.031+row*.017,z+sn*r],bloom===1?'#ffe8eb':'#fff8de');
        add([x+co*r*.52-sn*w,y+.009,z+sn*r*.52+co*w],bloom===1?'#efc0ca':'#f9e3ac');
        add([x+co*r*.44,y+.004,z+sn*r*.44],bloom===1?'#f9d7db':'#fdf0bf');
        is.push(base,base+4,base+1,base+1,base+4,base+2,base+4,base+3,base+2,base,base+3,base+4);
      }
      const center=add([x,WATER_Y+.071,z],'#e5a946');
      for(let j=0;j<8;j++) {const a=j*TAU/8; add([x+.022*Math.cos(a),WATER_Y+.056,z+.022*Math.sin(a)],'#e6be62');}
      for(let j=0;j<8;j++) is.push(center,center+(j+1)%8+1,center+j+1);
    });
    const m=new Mesh(geometry(vs,is,cs),new MeshStandardMaterial({vertexColors:true,roughness:.9,side:DoubleSide}));
    m.name='pond:reeds and lilies'; return m;
  }
}

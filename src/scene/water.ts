import { CatmullRomCurve3, CircleGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, ShaderMaterial, TorusGeometry, TubeGeometry, Vector3 } from 'three';

function waterMaterial(time:{value:number}, flow:boolean, calm=false) {
  return new ShaderMaterial({
    toneMapped:calm,
    uniforms:{time,flow:{value:flow},calm:{value:calm}},
    vertexShader:`varying vec2 v; void main(){ v=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader:`varying vec2 v; uniform float time; uniform bool flow; uniform bool calm;
      void main(){
        float wave=flow ? sin(v.x*32.-time*14.) : sin(length(v-vec2(.48,.65))*52.-time*4.+sin(v.x*19.+time));
        vec3 tint=calm ? mix(vec3(.09,.29,.27),vec3(.43,.68,.62),.42+.12*wave+.18*smoothstep(.88,1.,wave))
                       : mix(vec3(.09,.5,.69),vec3(.63,.97,1.),.34+.23*wave+.38*smoothstep(.85,1.,wave));
        gl_FragColor=vec4(tint,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** Wet insert and falling thread use the exact source coordinates of fountain.glb (before auto-fit). */
export function fountainFlow(parent:Group, time:{value:number}) {
  const surface=new Mesh(new CircleGeometry(.245,32),waterMaterial(time,false,true));
  surface.rotation.x=-Math.PI/2; surface.position.y=.156;
  // Conform the fill to the scalloped inner wall instead of leaving a circular gap.
  const pos=surface.geometry.attributes.position;
  for(let i=1;i<pos.count;i++) {
    const x=pos.getX(i), y=pos.getY(i), r=1+.04*Math.cos(4*Math.atan2(y,x));
    pos.setXY(i,x*r,y*r);
  }
  const stream=new CatmullRomCurve3([new Vector3(0,.407,-.023),new Vector3(0,.377,.014),new Vector3(0,.28,.056),new Vector3(0,.153,.085)]);
  parent.add(surface,new Mesh(new TubeGeometry(stream,12,.010,6,false),waterMaterial(time,true,true)));
}

export function waterStation(parent: Group, fountain: boolean, time: { value: number }, raised=false) {
  const ceramic = new MeshStandardMaterial({color: fountain ? '#78b5a6' : raised ? '#b55c55' : '#96c2db', roughness:.27});
  const glaze = new MeshStandardMaterial({color:'#fff5de',roughness:.2});
  const radius=fountain ? .29 : .215, height=fountain ? .22 : raised ? .23 : .13;
  if(raised){
    const pedestal=new Mesh(new CylinderGeometry(.17,.23,.08,12),glaze);
    pedestal.position.y=.04;parent.add(pedestal);
  }
  const base=new Mesh(new CylinderGeometry(radius,radius*.83,height,32),ceramic);
  base.position.y=height/2; base.castShadow=true;
  const lip=new Mesh(new TorusGeometry(radius-.012,.021,8,32),glaze);
  lip.rotation.x=Math.PI/2; lip.position.y=height;
  const surface=new Mesh(new CircleGeometry(radius-.019,32),waterMaterial(time,false));
  surface.rotation.x=-Math.PI/2; surface.position.y=height+.007;
  parent.add(base,lip,surface);
  if (!fountain) return;
  const column=new Mesh(new CylinderGeometry(.078,.1,.33,20),glaze);
  column.position.set(0,height+.165,-.15); parent.add(column);
  const curve=new CatmullRomCurve3([new Vector3(0,.54,-.15),new Vector3(0,.63,-.074),new Vector3(0,.57,.02),new Vector3(0,.21,.075)]);
  parent.add(new Mesh(new TubeGeometry(curve,20,.024,8,false),waterMaterial(time,true)));
}

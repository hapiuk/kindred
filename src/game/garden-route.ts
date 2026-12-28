import { BACK, DX, DZ, cellOf, frontDoorKey, gardenPlan, segment, tileKey, walkable, walkCells, type House } from './house';
import type { Room } from '../scene/room';

type Point = { x: number; z: number };
export const outdoors = (plan: House, p: Point) => !walkCells(plan).has(tileKey(...cellOf(p.x,p.z)));

/** Flood a finer grid than the builder's, so even the gap between two chairs is tested.
 * Odd subdivisions put the centre line exactly through the hinge. Unknown/blocked = stay put.
 * Only computed when choosing a new destination, not per step. */
export function gardenRoute(room: Pick<Room,'plan'|'blockerAt'>, from: Point, to: Point) {
  const h = room.plan, plan = gardenPlan(h);
  if (!plan) return null;
  const flap = segment(frontDoorKey(h)!);
  const sx = DX / 5, sz = DZ / 5;
  const free = (x:number,z:number) => walkable(plan,x,z,.205) && !room.blockerAt(x,z,.16)
    && !(Math.abs(z-flap.z)<.54 && Math.abs(x-flap.x)>.09 && Math.abs(x-flap.x)<DX/2+.13);
  if (!free(to.x,to.z)) return null;
  const node = (p:Point) => [Math.floor(p.x/sx), Math.floor((p.z-BACK)/sz)];
  const [a,b]=node(from), [u,v]=node(to);
  const queue = [{ i:a, j:b, parent:-1 }], seen = new Set([tileKey(a,b)]);
  for(let k=0; k<queue.length; k++) {
    const {i,j} = queue[k];
    if (i===u && j===v) {
      const path:Point[]=[];
      for(let index=k;index>=0;index=queue[index].parent){
        const n=queue[index];
        path.unshift({x:(n.i+.5)*sx,z:BACK+(n.j+.5)*sz});
      }
      if (!free(path[0].x,path[0].z)) path.shift();
      const turns=path.filter((_,m)=>!m || m===path.length-1 || (path[m-1].x!==path[m+1].x && path[m-1].z!==path[m+1].z));
      return {plan,flap,turns:[...turns,to]};
    }
    for(const [ni,nj] of [[i,j+1],[i,j-1],[i-1,j],[i+1,j]]) {
      const key=tileKey(ni,nj);
      if(seen.has(key)) continue;
      seen.add(key);
      if(free((ni+.5)*sx,BACK+(nj+.5)*sz)) queue.push({i:ni,j:nj,parent:k});
    }
  }
  return null;
}

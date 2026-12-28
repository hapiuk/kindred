// Takes modelled whiskers off a cat's face so the app can grow fine ones instead. Runs once, when the cat is built.
// A mask is made by hand for one exact model: half-open triangle runs to remove, cut at the stem rings, then replacement
// triangles that close the openings. A cat without a mask keeps the whiskers its model came with.
import { BufferAttribute, BufferGeometry, InterleavedBufferAttribute, Vector3 } from 'three';

export interface FaceMask { indexHash: number; remove: number[]; caps: number[] }

export function cleanFace(g: BufferGeometry, mask: FaceMask): void {
  const index = g.index!;
  let hash = 2166136261;
  for (const i of index.array) hash = Math.imul(hash ^ i, 16777619);
  if ((hash >>> 0) !== mask.indexHash) throw new Error('The whisker mask was made for a different version of this model.');
  const kept: number[] = [];
  const stripVerts = new Set<number>();
  for (let r = 0; r < mask.remove.length; r += 2) {
    for (let i = mask.remove[r]! * 3; i < mask.remove[r + 1]! * 3; i++) stripVerts.add(index.array[i]!);
  }
  let range = 0;
  for (let i = 0; i < index.count; i += 3) {
    if (i === mask.remove[range] * 3) {
      i = mask.remove[range + 1] * 3 - 3;
      range += 2;
    } else kept.push(index.array[i], index.array[i + 1], index.array[i + 2]);
  }
  const capStart = kept.length;
  kept.push(...mask.caps);
  relaxWhiskerRoots(g, kept, capStart);
  flattenStretchedTriangles(g, kept, stripVerts);
  dropFoldedTriangles(g, kept, stripVerts);
  g.setIndex(kept);
}

type AnyAttribute = BufferAttribute | InterleavedBufferAttribute;

/** Plain, non-interleaved copies of every attribute with room for `extra` more vertices (GLTFLoader
 * hands back interleaved attributes when the file stores vertices with a byte stride). */
function growAttributes(g: BufferGeometry, extra: number): Map<string, BufferAttribute> {
  const out = new Map<string, BufferAttribute>();
  for (const [name, attr] of Object.entries(g.attributes) as [string, AnyAttribute][]) {
    const ctor = attr.array.constructor as new (n: number) => typeof attr.array;
    const arr = new ctor((attr.count + extra) * attr.itemSize);
    const inter = (attr as InterleavedBufferAttribute).isInterleavedBufferAttribute ? (attr as InterleavedBufferAttribute) : null;
    for (let i = 0; i < attr.count; i++) {
      for (let k = 0; k < attr.itemSize; k++) {
        arr[i * attr.itemSize + k] = inter ? inter.data.array[i * inter.data.stride + inter.offset + k]! : (attr.array as ArrayLike<number>)[i * attr.itemSize + k]!;
      }
    }
    out.set(name, new BufferAttribute(arr, attr.itemSize, attr.normalized));
  }
  return out;
}

/** Where the whisker branches were cut, the stem stubs and the replacement triangles leave crumpled,
 * glinting flaps on the brows and whisker pads. Relax the surface there: a few damped Laplacian passes
 * on every vertex (welded across UV seams) near a replacement-triangle corner, fading to nothing at
 * the edge of the patch, then rebuild the normals of the touched vertices from the new faces. */
function relaxWhiskerRoots(g: BufferGeometry, kept: number[], capStart: number): void {
  const pos = g.getAttribute('position'), nor = g.getAttribute('normal');
  if (!pos || !nor) return;
  const count = pos.count;
  const key = (i: number): string => `${Math.round(pos.getX(i) * 4000)},${Math.round(pos.getY(i) * 4000)},${Math.round(pos.getZ(i) * 4000)}`;
  const ids = new Map<string, number>(), group = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    const k = key(i);
    let id = ids.get(k);
    if (id === undefined) { id = ids.size; ids.set(k, id); }
    group[i] = id;
  }
  const n = ids.size;
  const gx = new Float32Array(n), gy = new Float32Array(n), gz = new Float32Array(n);
  for (let i = 0; i < count; i++) { const k = group[i]!; gx[k] = pos.getX(i); gy[k] = pos.getY(i); gz[k] = pos.getZ(i); }
  const neighbours: Set<number>[] = Array.from({ length: n }, () => new Set<number>());
  for (let t = 0; t < kept.length; t += 3) {
    const a = group[kept[t]!]!, b = group[kept[t + 1]!]!, c = group[kept[t + 2]!]!;
    neighbours[a]!.add(b).add(c); neighbours[b]!.add(a).add(c); neighbours[c]!.add(a).add(b);
  }
  // patch weight: 1 at cap corners, fading to 0 over `reach` model units
  const caps = new Set<number>();
  for (let i = capStart; i < kept.length; i++) caps.add(group[kept[i]!]!);
  const reach = 0.03;
  const weight = new Float32Array(n);
  const capList = [...caps];
  for (let k = 0; k < n; k++) {
    let d2 = Infinity;
    for (const c of capList) {
      const dx = gx[k]! - gx[c]!, dy = gy[k]! - gy[c]!, dz = gz[k]! - gz[c]!;
      d2 = Math.min(d2, dx * dx + dy * dy + dz * dz);
    }
    const t = Math.min(1, Math.sqrt(d2) / reach);
    weight[k] = 1 - t * t * (3 - 2 * t);
  }
  const nx = new Float32Array(n), ny = new Float32Array(n), nz = new Float32Array(n);
  for (let pass = 0; pass < 8; pass++) {
    for (let k = 0; k < n; k++) {
      const w = weight[k]!;
      if (w <= 0.001) { nx[k] = gx[k]!; ny[k] = gy[k]!; nz[k] = gz[k]!; continue; }
      let sx = 0, sy = 0, sz = 0;
      for (const m of neighbours[k]!) { sx += gx[m]!; sy += gy[m]!; sz += gz[m]!; }
      const c = neighbours[k]!.size || 1, f = 0.55 * w;
      nx[k] = gx[k]! + (sx / c - gx[k]!) * f; ny[k] = gy[k]! + (sy / c - gy[k]!) * f; nz[k] = gz[k]! + (sz / c - gz[k]!) * f;
    }
    gx.set(nx); gy.set(ny); gz.set(nz);
  }
  for (let i = 0; i < count; i++) {
    const k = group[i]!;
    if (weight[k]! > 0.001) pos.setXYZ(i, gx[k]!, gy[k]!, gz[k]!);
  }
  pos.needsUpdate = true;
  // normals of the touched vertices from the relaxed faces (area weighted, welded across seams)
  const fnx = new Float32Array(n), fny = new Float32Array(n), fnz = new Float32Array(n);
  for (let t = 0; t < kept.length; t += 3) {
    const a = group[kept[t]!]!, b = group[kept[t + 1]!]!, c = group[kept[t + 2]!]!;
    const ux = gx[b]! - gx[a]!, uy = gy[b]! - gy[a]!, uz = gz[b]! - gz[a]!;
    const vx = gx[c]! - gx[a]!, vy = gy[c]! - gy[a]!, vz = gz[c]! - gz[a]!;
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    for (const q of [a, b, c]) { fnx[q] += cx; fny[q] += cy; fnz[q] += cz; }
  }
  for (let i = 0; i < count; i++) {
    const k = group[i]!;
    if (weight[k]! <= 0.001) continue;
    const l = Math.hypot(fnx[k]!, fny[k]!, fnz[k]!);
    if (l < 1e-12) continue;
    // keep the original facing: the new normal replaces the old one only where they roughly agree
    const ox = nor.getX(i), oy = nor.getY(i), oz = nor.getZ(i);
    const sign = ox * fnx[k]! + oy * fny[k]! + oz * fnz[k]! < 0 ? -1 : 1;
    nor.setXYZ(i, sign * fnx[k]! / l, sign * fny[k]! / l, sign * fnz[k]! / l);
  }
  // The cut rings are tiny crumpled fans: even relaxed, their faces fold, and the folds lit up as grey
  // and white chips inside the black lip spot and on the brows (worst under the grazing fur sheen).
  // Within ~1 cm of the cuts, replace the normals by a harmonic blend of the surrounding surface's
  // normals (Laplacian passes on normals, the outer ring held fixed), so the patch shades as smooth skin.
  const gnx = new Float32Array(n), gny = new Float32Array(n), gnz = new Float32Array(n);
  for (let i = 0; i < count; i++) { const k = group[i]!; gnx[k] += nor.getX(i); gny[k] += nor.getY(i); gnz[k] += nor.getZ(i); }
  const wn = new Float32Array(n);
  const region: number[] = [];
  for (let k = 0; k < n; k++) {
    const l = Math.hypot(gnx[k]!, gny[k]!, gnz[k]!) || 1;
    gnx[k] /= l; gny[k] /= l; gnz[k] /= l;
    wn[k] = Math.min(1, Math.max(0, (weight[k]! - 0.55) / 0.4));
    if (wn[k]! > 0) region.push(k);
  }
  for (let pass = 0; pass < 40; pass++) {
    for (const k of region) {
      let sx = 0, sy = 0, sz = 0;
      for (const m of neighbours[k]!) { sx += gnx[m]!; sy += gny[m]!; sz += gnz[m]!; }
      const c = neighbours[k]!.size || 1, f = wn[k]!;
      const x = gnx[k]! + (sx / c - gnx[k]!) * f, y = gny[k]! + (sy / c - gny[k]!) * f, z = gnz[k]! + (sz / c - gnz[k]!) * f;
      const l = Math.hypot(x, y, z) || 1;
      gnx[k] = x / l; gny[k] = y / l; gnz[k] = z / l;
    }
  }
  for (let i = 0; i < count; i++) {
    const k = group[i]!;
    if (wn[k]! > 0) nor.setXYZ(i, gnx[k]!, gny[k]!, gnz[k]!);
  }
  nor.needsUpdate = true;
}

/** Closest point on triangle (a,b,c) to p, as barycentric weights (u,v,w) of a, b, c, and its squared distance. */
function closestOnTriangle(px: number, py: number, pz: number, g: BufferGeometry, ia: number, ib: number, ic: number): { u: number; v: number; w: number; d: number } {
  const pos = g.getAttribute('position');
  const ax = pos.getX(ia), ay = pos.getY(ia), az = pos.getZ(ia);
  const abx = pos.getX(ib) - ax, aby = pos.getY(ib) - ay, abz = pos.getZ(ib) - az;
  const acx = pos.getX(ic) - ax, acy = pos.getY(ic) - ay, acz = pos.getZ(ic) - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d00 = abx * abx + aby * aby + abz * abz, d01 = abx * acx + aby * acy + abz * acz, d11 = acx * acx + acy * acy + acz * acz;
  const d20 = apx * abx + apy * aby + apz * abz, d21 = apx * acx + apy * acy + apz * acz;
  const den = d00 * d11 - d01 * d01;
  let v = den > 1e-18 ? (d11 * d20 - d01 * d21) / den : 0, w = den > 1e-18 ? (d00 * d21 - d01 * d20) / den : 0;
  // clamp into the triangle (cheap: clamp then renormalise — accurate enough for nearest-sample use)
  v = Math.max(0, v); w = Math.max(0, w);
  const sum = v + w;
  if (sum > 1) { v /= sum; w /= sum; }
  const u = 1 - v - w;
  const qx = ax + abx * v + acx * w, qy = ay + aby * v + acy * w, qz = az + abz * v + acz * w;
  return { u, v, w, d: (px - qx) ** 2 + (py - qy) ** 2 + (pz - qz) ** 2 };
}

/** A few original triangles around the cut stems have corners in different UV islands (UV span of
 * 5% of the atlas or more), so they drag a streak of unrelated texels across the brow or muzzle.
 * Give each its own three vertex clones that all sample the UV of the nearest ordinary vertex. */
function flattenStretchedTriangles(g: BufferGeometry, kept: number[], stripVerts: Set<number>): void {
  const uv = g.getAttribute('uv');
  const pos = g.getAttribute('position');
  if (!uv) return;
  const bad: number[] = [];
  const badVerts = new Set<number>();
  // only around the cut stems: elsewhere the stretched triangles are left as modelled
  const stems = [...stripVerts].filter((_, i) => i % 3 === 0).map((v) => [pos.getX(v), pos.getY(v), pos.getZ(v)] as const);
  const nearStem = (x: number, y: number, z: number): boolean => stems.some(([a, b, c]) => (a - x) ** 2 + (b - y) ** 2 + (c - z) ** 2 < 0.08 * 0.08);
  for (let t = 0; t < kept.length; t += 3) {
    const a0 = kept[t]!;
    if (!nearStem(pos.getX(a0), pos.getY(a0), pos.getZ(a0))) continue;
    let span = 0;
    for (let a = 0; a < 3; a++) for (let b = a + 1; b < 3; b++) {
      const i = kept[t + a]!, j = kept[t + b]!;
      span = Math.max(span, Math.abs(uv.getX(i) - uv.getX(j)), Math.abs(uv.getY(i) - uv.getY(j)));
    }
    if (span > 0.05) { bad.push(t); for (let a = 0; a < 3; a++) badVerts.add(kept[t + a]!); }
  }
  if (!bad.length) return;
  const pure: number[] = [];
  const seen = new Set<number>();
  for (const v of kept) if (!badVerts.has(v) && !seen.has(v)) { seen.add(v); pure.push(v); }
  const count = pos.count;
  const clones = growAttributes(g, bad.length * 3);
  bad.forEach((t, n) => {
    let cx = 0, cy = 0, cz = 0;
    for (let k = 0; k < 3; k++) { const v = kept[t + k]!; cx += pos.getX(v) / 3; cy += pos.getY(v) / 3; cz += pos.getZ(v) / 3; }
    const best = donorVertex(g, pure, cx, cy, cz);
    for (let k = 0; k < 3; k++) {
      const source = kept[t + k]!, target = count + n * 3 + k;
      for (const [name, a] of clones) {
        const from = name === 'uv' ? best : source;
        for (let j = 0; j < a.itemSize; j++) a.array[target * a.itemSize + j] = a.array[from * a.itemSize + j]!;
      }
      kept[t + k] = target;
    }
  });
  for (const [name, a] of clones) g.setAttribute(name, a);
}

/** The nearest genuine face vertex to (x,y,z): whatever UV it carries is a fur colour from right there. */
function donorVertex(g: BufferGeometry, pure: number[], x: number, y: number, z: number): number {
  const pos = g.getAttribute('position');
  let best = pure[0]!, bd = Infinity;
  for (const q of pure) {
    const d = (pos.getX(q) - x) ** 2 + (pos.getY(q) - y) ** 2 + (pos.getZ(q) - z) ** 2;
    if (d < bd) { bd = d; best = q; }
  }
  return best;
}

/** Around the cut stems the surface folds over itself: some triangles face into the head. The material
 * is double-sided, so their back faces shade with a flipped normal and show as dark/grey chips inside
 * the black lip spot and on the brows. The fold's other layers cover the same spot, so near the cuts
 * a triangle whose winding disagrees with its own vertex normals is dropped. */
function dropFoldedTriangles(g: BufferGeometry, kept: number[], stripVerts: Set<number>): void {
  const pos = g.getAttribute('position'), nor = g.getAttribute('normal');
  if (!pos || !nor) return;
  const stems: number[] = [];
  for (const v of stripVerts) stems.push(pos.getX(v), pos.getY(v), pos.getZ(v));
  const out: number[] = [];
  let dropped = 0;
  for (let t = 0; t < kept.length; t += 3) {
    const a = kept[t]!, b = kept[t + 1]!, c = kept[t + 2]!;
    const ax = pos.getX(a), ay = pos.getY(a), az = pos.getZ(a);
    let near = false;
    for (let k = 0; k < stems.length && !near; k += 3) {
      near = (stems[k]! - ax) ** 2 + (stems[k + 1]! - ay) ** 2 + (stems[k + 2]! - az) ** 2 < 0.02 * 0.02;
    }
    if (near) {
      const ux = pos.getX(b) - ax, uy = pos.getY(b) - ay, uz = pos.getZ(b) - az;
      const vx = pos.getX(c) - ax, vy = pos.getY(c) - ay, vz = pos.getZ(c) - az;
      const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
      const nx = nor.getX(a) + nor.getX(b) + nor.getX(c), ny = nor.getY(a) + nor.getY(b) + nor.getY(c), nz = nor.getZ(a) + nor.getZ(b) + nor.getZ(c);
      if (fx * nx + fy * ny + fz * nz < 0) { dropped++; continue; }
    }
    out.push(a, b, c);
  }
  if (dropped) { kept.length = 0; for (const i of out) kept.push(i); }
}


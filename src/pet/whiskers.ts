import { BufferGeometry, Float32BufferAttribute, MeshBasicMaterial, Ray, SkinnedMesh, Uint16BufferAttribute, Vector3 } from 'three';
import type { FaceConfig } from '../types';

/** Grows fine whiskers on a cat whose model has none (pet.json model.face.whiskers: how high each row sits, in the model's
 * own units). A cat without that setting keeps the whiskers its model came with. Modelled ones are removed when the cat is
 * built (pipeline/cat/cleanFace.ts). */
export function growWhiskers(mesh: SkinnedMesh, face: FaceConfig | undefined): void {
  const at = face?.whiskers, g = mesh.geometry, kept = g.index;
  if (!at || !kept) return;
  const tri = kept;
  // Packing re-centres and scales the mesh; `frame` turns the model's own units into the packed ones.
  const { scale } = face.frame, offset = new Vector3(...face.frame.offset);
  const positions: number[] = [], colors: number[] = [], triangles: number[] = [];
  const joints: number[] = [], weights: number[] = [];
  const ray = new Ray(new Vector3(), new Vector3(0, 0, -1));
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), hit = new Vector3();
  const { position, skinIndex, skinWeight } = g.attributes;
  const steps = 14, sides = 4;

  function hair(x: number, y: number, dx: number, dy: number, dz: number, lift: number, opacity: number) {
    // Project the follicle onto the cleaned muzzle/brow in bind space. Give the whole
    // strand the nearest surface vertex's skin weights, including any jaw influence.
    ray.origin.set(x, y, 1.2).sub(offset).divideScalar(scale);
    const root = new Vector3(0, 0, 0);
    let anchor = -1;
    for (let i = 0; i < tri.count; i += 3) {
      a.fromBufferAttribute(position, tri.getX(i));
      if (a.z < 0.7) continue;
      b.fromBufferAttribute(position, tri.getX(i + 1));
      c.fromBufferAttribute(position, tri.getX(i + 2));
      if (!ray.intersectTriangle(a, b, c, false, hit) || hit.z <= root.z) continue;
      root.copy(hit);
      const da = a.distanceToSquared(hit), db = b.distanceToSquared(hit), dc = c.distanceToSquared(hit);
      anchor = tri.getX(i + (da < db && da < dc ? 0 : db < dc ? 1 : 2));
    }
    if (anchor < 0) return;
    root.z -= 0.003;
    const axis = new Vector3(dx, dy, dz).normalize();
    const across = new Vector3(-dy, dx, 0).normalize();
    const depth = new Vector3().crossVectors(axis, across);
    const point = new Vector3();
    for (let s = 0; s <= steps; s++) {
      const t = s / steps, arc = 4 * t * (1 - t);
      const radius = 0.00072 * (1 - 0.84 * t);
      const base = positions.length / 3;
      for (let j = 0; j < sides; j++) {
        const angle = j * Math.PI * 2 / sides;
        point.set(dx * t, dy * t + lift * arc, dz * t + 0.023 * arc).divideScalar(scale).add(root)
          .addScaledVector(across, radius * Math.cos(angle)).addScaledVector(depth, radius * Math.sin(angle));
        positions.push(point.x, point.y, point.z);
        colors.push(1, 0.94, 0.85, opacity * (1 - t * t));
        for (let k = 0; k < 4; k++) {
          joints.push(skinIndex.getComponent(anchor, k));
          weights.push(skinWeight.getComponent(anchor, k));
        }
        const v = base + j, next = base + (j + 1) % sides;
        if (s) triangles.push(v - sides, next - sides, v, v, next - sides, next);
      }
    }
  }

  for (const side of [-1, 1]) {
    for (let i = 0; i < 12; i++) {
      const row = Math.floor(i / 3), col = i % 3;
      const variation = Math.sin(8 * i + side);
      const x = 0.046 + col * 0.012 + (row % 2) * 0.005;
      const y = at.muzzle - row * 0.012 - col * 0.002;
      const length = 0.202 - 0.008 * row + 0.023 * variation;
      hair(side * x, y, side * length, 0.022 - i * 0.011 + 0.005 * variation,
        0.032 - col * 0.037 + 0.012 * variation, 0.014 + 0.004 * variation, 0.69 + 0.12 * variation);
    }
    for (let i = 0; i < 4; i++) {
      hair(side * (0.052 + i * 0.009), at.brow - i * 0.002,
        side * (0.033 + 0.019 * i), 0.103 - 0.02 * i + side * 0.004, 0.039 - i * 0.012, 0.01, 0.6);
    }
    for (let i = 0; i < 2; i++) {
      hair(side * (0.119 + i * 0.009), at.cheek - 0.013 * i,
        side * (0.102 - 0.014 * i), -0.015 - i * 0.023, 0.012, 0.009, 0.44);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 4));
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
  geometry.setIndex(triangles);
  const hairs = new SkinnedMesh(geometry, new MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false,
  }));
  hairs.name = 'Whiskers';
  hairs.frustumCulled = false;
  hairs.bind(mesh.skeleton, mesh.bindMatrix);
  mesh.parent?.add(hairs);
}

import { type BufferAttribute, ConeGeometry, Group, MathUtils, Matrix4, Mesh, MeshStandardMaterial, Ray, type SkinnedMesh, SphereGeometry, Vector3 } from 'three';
import { noseTip } from './fur';
import type { PetData, Point } from '../types';
import type { LoadedModel } from './loader';

/** Where the lips part: below the nose the muzzle steps back to the chin. Found on the cat's own face, in packed units. */
function lips(mesh: SkinnedMesh): Vector3 {
  const { position: pos } = mesh.geometry.attributes, index = mesh.geometry.index!, [nx, ny, nz] = noseTip(pos as BufferAttribute);
  const ray = new Ray(new Vector3(), new Vector3(0, 0, -1)), a = new Vector3(), b = new Vector3(), c = new Vector3(), hit = new Vector3();
  const near: number[] = [];
  for (let t = 0; t < index.count; t += 3) if (Math.abs(pos.getX(index.getX(t)) - nx) < 0.08 && Math.abs(pos.getY(index.getX(t)) - ny) < 0.16 && pos.getZ(index.getX(t)) > nz - 0.2) near.push(t);
  const surface = (y: number): number => {
    let z = -Infinity;
    ray.origin.set(nx, y, nz + 1);
    for (const t of near) { a.fromBufferAttribute(pos, index.getX(t)); b.fromBufferAttribute(pos, index.getX(t + 1)); c.fromBufferAttribute(pos, index.getX(t + 2)); if (ray.intersectTriangle(a, b, c, false, hit)) z = Math.max(z, hit.z); }
    return z;
  };
  let best = ny - 0.052, drop = 0;
  for (let d = 0.034; d < 0.085; d += 0.004) { const s = surface(ny - d) - surface(ny - d - 0.008); if (isFinite(s) && s > drop) { drop = s; best = ny - d - 0.004; } }
  const z = surface(best);
  return new Vector3(nx, best, isFinite(z) ? z : nz - 0.03);
}

/**
 * A tongue left out now and then, which every cat does, and a fang showing for cats that have one (pet.json model.face.mouth).
 * Both hang from the jaw, or from the head on a rig without a jaw. The tongue's place is worked out from the face unless pet.json sets it.
 */
export function petMouth(model: LoadedModel, data: PetData) {
  const face = data.model.face, mesh = model.skinned[0], bone = model.bones.get('jaw') ?? model.bones.get(data.model.bones.head ?? 'head');
  if (!bone || !mesh?.geometry.index) return;
  const index = mesh.skeleton.bones.indexOf(bone);
  if (index < 0) return;
  const mount = new Group();
  mount.name = 'Mouth';
  mount.matrixAutoUpdate = false;
  mount.matrix.multiplyMatrices(mesh.skeleton.boneInverses[index]!, mesh.bindMatrix);
  // Packing re-centres and scales the mesh inside the inverse binds; undo it so positions are in the model's own units.
  const offset = new Vector3(...(face?.frame.offset ?? [0, 0, 0])), scale = face?.frame.scale ?? 1, k = 1 / scale;
  mount.matrix.multiply(new Matrix4().makeScale(k, k, k)).multiply(new Matrix4().makeTranslation(-offset.x, -offset.y, -offset.z));
  bone.add(mount);
  const found = lips(mesh).multiplyScalar(scale).add(offset);
  const at = { tongue: face?.mouth?.tongue ?? ([found.x, found.y + 0.004, found.z - 0.022] as Point), fang: face?.mouth?.fang };

  const tongue = new Mesh(new SphereGeometry(1, 24, 12), new MeshStandardMaterial({ color: 0xd5717c, roughness: 0.46 }));
  tongue.name = 'Blep';
  tongue.scale.set(0.019, 0.0056, 0.015);
  tongue.rotation.set(0.39, 0, -0.06);
  const fang = new Mesh(new ConeGeometry(0.0029, 0.015, 12), new MeshStandardMaterial({ color: 0xe6dcc5, roughness: 0.56 }));
  fang.name = 'Fang';
  fang.rotation.set(-0.13, 0, Math.PI - 0.11);
  tongue.visible = fang.visible = false;
  mount.add(tongue, fang);

  let wait = 4 + Math.random() * 5, elapsed = 0, duration = 0, tooth = false;
  const update = (dt: number, relaxed: boolean): void => {
    if (duration === 0) {
      if (!relaxed || (wait -= dt) > 0) return;
      tooth = !!at.fang && Math.random() < 0.4;
      duration = tooth ? 4 + Math.random() * 4 : 3 + Math.random() * 6; // a cat forgets its tongue for a while
      elapsed = 0;
    }
    // If the cat starts moving during emergence, retract from the current depth.
    if (!relaxed) elapsed = Math.max(elapsed, duration - Math.min(elapsed, 0.32));
    elapsed = Math.min(duration, elapsed + dt);
    const reveal = MathUtils.smoothstep(Math.min(elapsed, duration - elapsed), 0, 0.32);
    if (tooth) {
      fang.visible = reveal > 0;
      fang.position.set(at.fang![0], at.fang![1] - reveal * 0.008, at.fang![2] + reveal * 0.009);
    } else {
      tongue.visible = reveal > 0;
      tongue.position.set(at.tongue[0], at.tongue[1] - reveal * 0.007, at.tongue[2] + reveal * 0.021);
    }
    if (elapsed >= duration) {
      duration = 0;
      wait = 12 + Math.random() * 18;
    }
  };
  /** Show one now, for previews and checks. False when this cat has no such thing. */
  const show = (what: 'blep' | 'tooth'): boolean => {
    if (what === 'tooth' && !at.fang) return false;
    tongue.visible = fang.visible = false;
    tooth = what === 'tooth'; duration = 8; elapsed = 0;
    return true;
  };
  return Object.assign(update, { show });
}

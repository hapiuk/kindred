// Turns one rigged cat model into something the app can play: shared movements, sleeping pose, bone names, eyes, size checks.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { openGlb, readSkeleton, mapBones, threeName } from './skeleton.mjs';
import { addEyes } from '../motion/eyes.mjs';
import { bakeMotions } from '../motion/bake.mjs';
import { animations as shared } from '../motion/clips.mjs';
import * as M from './measure.mjs';
import { cleanFace } from './cleanFace.ts';
import { repaintRoots } from './repaint.mjs';
import { BufferAttribute, BufferGeometry } from 'three';

// Starting settings for a cat without its own: coat, theme, memory questions, how it stands at the scratching post.
const DEFAULTS = 'pets/minka';

const ATTRS = { POSITION: 'position', NORMAL: 'normal', TEXCOORD_0: 'uv', JOINTS_0: 'skinIndex', WEIGHTS_0: 'skinWeight' };
/** Runs cleanFace on the glTF mesh and writes the result back. */
async function removeWhiskers(doc, mask) {
  const prim = doc.getRoot().listNodes().find((n) => n.getMesh() && n.getSkin()).getMesh().listPrimitives()[0];
  const g = new BufferGeometry(), buffer = doc.getRoot().listBuffers()[0];
  for (const [from, to] of Object.entries(ATTRS)) { const a = prim.getAttribute(from); g.setAttribute(to, new BufferAttribute(a.getArray().slice(), a.getElementSize(), a.getNormalized())); }
  g.setIndex(new BufferAttribute(prim.getIndices().getArray().slice(), 1));
  const first = g.getAttribute('position').count, was = g.index.array, caps = new Set(mask.caps), verts = new Set(mask.caps);
  for (let r = 0; r < mask.remove.length; r += 2) for (let i = mask.remove[r] * 3; i < mask.remove[r + 1] * 3; i++) verts.add(was[i]);
  cleanFace(g, mask);
  for (const s of prim.listSemantics()) if (!ATTRS[s]) prim.setAttribute(s, null); // e.g. tangents: rebuilt from the normals when drawn
  for (const [to, from] of Object.entries(ATTRS)) { const a = g.getAttribute(from), old = prim.getAttribute(to); prim.setAttribute(to, doc.createAccessor(to).setType(old.getType()).setArray(a.array).setNormalized(a.normalized).setBuffer(buffer)); }
  prim.setIndices(doc.createAccessor('index').setType('SCALAR').setArray(Uint32Array.from(g.index.array)).setBuffer(buffer));
  return repaintRoots(doc, prim, { verts, caps, first });
}
/** Packing re-centres and scales the mesh, hiding the change in the inverse binds. Read it back from there. */
function frameOf(before, after) {
  const bind = (doc) => { const skin = doc.getRoot().listSkins()[0], i = skin.listJoints().findIndex((j) => /^head$/i.test(j.getName())); return skin.getInverseBindMatrices().getElement(i, []); };
  const a = bind(before), b = bind(after), len = (m) => Math.hypot(m[0], m[1], m[2]), scale = len(b) / len(a);
  const d = [12, 13, 14].map((k) => b[k] - a[k]), s2 = len(a) ** 2; // translation moved by R*offset; undo R
  return { scale: +scale.toFixed(6), offset: [0, 4, 8].map((c) => +((a[c] * d[0] + a[c + 1] * d[1] + a[c + 2] * d[2]) / s2).toFixed(6)) };
}

/** `given` holds model settings someone set by hand for this cat (pet.json's `model`). They win over anything worked out here. */
export async function buildCat({ raw, out, soul, face, given = {}, mask }) {
  const donor = JSON.parse(fs.readFileSync(`${DEFAULTS}/pet.json`, 'utf8'));
  const { doc, io } = await openGlb(raw);
  if (mask) await removeWhiskers(doc, mask); // first: movements and measurements must fit the face as it will be shown
  await addEyes(doc, face ?? {}); // real eyes and lids, before movements so clips can close them
  const sk = readSkeleton(doc), map = mapBones(sk), mesh = M.readMesh(doc);

  // Every cat gets the whole movement library made for its own skeleton, so a rebuild always has the newest movements.
  const animations = shared(), wanted = new Set(Object.keys(animations));
  bakeMotions(doc);
  const stand = M.bounds(M.skinned(sk, mesh, new Map()));

  // Eyes and nose: a person's marks win over the guess.
  const view = await M.faceView(mesh, map), guess = M.guessFace(view);
  const eyes = { ...guess, ...face };
  const checks = [];
  const check = (ok, text) => checks.push({ ok: !!ok, text });
  check(eyes.eyeL && eyes.eyeR && eyes.nose, 'Eyes and nose found');
  check(face || guess.confidence > 0.5, face ? 'Eyes marked by hand' : `Eyes found automatically (${Math.round(guess.confidence * 100)}% sure)`);
  const triangles = mesh.index.length / 3, size = stand.max.map((v, i) => v - stand.min[i]);
  check(triangles <= 12000, `${triangles} triangles (limit 12000)`);
  check(size[2] > size[1] && size[1] > size[0], `Body is longer than tall and taller than wide (${size.map((v) => v.toFixed(2)).join(' × ')})`);
  check(map.tail.length >= 3, `${map.tail.length} tail bones`);
  checks.push({ ok: true, note: !(map.earL.length && map.earR.length), text: map.earL.length && map.earR.length ? 'Both ears can move' : 'This rig has no bones for one or both ears, so they stay still' });

  const names = (list) => list.map((n) => threeName(n.getName()));
  const { fur } = donor.model;
  const pet = {
    schema: 1, species: 'cat', speciesPack: 'cat', memorial: false, owners: [], theme: donor.theme, memories: donor.memories,
    favourites: { food: '', toy: '', napSpot: '', timeOfDay: '' }, quirks: [], catchphrases: [], voice: { meowPitch: 1, purrDepth: 0.6 },
    traits: { energy: 50, affection: 50, appetite: 50, curiosity: 50, sass: 50 },
    ...soul,
    model: {
      file: 'model.glb', rig: 'meshy-quadruped', scale: 1, yawOffsetDeg: 0,
      fur: { ...fur, length: soul.coat === 'long' ? 0.026 : fur.length, eyeUV: eyes.eyeL ? M.eyeBoxes(mesh, [eyes.eyeL, eyes.eyeR], 0.05) : [] },
      bones: { head: threeName(map.head.getName()), neck: names(map.spine).at(-1), chest: map.chest ? threeName(map.chest.getName()) : names(map.spine).at(-2),
        spine: names(map.spine).filter((n) => !/^(chest|neck)/i.test(n)).slice(0, 4), tail: names(map.tail), earL: names(map.earL), earR: names(map.earR) },
      scratch: donor.model.scratch,
      ...given, animations, sleepPose: undefined, // the library's sleep clip already lies down
    },
  };
  delete pet.coat;

  fs.mkdirSync(out, { recursive: true });
  const full = path.join(out, 'model.full.glb'), small = path.join(out, 'model.glb');
  await io.write(full, doc);
  // Before packing: the glitch check measures the cat's height from the mesh, and packing rescales that.
  let moves = '', clean = true;
  try { moves = execFileSync('node', ['pipeline/motion/check.mjs', full], { encoding: 'utf8' }); } catch (e) { clean = false; moves = `${e.stdout || e.message}`; }
  check(clean, clean ? 'Movements are free of glitches' : `Movement glitches: ${moves.split('\n').slice(1).map((l) => l.trim()).filter(Boolean).join('; ')}`);
  const { doc: before } = await openGlb(full);
  execFileSync('node_modules/.bin/gltf-transform', ['optimize', full, small, '--compress', 'meshopt', '--texture-compress', 'webp', '--texture-size', '2048', '--simplify', 'false', '--join', 'false', '--flatten', 'false'], { stdio: 'pipe' });
  fs.rmSync(full);
  const { doc: done } = await openGlb(small);
  if (pet.model.face) pet.model.face = { ...pet.model.face, frame: frameOf(before, done) };
  const kept = new Set(done.getRoot().listNodes().map((n) => threeName(n.getName())));
  check([...pet.model.bones.tail, pet.model.bones.head].every((n) => kept.has(n)), 'Every bone the app needs survived packing');
  const have = new Set(done.getRoot().listAnimations().map((a) => a.getName()));
  check([...wanted].every((n) => have.has(n)), `${wanted.size} movements`);
  check(done.getRoot().listAnimations().every((a) => a.getExtras().kindred), 'Movement notes survived packing');
  const mb = fs.statSync(small).size / 1048576;
  check(mb < 8, `Model is ${mb.toFixed(1)} MB (limit 8)`);
  fs.writeFileSync(path.join(out, 'pet.json'), JSON.stringify(pet, null, 2));
  fs.writeFileSync(path.join(out, 'face.png'), await view.png());
  return { checks, eyes, view: { eyeL: eyes.eyeL && view.toPx(...eyes.eyeL), eyeR: eyes.eyeR && view.toPx(...eyes.eyeR), nose: eyes.nose && view.toPx(...eyes.nose) } };
}

#!/usr/bin/env node
// Merge animation clips from Meshy "Animation_*_withSkin.glb" files into a pet's base model.
// The clips share the same rig (bone names), so channels are retargeted by node name.
//
// Usage: node pipeline/merge-animations.mjs pets/minka/model.raw.glb pets/minka/animations pets/minka/model.glb
// Each <clip>.glb in the animations folder becomes an animation named <clip> (file stem).
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { readdirSync } from 'node:fs';
import { join, basename } from 'node:path';

const [basePath, animDir, outPath] = process.argv.slice(2);
if (!basePath || !animDir || !outPath) {
  console.error('Usage: merge-animations.mjs <base.glb> <animations-dir> <out.glb>');
  process.exit(1);
}

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const base = await io.read(basePath);
const root = base.getRoot();
const buffer = root.listBuffers()[0] ?? base.createBuffer();
const nodesByName = new Map(root.listNodes().map((n) => [n.getName(), n]));

// Drop any existing animations so re-running is idempotent.
for (const a of root.listAnimations()) a.dispose();

const copyAccessor = (src) =>
  base
    .createAccessor(src.getName())
    .setType(src.getType())
    .setArray(src.getArray().slice())
    .setNormalized(src.getNormalized())
    .setBuffer(buffer);

const files = readdirSync(animDir).filter((f) => f.endsWith('.glb')).sort();
for (const file of files) {
  const clipName = basename(file, '.glb');
  const doc = await io.read(join(animDir, file));
  const srcAnims = doc.getRoot().listAnimations();
  if (!srcAnims.length) { console.warn(`! ${file}: no animation`); continue; }
  const anim = base.createAnimation(clipName);
  let channels = 0, skipped = 0;
  for (const src of srcAnims) {
    for (const ch of src.listChannels()) {
      const target = ch.getTargetNode();
      const node = target && nodesByName.get(target.getName());
      if (!node) { skipped++; continue; }
      const s = ch.getSampler();
      const sampler = base
        .createAnimationSampler()
        .setInput(copyAccessor(s.getInput()))
        .setOutput(copyAccessor(s.getOutput()))
        .setInterpolation(s.getInterpolation());
      anim.addSampler(sampler).addChannel(
        base.createAnimationChannel().setTargetNode(node).setTargetPath(ch.getTargetPath()).setSampler(sampler),
      );
      channels++;
    }
  }
  console.log(`+ ${clipName}: ${channels} channels${skipped ? `, ${skipped} skipped (no matching node)` : ''}`);
}

await io.write(outPath, base);
console.log(`→ ${outPath}`);

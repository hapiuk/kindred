#!/usr/bin/env node
// One cat, from order to pack. Everything private stays in cats-work/<cat>/ (git-ignored).
//   npm run cat -- key                                   make the pack signing key (once, build machine only)
//   npm run cat -- new <orderId> --name Etoile [--intake intake.json]
//   npm run cat -- new <orderId> --from pets/minka        a cat already made by hand: its model, settings and whisker mask
//   npm run cat -- model <orderId> rigged.glb            the approved, rigged model
//   npm run cat -- build <orderId>                       movements, sleeping pose, checks
//   npm run cat -- look <orderId>                        pictures of the cat in the real app
//   npm run cat -- approve <orderId>                     you looked at the pictures and it is right
//   npm run cat -- pack <orderId>                        signed cat.kcat, ready for `server.py publish`
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import { buildCat } from './build.mjs';
import { makeKey, publicKey, writePack, checkPack, sha256 } from './pack.mjs';

const { positionals: [cmd, order, file], values } = parseArgs({ allowPositionals: true, options: { name: { type: 'string' }, intake: { type: 'string' }, from: { type: 'string' } } });
const die = (m) => { console.error(m); process.exit(1); };
if (cmd === 'key') {
  makeKey();
  fs.writeFileSync('src/pet/packKey.ts', `// The public half of the cat pack signing key (npm run cat -- key). Safe to share; the private half never leaves the build machine.\nexport const PACK_KEY = '${publicKey()}';\n`);
  console.log('Made .keys/cat-pack.pem and src/pet/packKey.ts. Back the key up next to the release keystore.');
  process.exit(0);
}
if (!/^[0-9a-f]{16}$/.test(order ?? '')) die('Give the 16-character order reference.');
const id = 'c' + order, dir = path.resolve('cats-work', id), at = (...p) => path.join(dir, ...p), jobFile = at('job.json');
const load = () => { try { return JSON.parse(fs.readFileSync(jobFile, 'utf8')); } catch { return die(`No such cat. Start with: npm run cat -- new ${order} --name "…"`); } };
const save = (job) => fs.writeFileSync(jobFile, JSON.stringify(job, null, 2), { mode: 0o600 });
/** what approval is tied to: change the model or details and the cat needs looking at again */
const stamp = () => sha256(Buffer.concat(['model.glb', 'pet.json'].map((f) => fs.readFileSync(at('build', f)))));

if (cmd === 'new') {
  if (fs.existsSync(jobFile)) die('That cat already exists.');
  if (values.from) {
    const { id: was, model: given, ...soul } = JSON.parse(fs.readFileSync(path.join(values.from, 'pet.json'), 'utf8'));
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    save({ id, rev: 0, stage: 'model', from: path.relative('.', path.resolve(values.from)), soul: { ...soul, id, was } });
    console.log(`Started ${soul.name} from ${values.from}. Next: build.`);
    process.exit(0);
  }
  const intake = values.intake ? JSON.parse(fs.readFileSync(values.intake, 'utf8')) : {};
  const name = values.name ?? intake.name ?? die('Give --name or --intake.');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  save({ id, rev: 0, stage: 'new', personality: intake.personality ?? '',
    soul: { id, name, pronoun: 'they', breed: '', tagline: '', coat: 'short', traits: { energy: 50, affection: 50, appetite: 50, curiosity: 50, sass: 50 }, quirks: [], catchphrases: [] } });
  console.log(`Started ${name}. Fill in "soul" in ${jobFile} from their Soul Card.`);
} else if (cmd === 'model') {
  const job = load();
  if (!file) die('Give the rigged .glb file.');
  fs.copyFileSync(file, at('model.raw.glb'));
  save({ ...job, stage: 'model', approved: null });
  console.log('Model added.');
} else if (cmd === 'build') {
  const job = load();
  // A cat made from a folder follows that folder, so rebuilding picks up new movements or settings.
  const src = (f) => job.from ? path.join(job.from, f) : at(f), json = (f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : undefined);
  const made = await buildCat({ raw: job.from ? src('model.glb') : at('model.raw.glb'), out: at('build'), soul: job.soul, face: job.face,
    given: job.from ? json(src('pet.json')).model : job.model, mask: json(src('whisker-mask.json')) });
  for (const c of made.checks) console.log(c.note ? 'note ' : c.ok ? '  ok ' : '  !! ', c.text);
  save({ ...job, stage: 'built', approved: null, checks: made.checks, found: made.view });
  if (made.checks.some((c) => !c.ok)) process.exitCode = 1;
} else if (cmd === 'look') {
  load();
  execFileSync('node', ['pipeline/cat/look.cjs', at('build'), at('look')], { stdio: 'inherit' });
} else if (cmd === 'approve') {
  const job = load();
  if (job.checks?.some((c) => !c.ok)) die('Some checks failed. Fix those first.');
  if (!fs.existsSync(at('look', 'portrait.png'))) die(`Look at the cat first: npm run cat -- look ${order}`);
  save({ ...job, stage: 'approved', approved: stamp() });
  console.log('Approved.');
} else if (cmd === 'pack') {
  const job = load();
  if (!job.approved || job.approved !== stamp()) die('This version has not been approved.');
  const portrait = await sharp(at('look', 'portrait.png')).resize(512, 512).webp({ quality: 88 }).toBuffer();
  const rev = job.rev + 1;
  const pack = writePack({ id, rev, name: job.soul.name, files: [
    { name: 'pet.json', type: 'application/json', data: Buffer.from(JSON.stringify(JSON.parse(fs.readFileSync(at('build', 'pet.json'), 'utf8')))) },
    { name: 'model.glb', type: 'model/gltf-binary', data: fs.readFileSync(at('build', 'model.glb')) },
    { name: 'portrait.webp', type: 'image/webp', data: portrait }] });
  checkPack(pack);
  fs.writeFileSync(at(`${id}-${rev}.kcat`), pack, { mode: 0o600 });
  save({ ...job, rev, stage: 'packed' });
  console.log(`${at(`${id}-${rev}.kcat`)}  ${(pack.length / 1048576).toFixed(1)} MB`);
} else if (cmd === 'preview') {
  // The app shows these cats until someone redeems a code. Anyone can download the app, so nothing about the family goes in.
  const { was: _w, owners: _o, birthday: _b, gotchaDay: _g, quirks: _q, catchphrases: _c, tagline: _t, memories: _m, ...pet } = JSON.parse(fs.readFileSync(at('build', 'pet.json'), 'utf8'));
  const slug = pet.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), own = `preview-${slug}`, out = path.resolve('public/preview'), index = path.join(out, 'cats.json');
  fs.mkdirSync(out, { recursive: true });
  const pack = writePack({ id: own, rev: 1, name: pet.name, files: [
    { name: 'pet.json', type: 'application/json', data: Buffer.from(JSON.stringify({ ...pet, id: own, owners: [], birthday: '', gotchaDay: '', quirks: [], catchphrases: [], tagline: '', memories: [] })) },
    { name: 'model.glb', type: 'model/gltf-binary', data: fs.readFileSync(at('build', 'model.glb')) }] });
  checkPack(pack);
  fs.writeFileSync(path.join(out, `${slug}.kcat`), pack);
  const list = fs.existsSync(index) ? JSON.parse(fs.readFileSync(index, 'utf8')) : [];
  fs.writeFileSync(index, JSON.stringify([...new Set([...list, `${slug}.kcat`])]) + '\n');
  console.log(`${pet.name} is in the preview, ${(pack.length / 1048576).toFixed(1)} MB`);
} else die('Commands: key, new, model, build, look, approve, pack, preview');

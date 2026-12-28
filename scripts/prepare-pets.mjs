// Puts cats on the dev server: npm run pet:prepare -- minka,binky
// Uses the same builder as a customer's cat, so what you see in the browser is what a pack would hold. Dev only: the app ships without cats.
import fs from 'node:fs';
import path from 'node:path';
import { buildCat } from '../pipeline/cat/build.mjs';

process.chdir(path.resolve(import.meta.dirname, '..'));
const ids = [...new Set((process.argv[2] ?? 'minka').split(',').map((s) => s.trim()).filter(Boolean))];
const json = (f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : undefined);
for (const id of ids) {
  if (!/^[a-zA-Z0-9_-]+$/.test(id) || !fs.existsSync(`pets/${id}/model.glb`)) throw new Error(`There is no pets/${id}/model.glb`);
  const { model, ...soul } = json(`pets/${id}/pet.json`), out = `public/pets/${id}`;
  fs.rmSync(out, { recursive: true, force: true });
  const { checks } = await buildCat({ raw: `pets/${id}/model.glb`, out, soul: { ...soul, id }, given: model, mask: json(`pets/${id}/whisker-mask.json`) });
  for (const c of checks.filter((c) => !c.ok || c.note)) console.log(`${id}: ${c.text}`);
  fs.rmSync(`${out}/face.png`);
  for (const f of ['portrait.png', 'icon.png']) if (fs.existsSync(`pets/${id}/${f}`)) fs.copyFileSync(`pets/${id}/${f}`, `${out}/${f}`);
}
fs.writeFileSync('public/pets/manifest.json', JSON.stringify({ pets: ids }, null, 2) + '\n');
console.log(`Ready on the dev server: ${ids.join(', ')}`);

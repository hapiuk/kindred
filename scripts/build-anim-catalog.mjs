import fs from 'node:fs';
import path from 'node:path';

const source = fs.readFileSync('docs/ASSET_REGISTER.md', 'utf8');
const rows = source.split(/\r?\n/).filter((line) => /^\|\s*(?:MIN-A|BIN-A)\d+\s*\|/.test(line));
const catalog = [];
for (const line of rows) {
  const cells = line.split('|').slice(1, -1).map((cell) => cell.trim().replace(/^`|`$/g, ''));
  const [id, rawName, file, action, actionId, taskId, duration, loop, usedFor] = cells;
  if (!id || !rawName) continue;
  const clip = rawName.replace(/\s*\(mapped to .*\)$/, '').trim();
  const group = id.startsWith('BIN-') ? 'binky' : Number(id.slice(-2)) >= 20 ? 'minka-v2' : 'minka';
  catalog.push({ id, pet: group, clip, file, action, actionId: Number(actionId), taskId, duration: Number.parseFloat(duration), loop: loop === '✓' ? true : loop === '–' ? false : null, usedFor: usedFor ?? '' });
}
const output = { generatedFrom: 'docs/ASSET_REGISTER.md', clips: catalog };
fs.mkdirSync('docs', { recursive: true });
fs.writeFileSync('docs/animation-catalog.json', `${JSON.stringify(output, null, 2)}\n`);
console.log(`Wrote ${catalog.length} clip records to docs/animation-catalog.json`);

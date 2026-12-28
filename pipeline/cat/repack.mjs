// Packs a cat that has already been looked at and approved for another order reference: node pipeline/cat/repack.mjs minka <orderId>
// The rehearsal order (…b1 for Minka, …b2 for Binky) carries the approval; the model must come out the same. Prints the pack's path.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
const [name, order] = process.argv.slice(2), tried = { minka: '00000000000000b1', binky: '00000000000000b2' }[name];
if (!tried || !/^[0-9a-f]{16}$/.test(order ?? '')) throw new Error('Usage: repack.mjs minka|binky <orderId>');
const dir = (o) => `cats-work/c${o}`, sha = (...f) => { const h = createHash('sha256'); f.forEach((x) => h.update(fs.readFileSync(x))); return h.digest('hex'); };
const cat = (...a) => execFileSync('node', ['pipeline/cat/cli.mjs', ...a], { stdio: ['ignore', 'pipe', 'inherit'] }).toString();
const seen = JSON.parse(fs.readFileSync(`${dir(tried)}/job.json`, 'utf8'));
if (!seen.approved || seen.approved !== sha(`${dir(tried)}/build/model.glb`, `${dir(tried)}/build/pet.json`)) throw new Error(`${name} has changed since it was approved. Look at it again first.`);
if (!fs.existsSync(`${dir(order)}/job.json`)) cat('new', order, '--from', `pets/${name}`);
cat('build', order);
if (sha(`${dir(order)}/build/model.glb`) !== sha(`${dir(tried)}/build/model.glb`)) throw new Error('This build came out different from the approved one.');
fs.cpSync(`${dir(tried)}/look`, `${dir(order)}/look`, { recursive: true });
cat('approve', order);
console.log(cat('pack', order).trim().split(/\s{2,}/)[0]);

// Cat pack format: "KCAT1\n" | u32 BE header length | header JSON | 64-byte ECDSA P-256 signature | the files, in header order.
// The signature covers everything before it; the header holds each file's sha256, so it covers the files too.
import { createHash, generateKeyPairSync, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const MAGIC = Buffer.from('KCAT1\n');
export const KEY = process.env.KINDRED_CAT_KEY || path.resolve('.keys/cat-pack.pem');
export const sha256 = (b) => createHash('sha256').update(b).digest('hex');

/** Makes the signing key once. Never replaces one: packs signed by a lost key can no longer be updated. */
export function makeKey() {
  if (fs.existsSync(KEY)) throw new Error(`There is already a pack key at ${KEY}. It is never replaced.`);
  fs.mkdirSync(path.dirname(KEY), { recursive: true, mode: 0o700 });
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  fs.writeFileSync(KEY, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
}
/** the public half, as the app stores it (raw point, base64) */
export function publicKey() {
  const jwk = createPublicKey(createPrivateKey(fs.readFileSync(KEY))).export({ format: 'jwk' });
  return Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64');
}
export function writePack({ id, rev, name, files }) {
  const header = Buffer.from(JSON.stringify({ schema: 1, id, rev, name, files: files.map((f) => ({ name: f.name, type: f.type, size: f.data.length, sha256: sha256(f.data) })) }));
  const length = Buffer.alloc(4); length.writeUInt32BE(header.length);
  const signed = Buffer.concat([MAGIC, length, header]);
  const signature = sign('sha256', signed, { key: createPrivateKey(fs.readFileSync(KEY)), dsaEncoding: 'ieee-p1363' });
  return Buffer.concat([signed, signature, ...files.map((f) => f.data)]);
}
export function checkPack(buf) {
  const end = 10 + buf.readUInt32BE(6), info = JSON.parse(buf.subarray(10, end));
  if (!verify('sha256', buf.subarray(0, end), { key: createPublicKey(createPrivateKey(fs.readFileSync(KEY))), dsaEncoding: 'ieee-p1363' }, buf.subarray(end, end + 64))) throw new Error('Bad signature');
  let at = end + 64;
  for (const f of info.files) { if (sha256(buf.subarray(at, at + f.size)) !== f.sha256) throw new Error(`Damaged: ${f.name}`); at += f.size; }
  if (at !== buf.length) throw new Error('Wrong length');
  return info;
}

// Pictures of an unfinished cat in the real app: every movement at several moments, the sleeping pose, and a cut-out portrait.
// Usage: node pipeline/cat/look.cjs <buildDir> <outDir>     (starts and stops its own dev server)
const fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const sharp = require('sharp');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const EXE = process.env.CHROME;
const [build, out] = process.argv.slice(2), PORT = Number(process.env.KINDRED_PORT || 5194), BASE = `http://localhost:${PORT}`;
const pet = JSON.parse(fs.readFileSync(path.join(build, 'pet.json'), 'utf8')), S = 300;
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const web = spawn('node_modules/.bin/vite', ['--port', String(PORT), '--strictPort', '--host', 'localhost', '--bypass-lock'], { stdio: 'ignore', env: { ...process.env, KINDRED_VITE_CACHE: `.cache/vite-${PORT}` } });
  let b;
  try {
    for (let i = 0; ; i++) { try { await fetch(BASE); break; } catch { if (i > 60) throw new Error('The dev server did not start.'); await new Promise((r) => setTimeout(r, 500)); } }
    b = await chromium.launch({ executablePath: EXE, args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'] });
    const p = await b.newPage({ viewport: { width: S, height: S } });
    p.setDefaultTimeout(120000);
    p.on('pageerror', (e) => console.error('PAGE ERROR', e.message));
    await p.route('**/pets/manifest.json', (r) => r.fulfill({ json: { pets: [pet.id] } }));
    await p.route(`**/pets/${pet.id}/*`, (r) => {
      const f = path.join(build, path.basename(new URL(r.request().url()).pathname));
      return fs.existsSync(f) ? r.fulfill({ body: fs.readFileSync(f), contentType: f.endsWith('json') ? 'application/json' : 'application/octet-stream' }) : r.fulfill({ status: 404 });
    });
    const open = async (view) => {
      await p.goto(`${BASE}/?pet=${pet.id}&clip=idle&view=${view}&hour=13&t=0`);
      await p.waitForFunction(() => window.__k?.pet && document.getElementById('loading').style.display === 'none');
    };
    // Hold the game still and draw each moment directly: no waiting, and the cat cannot wander out of shot.
    const states = Object.keys(pet.model.animations).filter((n) => n !== 'sleep');
    await open('three_quarter');
    const shots = await p.evaluate(async ([states, S]) => {
      const { pet, dio, game } = window.__k, out = {};
      game.update = () => {};
      for (const c of dio.world.children) if (c !== pet.root) c.visible = c.type === 'Mesh';
      const face = document.createElement('canvas'); face.width = face.height = S;
      const draw = (az, pol, dist, settle = 12) => {
        pet.root.position.set(0, 0, 0); pet.root.rotation.y = 0;
        Object.assign(dio, { az, pol, dist }); dio.target.set(0, 0.24, 0);
        for (let i = 0; i < settle; i++) { pet.update(1 / 30, i / 30); dio.update(1 / 30, i / 30, 13); }
        dio.render(); face.getContext('2d').drawImage(dio.canvas, 0, 0, S, S);
        return face.toDataURL('image/jpeg', 0.9).split(',')[1];
      };
      for (const name of states) for (const f of [0, 0.25, 0.5, 0.75]) {
        pet.playQaClip(name, 0); pet.setQaTime(pet.current.duration * f);
        for (const [view, az] of [['front', 0.55], ['side', Math.PI / 2]]) (out[view] ??= []).push(draw(az, 1.3, 1.9, view === 'front' ? 12 : 1)); // same moment from the side: already settled
        await new Promise((r) => setTimeout(r));
      }
      pet.playQaClip('sleep');
      out.sleep = [[0.55, 1.2], [1.57, 1.2], [3.6, 1.2], [0.55, 0.3]].map(([az, pol]) => draw(az, pol, 1.9));
      return out;
    }, [states, S]);
    for (const [view, imgs] of Object.entries(shots)) await sharp({ create: { width: S * 4, height: S * Math.ceil(imgs.length / 4), channels: 3, background: '#fff' } })
      .composite(imgs.map((d, i) => ({ input: Buffer.from(d, 'base64'), left: (i % 4) * S, top: Math.floor(i / 4) * S }))).jpeg({ quality: 82 }).toFile(path.join(out, view === 'sleep' ? 'sleep.jpg' : `moves-${view}.jpg`));
    // portrait: the same frame on black and on white gives a clean cut-out, soft fur edges included
    await p.setViewportSize({ width: 1024, height: 1024 });
    await open('three_quarter');
    const [bk, wh] = await p.evaluate(async () => {
      const { dio, pet, game } = window.__k; game.update = () => {}; pet.setFur(false); // shells speckle this close, as in the app icon mode
      const own = new Set(); pet.root.traverse((o) => own.add(o));
      dio.scene.traverse((o) => { if ((o.isMesh || o.isPoints || o.isSprite || o.isLine) && !own.has(o)) o.layers.disableAll(); });
      dio.scene.fog = null; Object.assign(dio, { az: 0.35, pol: 1.32, dist: 2.4 }); dio.target.set(0, 0.28, 0);
      await new Promise((r) => setTimeout(r, 2500)); pet.setQaTime(0); await new Promise((r) => setTimeout(r, 400));
      const C = dio.key.color.constructor, grab = (c) => { dio.scene.background = new C(c); dio.render(); return dio.canvas.toDataURL('image/png').split(',')[1]; };
      return [grab('#000000'), grab('#ffffff')];
    });
    const read = (s) => sharp(Buffer.from(s, 'base64')).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const [k, w] = [await read(bk), await read(wh)], n = k.info.width * k.info.height, px = Buffer.alloc(n * 4);
    for (let i = 0; i < n; i++) {
      const a = 1 - Math.max(0, Math.min(1, ((w.data[i * 3] - k.data[i * 3]) + (w.data[i * 3 + 1] - k.data[i * 3 + 1]) + (w.data[i * 3 + 2] - k.data[i * 3 + 2])) / 765));
      for (let c = 0; c < 3; c++) px[i * 4 + c] = a > 0.02 ? Math.min(255, k.data[i * 3 + c] / a) : 0;
      px[i * 4 + 3] = a > 0.02 ? Math.round(a * 255) : 0;
    }
    const cut = await sharp(px, { raw: { width: k.info.width, height: k.info.height, channels: 4 } }).trim({ threshold: 1 }).png().toBuffer();
    await sharp(cut).resize(480, 480, { fit: 'contain', background: '#0000' }).extend({ top: 16, bottom: 16, left: 16, right: 16, background: '#0000' }).png().toFile(path.join(out, 'portrait.png'));
    console.log(`Pictures are in ${out}`);
  } finally { await b?.close(); web.kill(); }
})().catch((e) => { console.error(e); process.exitCode = 1; });

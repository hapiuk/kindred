// Regenerates a pet's per-pet artwork from the running Vite dev server (:5192), rendered by the app itself:
//   pets/<id>/icon.png      1024x1024 RGB  - the app's `?portrait=1` launcher-icon mode, unmodified
//                                            (head and shoulders, cream->blush backdrop, fur off as that mode sets).
//   pets/<id>/portrait.png  512x512 RGBA   - full body, three-quarter, transparent: the app's QA view
//                                            (`?clip=idle&view=...`, the cat alone) with the app's real materials,
//                                            runtime shell fur + fins and whiskers, matted from black/white renders
//                                            and framed to the same box as the previous portrait (pipeline/pet_portrait.py).
// Usage: node pipeline/capture-pet-art.cjs <outDir> <id> [<id> ...]     then copy outDir/<id>/*.png into pets/<id>/.
// The dev server serves public/pets/<id>/ (the packed shipped model), so it must hold a current build of each pet.
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const EXE = process.env.CHROME;
const URL = process.env.DEV_URL || 'http://localhost:5192';
const ROOT = path.resolve(__dirname, '..');
// Portrait camera: three-quarter from slightly above, head toward the left, like the original Meshy thumbnails.
const CAM = { az: Number(process.env.PORTRAIT_AZ || 0.2), pol: Number(process.env.PORTRAIT_POL || 1.32), dist: 2.4, target: [0, 0.3, 0] };
const whiskersUp = () => { let w = false; window.__k.pet.root.traverse(o => { if (o.name === 'Whiskers') w = true; }); return w; };
(async () => {
  const [out, ...ids] = process.argv.slice(2);
  if (!out || !ids.length) throw new Error('usage: capture-pet-art.cjs <outDir> <id> [...]');
  const b = await chromium.launch({ executablePath: EXE, args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'] });
  try {
    for (const id of ids) {
      const dir = path.join(out, id); fs.mkdirSync(dir, { recursive: true });
      if (!process.env.SKIP_ICON) {
        // ---- icon: the app's own ?portrait=1 mode, screenshot as-is (1024 CSS px, DSF 1)
        const p = await b.newPage({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: 1 });
        p.setDefaultTimeout(120000);
        p.on('pageerror', e => console.error('PAGEERROR', e.message));
        await p.goto(`${URL}/?portrait=1&pet=${id}`);
        await p.waitForFunction(() => window.__portraitReady === true && window.__k && window.__k.pet);
        await p.waitForFunction(whiskersUp);
        // Framing compensation (camera aim only): with the current models runPortrait frames the head ~60 px lower
        // (same scale, eye spacing within 1%) than in the shipped icons it originally produced. Aim the camera
        // ICON_DY world units lower (measured by eye position against the shipped icons: 0.021 = 55-64 px at 1024) to keep the icon framing.
        await p.evaluate(dy => {
          const { dio, pet } = window.__k; const orig = pet.headWorld.bind(pet);
          pet.headWorld = v => { orig(v); v.y += dy; return v; };
          for (let i = 0; i < 90; i++) { const hd = pet.headWorld(dio.target.clone()); dio.target.set(hd.x, hd.y - 0.06, hd.z); dio.update(1 / 30, 1, 13); }
          dio.render();
        }, Number(process.env.ICON_DY ?? -0.021));
        await p.waitForTimeout(1500);
        await p.screenshot({ path: path.join(dir, 'icon.png'), clip: { x: 0, y: 0, width: 1024, height: 1024 } });
        console.log(id, 'icon.png');
        await p.close();
      }
      if (!process.env.SKIP_PORTRAIT) {
        // ---- portrait: QA view, real materials + fur, black/white pair for the matte
        const p = await b.newPage({ viewport: { width: 900, height: 900 }, deviceScaleFactor: 2 });
        p.setDefaultTimeout(120000);
        p.on('pageerror', e => console.error('PAGEERROR', e.message));
        await p.goto(`${URL}/?pet=${id}&clip=idle&view=three_quarter&hour=13&t=0`);
        await p.waitForFunction(() => window.__k && window.__k.pet && window.__k.dio);
        await p.waitForFunction(() => {
          let w = false, shells = 0, fins = 0;
          window.__k.pet.root.traverse(o => { if (o.name === 'Whiskers') w = true; if (/-fur-\d+$/.test(o.name)) shells++; if (/-fur-fins$/.test(o.name)) fins++; });
          return w && shells > 0 && fins > 0;
        });
        const info = await p.evaluate(cam => {
          const { dio, pet, game } = window.__k;
          pet.setFur(true); pet.lockFurShells(10);
          Object.assign(pet.rig, { nextTwitch: 1e9, nextFlick: 1e9 });
          if (game) game.update = () => {};
          for (const c of dio.world.children) if (c !== pet.root) c.visible = false;
          dio.room.group.visible = false; dio.scene.fog = null;
          dio.az = cam.az; dio.pol = cam.pol; dio.dist = cam.dist; dio.target.set(...cam.target);
          let shells = 0, fins = 0; pet.root.traverse(o => { if (o.visible && /-fur-\d+$/.test(o.name)) shells++; if (o.visible && /-fur-fins$/.test(o.name)) fins++; });
          return { shells, fins };
        }, CAM);
        await p.waitForTimeout(2500);
        await p.evaluate(() => window.__k.pet.setQaTime(0));
        await p.waitForTimeout(400);
        const [bk, wh] = await p.evaluate(() => {
          const { dio } = window.__k; const C = dio.key.color.constructor;
          const grab = c => { dio.scene.background = new C(c); dio.render(); return dio.canvas.toDataURL('image/png'); };
          return [grab('#000000'), grab('#ffffff')];
        });
        fs.writeFileSync(path.join(dir, 'portrait.black.png'), Buffer.from(bk.split(',')[1], 'base64'));
        fs.writeFileSync(path.join(dir, 'portrait.white.png'), Buffer.from(wh.split(',')[1], 'base64'));
        await p.close();
        // framing reference: the original (Meshy thumbnail) portrait, backed up in assets/originals/pets/<id>/
        const orig = path.join(ROOT, 'assets', 'originals', 'pets', id, 'portrait.png');
        const ref = fs.existsSync(orig) ? orig : path.join(ROOT, 'pets', id, 'portrait.png');
        execFileSync('python3', ['-B', path.join(__dirname, 'pet_portrait.py'), path.join(dir, 'portrait.black.png'), path.join(dir, 'portrait.white.png'), ref, path.join(dir, 'portrait.png')], { stdio: 'inherit' });
        console.log(id, 'portrait.png', JSON.stringify(info));
      }
    }
  } finally { await b.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });

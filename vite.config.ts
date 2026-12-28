import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import type { Connect } from 'vite';

const root = process.cwd();
const reviewDir = path.join(root, 'docs', 'animation-review');

function discoverPets() {
  if (!fs.existsSync(path.join(root, 'pets'))) return []; // the public copy of the source has no cats
  return fs.readdirSync(path.join(root, 'pets'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      try {
        const dir = path.join(root, 'pets', entry.name);
        const pet = JSON.parse(fs.readFileSync(path.join(dir, 'pet.json'), 'utf8'));
        return pet?.model?.file && fs.existsSync(path.join(dir, pet.model.file))
          ? [{ id: entry.name, name: entry.name === 'minka-v2' ? 'Minka v2 (alternative rig)' : pet.name }]
          : [];
      } catch { return []; }
    });
}

function animationReviewPlugin() {
  return {
    name: 'kindred-animation-review-dev-only',
    apply: 'serve',
    // The review page is a long-lived form: no HMR client, so no websocket-reconnect or full-reload can ever wipe what is being typed.
    transformIndexHtml: { order: 'post' as const, handler(html: string, ctx: { path: string }) { return ctx.path === '/review.html' ? html.replace(/<script type="module" src="\/@vite\/client"><\/script>\s*/, '') : html; } },
    configureServer(server: { middlewares: { use: (middleware: Connect.NextHandleFunction) => void } }) {
      const allowed = new Set(discoverPets().map((pet) => pet.id));
      server.middlewares.use(async (req, res, next) => {
        const match = /^\/__review\/([^/?]+)\/?$/.exec(req.url ?? '');
        if (!match) return next();
        const remote = req.socket.remoteAddress ?? '';
        if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote)) {
          res.writeHead(403).end('localhost only'); return;
        }
        const pet = decodeURIComponent(match[1]);
        if (!allowed.has(pet)) { res.writeHead(404).end('unknown pet'); return; }
        const file = path.join(reviewDir, `${pet}.json`);
        if (req.method === 'GET') {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.writeHead(200);
          res.end(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : JSON.stringify({ pet, updatedAt: null, clips: {}, requests: [] }));
          return;
        }
        if (req.method !== 'POST') { res.writeHead(405, { Allow: 'GET, POST' }).end(); return; }
        let body = '';
        try {
          for await (const chunk of req) {
            body += chunk;
            if (Buffer.byteLength(body) > 256 * 1024) { res.writeHead(413).end('body too large'); return; }
          }
          const value = JSON.parse(body);
          if (!value || value.pet !== pet || typeof value.clips !== 'object' || !Array.isArray(value.requests)) throw new Error('invalid review document');
          const safe = { pet, updatedAt: new Date().toISOString(), clips: value.clips, requests: value.requests };
          fs.mkdirSync(reviewDir, { recursive: true });
          const tmp = `${file}.${process.pid}.tmp`;
          fs.writeFileSync(tmp, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 });
          fs.renameSync(tmp, file);
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.writeHead(200).end(JSON.stringify(safe));
        } catch (error) {
          res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: error instanceof Error ? error.message : 'invalid request' }));
        }
      });
      server.middlewares.use((req, res, next) => {
        if (!(req.url ?? '').startsWith('/__review/pets')) return next();
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify(discoverPets()));
      });
      server.middlewares.use((req, res, next) => {
        if (req.url !== '/docs/animation-catalog.json') return next();
        const catalog = path.join(root, 'docs', 'animation-catalog.json');
        if (!fs.existsSync(catalog)) return next();
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(fs.readFileSync(catalog));
      });
    },
  };
}

// base './' is required so the bundle works from file/capacitor://localhost inside the APK.
const shipWithoutCats = {
  name: 'kindred-ship-without-cats',
  apply: 'build' as const,
  // public/pets/ is for the dev server. The app has no cats of its own: they arrive as packs.
  closeBundle() { fs.rmSync(path.join(root, 'dist', 'pets'), { recursive: true, force: true }); },
};

export default defineConfig({
  plugins: [animationReviewPlugin(), shipWithoutCats],
  base: './',
  // Checks and the cat picture tool run their own dev server next to an open one; each needs its own cache.
  cacheDir: process.env.KINDRED_VITE_CACHE || 'node_modules/.vite',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2020',
    chunkSizeWarningLimit: 1400,
    assetsInlineLimit: 0,
  },
  server: {
    host: '127.0.0.1',
    port: 5180,
    // A check in progress must not be reloaded by somebody saving a file.
    ...(process.env.KINDRED_VITE_CACHE ? { hmr: false as const, watch: null } : {}),
    fs: {
      // Setting deny replaces Vite's defaults, so retain them alongside private member data.
      deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**',
        '**/.keys/**', '**/*.keystore', '**/keystore.properties',
        '**/website/private/**', '**/scratch/kindred-private.tar.gz'],
    },
  },
});

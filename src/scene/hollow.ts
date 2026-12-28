import {
  AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, Color, DoubleSide, Float32BufferAttribute, Group, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, Points, PointsMaterial, SRGBColorSpace,
} from 'three';
import { GROUND, HOLLOW, rnd } from './ground';

/** Where the hollow's blossom tree stands (house.ts plants it here) and how high its crown spreads. */
export const BLOSSOM: [number, number] = [HOLLOW[0] - .70, HOLLOW[1] - 1.56];
const CROWN_Y = 2.2, CROWN_R = 1.35;
const PETALS = 34, FLIES = 16;

function canvas(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  draw(cv.getContext('2d')!);
  const t = new CanvasTexture(cv); t.colorSpace = SRGBColorSpace; return t;
}
/** One petal: a soft notched oval. */
const petalTexture = () => canvas(32, 32, c => {
  c.translate(16, 16); c.rotate(-.5);
  const g = c.createRadialGradient(-3, -2, 1, 0, 0, 13); g.addColorStop(0, '#fff4f8'); g.addColorStop(1, '#f2a3c2');
  c.fillStyle = g; c.beginPath(); c.ellipse(0, 0, 12, 7, 0, 0, Math.PI * 2); c.fill();
  c.globalCompositeOperation = 'destination-out'; c.beginPath(); c.arc(13, 0, 3.4, 0, Math.PI * 2); c.fill();
});
/** Fallen petals thinning out from the trunk: an alpha decal, painted once. */
const carpetTexture = () => canvas(512, 512, c => {
  c.scale(2, 2);
  const cols = ['#f7c3d6', '#f2a6c4', '#fbe1ea', '#e98fb3'];
  for (let n = 0; n < 1700; n++) {
    const a = rnd(n, 1) * Math.PI * 2, r = Math.pow(rnd(n, 2), .75) * 124; // denser near the centre
    const x = 128 + Math.cos(a) * r, y = 128 + Math.sin(a) * r * .9;
    if (rnd(n, 6) > 1.12 - r / 124) continue;
    c.save(); c.translate(x, y); c.rotate(rnd(n, 3) * 6.28);
    c.globalAlpha = .55 + rnd(n, 4) * .45; c.fillStyle = cols[n % 4];
    c.beginPath(); c.ellipse(0, 0, 1.3 + rnd(n, 5) * .9, .8 + rnd(n, 5) * .5, 0, 0, Math.PI * 2); c.fill(); c.restore();
  }
});
/** Light shaft: bright under the canopy, fading to nothing at the ground and at both edges. */
const shaftTexture = () => canvas(32, 128, c => {
  const img = c.createImageData(32, 128);
  for (let y = 0; y < 128; y++) for (let x = 0; x < 32; x++) {
    const u = (x + .5) / 32, v = (y + .5) / 128;
    const side = Math.pow(Math.sin(Math.PI * u), 3), fall = Math.pow(1 - v, 1.1) * Math.min(1, v * 5) * (1 - .55 * v);
    const k = Math.round(255 * side * fall), i = (y * 32 + x) * 4;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = k; img.data[i + 3] = 255;
  }
  c.putImageData(img, 0, 0);
});

/**
 * Blossom Hollow payoff at the end of the trail: fallen petal carpet, petals drifting from the crown, slanting light shafts by
 * day and fireflies after dusk. Four draw calls in total, a few dozen points updated per frame.
 */
export class HollowAmbience {
  readonly group = new Group();
  private petals: Points;
  private pPos = new Float32Array(PETALS * 3);
  private pVel = new Float32Array(PETALS * 3);
  private flies: Points;
  private fBase = new Float32Array(FLIES * 3);
  private fPos = new Float32Array(FLIES * 3);
  private shafts: Mesh<BufferGeometry, MeshBasicMaterial>;
  private shaftCol = new Color('#ffe7b8');
  private last = 0;

  constructor() {
    this.group.name = 'blossom-hollow';
    const carpet = new Mesh(new PlaneGeometry(3.4, 3.0), new MeshStandardMaterial({ map: carpetTexture(), transparent: true, depthWrite: false, roughness: .95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
    carpet.rotation.x = -Math.PI / 2; carpet.position.set(BLOSSOM[0] + .25, GROUND + .004, BLOSSOM[1] + .55); carpet.renderOrder = -1;
    carpet.name = 'hollow:petal-carpet';

    for (let i = 0; i < PETALS; i++) this.spawn(i, true);
    const pg = new BufferGeometry(); pg.setAttribute('position', new BufferAttribute(this.pPos, 3));
    this.petals = new Points(pg, new PointsMaterial({ map: petalTexture(), size: .085, transparent: true, alphaTest: .25, depthWrite: false, sizeAttenuation: true, color: '#ffffff' }));
    this.petals.frustumCulled = false; this.petals.name = 'hollow:petals';

    for (let i = 0; i < FLIES; i++) {
      const a = rnd(i, 31) * 6.283, r = .5 + rnd(i, 32) * 1.9;
      this.fBase.set([HOLLOW[0] + Math.cos(a) * r, .25 + rnd(i, 33) * 1.1, HOLLOW[1] - .4 + Math.sin(a) * r * .8], i * 3);
    }
    this.fPos.set(this.fBase);
    const fg = new BufferGeometry(); fg.setAttribute('position', new BufferAttribute(this.fPos, 3));
    const glow = canvas(32, 32, c => { const g = c.createRadialGradient(16, 16, 0, 16, 16, 16); g.addColorStop(0, '#fffbd0'); g.addColorStop(.25, 'rgba(255,236,140,.85)'); g.addColorStop(1, 'rgba(255,220,120,0)'); c.fillStyle = g; c.fillRect(0, 0, 32, 32); });
    this.flies = new Points(fg, new PointsMaterial({ map: glow, size: .16, transparent: true, depthWrite: false, blending: AdditiveBlending, opacity: 0, fog: false, sizeAttenuation: true }));
    this.flies.frustumCulled = false; this.flies.name = 'hollow:fireflies';

    // Three slanting shafts, each two crossed quads so they never vanish edge-on as the camera swings. One mesh.
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    const shafts: [number, number, number, number][] = [[-.3, -.2, 1.25, 3.4], [.85, -.9, .9, 3.0]];
    for (const [dx, dz, w, h] of shafts) for (const turn of [0, Math.PI / 2]) {
      const bx = HOLLOW[0] + dx, bz = HOLLOW[1] + dz, lean = .55; // tops lean toward the sun (back-left), feet in the clearing
      const ux = Math.cos(turn) * w / 2, uz = Math.sin(turn) * w / 2, base = pos.length / 3;
      const top = .62; // narrower where it breaks through the canopy, spreading toward the ground
      pos.push(bx - ux, GROUND, bz - uz, bx + ux, GROUND, bz + uz, bx + ux * top - lean, h, bz + uz * top - lean * .8, bx - ux * top - lean, h, bz - uz * top - lean * .8);
      uv.push(0, 1, 1, 1, 1, 0, 0, 0);
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    const sg = new BufferGeometry();
    sg.setAttribute('position', new Float32BufferAttribute(pos, 3)); sg.setAttribute('uv', new Float32BufferAttribute(uv, 2)); sg.setIndex(idx);
    this.shafts = new Mesh(sg, new MeshBasicMaterial({ map: shaftTexture(), color: 0x000000, transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide, fog: false }));
    this.shafts.name = 'hollow:light-shafts'; this.shafts.renderOrder = 4;
    this.group.add(carpet, this.petals, this.flies, this.shafts);
  }

  private spawn(i: number, scatter: boolean) {
    const a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * CROWN_R;
    this.pPos[i * 3] = BLOSSOM[0] + Math.cos(a) * r;
    this.pPos[i * 3 + 1] = scatter ? Math.random() * CROWN_Y : CROWN_Y - .2 + Math.random() * .4;
    this.pPos[i * 3 + 2] = BLOSSOM[1] + Math.sin(a) * r * .8;
    this.pVel[i * 3] = .10 + Math.random() * .12; this.pVel[i * 3 + 1] = Math.random() * 6.28; this.pVel[i * 3 + 2] = .8 + Math.random() * 1.2;
  }

  /** @param night 0..1 from the sky; reducedMotion freezes petals and fireflies in place (still visible). */
  update(time: number, night: number, reducedMotion: boolean) {
    const dt = Math.min(.1, Math.max(0, time - this.last)); this.last = time;
    const day = Math.max(0, 1 - night * 1.6);
    this.shafts.material.color.copy(this.shaftCol).multiplyScalar(.075 * day * (1 + .12 * Math.sin(time * .35)));
    this.shafts.visible = day > .02;
    const fm = this.flies.material as PointsMaterial;
    fm.opacity = Math.max(0, night - .3) * 1.3;
    this.flies.visible = fm.opacity > .01;
    if (reducedMotion) return;
    for (let i = 0; i < PETALS; i++) {
      const k = i * 3, fall = this.pVel[k]!, ph = this.pVel[k + 1]!, sp = this.pVel[k + 2]!;
      this.pPos[k] = this.pPos[k]! + (Math.sin(time * sp + ph) * .22 + .07) * dt;
      this.pPos[k + 1] = this.pPos[k + 1]! - fall * dt * (.8 + .4 * Math.sin(time * sp * 1.7 + ph));
      this.pPos[k + 2] = this.pPos[k + 2]! + Math.cos(time * sp * .8 + ph) * .12 * dt;
      if (this.pPos[k + 1]! < GROUND + .01) this.spawn(i, false);
    }
    (this.petals.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
    if (this.flies.visible) {
      for (let i = 0; i < FLIES; i++) {
        const k = i * 3, t = time * (.35 + rnd(i, 34) * .3) + i;
        this.fPos[k] = this.fBase[k]! + Math.sin(t) * .32; this.fPos[k + 1] = this.fBase[k + 1]! + Math.sin(t * 1.7) * .16; this.fPos[k + 2] = this.fBase[k + 2]! + Math.cos(t * .8) * .28;
      }
      (this.flies.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
    }
  }
}

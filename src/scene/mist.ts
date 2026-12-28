import { BufferGeometry, CanvasTexture, Color, Float32BufferAttribute, Mesh, RepeatWrapping, ShaderMaterial, Vector3, UniformsLib, UniformsUtils, LinearFilter } from 'three';
import { BACK, DX, ROWS, DZ, plotRadius } from '../game/house';
import { GROUND } from './ground';

/**
 * Ground mist: two thin layers of slowly drifting noise lying between the trees (owner: "add a thicker fog/mist layer too").
 * One mesh, one draw call, no per-frame CPU beyond a few uniforms. The layers have a HOLE over the plot (and fade toward it), so the
 * house, the garden and the grid stay crisp; mist thins near the camera so a low view never looks through a wall of it. Density
 * follows the time of day: thick at dawn, thin by midday, back at dusk, a cool low veil at night (see mistDensity).
 */
function noiseTexture(): CanvasTexture {
  const S = 128, P = 8, cv = document.createElement('canvas'); cv.width = cv.height = S;
  const g = cv.getContext('2d')!, img = g.createImageData(S, S);
  const lattice = (p: number) => { const v: number[] = []; let seed = 1234 + p * 77; for (let i = 0; i < p * p; i++) { seed = (seed * 16807) % 2147483647; v.push(seed / 2147483647); } return v; };
  const octs = [[P, .55], [P * 2, .28], [P * 4, .17]].map(([p, w]) => ({ p, w, v: lattice(p) }));
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let n = 0;
    for (const o of octs) {
      const fx = x / S * o.p, fy = y / S * o.p, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
      const at = (a: number, b: number) => o.v[((b % o.p) + o.p) % o.p * o.p + ((a % o.p) + o.p) % o.p];
      const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
      n += o.w * ((at(ix, iy) * (1 - sx) + at(ix + 1, iy) * sx) * (1 - sy) + (at(ix, iy + 1) * (1 - sx) + at(ix + 1, iy + 1) * sx) * sy);
    }
    const i = (y * S + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.round(n * 255); img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new CanvasTexture(cv); t.wrapS = t.wrapT = RepeatWrapping; t.minFilter = LinearFilter; t.generateMipmaps = false;
  return t;
}

/** 0..1 mist thickness for a clock hour: dawn peak, midday low, a dusk return, a modest veil at night. */
export function mistDensity(hour: number): number {
  const bump = (c: number, w: number) => Math.exp(-(((hour - c) / w) ** 2));
  return Math.min(1, .22 + .78 * bump(6.6, 1.9) + .45 * bump(19.2, 1.6) + .28 * (hour < 4.5 || hour > 21.5 ? 1 : 0));
}

const VERT = /* glsl */`
attribute float aFade;
varying vec2 vXZ;
varying float vFade;
varying float vLayer;
#include <fog_pars_vertex>
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vXZ = wp.xz; vFade = aFade; vLayer = position.y;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;
const FRAG = /* glsl */`
uniform sampler2D uNoise;
uniform float uTime;
uniform float uDensity;
uniform vec3 uColor;
uniform vec3 uCam;
varying vec2 vXZ;
varying float vFade;
varying float vLayer;
#include <fog_pars_fragment>
void main() {
  float hi = step(0.5, vLayer);
  vec2 drift = vec2(0.021, 0.008) * uTime * (1.0 + hi * 0.6);
  float a = texture2D(uNoise, vXZ * 0.045 + drift).r;
  float b = texture2D(uNoise, vXZ * 0.11 - drift * 1.7 + vec2(0.3, 0.7)).r;
  float n = a * 0.65 + b * 0.35;
  float m = smoothstep(0.38 - 0.12 * uDensity, 0.82, n);
  float cam = smoothstep(2.0, 7.5, distance(vec3(vXZ.x, vLayer, vXZ.y), uCam));
  float alpha = m * vFade * cam * uDensity * mix(0.62, 0.38, hi);
  gl_FragColor = vec4(uColor, alpha);
  #include <fog_fragment>
}
`;

export class GroundMist {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;
  private level = -1;
  readonly uniforms = UniformsUtils.merge([UniformsLib.fog, {
    uNoise: { value: null }, uTime: { value: 0 }, uDensity: { value: .5 }, uColor: { value: new Color('#e8eef0') }, uCam: { value: new Vector3() },
  }]);
  constructor() {
    this.uniforms.uNoise.value = noiseTexture();
    const mat = new ShaderMaterial({ uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, fog: true });
    this.mesh = new Mesh(new BufferGeometry(), mat);
    this.mesh.name = 'ground-mist'; this.mesh.renderOrder = 2; this.mesh.frustumCulled = false;
    this.setLevel(0);
  }
  /** Rebuild the grid of quads around the plot (hole over the plot, fade toward it). */
  setLevel(level: number) {
    if (level === this.level) return;
    this.level = level;
    const half = plotRadius(level) * DX, z0 = BACK, z1 = BACK + ROWS * DZ;
    const pos: number[] = [], fade: number[] = [], idx: number[] = [];
    const Q = 2.2, X0 = -22, X1 = 22, Z0 = -24, Z1 = 24;
    const out = (x: number, z: number) => Math.hypot(Math.max(-half - .3 - x, 0, x - half - .3), Math.max(z0 - .3 - z, 0, z - z1 - .3));
    for (const y of [.28, .85]) for (let x = X0; x < X1; x += Q) for (let z = Z0; z < Z1; z += Q) {
      if (out(x + Q / 2, z + Q / 2) < .01 && out(x, z) < .01 && out(x + Q, z + Q) < .01) continue; // wholly over the plot
      const base = pos.length / 3;
      for (const [px, pz] of [[x, z], [x + Q, z], [x + Q, z + Q], [x, z + Q]]) {
        pos.push(px, GROUND + y, pz);
        const d = out(px, pz), far = Math.hypot(px, pz - 1);
        fade.push(Math.min(1, d / 2.6) * (1 - Math.min(1, Math.max(0, (far - 17) / 6))));
      }
      idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3)); g.setAttribute('aFade', new Float32BufferAttribute(fade, 1)); g.setIndex(idx);
    this.mesh.geometry.dispose(); this.mesh.geometry = g;
  }
  update(time: number, density: number, color: Color, cam: Vector3, reducedMotion: boolean) {
    this.uniforms.uTime.value = reducedMotion ? 0 : time;
    this.uniforms.uDensity.value = density;
    (this.uniforms.uColor.value as Color).copy(color);
    (this.uniforms.uCam.value as Vector3).copy(cam);
    this.mesh.visible = density > .02;
  }
}

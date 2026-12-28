import { BufferGeometry, CanvasTexture, Color, Float32BufferAttribute, MeshStandardMaterial, RepeatWrapping, SRGBColorSpace, Texture, type Material } from 'three';

/**
 * ONE grass look for the whole scene (owner: "the placed grass texture is different from the default untouched grass").
 *
 * - Colour: the lawn's macro paint (ground.ts groundTexture: mown stripes, patches, woodland litter) is the only source of ground
 *   colour. Painted Grass / Path / Bed / Hedge yard tiles sample the SAME texture in world space, so a Grass tile is literally the
 *   lawn and a Path tile is stones laid on the lawn.
 * - Texture: a tiling blade-detail map multiplied in world space at two frequencies on every grass surface (lawn decal, tiles,
 *   the far ground), so close-ups have the same crisp blades everywhere and the repeat never lines up with tile edges.
 * - Blades: every 3D tuft (plot lawn, painted Grass tiles, verge turf, trail verge, lane verge) uses the same crossed-blade
 *   geometry with a root-to-tip gradient that starts at the lawn colour, and the same tint ramp below, and is lit like the ground
 *   (up normals) so it never reads as a sticker. All of it gets the same wind (ambience.ts) and the same fog.
 */
export const GRASS = {
  base: '#7fa972',
  light: '169,193,108',
  dark: '79,118,79',
  /** Instance tints for tufts (multiplied with the root->tip gradient): muted, centred on the lawn, a little lighter at the tip. */
  tints: ['#9cc277', '#b0cb80', '#86b26c', '#a7c47e', '#94bb73'],
  /** Root colour of a blade as a fraction of its tip colour: the root melts into the lawn. */
  root: .62,
} as const;

/** Where the lawn macro texture lies in the world (x0, z0, width, depth). Set by ground.ts. */
export const LAWN_RECT = { x0: -15, z0: -19, w: 32, d: 36 };

let detail: CanvasTexture | null = null;
/** Seamless greyscale blade detail (mean 0.5), used as a multiplier around 1. */
export function grassDetail(): CanvasTexture {
  if (detail) return detail;
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.fillStyle = '#808080'; g.fillRect(0, 0, S, S);
  let seed = 9173;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  // soft clumps first, then blades: dark roots, light tips, all wrapped across the edge
  for (let n = 0; n < 60; n++) {
    const x = rand() * S, y = rand() * S, r = 10 + rand() * 26, v = rand() < .5 ? '0,0,0' : '255,255,255';
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
      const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
      gr.addColorStop(0, `rgba(${v},.07)`); gr.addColorStop(1, `rgba(${v},0)`);
      g.fillStyle = gr; g.fillRect(x + ox - r, y + oy - r, 2 * r, 2 * r);
    }
  }
  g.lineCap = 'round';
  for (let n = 0; n < 2600; n++) {
    const x = rand() * S, y = rand() * S, h = 4 + rand() * 9, lean = (rand() - .5) * 6, light = rand() < .55;
    g.strokeStyle = light ? `rgba(255,255,255,${.10 + rand() * .16})` : `rgba(0,0,0,${.10 + rand() * .14})`;
    g.lineWidth = .8 + rand() * 1.1;
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
      if (x + ox < -16 || x + ox > S + 16 || y + oy < -16 || y + oy > S + 16) continue;
      g.beginPath(); g.moveTo(x + ox, y + oy); g.quadraticCurveTo(x + ox + lean * .3, y + oy - h * .6, x + ox + lean, y + oy - h); g.stroke();
    }
  }
  // hold the mean at mid grey so the multiplier is neutral on average
  const d = g.getImageData(0, 0, S, S), p = d.data; let sum = 0;
  for (let i = 0; i < p.length; i += 4) sum += p[i];
  const k = 128 / (sum / (p.length / 4));
  for (let i = 0; i < p.length; i += 4) p[i] = p[i + 1] = p[i + 2] = Math.min(255, p[i] * k);
  g.putImageData(d, 0, 0);
  detail = new CanvasTexture(c); detail.wrapS = detail.wrapT = RepeatWrapping; detail.anisotropy = 8;
  return detail; // linear data, not colour
}

let lawnMap: Texture | null = null;
/** The lawn macro colour texture (ground.ts registers it once it is painted). */
export function setLawnMap(t: Texture) { lawnMap = t; }

const LAWN_VERT_PARS = 'varying vec2 vLawnXZ;\n';
const LAWN_VERT = `
#include <worldpos_vertex>
vLawnXZ = (modelMatrix * vec4(transformed, 1.0)).xz;
`;
const LAWN_FRAG_PARS = `
varying vec2 vLawnXZ;
uniform sampler2D uGrassDetail;
uniform sampler2D uLawnMap;
uniform vec4 uLawnRect;
float grassDetailK() {
  float d1 = texture2D(uGrassDetail, vLawnXZ * 1.12).r;
  float d2 = texture2D(uGrassDetail, vLawnXZ * 0.29 + vec2(0.37, 0.61)).r;
  return (0.74 + 0.52 * d1) * (0.9 + 0.2 * d2);
}
vec3 lawnColour() {
  vec2 uv = vec2((vLawnXZ.x - uLawnRect.x) / uLawnRect.z, 1.0 - (vLawnXZ.y - uLawnRect.y) / uLawnRect.w);
  return texture2D(uLawnMap, uv).rgb;
}
`;

/**
 * Patch a ground material with the shared grass look.
 *  - 'decal': the lawn decal itself (its own `map` IS the lawn macro texture): adds the blade detail only.
 *  - 'tile':  a yard tile. Its colour is the world-space lawn; its `map` (if any) is an RGBA overlay laid on the lawn
 *             (stones, soil, pavers: alpha 1 covers the lawn entirely, alpha 0 shows lawn).
 *  - 'plain': a flat-coloured ground (the far base under everything): the blade detail at the same world scale.
 */
export function patchLawn(m: MeshStandardMaterial, mode: 'decal' | 'tile' | 'plain') {
  m.onBeforeCompile = (s) => {
    s.uniforms.uGrassDetail = { value: grassDetail() };
    s.uniforms.uLawnMap = { value: lawnMap };
    s.uniforms.uLawnRect = { value: [LAWN_RECT.x0, LAWN_RECT.z0, LAWN_RECT.w, LAWN_RECT.d] };
    s.vertexShader = LAWN_VERT_PARS + s.vertexShader.replace('#include <worldpos_vertex>', LAWN_VERT);
    let frag = LAWN_FRAG_PARS + s.fragmentShader;
    if (mode === 'tile') {
      frag = frag.replace('#include <map_fragment>', `
        vec3 lawnC = lawnColour();
        #ifdef USE_MAP
          vec4 overlayC = texture2D(map, vMapUv);
          // detail fades out under paving: stones keep their own grain
          diffuseColor.rgb *= mix(lawnC * grassDetailK(), overlayC.rgb, overlayC.a);
        #else
          diffuseColor.rgb *= lawnC * grassDetailK();
        #endif
      `);
    } else {
      frag = frag.replace('#include <map_fragment>', '#include <map_fragment>\n diffuseColor.rgb *= grassDetailK();');
    }
    s.fragmentShader = frag;
  };
  m.customProgramCacheKey = () => 'lawn-' + mode;
  m.needsUpdate = true;
  return m;
}

/** A few crossed grass blades as ONE tiny geometry shared by every tuft, root->tip gradient baked into vertex colours. */
export function tuftGeometry(tall = false): BufferGeometry {
  const pos: number[] = [], nrm: number[] = [], col: number[] = [];
  const blades = tall ? 5 : 4;
  for (let b = 0; b < blades; b++) {
    const a = b * Math.PI * 2 / blades + .4, cx = Math.cos(a), cz = Math.sin(a);
    const lean = (tall ? .11 : .05) + .02 * (b % 2), h = (tall ? .2 : .11) + .035 * (b % 3);
    const w = tall ? .016 : .022; // blade base half-width along the tangent
    const mx = cx * lean * .45, mz = cz * lean * .45; // a mid joint so the blade curves (and bends nicely in the wind)
    const l = [cx * .012 - cz * w, 0, cz * .012 + cx * w], r = [cx * .012 + cz * w, 0, cz * .012 - cx * w];
    const ml = [mx - cz * w * .6, h * .55, mz + cx * w * .6], mr = [mx + cz * w * .6, h * .55, mz - cx * w * .6];
    const t = [cx * lean, h, cz * lean];
    const R = GRASS.root, M = (1 + R) / 2;
    const tri = (p: number[][], k: number[]) => { for (let i = 0; i < 3; i++) { pos.push(...p[i]); col.push(k[i], k[i], k[i]); nrm.push(0, 1, 0); } };
    // both windings: lit from either side with a plain FrontSide material
    tri([l, r, mr], [R, R, M]); tri([l, mr, ml], [R, M, M]); tri([ml, mr, t], [M, M, 1]);
    tri([r, l, mr], [R, R, M]); tri([mr, l, ml], [M, R, M]); tri([mr, ml, t], [M, M, 1]);
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new Float32BufferAttribute(nrm, 3));
  geo.setAttribute('color', new Float32BufferAttribute(col, 3));
  return geo;
}

const bladeMats = new Map<string, MeshStandardMaterial>();
/** Shared blade material (one shader program for every tuft in the scene). `hex` is the tip colour. */
export function bladeMaterial(hex = '#ffffff'): MeshStandardMaterial {
  let m = bladeMats.get(hex);
  if (!m) {
    m = new MeshStandardMaterial({ color: new Color(hex), vertexColors: true, roughness: .95 });
    m.name = 'GrassBlade'; m.userData.sway = 'grass';
    bladeMats.set(hex, m);
  }
  return m;
}
export const isBlade = (m: Material) => m.name === 'GrassBlade';

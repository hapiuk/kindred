import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace } from 'three';

type Kind = 'leaf' | 'paw' | 'flag' | 'ring' | 'star' | 'dot' | 'arrow';
const cache = new Map<string, CanvasTexture>();
function art(kind: Kind, color: string): CanvasTexture {
  const id = kind + color, had = cache.get(id); if (had) return had;
  const cv = document.createElement('canvas'); cv.width = cv.height = 192; const c = cv.getContext('2d')!; c.translate(96, 96); c.lineJoin = c.lineCap = 'round';
  const blob = (x: number, y: number, a: number, b: number, r = 0): void => { c.beginPath(); c.ellipse(x, y, a, b, r, 0, 7); c.fill(); };
  const felt = (draw: () => void): void => { c.save(); c.translate(0, 5); c.fillStyle = c.strokeStyle = 'rgba(60,35,50,.35)'; draw(); c.restore(); c.fillStyle = c.strokeStyle = color; draw(); };
  if (kind === 'paw') felt(() => { blob(0, 26, 40, 32); blob(-46, -8, 16, 22, -0.4); blob(-17, -36, 17, 24, -0.1); blob(17, -36, 17, 24, 0.1); blob(46, -8, 16, 22, 0.4); });
  if (kind === 'leaf') { felt(() => { c.beginPath(); c.moveTo(-56, 50); c.bezierCurveTo(-64, -34, 0, -64, 60, -56); c.bezierCurveTo(66, 10, 30, 62, -56, 50); c.fill(); }); c.strokeStyle = 'rgba(255,255,255,.75)'; c.lineWidth = 6; c.beginPath(); c.moveTo(-50, 44); c.lineTo(38, -36); c.moveTo(-14, 10); c.lineTo(-10, -26); c.moveTo(8, -8); c.lineTo(34, -4); c.stroke(); }
  if (kind === 'flag') { felt(() => { c.beginPath(); c.moveTo(-20, -58); c.lineTo(56, -30); c.lineTo(-20, -2); c.fill(); }); c.fillStyle = '#7a4f35'; c.fillRect(-28, -64, 9, 126); }
  if (kind === 'star') felt(() => { c.beginPath(); for (let i = 0; i < 10; i++) { const r = i % 2 ? 30 : 68, a = i * Math.PI / 5 - Math.PI / 2; c.lineTo(Math.cos(a) * r, Math.sin(a) * r); } c.closePath(); c.fill(); });
  if (kind === 'ring') { c.strokeStyle = color; c.lineWidth = 9; c.setLineDash([26, 17]); c.beginPath(); c.arc(0, 0, 84, 0, 7); c.stroke(); }
  if (kind === 'dot') { c.fillStyle = color; blob(0, 0, 62, 62); }
  if (kind === 'arrow') felt(() => { c.beginPath(); c.moveTo(-60, -18); c.lineTo(8, -18); c.lineTo(8, -52); c.lineTo(66, 0); c.lineTo(8, 52); c.lineTo(8, 18); c.lineTo(-60, 18); c.closePath(); c.fill(); });
  const t = new CanvasTexture(cv); t.colorSpace = SRGBColorSpace; t.anisotropy = 4; cache.set(id, t); return t;
}
/** A felt shape lying on the quilt. */
export class Mark {
  readonly mesh: Mesh;
  private mat: MeshBasicMaterial;
  constructor(parent: { add(o: Mesh): unknown }, kind: Kind, color: string, public size: number, y = 0.008) {
    this.mat = new MeshBasicMaterial({ map: art(kind, color), transparent: true, depthWrite: false, toneMapped: false });
    this.mesh = new Mesh(new PlaneGeometry(1, 1), this.mat); this.mesh.rotation.x = -Math.PI / 2; this.mesh.position.y = y; this.mesh.scale.setScalar(size); this.mesh.renderOrder = 2; parent.add(this.mesh);
  }
  at(x: number, z: number, turn = 0): this { this.mesh.position.x = x; this.mesh.position.z = z; this.mesh.rotation.z = turn; return this; }
  show(alpha: number, scale = 1): this { this.mesh.visible = alpha > 0.01; this.mat.opacity = alpha; this.mesh.scale.setScalar(this.size * scale); return this; }
}
/** The same felt shapes as a small picture, for the "how to play" card. */
export const markPicture = (kind: Kind, color: string): string => `<img alt="" width="48" height="48" src="${(art(kind, color).image as HTMLCanvasElement).toDataURL()}">`;

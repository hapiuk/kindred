import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  Group,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  Object3D,
  PlaneGeometry,
  Points,
  PointsMaterial,
  Quaternion,
  Euler,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Vector3,
} from 'three';

function tex(draw: (c: CanvasRenderingContext2D, s: number) => void, size = 128): CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d')!;
  draw(ctx, size);
  const t = new CanvasTexture(cv);
  t.colorSpace = SRGBColorSpace;
  return t;
}

export const textures = {
  heart: (): CanvasTexture =>
    tex((c, s) => {
      c.translate(s / 2, s / 2 + 6);
      c.scale(s / 100, s / 100);
      c.beginPath();
      c.moveTo(0, 34);
      c.bezierCurveTo(-60, -6, -34, -48, 0, -20);
      c.bezierCurveTo(34, -48, 60, -6, 0, 34);
      c.closePath();
      const g = c.createLinearGradient(0, -40, 0, 36);
      g.addColorStop(0, '#ff9db8');
      g.addColorStop(1, '#f0537f');
      c.fillStyle = g;
      c.shadowColor = 'rgba(240,83,127,.6)';
      c.shadowBlur = 10;
      c.fill();
      c.shadowBlur = 0;
      c.fillStyle = 'rgba(255,255,255,.55)';
      c.beginPath();
      c.ellipse(-20, -14, 9, 5, -0.6, 0, Math.PI * 2);
      c.fill();
    }),
  zzz: (): CanvasTexture =>
    tex((c, s) => {
      c.font = `700 ${s * 0.7}px Fraunces, Georgia, serif`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.lineWidth = 8;
      c.strokeStyle = 'rgba(40,46,110,.7)';
      c.strokeText('Z', s / 2, s / 2 + 4);
      c.fillStyle = '#e6ecff';
      c.fillText('Z', s / 2, s / 2 + 4);
    }),
  sparkle: (): CanvasTexture =>
    tex((c, s) => {
      c.translate(s / 2, s / 2);
      const g = c.createRadialGradient(0, 0, 0, 0, 0, s / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.25, 'rgba(255,230,160,.9)');
      g.addColorStop(1, 'rgba(255,220,140,0)');
      c.fillStyle = g;
      c.fillRect(-s / 2, -s / 2, s, s);
      c.fillStyle = '#fff';
      c.beginPath();
      const r1 = s * 0.46;
      const r2 = s * 0.07;
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        const r = i % 2 === 0 ? r1 : r2;
        c.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      c.closePath();
      c.fill();
    }),
  soft: (): CanvasTexture =>
    tex((c, s) => {
      const g = c.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.45, 'rgba(255,255,255,.55)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g;
      c.fillRect(0, 0, s, s);
    }, 64),
  shadow: (): CanvasTexture =>
    tex((c, s) => {
      const g = c.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      g.addColorStop(0, 'rgba(30,20,40,.55)');
      g.addColorStop(0.5, 'rgba(30,20,40,.28)');
      g.addColorStop(1, 'rgba(30,20,40,0)');
      c.fillStyle = g;
      c.fillRect(0, 0, s, s);
    }, 128),
  star: (): CanvasTexture =>
    tex((c, s) => {
      c.translate(s / 2, s / 2);
      c.fillStyle = '#ffe9a8';
      c.shadowColor = '#ffd15a';
      c.shadowBlur = 16;
      c.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = (i * Math.PI) / 5 - Math.PI / 2;
        const r = i % 2 === 0 ? s * 0.34 : s * 0.15;
        c.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      c.closePath();
      c.fill();
    }),
};

interface Spr {
  s: Sprite;
  life: number;
  max: number;
  vel: Vector3;
  grow: number;
  spin: number;
  base: number;
  wobble: number;
  seed: number;
}

/** Hearts, Zzz, sparkles (sprites); confetti (instanced); snow (points). */
export class Effects {
  readonly group = new Group();
  private pool: Spr[] = [];
  private active: Spr[] = [];
  private heartMat: SpriteMaterial;
  private zzzMat: SpriteMaterial;
  private sparkMat: SpriteMaterial;
  private confetti: InstancedMesh;
  private conf: { p: Vector3; v: Vector3; r: Vector3; rv: Vector3; life: number }[] = [];
  private snow: Points;
  private snowData: Float32Array;
  private snowSpeed: Float32Array;
  private snowCount = 420;
  snowOn = false;
  private snowOpacity = 0;
  private m4 = new Matrix4();
  private q = new Quaternion();
  private e = new Euler();
  private one = new Vector3(1, 1, 1);
  private t = 0;

  constructor() {
    this.group.name = 'effects';
    const mk = (map: CanvasTexture, additive = false): SpriteMaterial =>
      new SpriteMaterial({ map, transparent: true, depthWrite: false, opacity: 1, blending: additive ? AdditiveBlending : 2 });
    this.heartMat = mk(textures.heart());
    this.zzzMat = mk(textures.zzz());
    this.sparkMat = mk(textures.sparkle(), true);

    // confetti
    const geo = new PlaneGeometry(0.05, 0.032);
    const mat = new MeshBasicMaterial({ side: DoubleSide, toneMapped: false });
    this.confetti = new InstancedMesh(geo, mat, 260);
    this.confetti.frustumCulled = false;
    this.confetti.count = 0;
    const palette = ['#f4a7b9', '#e8b65a', '#fff6ec', '#9ad0f5', '#b8e0a8', '#f0537f', '#c9a8f0'];
    for (let i = 0; i < 260; i++) this.confetti.setColorAt(i, new Color(palette[i % palette.length]!));
    this.confetti.renderOrder = 12;
    this.group.add(this.confetti);

    // snow
    this.snowData = new Float32Array(this.snowCount * 3);
    this.snowSpeed = new Float32Array(this.snowCount);
    for (let i = 0; i < this.snowCount; i++) {
      this.snowData[i * 3] = (Math.random() - 0.5) * 5.5;
      this.snowData[i * 3 + 1] = Math.random() * 4.2 - 0.3;
      this.snowData[i * 3 + 2] = (Math.random() - 0.5) * 5;
      this.snowSpeed[i] = 0.18 + Math.random() * 0.35;
    }
    const sg = new BufferGeometry();
    sg.setAttribute('position', new BufferAttribute(this.snowData, 3));
    this.snow = new Points(
      sg,
      new PointsMaterial({ size: 0.06, map: textures.soft(), transparent: true, depthWrite: false, opacity: 0, color: '#ffffff', sizeAttenuation: true }),
    );
    this.snow.frustumCulled = false;
    this.snow.renderOrder = 11;
    this.group.add(this.snow);
  }

  private spawn(mat: SpriteMaterial, pos: Vector3, size: number, vel: Vector3, life: number, grow = 0, spin = 0): Spr {
    let sp = this.pool.pop();
    if (!sp) {
      const s = new Sprite(mat.clone());
      s.renderOrder = 10;
      sp = { s, life: 0, max: 1, vel: new Vector3(), grow: 0, spin: 0, base: 1, wobble: 0, seed: 0 };
    }
    sp.s.material = sp.s.material as SpriteMaterial;
    (sp.s.material as SpriteMaterial).map = mat.map;
    (sp.s.material as SpriteMaterial).blending = mat.blending;
    (sp.s.material as SpriteMaterial).opacity = 1;
    sp.s.position.copy(pos);
    sp.base = size;
    sp.s.scale.setScalar(size);
    sp.vel.copy(vel);
    sp.life = sp.max = life;
    sp.grow = grow;
    sp.spin = spin;
    sp.wobble = 1 + Math.random() * 2;
    sp.seed = Math.random() * 6;
    this.group.add(sp.s);
    this.active.push(sp);
    return sp;
  }

  heart(pos: Vector3, size = 0.13): void {
    this.spawn(
      this.heartMat,
      pos.clone().add(new Vector3((Math.random() - 0.5) * 0.12, 0, (Math.random() - 0.5) * 0.12)),
      size * (0.8 + Math.random() * 0.5),
      new Vector3((Math.random() - 0.5) * 0.12, 0.42 + Math.random() * 0.2, 0),
      1.5 + Math.random() * 0.5,
      0.25,
      (Math.random() - 0.5) * 0.8,
    );
  }

  zzz(pos: Vector3): void {
    this.spawn(this.zzzMat, pos, 0.11, new Vector3(0.09, 0.22, 0), 2.6, 0.9, 0);
  }

  sparkle(pos: Vector3, count = 6, spread = 0.3, size = 0.12): void {
    for (let i = 0; i < count; i++) {
      const v = new Vector3((Math.random() - 0.5) * spread * 2, Math.random() * spread * 1.4 + 0.05, (Math.random() - 0.5) * spread * 2);
      this.spawn(this.sparkMat, pos.clone(), size * (0.6 + Math.random() * 0.7), v, 0.8 + Math.random() * 0.5, -0.5, 1);
    }
  }

  burstConfetti(origin: Vector3, n = 120, power = 1): void {
    for (let i = 0; i < n; i++) {
      if (this.conf.length >= 260) this.conf.shift();
      const a = Math.random() * Math.PI * 2;
      const up = 2.2 + Math.random() * 2.6;
      this.conf.push({
        p: origin.clone().add(new Vector3((Math.random() - 0.5) * 0.3, 0, (Math.random() - 0.5) * 0.3)),
        v: new Vector3(Math.cos(a) * (0.4 + Math.random() * 1.1) * power, up * power, Math.sin(a) * (0.4 + Math.random() * 1.1) * power),
        r: new Vector3(Math.random() * 6, Math.random() * 6, Math.random() * 6),
        rv: new Vector3((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12),
        life: 2.6 + Math.random() * 1.4,
      });
    }
  }

  setSnow(on: boolean): void {
    this.snowOn = on;
  }

  update(dt: number, camPos: Vector3): void {
    this.t += dt;
    for (let i = this.active.length - 1; i >= 0; i--) {
      const s = this.active[i]!;
      s.life -= dt;
      if (s.life <= 0) {
        this.group.remove(s.s);
        this.active.splice(i, 1);
        this.pool.push(s);
        continue;
      }
      const k = 1 - s.life / s.max;
      s.s.position.addScaledVector(s.vel, dt);
      s.s.position.x += Math.sin(this.t * s.wobble + s.seed) * 0.12 * dt;
      s.s.scale.setScalar(s.base * (1 + s.grow * k));
      (s.s.material as SpriteMaterial).opacity = k < 0.15 ? k / 0.15 : Math.min(1, (1 - k) * 2.2);
      (s.s.material as SpriteMaterial).rotation += s.spin * dt;
    }

    // confetti
    let n = 0;
    for (let i = this.conf.length - 1; i >= 0; i--) if (this.conf[i]!.life <= 0) this.conf.splice(i, 1);
    for (const c of this.conf) {
      c.life -= dt;
      c.v.y -= 5.2 * dt;
      c.v.multiplyScalar(1 - 0.9 * dt);
      c.p.addScaledVector(c.v, dt);
      if (c.p.y < 0.02) {
        c.p.y = 0.02;
        c.v.set(0, 0, 0);
        c.rv.multiplyScalar(0.2);
      }
      c.r.addScaledVector(c.rv, dt);
      this.e.set(c.r.x, c.r.y, c.r.z);
      this.q.setFromEuler(this.e);
      const sc = Math.min(1, c.life * 2);
      this.one.setScalar(Math.max(0.01, sc));
      this.m4.compose(c.p, this.q, this.one);
      this.confetti.setMatrixAt(n++, this.m4);
    }
    this.confetti.count = n;
    this.confetti.instanceMatrix.needsUpdate = true;

    // snow
    const target = this.snowOn ? 0.9 : 0;
    this.snowOpacity += (target - this.snowOpacity) * Math.min(1, dt * 1.5);
    (this.snow.material as PointsMaterial).opacity = this.snowOpacity;
    this.snow.visible = this.snowOpacity > 0.01;
    if (this.snow.visible) {
      const d = this.snowData;
      for (let i = 0; i < this.snowCount; i++) {
        d[i * 3 + 1]! -= 0;
        d[i * 3 + 1] = d[i * 3 + 1]! - this.snowSpeed[i]! * dt;
        d[i * 3] = d[i * 3]! + Math.sin(this.t * 0.7 + i) * 0.05 * dt;
        if (d[i * 3 + 1]! < -0.4) {
          d[i * 3 + 1] = 3.9;
          d[i * 3] = (Math.random() - 0.5) * 5.5;
          d[i * 3 + 2] = (Math.random() - 0.5) * 5;
        }
      }
      (this.snow.geometry.attributes.position as BufferAttribute).needsUpdate = true;
    }
    void camPos;
    void Object3D;
  }

  clear(): void {
    for (const s of this.active) {
      this.group.remove(s.s);
      this.pool.push(s);
    }
    this.active = [];
    this.conf = [];
  }
}

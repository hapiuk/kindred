/** All sound is synthesised with WebAudio: no audio files to ship. */
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let enabled = true;

let purrGain: GainNode | null = null;
let purrBuilt = false;
let purrLp: BiquadFilterNode | null = null;
let purrDepth = 0.6;
let purrLevel = 0;

function ensure(): AudioContext | null {
  if (!enabled) return null;
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.9;
      master.connect(ctx.destination);
    } catch {
      return null;
    }
  }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
  return ctx;
}

function noiseBuffer(c: AudioContext, seconds: number, brown: boolean): AudioBuffer {
  const len = Math.floor(c.sampleRate * seconds);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    if (brown) {
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.5;
    } else d[i] = w;
  }
  return buf;
}

function buildPurr(c: AudioContext): void {
  if (purrBuilt || !master) return;
  purrBuilt = true;
  purrGain = c.createGain();
  purrGain.gain.value = 0;
  purrGain.connect(master);

  const src = c.createBufferSource();
  src.buffer = noiseBuffer(c, 3, true);
  src.loop = true;

  // body of the purr: low-passed brown noise
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 160 + (1 - purrDepth) * 220;
  lp.Q.value = 0.9;
  purrLp = lp;

  // phone speakers can't do deep bass, so add an upper "rattle" band as well
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 520;
  bp.Q.value = 0.8;
  const upper = c.createGain();
  upper.gain.value = 0.35;

  // ~25 Hz amplitude modulation: the purr "flutter"
  const am = c.createGain();
  am.gain.value = 0.55;
  const lfo = c.createOscillator();
  lfo.frequency.value = 25;
  const lfoDepth = c.createGain();
  lfoDepth.gain.value = 0.45;
  lfo.connect(lfoDepth).connect(am.gain);

  // slow wobble in the rate so it breathes in and out
  const slow = c.createOscillator();
  slow.frequency.value = 0.35;
  const slowDepth = c.createGain();
  slowDepth.gain.value = 1.5;
  slow.connect(slowDepth).connect(lfo.frequency);

  const out = c.createGain();
  out.gain.value = 2.4;
  src.connect(lp).connect(am);
  src.connect(bp).connect(upper).connect(am);
  am.connect(out).connect(purrGain);
  src.start();
  lfo.start();
  slow.start();
}

export const audio = {
  setEnabled(v: boolean): void {
    enabled = v;
    if (!v) {
      if (purrGain && ctx) purrGain.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
      void ctx?.suspend().catch(() => undefined);
    } else {
      void ctx?.resume().catch(() => undefined);
    }
  },
  isEnabled: (): boolean => enabled,
  /** Call from a user gesture: unlocks the AudioContext on mobile. */
  unlock(): void {
    ensure();
  },
  setPurrDepth(depth: number): void {
    purrDepth = Math.max(0, Math.min(1, depth));
    if (purrLp) purrLp.frequency.value = 160 + (1 - purrDepth) * 220;
  },
  /** level 0..1; fades smoothly. */
  purr(level: number): void {
    const c = ensure();
    if (!c) return;
    if (level > 0) buildPurr(c);
    if (!purrGain) return;
    if (Math.abs(level - purrLevel) < 0.001) return;
    purrLevel = level;
    purrGain.gain.cancelScheduledValues(c.currentTime);
    purrGain.gain.setTargetAtTime(level * (0.28 + purrDepth * 0.14), c.currentTime, level > 0 ? 0.35 : 0.5);
  },
  blip(freq = 660, dur = 0.09, vol = 0.12, type: OscillatorType = 'sine'): void {
    const c = ensure();
    if (!c || !master) return;
    const t = c.currentTime;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * 1.25, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(master);
    o.start(t);
    o.stop(t + dur + 0.02);
  },
  click(): void {
    audio.blip(520, 0.07, 0.09, 'triangle');
  },
  pop(): void {
    audio.blip(880, 0.08, 0.1, 'sine');
  },
  chime(): void {
    [784, 988, 1319].forEach((f, i) => setTimeout(() => audio.blip(f, 0.22, 0.1, 'sine'), i * 85));
  },
  levelUp(): void {
    [523, 659, 784, 1047, 1319].forEach((f, i) => setTimeout(() => audio.blip(f, 0.3, 0.12, 'triangle'), i * 110));
  },
  shutter(): void {
    const c = ensure();
    if (!c || !master) return;
    const t = c.currentTime;
    const s = c.createBufferSource();
    s.buffer = noiseBuffer(c, 0.12, false);
    const f = c.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 2200;
    const g = c.createGain();
    g.gain.setValueAtTime(0.3, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    s.connect(f).connect(g).connect(master);
    s.start(t);
    audio.blip(1500, 0.05, 0.06, 'square');
  },
  munch(): void {
    const c = ensure();
    if (!c || !master) return;
    const t = c.currentTime;
    const s = c.createBufferSource();
    s.buffer = noiseBuffer(c, 0.14, false);
    const f = c.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 900 + Math.random() * 500;
    f.Q.value = 1.2;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.3, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    s.connect(f).connect(g).connect(master);
    s.start(t);
  },
  /** A synthetic little meow; pitch from pet.json voice.meowPitch. */
  meow(pitch = 1, soft = false): void {
    const c = ensure();
    if (!c || !master) return;
    const t = c.currentTime;
    const dur = soft ? 0.38 : 0.55;
    const o = c.createOscillator();
    o.type = 'sawtooth';
    const base = 520 * pitch;
    o.frequency.setValueAtTime(base * 0.8, t);
    o.frequency.exponentialRampToValueAtTime(base * 1.35, t + dur * 0.35);
    o.frequency.exponentialRampToValueAtTime(base * 0.7, t + dur);
    const f1 = c.createBiquadFilter();
    f1.type = 'bandpass';
    f1.Q.value = 4;
    f1.frequency.setValueAtTime(700, t);
    f1.frequency.linearRampToValueAtTime(1500, t + dur * 0.4);
    f1.frequency.linearRampToValueAtTime(900, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(soft ? 0.1 : 0.17, t + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f1).connect(g).connect(master);
    o.start(t);
    o.stop(t + dur + 0.05);
  },
  chirp(pitch = 1): void {
    [0, 90, 190].forEach((d, i) => setTimeout(() => audio.blip((1500 + i * 220) * pitch, 0.06, 0.05, 'sine'), d));
  },
};

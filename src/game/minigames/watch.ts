import { Mesh, Vector3 } from 'three';
import { Joinery } from '../../scene/dressing';
import { h, sprite } from '../../ui/dom';
import { audio } from '../../platform/audio';
import { Mark, markPicture } from './marks';
import type { Env, GameModule, Round } from './round';
import { along, BISCUITS, CALLS, CAST, PADS, REST, TOOLS, Watch, WAVE, WAVES, type Call, type Event, type Lane, type Mouse, type Tool } from './watch-sim';

const X = (x: number): number => (x - 120) / 100, Z = (y: number): number => (y - 168) / 100, CAT_Z = 2.32;
const spot = (m: Mouse, d: number): { x: number; z: number } => { const p = along(m.lane, d), door = along(m.door, d), k = m.leaf ? Math.min(1, Math.max(0, (d - 14) / 6)) : 1, side = d > 56 ? (m.lane ? 1 : -1) * 7 : 0; return { x: X(door.x + (p.x - door.x) * k + side), z: Z(p.y) }; };

/** A little felt mouse. All of it is one mesh, and mice of a kind share it. Facing +z. */
function mouse(kind: Mouse['kind'], gear: boolean, leaf: boolean): Mesh {
  const j = new Joinery(), big = kind === 'C' ? 1.45 : 1, fur = gear ? '#9aa6b8' : kind === 'F' ? '#d9a877' : kind === 'H' ? '#a58f86' : kind === 'C' ? '#8c7a86' : '#b9a79c', pale = gear ? '#d5dde8' : '#f1dfd2', s = big;
  j.blob(fur, 0, 0.055 * s, -0.01 * s, 0.1 * s, 0.1 * s, 0.15 * s, 18).blob(pale, 0, 0.042 * s, 0.012 * s, 0.078 * s, 0.075 * s, 0.12 * s, 14).blob(fur, 0, 0.075 * s, 0.075 * s, 0.075 * s, 0.07 * s, 0.085 * s, 16);
  j.blob('#e58c98', 0, 0.072 * s, 0.121 * s, 0.018 * s, 0.015 * s, 0.015 * s, 8);
  for (const x of [-1, 1]) { j.blob(fur, x * 0.034 * s, 0.118 * s, 0.06 * s, 0.055 * s, 0.055 * s, 0.018 * s, 14).blob('#f0a9b0', x * 0.034 * s, 0.118 * s, 0.068 * s, 0.036 * s, 0.036 * s, 0.012 * s, 12).blob('#2a2230', x * 0.021 * s, 0.087 * s, 0.108 * s, 0.013 * s, 0.015 * s, 0.01 * s, 8); }
  for (let k = 0; k < 7; k++) j.blob('#e2a3a3', Math.sin(k * 0.6) * 0.018 * s, (0.03 + k * 0.006) * s, (-0.085 - k * 0.018) * s, 0.016 * s, 0.014 * s, 0.026 * s, 6);
  if (kind === 'F') { j.blob('#e0566f', 0, 0.06, 0.045, 0.092, 0.03, 0.06, 14); j.box('#e0566f', 0.03, 0.07, -0.02, 0.022, 0.012, 0.09, 0.2, -0.2); }
  if (kind === 'H' || kind === 'C') { const y = 0.135 * s; j.blob(kind === 'C' ? '#c98a4a' : '#c9d0d8', 0, y, 0.066 * s, 0.085 * s, 0.05 * s, 0.085 * s, 16).box(kind === 'C' ? '#f2c14e' : '#aeb7c2', 0, y - 0.012 * s, 0.066 * s, 0.096 * s, 0.012 * s, 0.096 * s); }
  if (kind === 'C') { for (const x of [-1, 0, 1]) j.blob('#f2c14e', x * 0.036, 0.232, 0.095, 0.026, 0.05, 0.026, 8); for (const x of [-1, 0, 1]) j.blob('#e6b56b', x * 0.036, 0.1, -0.07 - Math.abs(x) * -0.01, 0.034, 0.034, 0.016, 10); }
  if (gear) { j.box('#f2c14e', 0, 0.12, -0.03, 0.012, 0.05, 0.012).blob('#f2c14e', -0.02, 0.15, -0.03, 0.036, 0.03, 0.012, 10).blob('#f2c14e', 0.02, 0.15, -0.03, 0.036, 0.03, 0.012, 10); }
  if (leaf) j.blob('#5f9f56', 0, 0.15, 0.03, 0.05, 0.016, 0.085, 10).box('#3f7a3c', 0, 0.16, 0.03, 0.006, 0.004, 0.08);
  const m = j.mesh()!; m.castShadow = true; return m;
}
function device(tool: Tool, up: boolean): Mesh {
  const j = new Joinery(), w = '#c08a5c', dark = '#8a5a3a';
  if (tool === 'basket') { for (let k = 0; k < 12; k++) { const a = k / 12 * Math.PI * 2; j.box(k % 2 ? w : '#d6a877', Math.sin(a) * 0.1, 0.055, Math.cos(a) * 0.1, 0.05, 0.1, 0.05); } j.box(dark, 0, 0.02, 0, 0.17, 0.02, 0.17); for (const [x, z, c] of [[-0.04, 0.03, '#fbf3e2'], [0.045, 0.02, '#e8a83e'], [0, -0.045, '#e46a8a']] as const) j.blob(c, x, 0.115, z, 0.085, 0.085, 0.085, 14); }
  if (tool === 'dish') j.blob('#4f8fb5', 0, 0.03, 0, 0.27, 0.09, 0.27, 24).blob('#bfe6f4', 0, 0.062, 0, 0.21, 0.035, 0.21, 22).blob('#ffffff', 0.04, 0.078, -0.03, 0.04, 0.008, 0.03, 10);
  if (tool === 'bell') { for (const x of [-0.1, 0.1]) j.box(w, x, 0.13, 0, 0.025, 0.26, 0.03); j.box(dark, 0, 0.265, 0, 0.27, 0.028, 0.04).blob('#f2c14e', 0, 0.185, 0, 0.12, 0.13, 0.12, 18).blob('#d99a2b', 0, 0.13, 0, 0.15, 0.03, 0.15, 18).blob('#8a5a3a', 0, 0.112, 0, 0.035, 0.035, 0.035, 10); }
  if (tool === 'feather') { j.box(dark, 0, 0.015, 0, 0.2, 0.03, 0.2); j.box('#e3c79a', 0, 0.15, 0, 0.055, 0.27, 0.055).box('#e79aa8', 0, 0.295, 0, 0.2, 0.03, 0.2); for (let k = 0; k < 7; k++) j.blob(k % 2 ? '#f08aa6' : '#ffd9e2', 0.02 + k * 0.018, 0.33 + k * 0.026, 0, 0.06 - k * 0.004, 0.045, 0.016, 10); }
  if (up) for (let k = 0; k < 10; k++) { const a = k / 10 * Math.PI * 2; j.blob('#f5d48e', Math.sin(a) * 0.155, 0.014, Math.cos(a) * 0.155, 0.045, 0.026, 0.045, 8); }
  const m = j.mesh()!; m.castShadow = true; return m;
}

/** Night Watch: mice are after the biscuit tin. Set out the cat's toys to turn them back, and call the pounce yourself. */
class NightWatch implements Round {
  readonly ticks = WAVE * WAVES;
  private sim: Watch; private planning = false; private pad: number | null = null; private pick: Tool | null = null;
  private bodies = new Map<number, { m: Mesh; gone: number }>(); private kinds = new Map<string, Mesh>(); private things: (Mesh | null)[] = PADS.map(() => null); private crumbs: Mesh[] = []; private kick: number[] = PADS.map(() => 0);
  private buttons: HTMLButtonElement[]; private calls = new Map<Call, HTMLButtonElement>(); private rail: HTMLElement; private sheet = h('div', { class: 'watch-plan' });
  private band: Mark[]; private paw: Mark; private shots: { m: Mesh; from: Vector3; to: Vector3; t: number }[] = []; private rings: { k: Mark; t: number; big: number }[] = []; private flash = ''; private flashFor = 0; private built = false; private lastCall: Call = 'tin'; private railKey = '';

  constructor(private e: Env) {
    const { stage, toy, rnd } = e; this.sim = new Watch(toy.id === 'catnip-mouse' ? 'lure' : toy.id === 'robot-mouse' ? 'clockwork' : 'plain', rnd() < 0.5);
    const add = (m: Mesh | null): Mesh => { m!.castShadow = true; stage.props.add(m!); return m!; }, j = new Joinery();
    // runners from both doors to the tin
    for (const s of [-1, 1]) { j.box('#a9566a', s * 0.72, 0.006, -0.72, 0.3, 0.012, 1.7).box('#e2bd87', s * 0.72, 0.0075, -0.72, 0.21, 0.012, 1.7).box('#a9566a', s * 0.36, 0.0065, 0, 0.72, 0.012, 0.3).box('#e2bd87', s * 0.36, 0.008, 0, 0.72, 0.012, 0.21); }
    j.box('#a9566a', 0, 0.007, 0.72, 0.42, 0.012, 1.5).box('#e2bd87', 0, 0.0085, 0.72, 0.33, 0.012, 1.5);
    // back wall, low, with the garden door and the gap by the sink
    j.box('#5f84a0', 0, 0.12, -1.62, 2.34, 0.24, 0.07).box('#f7e6cb', 0, 0.25, -1.62, 2.4, 0.03, 0.11).box('#f7e6cb', 0, 0.02, -1.58, 2.34, 0.05, 0.03);
    for (const s of [-1, 1]) j.box('#8a5a3a', s * 0.72, 0.15, -1.6, 0.36, 0.3, 0.1).box('#251f35', s * 0.72, 0.12, -1.552, 0.25, 0.22, 0.02).blob('#251f35', s * 0.72, 0.22, -1.552, 0.25, 0.14, 0.02, 20);
    // furniture off the paths
    j.blob('#7f9fd0', 0, 0.09, -0.36, 0.52, 0.18, 0.26, 22).blob('#93b2df', 0, 0.17, -0.45, 0.5, 0.2, 0.12, 20).blob('#f5d48e', -0.12, 0.17, -0.32, 0.12, 0.1, 0.07, 14);
    for (const [s, y] of [[-1, 0.42], [1, 0.42]] as const) { j.box('#a9714a', s * 1.02, 0.09, y, 0.2, 0.18, 0.34).box('#c08a5c', s * 1.02, 0.19, y, 0.24, 0.02, 0.38); for (let k = 0; k < 4; k++) j.box(['#e79aa8', '#8fb7c9', '#f2c14e', '#a9a3ff'][k]!, s * 1.02, 0.23, y - 0.12 + k * 0.05, 0.12, 0.07, 0.035); j.blob('#5f8f54', s * 1.02, 0.25, y + 0.13, 0.12, 0.12, 0.12, 14); }
    add(j.mesh());
    const tin = new Joinery(); for (let k = 0; k < 20; k++) { const a = k / 20 * Math.PI * 2; tin.box(k % 2 ? '#4f8a86' : '#5b9a95', Math.sin(a) * 0.17, 0.09, 1.55 + Math.cos(a) * 0.17, 0.062, 0.18, 0.062); } tin.blob('#f5d48e', 0, 0.175, 1.55, 0.36, 0.03, 0.36, 26).blob('#3a2c36', 0, 0.183, 1.55, 0.3, 0.022, 0.3, 24); add(tin.mesh());
    for (let i = 0; i < BISCUITS; i++) { const a = i * 2.4, r = i < 7 ? 0.105 : 0.05, b = add(new Joinery().blob('#d99a55', 0, 0, 0, 0.1, 0.035, 0.1, 14).blob('#b87436', 0.015, 0.016, 0.01, 0.014, 0.01, 0.014, 6).blob('#b87436', -0.02, 0.015, -0.012, 0.014, 0.01, 0.014, 6).mesh()); b.position.set(Math.sin(a) * r, i < 7 ? 0.2 : 0.232, 1.55 + Math.cos(a) * r); this.crumbs.push(b); }
    this.band = Array.from({ length: 46 }, () => new Mark(stage.props, 'dot', '#f5d48e', 0.06, 0.02)); this.paw = new Mark(stage.props, 'paw', '#ff9db8', 0.9, 0.03).show(0);
    for (let i = 0; i < 6; i++) this.rings.push({ k: new Mark(stage.props, 'ring', '#fff6ec', 0.5, 0.022).show(0), t: 9, big: 1 });
    for (let i = 0; i < 6; i++) { const m = add(new Joinery().blob('#fbf3e2', 0, 0, 0, 0.055, 0.055, 0.055, 10).mesh()); m.visible = false; this.shots.push({ m, from: new Vector3(), to: new Vector3(), t: 9 }); }
    this.buttons = PADS.map((p, i) => { const b = h('button', { type: 'button', class: 'watch-pad', 'aria-label': `${p.name}, empty`, on: { click: () => this.select(i) } }, h('span', null, '+')) as HTMLButtonElement; e.ui.append(b); return b; });
    this.rail = h('div', { class: 'watch-rail' }, (['left', 'tin', 'right'] as Call[]).map((c) => { const b = h('button', { type: 'button', class: 'btn', on: { click: () => this.pounce(c) } }, h('b', null, c === 'tin' ? 'Tin' : c === 'left' ? 'Left' : 'Right'), h('small')) as HTMLButtonElement; this.calls.set(c, b); return b; }));
    e.low.append(this.rail, this.sheet); e.cat.place(0, CAT_Z, Math.PI); this.look();
  }
  private get stageCat(): Env['cat'] { return this.e.cat; }

  // ---- planning
  private plan(on: boolean): void { this.planning = on; this.e.pause(on); if (!on) { this.pad = null; this.pick = null; if (this.built) this.e.score.act(); this.built = false; } this.look(); }
  private select(i: number): void { audio.click(); this.pad = this.pad === i && this.planning ? null : i; this.pick = null; if (!this.planning) this.plan(true); else this.look(); }
  private place(): void {
    if (this.pad === null || !this.pick || !this.sim.build(this.pad, this.pick)) return;
    const i = this.pad; this.pad = null; this.pick = null; this.set(i);
  }
  private set(i: number): void {
    const p = this.sim.pads[i]!, at = PADS[i]!, { props, effects } = this.e.stage; this.built = true; const old = this.things[i]; if (old) props.remove(old);
    const m = device(p.tool, p.up); m.position.set(X(at.x), 0.01, Z(at.y)); props.add(m); this.things[i] = m; this.kick[i] = 1; effects.sparkle(new Vector3(X(at.x), 0.2, Z(at.y)), 6, 0.3, 0.1); this.e.cue.thud(); this.look();
  }
  private pounce(c: Call): void { if (this.planning || !this.sim.pounce(c)) return; this.lastCall = c; this.e.score.act(); this.e.cue.soft(); this.e.cat.pet.rig.twitchEars(); this.rails(); }

  /** Everything written in the lower part of the screen. */
  private look(): void {
    const s = this.sim, btn = (label: string, cls: string, off: boolean, fn: () => void): HTMLElement => h('button', { type: 'button', class: `btn ${cls}`, disabled: off, on: { click: () => { audio.click(); fn(); } } }, label);
    this.rail.hidden = this.planning; this.sheet.hidden = !this.planning;
    PADS.forEach((p, i) => { const b = this.buttons[i]!, had = s.pads[i]; b.className = `watch-pad${had ? ' full' : ''}${this.pad === i ? ' on' : ''}`; b.setAttribute('aria-label', `${p.name}, ${had ? TOOLS[had.tool].name : 'empty'}`); b.firstElementChild!.textContent = had ? had.up ? '★' : '' : '+'; });
    this.cover(); if (!this.planning) return this.rails();
    const thread = h('div', { class: 'watch-thread' }, h('b', null, `${s.thread}`), ' thread to spend'), p = this.pad === null ? null : PADS[this.pad]!, had = this.pad === null ? null : s.pads[this.pad];
    const kids: (Node | null)[] = [];
    if (!p) {
      const w = this.nextWave();
      kids.push(h('p', null, s.n < 3 && !s.pads.some(Boolean) ? 'Tap a patch to set out a toy. The Rug is a good first one.' : `Wave ${w + 1} of ${WAVES}: ${this.forecast(w)}`));
      if (s.canLure(w)) kids.push(h('div', { class: 'watch-row' }, h('small', null, 'Lure (leaf mice):'), ...([0, 1] as Lane[]).map((l) => btn(l ? 'Right window' : 'Left window', s.lure[w] === l ? 'primary' : 'ghost', false, () => { s.hang(w, l); this.look(); }))));
      kids.push(h('div', { class: 'btn-row' }, btn(s.n < 3 ? 'Start the watch' : 'Carry on', 'primary', false, () => this.plan(false))));
    } else if (had) {
      const t = TOOLS[had.tool]; kids.push(h('p', null, h('b', null, `${p.name}: ${t.name}`), ` ${had.up ? t.better + '.' : t.does}`));
      if (had.tool === 'basket' || had.tool === 'feather') kids.push(h('div', { class: 'watch-row' }, h('small', null, 'Aim at:'), btn('Nearest the tin', had.strong ? 'ghost' : 'primary', false, () => { had.strong = false; this.look(); }), btn('Toughest', had.strong ? 'primary' : 'ghost', false, () => { had.strong = true; this.look(); })));
      kids.push(h('div', { class: 'btn-row' }, had.up ? null : btn(`Better: ${t.up} thread`, 'primary', s.thread < t.up, () => { if (s.upgrade(this.pad!)) this.set(this.pad!); }), btn('Back', 'ghost', false, () => { this.pad = null; this.look(); })));
    } else {
      kids.push(h('div', { class: 'watch-tools' }, (Object.keys(TOOLS) as Tool[]).map((k) => h('button', { type: 'button', class: `choice${this.pick === k ? ' accent' : ''}`, 'aria-pressed': String(this.pick === k), on: { click: () => { audio.click(); this.pick = k; this.look(); } } }, h('span', { html: sprite('lg', `watch-${k}`) }), h('b', null, TOOLS[k].name), h('small', { class: s.thread < TOOLS[k].cost ? 'short' : '' }, `${TOOLS[k].cost} thread`)))));
      kids.push(h('p', null, this.pick ? TOOLS[this.pick].does : `${p.name}: choose a toy. It reaches the gold dots.`));
      kids.push(h('div', { class: 'btn-row' }, btn(this.pick && s.thread < TOOLS[this.pick].cost ? `Needs ${TOOLS[this.pick].cost - s.thread} more` : 'Place', 'primary', !this.pick || s.thread < TOOLS[this.pick].cost, () => this.place()), btn('Back', 'ghost', false, () => { this.pad = null; this.look(); })));
    }
    this.sheet.replaceChildren(thread, ...kids.filter((k): k is Node => !!k));
  }
  private nextWave(): number { const s = this.sim, w = s.wave; return s.mice.some((m) => m.wave === w && m.state === 'wait') || w === WAVES - 1 ? w : w + 1; }
  private forecast(w: number): string {
    const l = this.sim.mice.filter((m) => m.wave === w), n = (k: Mouse['kind']): number => l.filter((m) => m.kind === k).length, first = l.reduce((a, b) => (b.at < a.at ? b : a));
    return `${l.length} mice, first from the ${first.door ? 'right' : 'left'}.${n('F') ? ` ${n('F')} runners.` : ''}${n('H') ? ` ${n('H')} with lids.` : ''}${n('C') ? ' And the captain.' : ''}${l.some((m) => m.gear) ? w % 2 ? ' Scouts come as a pair.' : ' Scouts split up.' : ''}`;
  }
  private rails(): void {
    const s = this.sim, k = `${Math.ceil(s.cool / 60)}${s.cast?.call ?? ''}`; if (k === this.railKey) return; this.railKey = k;
    for (const [c, b] of this.calls) { b.disabled = s.cool > 0; b.classList.toggle('primary', s.cool <= 0); b.classList.toggle('ghost', s.cool > 0); b.lastElementChild!.textContent = s.cast?.call === c ? 'Pounce!' : s.cool > 0 ? `${Math.ceil(s.cool / 60)} s` : 'Pounce'; }
  }
  /** gold dots on the piece of path that a patch or a pounce reaches */
  private cover(): void {
    const s = this.sim, a = this.planning ? this.pad === null ? null : PADS[this.pad]! : s.cast ? CALLS[s.cast.call] : null; let i = 0;
    if (a) for (const lane of [0, 1] as Lane[]) if (a.lane === null || a.lane === lane) for (let d = a.from; d < a.to && i < this.band.length; d += 2.6) { const p = along(lane, d); if (lane && d >= 60 && a.lane === null) continue; this.band[i++]!.at(X(p.x), Z(p.y)).show(0.95); }
    for (; i < this.band.length; i++) this.band[i]!.show(0);
  }

  step(n: number): void {
    const s = this.sim, cat = this.stageCat; if (n === 0 && !this.planning && !s.pads.some(Boolean) && s.casts === 0) this.plan(true);
    const had = !!s.cast; s.step(); for (const ev of s.events) this.on(ev); if (this.flashFor > 0) this.flashFor--;
    if (s.cast) { const x = s.cast.call === 'left' ? -0.7 : s.cast.call === 'right' ? 0.7 : 0; cat.slide(x, 0.035); cat.crouch = s.cast.left < 16 ? 1 : 0.3; } else { cat.crouch = 0; if (s.cool < REST - CAST - 60) cat.slide(cat.x * 0.985, 0.01); }
    cat.turn(Math.PI); if (had !== !!s.cast) this.cover(); this.rails(); if (n === this.ticks - 1) return;
    const lead = s.mice.filter((m) => m.state === 'in').reduce<Mouse | null>((a, b) => (!a || b.u > a.u ? b : a), null), close = !!lead && s.d(lead) > 58;
    this.e.say(this.planning ? '' : this.flashFor ? this.flash : !s.intercepts && s.cool <= 0 && lead && s.d(lead) > 30 ? `Pounce ${s.d(lead) > 52 ? 'on the Tin' : lead.lane ? 'Right' : 'Left'}!` : close && s.cool <= 0 ? 'Guard the tin!' : s.biscuits ? `Wave ${s.wave + 1}: ${lead ? 'tap a patch to plan' : 'here they come'}` : 'Guard the crumbs, keep shooing', close && s.cool <= 0);
  }
  private note(t: string): void { this.flash = t; this.flashFor = 70; }
  private on(ev: Event): void {
    const { stage, cue, score } = this.e, s = this.sim;
    if (ev.t === 'shoo') { const p = spot(ev.m, s.d(ev.m)); stage.effects.sparkle(new Vector3(p.x, 0.14, p.z), 3, 0.2, 0.09); cue.soft(); }
    if (ev.t === 'leak') { cue.miss(); this.note(ev.m.kind === 'C' ? 'The captain took three!' : 'A biscuit went missing!'); }
    if (ev.t === 'paw') { this.paw.at(X(ev.call === 'left' ? 48 : ev.call === 'right' ? 192 : 120), Z(ev.call === 'tin' ? 240 : 150)); this.stageCat.act('bat', 0.7); if (ev.hits) { score.hit(`paw${s.n}`, 1); cue.good(); this.note(ev.hits > 1 ? `${ev.hits} at once!` : 'Got one!'); } else { cue.miss(); this.note('Nobody there'); } }
    if (ev.t === 'fire') {
      const p = PADS[ev.pad]!, tool = s.pads[ev.pad]!.tool, m = spot(ev.at, s.d(ev.at)); this.kick[ev.pad] = 1;
      if (tool === 'basket' || tool === 'feather') { const f = this.shots.find((x) => x.t > 1) ?? this.shots[0]!; f.t = 0; f.from.set(X(p.x), 0.16, Z(p.y)); f.to.set(m.x, 0.08, m.z); } else { const r = this.rings.find((x) => x.t > 1) ?? this.rings[0]!; r.t = 0; r.big = tool === 'bell' ? 2.4 : 1.7; r.k.at(X(p.x), Z(p.y)); }
    }
  }
  draw(dt: number, t: number): void {
    const s = this.sim, { stage, calm, cat } = this.e, props = stage.props;
    for (const m of s.mice) {
      let b = this.bodies.get(m.id); if (m.state === 'wait') continue;
      if (!b) { if (m.state !== 'in') continue; const key = m.kind + m.gear + m.leaf; let proto = this.kinds.get(key); if (!proto) this.kinds.set(key, proto = mouse(m.kind, m.gear, m.leaf)); const mesh = proto.clone(); mesh.castShadow = true; mesh.scale.setScalar(1.4); props.add(mesh); b = { m: mesh, gone: 0 }; this.bodies.set(m.id, b); }
      if (b.gone >= 1) { b.m.visible = false; continue; }
      const d = s.d(m), p = spot(m, d), q = spot(m, Math.min(100, d + 1.5)), run = m.state === 'in' && !this.planning && !calm;
      if (m.state === 'in') { b.m.position.set(p.x, run ? Math.abs(Math.sin(t * (m.slow ? 7 : 13) + m.id)) * 0.018 : 0, p.z); b.m.rotation.y = Math.atan2(q.x - p.x, q.z - p.z); b.m.rotation.z = run ? Math.sin(t * 13 + m.id) * 0.06 : 0; }
      else { b.gone += dt * (m.state === 'shooed' ? 1.8 : 4); const g = Math.min(1, b.gone); if (m.state === 'shooed') { b.m.position.y = Math.sin(g * Math.PI) * 0.16; b.m.position.z -= dt * 0.9; b.m.rotation.y += dt * 9 * (g < 0.35 ? 1 : 0); } b.m.scale.setScalar(Math.max(0.01, 1.4 * (1 - g * g))); }
    }
    this.crumbs.forEach((b, i) => { b.visible = i < s.biscuits; });
    this.things.forEach((m, i) => { if (!m) return; const k = this.kick[i] = Math.max(0, this.kick[i]! - dt * 4); m.scale.set(1 + k * 0.12, 1 - k * 0.18, 1 + k * 0.12); });
    for (const f of this.shots) { if (f.t > 1) { f.m.visible = false; continue; } f.t += dt * 6; f.m.visible = true; f.m.position.lerpVectors(f.from, f.to, Math.min(1, f.t)); f.m.position.y += Math.sin(Math.min(1, f.t) * Math.PI) * 0.18; }
    for (const r of this.rings) { r.t += dt * 1.8; r.k.show(r.t > 1 ? 0 : 0.8 * (1 - r.t), 0.3 + r.t * r.big); }
    if (s.cast) { const c = s.cast.call, u = 1 - s.cast.left / CAST; this.paw.at(X(c === 'left' ? 48 : c === 'right' ? 192 : 120), Z(c === 'tin' ? 240 : 150)); this.paw.show(0.25 + u * 0.5, calm ? 1 : 1.5 - u * 0.5); } else this.paw.show(s.cool > REST - CAST - 30 && s.casts ? Math.max(0, (s.cool - (REST - CAST - 30)) / 30) : 0);
    PADS.forEach((p, i) => { const at = stage.project(X(p.x), 0.02, Z(p.y)), b = this.buttons[i]!, css = `translate(${Math.round(at.x) - 24}px,${Math.round(at.y) - 24}px)`; if (b.style.transform !== css) b.style.transform = css; });
    const lead = s.mice.filter((m) => m.state === 'in').reduce<Mouse | null>((a, b) => (!a || b.u > a.u ? b : a), null), at = lead ? spot(lead, s.d(lead)) : { x: (this.lastCall === 'left' ? -1 : this.lastCall === 'right' ? 1 : 0) * 0.5, z: -1 }; cat.look(LOOK.set(at.x, 0.05, at.z));
  }
  drop(): void { /* the board has no held finger */ }
  hud(n: number): { main: string; sub: string; bar: number } { const s = this.sim; return { main: `Biscuits ${s.biscuits}/${BISCUITS}`, sub: `Wave ${s.wave + 1} of ${WAVES}`, bar: (n % WAVE) / WAVE }; }
  raw(): number { return this.sim.raw; }
  won(): boolean { return this.sim.biscuits > 0; }
  lines(): [string, string][] { const s = this.sim; return [[`${s.biscuits} of 12`, 'biscuits'], [`${s.shooed} of 60`, 'shooed'], [`${s.clean} of 6`, 'clean waves']]; }
  /** for the tests */
  get rules(): Watch { return this.sim; }
}
const LOOK = new Vector3();
export default {
  view: { w: 2.4, d: 4.15, z: 0.38, down: 64, top: 92, bottom: 80, tall: 0.05 }, night: true, mat: { w: 2.62, d: 4.5 },
  how: () => [[sprite('lg', 'watch-basket'), 'Tap a patch to set out a toy'], [markPicture('paw', '#ff9db8'), 'Tap Left, Tin or Right to pounce there']],
  make: (e) => new NightWatch(e),
} satisfies GameModule;

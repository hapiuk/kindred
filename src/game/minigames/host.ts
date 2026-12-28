import type { Game } from '../game';
import { audio } from '../../platform/audio';
import { haptics } from '../../platform/haptics';
import { h, pawsText, setFill, sprite } from '../../ui/dom';
import { closeAllModals } from '../../ui/modal';
import { GAMES, MIN_ENGAGED, payRange, type GameId, type ToyDef } from '../toys';
import { canPlay, copies, forfeit, lengthText, settle, spend } from '../tickets';
import { Score, seeded, type Cue, type GameModule, type Round } from './round';
import { Stage, type Pt } from './stage';

const LOAD: Record<GameId, () => Promise<{ default: GameModule }>> = {
  laser: () => import('./laser'), feather: () => import('./feather'), paws: () => import('./paws'), rally: () => import('./rally'), watch: () => import('./watch'),
};
type Phase = 'off' | 'ready' | 'count' | 'run' | 'paused' | 'plan' | 'done';
const COUNT = 2.4;

/** Runs one round of any game from "Ready?" to the result: the clock, the countdown, pausing, the toy that is spent and what it pays. */
export class PlayHost {
  phase: Phase = 'off';
  stage: Stage | null = null;
  round: Round | null = null;
  score = new Score();
  n = 0;
  toy: ToyDef | null = null;
  /** opened from the result card: show the shelf again */
  onShelf: (() => void) | null = null;
  private seq = 0;
  private left = 0;
  private acc = 0;
  private shown = '';
  private opening = 0;
  private finger = -1;
  private from: Pt = { x: 0, y: 0 };
  private far = 0;
  private card: HTMLElement | null = null;
  private field = h('div', { class: 'play-field' });
  private ui = h('div', { class: 'play-ui' });
  private low = h('div', { class: 'play-low' });
  private clock = h('b', { class: 'play-clock' });
  private main = h('b');
  private sub = h('small');
  private fill = h('i');
  private hint = h('div', { class: 'play-hint', role: 'status' });
  private count = h('div', { class: 'play-count', 'aria-live': 'assertive' });
  private top = h('div', { class: 'play-top' }, this.clock, h('div', { class: 'play-text' }, this.main, this.sub, h('div', { class: 'bar' }, this.fill)),
    h('button', { class: 'round', type: 'button', 'aria-label': 'Pause', html: sprite('sm', 'pause'), on: { click: () => { audio.click(); this.pause(); } } }));
  private el = h('div', { class: 'play-root' }, this.field, this.ui, this.top, this.hint, this.low, this.count);
  private hidden = (): void => { if (document.hidden) this.pause(); };
  private resized = (): void => { if (!this.stage) return; this.stage.resize(); this.pause(); };

  constructor(private g: Game, private root: HTMLElement) {
    const f = this.field, at = (e: PointerEvent): Pt => ({ x: e.clientX, y: e.clientY });
    f.addEventListener('pointerdown', (e) => {
      if (this.phase !== 'run' || this.finger !== -1) return;
      e.preventDefault(); this.finger = e.pointerId; try { f.setPointerCapture(e.pointerId); } catch { /* a made-up pointer */ }
      this.from = at(e); this.far = 0; this.round?.down?.(at(e), this.n);
    });
    f.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.finger || this.phase !== 'run') return;
      this.far = Math.max(this.far, Math.hypot(e.clientX - this.from.x, e.clientY - this.from.y)); this.round?.move?.(at(e), this.n);
    });
    f.addEventListener('pointerup', (e) => {
      if (e.pointerId !== this.finger) return;
      this.finger = -1; if (this.phase === 'run') this.round?.up?.(at(e), this.far < 9, this.n);
    });
    const lost = (e: PointerEvent): void => { if (e.pointerId !== this.finger) return; this.finger = -1; this.round?.drop?.(); };
    f.addEventListener('pointercancel', lost); f.addEventListener('lostpointercapture', lost);
  }

  get open(): boolean { return this.phase !== 'off'; }

  /** Set out the mat and explain the game. Nothing is spent yet. */
  async start(toy: ToyDef): Promise<void> {
    const g = this.g;
    if (!canPlay(g, toy) || (this.phase !== 'off' && this.phase !== 'done')) return;
    if (this.phase === 'off' && g.mode !== 'home') return;
    const turn = ++this.opening;
    let mod: GameModule;
    try { mod = (await LOAD[toy.game]()).default; } catch (e) { console.error(e); g.ev.emit('toast', 'That game could not be opened. Your toy is still here.'); return; }
    if (turn !== this.opening) return;
    closeAllModals();
    this.clear();
    if (g.napping) g.wake();
    g.roomLife.cancel(); g.moveTo(null); g.setMode('play'); g.dio.dim = 0;
    this.toy = toy; this.score = new Score(); this.n = 0; this.acc = 0; this.seq = 0; this.shown = '';
    try {
      const stage = this.stage = new Stage(g.dio, g.pet, mod.view, mod.night, mod.mat);
      this.round = mod.make({
        stage, cat: stage.cat, toy, score: this.score, cue: this.cue(), rnd: seeded(crypto.getRandomValues(new Uint32Array(1))[0]!), ui: this.ui, low: this.low,
        calm: matchMedia('(prefers-reduced-motion: reduce)').matches, say: (t, hot) => this.say(t, hot),
        pause: (on) => { if (on && this.phase === 'run') { this.phase = 'plan'; this.finger = -1; } else if (!on && this.phase === 'plan') this.phase = 'run'; },
      });
      stage.warm();
    } catch (e) { console.error(e); this.close(); g.ev.emit('toast', 'That game could not be opened. Your toy is still here.'); return; }
    this.root.append(this.el);
    document.addEventListener('visibilitychange', this.hidden); window.addEventListener('resize', this.resized);
    this.phase = 'ready'; this.hud();
    const [low, , high] = payRange(toy), def = GAMES[toy.game];
    this.show(
      h('div', { class: 'kicker' }, toy.name), h('h2', { class: 'center-title' }, def.name), h('p', { class: 'center-text' }, toy.rule),
      h('div', { class: 'play-how' }, mod.how(toy).map(([art, text]) => h('div', null, h('span', { html: art }), h('small', null, text)))),
      h('p', { class: 'play-facts' }, `${lengthText(toy)} · Goal: ${def.goal}`), h('p', { class: 'play-facts', html: `Pays ${low} to ${pawsText(high)} after ${MIN_ENGAGED} seconds of playing` }),
      h('p', { class: 'play-cost' }, `Uses 1 of ${copies(g.save, toy.id)}. Leaving after Go spends it.`),
      h('div', { class: 'btn-row' }, this.btn('Ready', 'primary', () => this.begin()), this.btn('Not now', 'ghost', () => this.close())));
  }

  private btn(label: string, cls: string, fn: () => void): HTMLElement { return h('button', { type: 'button', class: `btn ${cls}`, on: { click: () => { audio.click(); fn(); } } }, label); }
  private show(...kids: (HTMLElement | null)[]): void {
    this.card?.remove();
    this.card = h('div', { class: 'play-cover' }, h('div', { class: 'panel play-card', role: 'dialog', 'aria-modal': 'true' }, kids));
    this.el.append(this.card); 
  }
  private uncover(): void { this.card?.remove(); this.card = null; }

  private begin(): void { if (this.phase !== 'ready') return; this.uncover(); this.phase = 'count'; this.left = COUNT; }
  /** Go: the toy is spent now, and not before. */
  private go(): void {
    this.countdown('');
    this.seq = spend(this.g, this.toy!);
    if (!this.seq) return this.close();
    this.phase = 'run'; this.acc = 0; haptics.tick();
  }
  pause(): void {
    if (this.phase === 'count') { this.countdown(''); return this.close(); } // nothing has been spent
    if (this.phase !== 'run' && this.phase !== 'plan') return;
    const was = this.phase; this.phase = 'paused'; this.finger = -1; this.round?.drop?.();
    this.show(h('h2', { class: 'center-title' }, 'Paused'), h('p', { class: 'center-text' }, `${this.toy!.name} has been used for this round. Leaving now ends it without Pawprints.`),
      h('div', { class: 'btn-row' }, this.btn('Carry on', 'primary', () => { this.uncover(); this.phase = was; this.acc = 0; }), this.btn('Leave', 'ghost', () => this.close())));
  }

  private finish(): void {
    const g = this.g, r = this.round!, toy = this.toy!, raw = Math.max(0, Math.min(100, Math.floor(r.raw())));
    this.phase = 'done'; this.finger = -1; this.say('');
    const pay = settle(g, this.seq, { raw, hits: this.score.hits, engaged: this.score.engaged / 60 }), won = r.won();
    this.stage!.cat.look(null); this.stage!.cat.crouch = 0;
    if (won) { this.stage!.effects.burstConfetti(this.stage!.pet.headWorld(this.stage!.pet.root.position.clone()).clone(), 60, 0.8); audio.chime(); haptics.success(); } else audio.pop();
    const n = copies(g.save, toy.id);
    this.show(h('div', { class: 'kicker' }, pay?.record ? 'New best!' : won ? 'Goal reached!' : 'Round complete'), h('h2', { class: 'big-score' }, String(raw)), h('small', { class: 'play-of' }, `out of 100 · best ${pay?.best ?? raw}`),
      h('div', { class: 'result-stats' }, r.lines().map(([a, b]) => h('span', null, h('b', null, a), b))),
      pay?.paws ? h('p', { class: 'play-pay', html: `+${pawsText(pay.paws)} &nbsp; +${pay.xp} bond` }) : h('p', { class: 'center-text' }, pay?.why ?? ''),
      h('div', { class: 'btn-row' }, n ? this.btn(`Again (${n} left)`, 'primary', () => void this.start(toy)) : null, this.btn('Toys', n ? 'ghost' : 'primary', () => { this.close(); this.onShelf?.(); }), this.btn('Home', 'ghost', () => this.close())));
  }

  /** Take everything off the screen, whatever the round was doing. A round that had started is over. */
  private clear(): void {
    if (this.seq && this.phase !== 'done') forfeit(this.g, this.seq);
    this.seq = 0; this.finger = -1; this.uncover(); this.countdown(''); this.say('');
    try { this.round?.dispose?.(); } finally { this.round = null; this.ui.replaceChildren(); this.low.replaceChildren(); this.stage?.dispose(); this.stage = null; }
    this.el.remove(); document.removeEventListener('visibilitychange', this.hidden); window.removeEventListener('resize', this.resized);
  }
  close(): void {
    this.opening++;
    if (this.phase === 'off' && !this.stage) return;
    this.clear(); this.phase = 'off';
    const g = this.g; g.settlePet(true); g.faceYaw(null); if (g.mode === 'play') g.setMode('home');
    g.ev.emit('changed', undefined);
  }

  private countdown(t: string): void { if (this.count.textContent === t) return; this.count.textContent = t; this.count.classList.toggle('show', !!t); if (t) audio.blip(520, 0.07, 0.1); }
  private say(t: string, hot = false): void { const k = `${hot}${t}`; if (k === this.hint.dataset.k) return; this.hint.dataset.k = k; this.hint.textContent = t; this.hint.classList.toggle('on', !!t); this.hint.classList.toggle('hot', hot); }
  private hud(): void {
    const r = this.round!, o = r.hud(this.n), secs = Math.max(0, Math.ceil((r.ticks - this.n) / 60)), k = `${secs}|${o.main}|${o.sub}`;
    setFill(this.fill, o.bar);
    if (k === this.shown) return; this.shown = k;
    this.clock.textContent = secs > 99 ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` : String(secs); this.main.textContent = o.main; this.sub.textContent = o.sub;
  }
  private cue(): Cue {
    const pitch = this.g.data.voice.meowPitch;
    return {
      soft: () => { audio.blip(620, 0.06, 0.07); haptics.soft(); }, good: () => { audio.blip(880, 0.1, 0.12, 'triangle'); haptics.medium(); if (this.score.hits % 3 === 0) audio.chirp(pitch); },
      great: () => { audio.blip(1180, 0.14, 0.13, 'triangle'); haptics.success(); }, miss: () => audio.blip(230, 0.1, 0.06), note: (n) => audio.blip([523, 587, 659, 698, 784, 880, 988, 1047, 1175][n % 9]!, 0.32, 0.13, 'triangle'), thud: () => audio.blip(150, 0.08, 0.12, 'triangle'),
    };
  }

  /** One fixed tick. Used by the frame loop, and by the tests to play a round quickly. */
  tick(): void {
    if (this.phase !== 'run') return;
    this.round!.step(this.n); this.stage!.cat.step(); this.score.tick();
    if (++this.n >= this.round!.ticks) this.finish();
  }
  update(dt: number, t: number): void {
    const s = this.stage, r = this.round; if (!s || !r) return;
    if (this.phase === 'count') {
      const v = String(Math.ceil((this.left -= dt) / (COUNT / 3)));
      if (this.left > 0) this.countdown(v); else this.go();
    } else if (this.phase === 'run') {
      this.acc = Math.min(3 / 60, this.acc + dt);
      while (this.acc >= 1 / 60 && this.phase === 'run') { this.acc -= 1 / 60; this.tick(); }
    } else if (this.phase !== 'paused') s.cat.step();
    if (!this.stage) return;
    r.draw(dt, t); s.cat.draw(); s.pet.update(dt, t); s.draw(dt);
    if (this.phase !== 'done') this.hud();
  }
}

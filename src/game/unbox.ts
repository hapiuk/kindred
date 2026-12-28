import { MathUtils, Vector3 } from 'three';
import type { Game } from './game';
import { audio } from '../platform/audio';
import { haptics } from '../platform/haptics';

type Stage = 'idle' | 'waiting' | 'stir' | 'open' | 'climb' | 'reveal' | 'done';

/** Where the crate's front edge stands. */
const FRONT = 0.02;

/** First run: a travel crate has arrived. Tap, it stirs and folds open, and the cat wakes, peeks out and climbs over the edge. */
export class Unbox {
  stage: Stage = 'idle';
  private t = 0;
  private thud = 0;
  onOpened: (() => void) | null = null;

  constructor(private g: Game) {
    g.tickers.push((dt) => this.update(dt));
  }

  start(): void {
    const g = this.g, { crate, pet } = g;
    this.stage = 'waiting';
    this.t = 0;
    this.thud = 0;
    g.setMode('unbox');
    crate.group.visible = true;
    crate.group.position.set(0, 0, FRONT);
    crate.group.rotation.set(0, 0, 0);
    crate.group.scale.setScalar(1);
    crate.open(0);
    pet.root.scale.setScalar(1);
    pet.root.position.set(0, 0, 0);
    pet.root.rotation.y = 0;
    pet.root.visible = false;
    if (pet.crate) { crate.fit(pet.crate.height); pet.curlUpIn(0, FRONT); }
    g.dio.setMode('home');
    g.dio.closeUp = 1;
  }

  open(): void {
    if (this.stage !== 'waiting') return;
    this.stage = 'stir';
    this.t = 0;
    audio.blip(260, 0.2, 0.08, 'triangle');
    haptics.medium();
  }

  /** instant finish (skip) */
  finishNow(): void {
    const g = this.g;
    this.stage = 'done';
    g.dio.closeUp = 0;
    g.crate.group.visible = false;
    g.pet.leaveCrate();
    g.pet.root.visible = true;
    g.pet.root.scale.setScalar(1);
    g.pet.root.position.set(0, 0, 0);
    g.setMode('home');
  }

  /** a knock from inside: the crate rocks once and settles */
  private rock(): void {
    const { group } = this.g.crate, k = this.thud;
    group.rotation.z = Math.sin(k * 26) * 0.022 * Math.exp(-k * 6);
    group.position.y = Math.max(0, Math.sin(k * 20) * 0.012 * Math.exp(-k * 8));
  }

  update(dt: number): void {
    const { g } = this, { crate, pet } = g;
    if (this.stage === 'idle' || this.stage === 'done') return;
    this.t += dt;
    this.thud += dt;
    if (this.stage === 'waiting') {
      if (this.thud > 3.2) this.thud = 0;
      this.rock();
      crate.bow.rotation.y = Math.sin(this.t * 1.4) * 0.08;
    } else if (this.stage === 'stir') {
      if (this.thud > 0.34) { this.thud = 0; haptics.medium(); }
      this.rock();
      if (this.t > 0.9) {
        this.stage = 'open';
        this.t = 0;
        crate.group.rotation.z = 0;
        crate.group.position.y = 0;
        pet.root.visible = !!pet.crate;
        audio.levelUp();
        haptics.burst();
      }
    } else if (this.stage === 'open') {
      crate.open(this.t / 1.5);
      if (this.t >= 1.5) {
        this.stage = 'climb';
        this.t = 0;
        g.dio.effects.sparkle(new Vector3(0, 0.5, FRONT - 0.35), 14, 0.45, 0.14);
        if (pet.crate) pet.climbOut(() => this.reveal());
        else pet.root.position.set(0, 0, FRONT + 0.3); // a cat packed before it learned to climb hops out instead
      }
    } else if (this.stage === 'climb' && !pet.crate) {
      pet.root.visible = true;
      pet.root.scale.setScalar(MathUtils.lerp(0.05, 1, 1 - Math.pow(1 - Math.min(1, this.t / 0.6), 3)));
      if (this.t > 0.6) { pet.hop(1); this.reveal(); }
    } else if (this.stage === 'reveal') {
      // the empty crate is put away once nobody is looking at it
      const k = Math.min(1, Math.max(0, (this.t - 0.6) / 0.6));
      crate.group.scale.setScalar(Math.max(0.001, 1 - k * k));
      if (k >= 1) {
        this.stage = 'done';
        g.dio.closeUp = 0;
        crate.group.visible = false;
        g.setMode('home');
      }
    }
  }

  private reveal(): void {
    const { g } = this;
    if (this.stage !== 'climb') return;
    this.stage = 'reveal';
    this.t = 0;
    g.dio.effects.burstConfetti(g.pet.headWorld(new Vector3()), 120, 1.1);
    g.pet.playOnce('cute', { maxSeconds: 3 });
    audio.meow(g.data.voice.meowPitch);
    this.onOpened?.();
  }
}

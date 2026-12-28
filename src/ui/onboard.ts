// Shared building blocks for the first-run screens (questions + home choice): one look, one header.
import '../styles/onboarding.css';
import { h, pip, sprite, type LgSprite } from './dom';
import { audio } from '../platform/audio';
import type { Game } from '../game/game';
import { petPortrait } from '../pet/loader';
import { nameKnown } from '../game/identity';

const BASE = import.meta.env.BASE_URL || './';
export const onbArt = (name: string): string => `${BASE}ui/onboarding/${name}.png`;
export const starterArt = (name: string): string => `${BASE}ui/starters/${name}.jpg`;

/** A kit pill button with an icon and/or word; always labelled for assistive tech and with a tooltip. */
export function navButton(label: string, html: string, fn: () => void, title = label): HTMLButtonElement {
  return h('button', { type: 'button', class: 'onb-nav', 'aria-label': title, title, html, on: { click: () => { audio.click(); fn(); } } });
}

/** Header row: Back (left, hidden on the first step), progress pips, Skip (right, optional). */
export function stepHead(o: { step?: number; total?: number; back?: (() => void) | null; skip?: (() => void) | null; skipLabel?: string; kicker?: string }): HTMLElement {
  const back = navButton('Back', `${sprite('sm', 'chev', 'flip')}<span>Back</span>`, () => o.back?.(), 'Back');
  if (!o.back) back.hidden = true;
  const skip = o.skip ? navButton(o.skipLabel ?? 'Skip', `<span>${o.skipLabel ?? 'Skip'}</span>`, () => o.skip?.(), o.skipLabel ?? 'Skip') : h('span');
  const mid = o.total
    ? h('span', { class: 'onb-dots', role: 'img', 'aria-label': `Step ${(o.step ?? 0) + 1} of ${o.total}`, html: Array.from({ length: o.total }, (_, k) => pip(k <= (o.step ?? 0))).join('') })
    : h('span', { class: 'onb-kicker' }, o.kicker ?? '');
  return h('div', { class: 'onb-head' }, back, mid, skip);
}

/** The cat is the star: its own portrait (per-pet art under pets/<id>/) in a gold card frame. */
export function portrait(game: Game, small = false): HTMLElement {
  return h('div', { class: 'onb-hero' },
    h('span', { class: `onb-portrait${small ? ' sm' : ''}` },
      h('span', { class: 'shot' }, h('img', { src: petPortrait(game.data), alt: nameKnown(game.save) ? game.data.name : 'Your cat', draggable: 'false' }))));
}

/** A 48px kit icon (or a 48px onboarding sprite file) in a card frame, for steps that are not about the cat itself. */
export function heroIcon(icon: { lg: LgSprite } | { file: string }): HTMLElement {
  const html = 'lg' in icon ? sprite('lg', icon.lg) : `<img class="px-ico lg" src="${onbArt(icon.file)}" alt="" draggable="false" width="48" height="48">`;
  return h('div', { class: 'onb-hero' }, h('span', { class: 'onb-icon', 'aria-hidden': 'true', html }));
}

export function title(text: string, id?: string): HTMLElement {
  return h('h2', { class: 'onb-title', id }, text);
}
export function sub(text: string): HTMLElement {
  return h('p', { class: 'onb-sub' }, text);
}

/** A big tappable option card: preview art, title (+ 24px icon), one line of description and an optional tag. */
export function optionCard(o: { title: string; desc: string; thumb: string; icon?: string; tag?: string; pressed?: boolean; onPick: () => void; label?: string }): HTMLButtonElement {
  const card = h('button', {
    type: 'button', class: 'onb-card', title: o.title, 'aria-pressed': o.pressed === undefined ? null : String(o.pressed),
    on: { click: () => { audio.click(); o.onPick(); } },
  },
    h('img', { class: 'onb-thumb', src: o.thumb, alt: '', draggable: 'false', width: '104', height: '78' }),
    h('span', { class: 'onb-card-text' },
      h('span', { class: 'onb-card-title', html: `${o.icon ?? ''}<span></span>` }),
      h('span', { class: 'onb-card-desc' }, o.desc),
      o.tag ? h('span', { class: 'onb-tag' }, o.tag) : null,
    ),
    h('span', { class: 'tick', 'aria-hidden': 'true', html: sprite('sm', 'check') }),
  );
  card.querySelector('.onb-card-title span:last-child')!.textContent = o.title;
  if (o.label) card.setAttribute('aria-label', o.label);
  return card;
}

/** Swap the screen inside an open modal body, animating forwards or back. */
export function show(body: HTMLElement, screen: HTMLElement, back = false): void {
  screen.classList.add('onb-screen');
  if (back) screen.classList.add('back');
  body.replaceChildren(screen);
  body.closest('.panel')?.scrollTo({ top: 0 });
}

import '../styles/play.css';
import type { Game } from '../game/game';
import type { PlayHost } from '../game/minigames/host';
import { buyBox, canPlay, copies, lengthText, ready, seen } from '../game/tickets';
import { BOXES, GAMES, ODDS, PITY, TIERS, TOYS, TOY_BY_ID, payRange, type BoxDef, type Rarity, type Receipt, type ToyDef } from '../game/toys';
import { audio } from '../platform/audio';
import { haptics } from '../platform/haptics';
import { h, pawsText, sprite, type LgSprite } from './dom';
import { closeAllModals, openModal } from './modal';

const TIER: Record<Rarity, string> = { common: 'Common', rare: 'Rare', epic: 'Epic' };
const toyArt = (t: ToyDef): string => sprite('lg', `toy-${t.id}` as LgSprite);
const tierTag = (r: Rarity): HTMLElement => h('span', { class: `tier ${r}`, html: `${sprite('sm', `tier-${r}`)}${TIER[r]}` });
let host: PlayHost | null = null;

/** The toys this cat has. One toy is one round. */
export function playSheet(game: Game, play: PlayHost, shop: () => void): void {
  host = play;
  if (game.data.memorial) return;
  if (game.save.toys.pending) { reveal(game, game.save.toys.pending, () => playSheet(game, play, shop)); return; }
  openModal('sheet', (m) => {
    const mine = ready(game.save);
    if (!mine.length) return [h('div', { class: 'toy-none' }, h('span', { html: sprite('lg', 'box-chase') }), h('b', null, 'No toys ready to play'), h('p', null, 'Each toy is one round of its game. The Corner Shop has boxes with a toy inside.'),
      h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'btn primary', on: { click: () => { audio.click(); m.close(); shop(); } } }, 'Corner Shop')))];
    return BOXES.map((b) => ({ b, toys: mine.filter((t) => t.box === b.id) })).filter((g) => g.toys.length).map(({ b, toys }) => h('div', { class: 'shop-sec' }, h('h3', null, b.name), h('div', { class: 'toy-shelf' }, toys.map((t) => {
      const [low, , high] = payRange(t), best = game.save.minigames.best[t.id];
      return h('button', { type: 'button', class: 'choice toy-ticket', on: { click: () => { audio.click(); m.close(); void play.start(t); } } },
        h('span', { class: 'toy-art' }, h('span', { html: toyArt(t) }), h('i', null, `×${copies(game.save, t.id)}`)),
        h('span', { class: 'toy-words' }, h('span', { class: 'toy-top' }, h('b', null, t.name), tierTag(t.rarity)), h('span', { class: 'toy-game' }, `${GAMES[t.game].name} · ${lengthText(t)}`), h('small', null, t.rule),
          h('small', { class: 'toy-pay', html: `${low} to ${pawsText(high)}${best ? ` · Best ${best}` : ''}` })));
    }))));
  }, { title: `Play with ${game.data.name}` });
}

/** The three toy boxes in the shop, with exactly what can be inside. */
export function boxShelf(game: Game, refresh: () => void): HTMLElement {
  const s = game.save;
  return h('div', { class: 'shop-sec' }, h('h3', null, h('span', { html: sprite('lg', 'box-chase') }), 'Toy boxes'),
    h('p', { class: 'toy-note' }, 'One surprise toy in each. A toy is one round of its game.'),
    h('div', { class: 'box-list' }, BOXES.map((b) => {
      const left = PITY - s.toys.misses[b.id], short = b.price - s.pawprints;
      return h('div', { class: 'shop-item box-card' }, h('div', { class: 'box-top' }, h('span', { html: sprite('lg', `box-${b.id}`) }), h('div', null, h('b', null, b.name), h('small', null, b.blurb)),
        h('button', { type: 'button', class: `btn small ${short > 0 ? 'ghost' : 'primary'}`, 'aria-label': `Open ${b.name} for ${b.price} Pawprints`, html: pawsText(b.price), on: { click: () => { audio.click(); open(game, b, refresh); } } })),
        h('ul', { class: 'box-odds' }, TIERS.map((r) => h('li', null, h('span', { html: sprite('sm', `tier-${r}`) }), h('b', null, `${ODDS[r]}%`), h('span', null, TOYS.filter((t) => t.box === b.id && t.rarity === r).map((t) => t.name).join(' or '))))),
        h('small', { class: 'box-pity' }, left ? `An Epic is certain within ${left + 1} boxes.` : 'The next one is certain to be Epic!'));
    })),
    s.toys.pending ? h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'btn primary', on: { click: () => reveal(game, s.toys.pending!, refresh) } }, 'See your last toy')) : null);
}
function open(game: Game, b: BoxDef, after: () => void): void {
  if (game.save.toys.pending) return reveal(game, game.save.toys.pending, after);
  const r = buyBox(game, b.id); if (r) { after(); reveal(game, r, after); }
}

/** Open the box. The toy was decided and saved when it was paid for: this only shows it, so it can be skipped or seen again after a restart. */
function reveal(game: Game, r: Receipt, after: () => void): void {
  const toy = TOY_BY_ID.get(r.toy)!, box = BOXES.find((b) => b.id === r.box)!, calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const timers: number[] = []; let shown = false, acted = false;
  openModal('center', (m) => {
    const parcel = h('div', { class: 'parcel', style: `background-image:url(${import.meta.env.BASE_URL}ui/toys/open-${r.box}.png)` }), stage = h('div', { class: 'reveal-stage' }, parcel), words = h('div', { class: 'reveal-words' });
    const done = (go?: () => void): void => { if (acted) return; if (!seen(game)) return; acted = true; m.close(); if (go) go(); else after(); };
    const btn = (label: string, cls: string, fn: () => void): HTMLElement => h('button', { type: 'button', class: `btn ${cls}`, on: { click: () => { audio.click(); fn(); } } }, label);
    const show = (): void => {
      if (shown) return; shown = true; timers.forEach(clearTimeout); parcel.dataset.f = '5';
      const n = calm ? 0 : toy.rarity === 'epic' ? 12 : toy.rarity === 'rare' ? 8 : 4;
      stage.append(h('div', { class: `reveal-toy ${toy.rarity}`, html: toyArt(toy) }), ...Array.from({ length: n }, (_, i) => h('i', { class: 'glint', style: `--a:${Math.round(i / n * 360)}deg;--d:${44 + (i % 3) * 12}px;background-image:url(${import.meta.env.BASE_URL}ui/toys/glint.png)` })));
      if (toy.rarity === 'common') { audio.pop(); haptics.soft(); } else { audio.chime(); haptics.success(); }
      words.replaceChildren(h('h2', { class: 'center-title' }, toy.name), tierTag(toy.rarity), h('p', { class: 'center-text' }, toy.rule), h('p', { class: 'toy-note' }, `You have ${copies(game.save, toy.id)}. ${GAMES[toy.game].name}, ${lengthText(toy)}.`),
        h('div', { class: 'btn-row' }, host && game.mode === 'home' ? btn('Play now', 'primary', () => done(() => { closeAllModals(); if (canPlay(game, toy)) void host!.start(toy); })) : null, btn('Keep it', 'ghost', () => done())));
    };
    words.append(h('h2', { class: 'center-title' }, box.name), h('div', { class: 'btn-row' }, btn('Skip', 'ghost', show)));
    parcel.dataset.f = '0';
    if (calm) timers.push(window.setTimeout(show, 0));
    else { [1, 2, 1, 2, 3, 4].forEach((f, i) => timers.push(window.setTimeout(() => { parcel.dataset.f = String(f); if (f < 3) audio.blip(300 + i * 40, 0.04, 0.05); }, 260 + i * 150))); timers.push(window.setTimeout(show, 260 + 6 * 150 + (toy.rarity === 'epic' ? 420 : toy.rarity === 'rare' ? 200 : 60))); }
    return [stage, words];
  }, { cls: 'toy', dismissable: false, onClose: () => timers.forEach(clearTimeout) });
}
/** boxes bought from the shop can be played straight away */
export const setPlayHost = (p: PlayHost): void => { host = p; };

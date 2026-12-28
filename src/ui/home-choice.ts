// First-run home choice: one list of ready-made homes (src/game/ready-homes.ts; add more there and they appear here)
// plus an equal "Empty plot: build your own" option, so building from scratch is a choice, not a consolation prize.
import { h, sprite } from './dom';
import { openModal } from './modal';
import type { Game } from '../game/game';
import { READY_HOMES } from '../game/ready-homes';
import { optionCard, show, starterArt, sub, title } from './onboard';
import { audio } from '../platform/audio';

export type HomePick = 'build' | { ready: number };

const editorArt = (name: string): string => `<img class="px-ico sm" src="${import.meta.env.BASE_URL}ui/editor/${name}.png" alt="" draggable="false" width="24" height="24">`;

/**
 * Not dismissable: every new player leaves with a home. `resume` = a half-built shell exists, so the plot card becomes
 * "Keep building" and starts selected (moving in would replace the plot, which its copy says).
 */
export function pickHome(game: Game, resume: boolean): Promise<HomePick> {
  return new Promise((resolve) => {
    const name = game.data.name;
    const BUILD = READY_HOMES.length;
    let chosen = resume ? BUILD : 0;
    let done = false;
    const titleId = `home-title-${game.data.id}`;
    const pick = (p: HomePick): void => {
      if (done) return;
      done = true;
      m.close();
      resolve(p);
    };
    const labelFor = (i: number): string => i === BUILD ? (resume ? 'Keep building' : 'Start building') : `Move into the ${READY_HOMES[i]!.name.toLowerCase()}`;
    const go = h('button', { type: 'button', class: 'btn primary', title: 'Choose this home', on: { click: () => { audio.chime(); pick(chosen === BUILD ? 'build' : { ready: chosen }); } } });
    const paintGo = (): void => { go.textContent = labelFor(chosen); go.setAttribute('aria-label', labelFor(chosen)); };
    const cards: HTMLButtonElement[] = [
      ...READY_HOMES.map((home, i) => optionCard({
        title: home.name, thumb: starterArt(home.id), tag: `${home.rooms} · furnished`, desc: home.blurb, pressed: i === chosen,
        onPick: () => select(i),
      })),
      optionCard({
        title: resume ? 'Your plot' : 'Empty plot', icon: editorArt('build'), thumb: starterArt('build'),
        tag: resume ? 'Pick up where you left off' : 'Build your own',
        desc: resume ? 'Carry on with your own walls, floor, door and windows.' : 'Design every wall, floor and window yourself, step by step.',
        pressed: chosen === BUILD, onPick: () => select(BUILD),
      }),
    ];
    cards[BUILD]!.classList.add('plot');
    function select(i: number): void {
      chosen = i;
      cards.forEach((c, k) => c.setAttribute('aria-pressed', String(k === i)));
      paintGo();
    }
    paintGo();
    const screen = h('div', null,
      h('div', { class: 'onb-kicker home-kicker' }, resume ? 'Your plot' : 'Your new home'),
      title(resume ? 'Finish your home?' : `Pick a home for ${name}`, titleId),
      sub(resume ? 'Keep building your plot, or move into a ready-made home instead (it replaces your plot).' : `Each is furnished, with ${name}’s bowl, bed and litter tray ready. Or start from an empty plot.`),
      h('div', { class: 'onb-cards', role: 'group', 'aria-label': 'Homes' }, ...cards),
      h('p', { class: 'onb-note', html: `${sprite('sm', 'info')}<span>Every home can be changed later in Blueprint mode.</span>` }),
      h('div', { class: 'onb-foot sticky' }, go),
    );
    const m = openModal('center', () => [], { cls: 'home-choice onb', dismissable: false });
    m.el.querySelector('.panel')?.setAttribute('aria-labelledby', titleId);
    show(m.body, screen);
  });
}

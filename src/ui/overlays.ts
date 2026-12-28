import { h, icon, pip, sprite, toast } from './dom';
import { openModal, closeAllModals, modalCount } from './modal';
import { memoryEditor } from './sheets';
import { portrait } from './onboard';
import { coachTour } from './coach';
import { nameKnown } from '../game/identity';
import type { Game, Banner } from '../game/game';
import type { Unbox } from '../game/unbox';
import type { MemoryDef } from '../types';
import { ageText } from '../game/seasonal';
import { clock } from '../platform/clock';
import { audio } from '../platform/audio';
import { haptics } from '../platform/haptics';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ level-ups
let levelQueue: Promise<void> = Promise.resolve();
/** Is this definition already written? (an unlocked prompt is not a saved memory) */
const memWritten = (game: Game, def: MemoryDef): boolean => !!game.save.memoryEntries[def.id]?.text;

/**
 * Queue level-up celebrations: the bond toast always plays, and the memory prompt offered is the
 * lowest-level still-unwritten definition from this level event — at most one editor per event.
 * `guard` (supplied by main.ts) reports whether this game is still the current one in normal
 * play; pending queue work is abandoned on a pet switch or reset. If another modal is open when
 * the editor's turn comes (the wait timed out), the prompt is simply left in the book — no popup
 * is stacked on top.
 */
export function wireLevelUps(game: Game, guard: () => boolean = () => true): void {
  game.ev.on('level', ({ level, memories }) => {
    levelQueue = levelQueue.then(async () => {
      await sleep(900);
      if (!guard()) return; // pet switched or reset while queued: abandon
      // recheck the guard INSIDE the wait loop: a stale event from a previous pet must not hold
      // the shared queue while the new pet's own modal is open
      for (let i = 0; i < 120 && modalCount() > 0; i++) {
        if (!guard()) return;
        await sleep(500);
      }
      if (!guard()) return;
      toast(`Bond level ${level}! ${game.data.name} adores you a little more.`, 3200);
      // Level 1 is already available in the book and may have been offered during onboarding.
      const target = [...memories].sort((a, b) => a.level - b.level).find((m) => m.level > 1 && !memWritten(game, m));
      if (!target) return;
      // recheck activity + written status immediately before opening
      if (!guard() || memWritten(game, target)) return;
      if (modalCount() > 0) return; // wait timed out with another modal open: leave the prompt in the book
      await memoryEditor(game, target);
    });
  });
}

// ------------------------------------------------------------------ banners (xmas / birthday / gotcha)
export async function showBanners(game: Game): Promise<void> {
  for (const b of game.banners.splice(0)) {
    await new Promise<void>((resolve) => {
      openModal('center', (m) => [
        h('div', { class: `banner-card ${b.kind}` },
          h('div', { class: 'banner-ico', html: sprite('lg', b.kind === 'xmas' ? 'banner-xmas' : b.kind === 'birthday' ? 'banner-birthday' : 'banner-home') }),
          h('h2', null, b.title),
          h('p', null, b.text),
          h('button', { class: 'btn primary', on: { click: () => { audio.click(); m.close(); } } }, 'Thank you!'),
        ),
      ], { onClose: resolve, cls: 'banner' });
      game.dio.effects.burstConfetti(game.pet.headWorld(game.pet.root.position.clone()).clone(), 120, 1);
      audio.levelUp();
      haptics.success();
    });
  }
}

export function greetingBanner(game: Game, b: Banner): void {
  game.banners.push(b);
}

// ------------------------------------------------------------------ first-run: unboxing → intro → memory → coach marks
/**
 * `offerFirstMemory` is explicit startup-only eligibility (computed by main.ts: startup path AND
 * a genuinely fresh save) — `game.fresh` alone stays true for the whole session, so Settings →
 * Replay must never pass it. `isActive` rechecks pet activity after every await.
 */
/**
 * `done(coach)`: `coach` is true when the intro ran to the end (not skipped) and the three coach marks
 * are still owed. The caller shows them once the cat has a home (`runCoachMarks`), so the tips point at
 * a real living room instead of an empty lawn.
 */
export function runIntro(game: Game, unbox: Unbox, root: HTMLElement, done: (coach: boolean) => void, offerFirstMemory = false, isActive?: () => boolean): void {
  let finished = false;
  const stillActive = (): boolean => !finished && (!isActive || isActive());
  const ui = h('div', { class: 'unbox-ui' });
  const finish = (skipped: boolean): void => {
    if (finished) return;
    finished = true;
    ui.remove();
    if (skipped) {
      unbox.finishNow();
      closeAllModals();
    }
    game.save.firstRunDone = true;
    game.save.coachDone = true;
    game.save.seenLevel = Math.max(game.save.seenLevel, 1);
    game.persist(true);
    done(!skipped);
  };

  const skip = h('button', { class: 'skip', 'aria-label': 'Skip', title: 'Skip the intro', on: { click: () => finish(true) } }, 'Skip');
  const open = h('button', { class: 'btn primary pulse', on: { click: () => { audio.unlock(); audio.click(); unbox.open(); open.remove(); title.textContent = '…'; sub.textContent = ''; } } }, 'Tap to open');
  const title = h('h1', null, 'Something has arrived');
  const sub = h('p', null, 'There’s a soft rustle inside. Someone is waiting to meet you.');
  ui.append(skip, h('div', { class: 'unbox-copy' }, title, sub, open));
  root.append(ui);

  unbox.start();
  unbox.onOpened = () => {
    if (finished) return;
    ui.classList.add('fade');
    void (async () => {
      await sleep(500);
      if (!stillActive()) return;
      await introCard(game);
      if (!stillActive()) return;
      // Persist the onboarding milestone and keep seenLevel monotonic. The level-1 memory ("How did <name> come into your
      // life?") is no longer offered here: the cat has no name yet. It waits in the Memory Book, already unlocked.
      game.save.seenLevel = Math.max(game.save.seenLevel, 1);
      game.save.firstRunDone = true;
      game.persist(true);
      void offerFirstMemory;
      ui.remove();
      document.querySelector('.hud')?.classList.remove('intro-hide');
      finish(false);
    })();
  };
}

/**
 * The card after the gift opens. Until the player has told us about their cat (first run) it is a neutral reveal that
 * leads into the questions: nothing about a particular cat (name, age, breed, owner) is assumed. Once they have (Settings >
 * Replay), it shows only what they entered: name, coat, age, personality and their own name.
 */
function introCard(game: Game): Promise<void> {
  const d = game.data, s = game.save;
  const known = nameKnown(s) && s.ageAsked;
  const age = ageText(d, clock.date()) ?? (s.reportedAgeYears === null ? null : s.reportedAgeYears === 0 ? 'a kitten' : `${s.reportedAgeYears} year${s.reportedAgeYears === 1 ? '' : 's'} old`);
  return new Promise((resolve) => {
    openModal('center', (m) => known
      ? [h('div', { class: 'intro-card' },
          portrait(game),
          h('div', { class: 'kicker' }, 'Meet'),
          h('h1', null, d.name),
          d.breed ? h('div', { class: 'breed' }, d.breed) : null,
          age ? h('div', { class: 'age' }, age) : null,
          d.tagline ? h('p', { class: 'tagline' }, `“${d.tagline}”`) : null,
          d.owners.length ? h('p', { class: 'from' }, `Loved by ${d.owners.join(' & ')}`) : null,
          h('button', { class: 'btn primary', on: { click: () => { audio.chime(); m.close(); } } }, `Say hello to ${d.name}`),
        )]
      : [h('div', { class: 'intro-card first' },
          portrait(game),
          h('div', { class: 'kicker' }, 'Special delivery'),
          h('h1', null, 'Here’s your cat!'),
          h('p', { class: 'intro-lede' }, 'Fresh from the box and a little curious. Answer a few quick questions and we’ll make them truly yours.'),
          h('ul', { class: 'intro-steps', 'aria-label': 'What we’ll ask' },
            h('li', { html: `${sprite('sm', 'edit')}<span>Their name and personality</span>` }),
            h('li', { html: `${sprite('sm', 'star')}<span>Birthday and gotcha day</span>` }),
            h('li', { html: `${sprite('sm', 'book')}<span>A few photos for the Memory Book</span>` }),
          ),
          h('button', { class: 'btn primary', 'aria-label': 'Let’s begin', title: 'Let’s begin', on: { click: () => { audio.chime(); m.close(); } } }, 'Let’s begin'),
          h('p', { class: 'intro-note' }, 'Every question is optional.'),
        )], { onClose: resolve, dismissable: false, cls: 'intro' });
  });
}

/** The three first-run tips (needs rings, stroking, the dock). Resolves when dismissed or when the game stops being current. */
export function runCoachMarks(game: Game, root: HTMLElement, isActive: () => boolean = () => true): Promise<void> {
  if (!isActive() || !document.querySelector('#needs') || !document.querySelector('.dock')) return Promise.resolve();
  const name = game.data.name;
  return coachTour(root, [
    { target: '#needs', text: `These four rings show how ${name} is feeling. They drift down slowly, and never in a scary way.` },
    { target: () => { const p = game.dio.worldToScreen(game.pet.centreWorld()); return { left: p.x - 95, top: p.y - 95, width: 190, height: 190 }; }, text: `Stroke ${name} with your finger to cuddle. Drag elsewhere to turn the room.` },
    { target: '.dock', text: 'Feed, play, nap or snap a photo. A minute a day is plenty.' },
  ], { isActive }).then(() => undefined);
}

// ------------------------------------------------------------------ debug panel (?debug=1)
export function debugPanel(game: Game, root: HTMLElement): void {
  const btn = (label: string, fn: () => void): HTMLElement => h('button', { class: 'dbg-btn', on: { click: () => { fn(); game.ev.emit('changed', undefined); } } }, label);
  const hr = (n: number): void => {
    clock.advance(n * 3.6e6);
    toast(`+${n}h → ${clock.date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`, 1200);
  };
  const panel = h('div', { class: 'debug' },
    h('b', null, 'DEBUG'),
    btn('+1h', () => hr(1)),
    btn('+8h', () => hr(8)),
    btn('+XP', () => game.addXp(120)),
    btn('+25 paws', () => game.addPaws(25)),
    btn('Fill', () => { for (const k of ['hunger', 'energy', 'fun', 'affection'] as const) game.save.needs[k] = 100; }),
    btn('Drain', () => { for (const k of ['hunger', 'energy', 'fun', 'affection'] as const) game.save.needs[k] = 12; }),
    btn('Potty!', () => game.fillPottyDebug()),
    btn('Reset', () => void game.resetAll()),
  );
  root.append(panel);
}

void icon;

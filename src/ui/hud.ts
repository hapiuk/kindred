import { Vector3 } from 'three';
import { h, icon, pawIcon, pawsText, pip, setFill, sprite, toast, clamp01 } from './dom';
import { NEED_KEYS, type NeedKey } from '../types';
import type { Game } from '../game/game';
import type { PlayHost } from '../game/minigames/host';
import { packLabels } from '../game/packs';
import { isSaveSuppressed } from '../game/state';
import { audio } from '../platform/audio';
import { haptics } from '../platform/haptics';
import { captureMomentFromFile } from './photo';
import type { Moment } from '../platform/storage';
import { EditMode } from './editmode';
import { bookScreen, achievementsSheet, foodSheet, momentViewer, profileSheet, ritualSheet, settingsSheet, shopSheet, type AppApi } from './sheets';
import { calendarSheet } from './calendar';
import { playSheet, setPlayHost } from './toybox';

const R = 17;
const C = 2 * Math.PI * R;
const _v = new Vector3();

/** DOM heads-up display for the home screen and the activity modes. */
export class Hud {
  readonly el = h('div', { class: 'hud' });
  private rings = new Map<NeedKey, { box: HTMLElement; arc: SVGCircleElement }>();
  private mood!: HTMLElement;
  private bondBar!: HTMLElement;
  private paws!: HTMLElement;
  private streak!: HTMLElement;
  private litter!: HTMLButtonElement;
  private ritualChip!: HTMLElement;
  private avatar!: HTMLElement;
  private dockBtns: Record<string, HTMLButtonElement> = {};
  private lastWord = '';
  private menuBtn!: HTMLButtonElement;
  private menuScrim!: HTMLButtonElement;
  private side!: HTMLElement;
  private editMode: EditMode;
  chooseHome() { return this.editMode.chooseHome(); }
  private fileInput?: HTMLInputElement;
  private saveBusy = false; // one snap save at a time
  private photoSession = 0; // bumped on new capture, photo-mode exit, or disposal

  constructor(private root: HTMLElement, private game: Game, private play: PlayHost, private app: AppApi, private onExitPhoto: () => void) {
    const g = game;
    const L = packLabels(g.data.speciesPack);
    this.el.dataset.mode = 'home';

    // ---- top bar
    this.avatar = h('span', { class: 'avatar' }, '1');
    this.bondBar = h('i');
    const petChip = h('button', { class: 'chip pet-chip', on: { click: () => { audio.click(); profileSheet(g, this.app); } } },
      this.avatar,
      h('span', { class: 'pet-chip-txt' }, h('b', null, g.data.name), h('span', { class: 'bar thin rose' }, this.bondBar)),
      this.app.pets.length > 1 ? h('span', { class: 'swap', html: icon('swap') }) : null,
    );
    this.paws = h('b', null, '0');
    this.streak = h('b', null, '0');
    this.litter = h('button', { class: 'chip litter-chip', 'aria-label': 'Litter tray care' });
    const top = h('header', { class: 'topbar' }, petChip);
    // Bottom row above the dock: ritual (left) | pawprints + streak (centre) | litter (right)
    const wallet = h('div', { class: 'wallet' },
      h('button', { class: 'chip paws', 'aria-label': 'Pawprints', on: { click: () => { audio.click(); shopSheet(g,key=>this.editMode.focusPiece(key)); } } }, h('span', { class: 'gold', html: pawIcon('ico') }), this.paws),
      h('button', { class: 'chip streak', 'aria-label': 'Streak', on: { click: () => { audio.click(); ritualSheet(g); } } }, h('span', { class: 'flame', html: icon('flame') }), this.streak),
    );
    this.litter.addEventListener('click', () => {
      if (g.save.litter.accidents.length) g.cleanAccidents();
      else g.emptyLitter();
      this.refresh();
    });

    // ---- needs
    const needs = h('section', { class: 'needs', id: 'needs' });
    for (const k of NEED_KEYS) {
      const arc = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      arc.setAttribute('cx', '22');
      arc.setAttribute('cy', '22');
      arc.setAttribute('r', String(R));
      arc.setAttribute('class', 'arc');
      arc.setAttribute('stroke-dasharray', String(C));
      const track = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      track.setAttribute('cx', '22');
      track.setAttribute('cy', '22');
      track.setAttribute('r', String(R));
      track.setAttribute('class', 'track');
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 44 44');
      svg.append(track, arc);
      const box = h('div', { class: `need need-${k}`, title: L.needs[k] },
        h('div', { class: 'ring' }, svg, h('span', { class: 'ring-ico', html: sprite('sm', k) })),
        h('small', null, L.needs[k]),
      );
      needs.append(box);
      this.rings.set(k, { box, arc });
    }
    this.mood = h('span', { class: 'mood-icon', role: 'img', 'aria-label': 'Mood' });

    // ---- side menu: the six round buttons live behind the paw button directly UNDER the nameplate (owner, 0.6.0 feedback)
    // and drop down from it; the four need rings sit at the top right. The mood face rides beside the paw.
    // Achievements: never for memorial pets; home mode only (CSS hides it in other modes).
    const item = (label: string, art: string, fn: () => void, cls = ''): HTMLElement => h('div', { class: `side-item${cls ? ' ' + cls : ''}` },
      h('span', { class: 'side-label', 'aria-hidden': 'true' }, label),
      h('button', { class: 'round', type: 'button', 'aria-label': label, title: label, html: art, on: { click: () => { this.closeMenu(); fn(); } } }),
    );
    const side = h('div', { class: `side${g.data.memorial ? '' : ' has-ach'}`, id: 'hud-menu', role: 'group', 'aria-label': 'Menu' },
      item('Edit room', icon('edit'), () => this.editMode.enter()),
      item('Memory Book', icon('book'), () => { audio.click(); bookScreen(g); }),
      item('Calendar', '<img class="px-ico sm" src="./ui/calendar.png" alt="" draggable="false" width="24" height="24">', () => { audio.click(); calendarSheet(g); }),
      g.data.memorial ? null : item('Achievements', icon('star'), () => { audio.click(); achievementsSheet(g, side.querySelector<HTMLElement>('[aria-label="Achievements"]')); }, 'ach-btn'),
      item('Shop', icon('cart'), () => { audio.click(); shopSheet(g, key => this.editMode.focusPiece(key)); }),
      item('Settings', icon('gear'), () => { audio.click(); settingsSheet(g, this.app); }),
    );
    this.menuBtn = h('button', { class: 'round menu-btn', type: 'button', 'aria-label': 'Menu', title: 'Menu', 'aria-expanded': 'false', 'aria-controls': 'hud-menu', html: sprite('sm', 'menu-paw'), on: { click: () => { audio.click(); this.toggleMenu(); } } }) as HTMLButtonElement;
    this.menuScrim = h('button', { class: 'menu-scrim', type: 'button', tabindex: '-1', 'aria-hidden': 'true', on: { click: () => this.closeMenu() } }) as HTMLButtonElement;
    const menuRow = h('div', { class: 'menu-row' }, this.menuBtn, this.mood);
    this.side = side;

    // ---- ritual chip + dock
    this.ritualChip = h('button', { class: 'ritual-chip', title: 'Daily Ritual', 'aria-label': 'Daily Ritual', on: { click: () => { audio.click(); ritualSheet(g); } } });
    const bottomRow = h('div', { class: 'bottom-row' }, this.ritualChip, wallet, this.litter);
    const mk = (id: string, ic: 'feed' | 'play' | 'nap' | 'snap', label: string, fn: () => void): HTMLButtonElement => {
      const b = h('button', { class: `dock-btn ${id}`, id: `dock-${id}`, on: { click: () => { audio.unlock(); audio.click(); haptics.tick(); fn(); } } }, h('span', { class: 'dock-ico', html: icon(ic, 'ico lg') }), h('b', null, label)) as HTMLButtonElement;
      this.dockBtns[id] = b;
      return b;
    };
    const dock = h('nav', { class: 'dock' },
      mk('feed', 'feed', L.feed, () => foodSheet(g)),
      mk('play', 'play', L.play, () => playSheet(g, play, () => shopSheet(g))),
      mk('nap', 'nap', L.nap, () => g.toggleNap()),
      mk('snap', 'snap', L.snap, () => this.enterPhoto()),
    );

    // ---- activity bars
    const napBar = h('div', { class: 'act-bar nap-bar' },
      h('span', { class: 'hint nap-hint' }, `${g.data.name} is dreaming… tap anywhere to wake`),
      h('button', { class: 'btn ghost', on: { click: () => { audio.click(); g.wake(); } } }, 'Wake'),
    );
    this.el.append(this.menuScrim, top, needs, menuRow, side, bottomRow, dock, napBar);
    root.append(this.el);
    this.editMode = new EditMode(g, g.dio.canvas);

    setPlayHost(play);
    play.onShelf = () => playSheet(g, play, () => shopSheet(g));
    g.ev.on('mode', (m) => this.onMode(m));
    g.ev.on('toast', (m) => toast(m));
    g.ev.on('changed', () => this.refresh());
    g.ev.on('gain', (e) => this.floatGain(e.paws, e.xp));
    this.refresh();
  }

  // ------------------------------------------------------------------ refresh
  refresh(): void {
    const g = this.game;
    const n = g.needs;
    for (const [k, r] of this.rings) {
      const v = n[k];
      r.arc.setAttribute('stroke-dashoffset', String(C * (1 - clamp01(v / 100))));
      r.box.classList.toggle('low', v < 30 && !g.data.memorial);
      r.box.classList.toggle('full', v >= 85);
    }
    // The name can change during onboarding (src/game/identity.ts): keep the nameplate in step.
    const plate = this.el.querySelector('.pet-chip-txt b');
    if (plate && plate.textContent !== g.data.name) {
      plate.textContent = g.data.name;
      const nap = this.el.querySelector('.nap-hint');
      if (nap) nap.textContent = `${g.data.name} is dreaming… tap anywhere to wake`;
      this.lastWord = ''; // re-label the mood face with the new name
    }
    const mood = g.mood;
    if (mood.kind !== this.lastWord) {
      this.lastWord = mood.kind;
      const label = mood.word;
      this.mood.dataset.mood = mood.kind;
      this.mood.setAttribute('aria-label', `${g.data.name} is ${label.toLowerCase()}`);
      this.mood.title = label;
      const frame = { blissful: 0, content: 1, peckish: 2, bored: 3, clingy: 4, sleepy: 5, mopey: 6, dreaming: 7, zoomies: 8 }[mood.kind];
      this.mood.style.backgroundPosition = `${frame % 3 * 50}% ${Math.floor(frame / 3) * 50}%`;
    }
    this.el.classList.toggle('memorial', g.data.memorial);
    this.el.classList.toggle('napping', g.napping);
    const b = g.bond;
    this.avatar.textContent = String(b.level);
    setFill(this.bondBar, b.frac);
    this.paws.textContent = String(g.save.pawprints);
    this.streak.textContent = String(g.save.streak.count);
    this.updateLitter();
    const r = g.save.ritual;
    const done = r.tasks.filter((t) => t.done).length;
    this.ritualChip.innerHTML = `<span class="stars">${r.tasks.map((t) => pip(t.done)).join('')}</span><small>${done}/${r.tasks.length}</small>`;
    this.ritualChip.setAttribute('aria-label', `Daily Ritual, ${done} of ${r.tasks.length} done`);
    this.ritualChip.classList.toggle('done', done === r.tasks.length && r.tasks.length > 0);
    this.dockBtns.nap!.classList.toggle('on', g.napping);
    this.dockBtns.nap!.querySelector('b')!.textContent = g.napping ? 'Wake' : packLabels(g.data.speciesPack).nap;
  }

  private updateLitter(): void {
    const l = this.game.save.litter;
    const count = l.accidents.length;
    this.litter.classList.toggle('warning', count > 0);
    this.litter.innerHTML = `${icon('trash')}<b>${count ? `Clean ${count}` : `${l.box}/3`}</b>`;
    this.litter.setAttribute('aria-label', count ? `Clean ${count} accident${count === 1 ? '' : 's'}, costs ${count * 6} Pawprints` : `Empty litter tray, ${l.box} of 3 used`);
  }

  private toggleMenu(open = !this.el.classList.contains('menu-open')): void {
    this.el.classList.toggle('menu-open', open);
    this.menuBtn.setAttribute('aria-expanded', String(open));
    this.menuBtn.classList.toggle('on', open);
  }
  private closeMenu(): void { this.toggleMenu(false); }

  private onMode(m: string): void {
    if (m !== 'home') this.closeMenu();
    this.el.dataset.mode = m;
    if (m !== 'edit') this.editMode.exit();
    this.refresh();
  }

  private floatGain(paws: number, xp: number): void {
    const g = this.game;
    const p = g.dio.worldToScreen(g.pet.headWorld(_v).add(new Vector3(0, 0.15, 0)));
    const bits: string[] = [];
    if (paws) bits.push(`+${pawsText(paws)}`);
    if (xp) bits.push(`+${xp} bond`);
    if (!bits.length) return;
    const f = h('div', { class: 'float-gain', style: `left:${p.x}px;top:${p.y}px`, html: bits.join('  ') });
    this.el.append(f);
    setTimeout(() => f.remove(), 1900);
  }

  // ------------------------------------------------------------------ snap (real camera only)
  /** Snap opens the device camera straight away: a new, custom entry for Moments. */
  enterPhoto(): void {
    const g = this.game;
    if (g.mode !== 'home' || this.saveBusy) return;
    if (g.napping) g.wake();
    audio.shutter();
    haptics.medium();
    // Each picker owns its input and session, so an older event can't borrow a newer session.
    const session = ++this.photoSession;
    this.clearPicker();
    // `capture="environment"` prefers the rear camera on mobile. Capacitor's native capture
    // writes a full-size FileProvider temp JPEG it doesn't delete, even on cancel (native-side only).
    const input = h('input', { type: 'file', accept: 'image/*', capture: 'environment', 'aria-hidden': 'true', style: 'display:none' });
    this.fileInput = input;
    const clear = () => { if (this.fileInput === input) this.clearPicker(); };
    input.addEventListener('cancel', clear);
    input.addEventListener('change', () => {
      if (!this.isActivePhoto(session)) return;
      const file = input.files?.[0];
      clear();
      if (file) void this.shootPhoto(file, session);
    });
    this.el.append(input);
    input.click();
  }

  exitPhoto(): void {
    this.photoSession++; // invalidate any in-flight snap so a late save can't touch a newer session
    this.clearPicker();
  }

  dispose(): void {
    this.photoSession++; // invalidate any in-flight snap
    this.clearPicker();
    this.editMode.dispose();
  }

  private clearPicker(): void {
    this.fileInput?.remove();
    this.fileInput = undefined;
  }

  private isActivePhoto(session: number): boolean {
    return this.photoSession === session && !isSaveSuppressed(this.game.data.id);
  }

  /** A real photo came back from the camera: save it, then ask for its title. */
  private async shootPhoto(file: File, session: number): Promise<void> {
    const isActive = () => this.isActivePhoto(session);
    if (!isActive() || this.saveBusy) return;
    const g = this.game;
    this.saveBusy = true;
    try {
      const m = await captureMomentFromFile(file, g.data, isActive);
      if (m && isActive()) this.finishSnap(m);
    } catch (e) {
      console.error(e);
      if (isActive()) toast('Could not save that photo. Try again?');
    } finally {
      this.saveBusy = false;
    }
  }

  private finishSnap(m: Moment): void {
    this.game.recordSnap();
    momentViewer(this.game, m, () => undefined, true);
  }
}

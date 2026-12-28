import '@fontsource/fraunces/latin-600.css';
import '@fontsource/fraunces/latin-700.css';
import '@fontsource/nunito/latin-400.css';
import '@fontsource/nunito/latin-600.css';
import '@fontsource/nunito/latin-700.css';
import '@fontsource/nunito/latin-800.css';
import '@fontsource/caveat/latin-600.css';
import '@fontsource/caveat/latin-700.css';
import './styles/base.css';
import './styles/ui.css';
import './styles/edit.css';
import { Vector3 } from 'three';
import { Diorama } from './scene/diorama';
import { bindCurtainInput } from './scene/curtains';
import { Pet } from './pet/pet';
import { loadManifest, loadPetData, loadPetModel, PET_TARGET_HEIGHT } from './pet/loader';
import { clock, queryFlag } from './platform/clock';
import { loadSettings, saveSettings, isSaveSuppressed, suppressSave } from './game/state';
import { Game } from './game/game';
import { PlayHost } from './game/minigames/host';
import { Unbox } from './game/unbox';
import { Hud } from './ui/hud';
import { bindInput, type Active } from './ui/input';
import { debugPanel, runCoachMarks, runIntro, showBanners, wireLevelUps } from './ui/overlays';
import { askPetAge, onboardingWillAsk } from './ui/age-onboarding';
import { closeAllModals } from './ui/modal';
import type { AppApi } from './ui/sheets';
import { nudgeEarliestPhoto, restoreKeepsakes } from './ui/sheets';
import { addCatSheet } from './ui/addcat';
import { addedCats, previewCats, refreshCats, removeCat } from './pet/packs';
import { Companion, furnish, meets } from './game/preview';
import type { PetData } from './types';
import { startUpdateWatcher } from './ui/updateui';
import './styles/update.css';
import { openModal } from './ui/modal';
import { h } from './ui/dom';
import { requestPermission, schedule } from './platform/notifications';

const stage = document.getElementById('stage')!;
const uiRoot = document.getElementById('ui')!;
const loading = document.getElementById('loading')!;
const bar = document.getElementById('loading-bar')!;
const sub = document.getElementById('loading-sub')!;

const dio = new Diorama(stage);
let active: (Active & { hud: Hud }) | null = null;
let pets: PetData[] = [];
let loopStarted = false;
let switching = false;
let notificationsStarted = false;
/** The app has no cat of its own: the preview cats are showing. */
let previewing = false;
let guests: Companion[] = [];
const redeem = h('div', { class: 'redeem' }, h('button', { type: 'button', class: 'btn primary', on: { click: () => addCatSheet(moveIn) } }, 'Redeem a code'));

/** A cat was just added with a code: put it in the household and go to it. */
function moveIn(pet: PetData): void {
  pets = [...(previewing ? [] : pets).filter((p) => p.id !== pet.id), pet];
  previewing = false;
  void start(pet.id);
}

/** Cats left this phone (removed here, or moved to another one): carry on with the others, or go back to the preview. */
async function moveOut(ids: string[]): Promise<void> {
  while (switching) await new Promise((r) => setTimeout(r, 200));
  const here = active?.game.data.id;
  pets = pets.filter((p) => !ids.includes(p.id));
  if (!pets.length) await startPreview();
  else if (here && ids.includes(here)) await start(pets[0]!.id);
}

/** Newer versions of the cats, and cats that now live on another phone. */
async function checkCats(): Promise<void> {
  if (previewing) return;
  const names = new Map([...pets.map((p) => [p.id, p.name] as const), ...(active ? [[active.game.data.id, active.game.data.name] as const] : [])]);
  const gone = await refreshCats();
  if (!gone.length) return;
  await moveOut(gone);
  const who = gone.map((id) => names.get(id) ?? 'Your cat').join(' and ');
  openModal('center', (m) => [
    h('h2', { class: 'center-title' }, `${who} moved to another phone`),
    h('p', { class: 'center-text' }, 'Their memories and photos are still saved on this one. To bring them back here, get a new code from your Kindred account.'),
    h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'btn primary', on: { click: () => m.close() } }, 'OK')),
  ]);
}

async function startPreview(): Promise<void> {
  previewing = true;
  pets = await previewCats();
  for (const p of pets) suppressSave(p.id); // nothing done to the preview cats is kept
  if (pets.length) return start(pets[0]!.id);
  sub.textContent = 'Redeem a code to bring your cat home.';
  uiRoot.append(redeem);
}

function applyTheme(d: PetData): void {
  const r = document.documentElement.style;
  r.setProperty('--cream', d.theme.cream);
  r.setProperty('--ink', d.theme.ink);
  r.setProperty('--blush', d.theme.blush);
  r.setProperty('--accent', d.theme.accent);
  (document.querySelector('meta[name=theme-color]') as HTMLMetaElement | null)?.setAttribute('content', d.theme.ink);
}

const app: AppApi = {
  get pets() {
    return pets.map((p) => ({ id: p.id, name: p.name, hue: p.theme.blush }));
  },
  switchPet: (id) => void start(id),
  addCat: () => addCatSheet(moveIn),
  removeCat: (id) => void removeCat(id).then(() => moveOut([id])),
  replayIntro: () => {
    if (!active) return;
    closeAllModals();
    beginIntro(active, false); // Replay NEVER runs age onboarding
  },
};

/**
 * Run the unboxing intro. `withAgePrompt` is true only for the startup path: Settings → Replay
 * passes false so replaying the intro NEVER runs age onboarding.
 */
function beginIntro(a: Active & { hud: Hud }, withAgePrompt = true): void {
  a.hud.el.classList.add('intro-hide');
  // Startup-only eligibility for the level-1 memory editor: the startup path AND a genuinely
  // fresh save. `game.fresh` alone stays true for the whole session, so Replay must not pass it.
  runIntro(a.game, a.unbox, uiRoot, (coach) => {
    a.hud.el.classList.remove('intro-hide');
    a.game.dio.setMode('home');
    if (withAgePrompt) startupContinuation(a, 0, coach);
    else void (async () => {
      if (coach) await runCoachMarks(a.game, uiRoot, () => active === a);
      if (active === a) void showBanners(a.game);
    })();
  }, withAgePrompt && a.game.fresh, () => active === a);
}

/**
 * Per-pet startup continuation, run after the intro completes/skips (or after load when there is
 * no intro): ask the age prompt once, then show the seasonal banners. Memorial pets are never
 * asked nor marked; QA/portrait paths never reach here; Settings → Replay never re-prompts
 * (ageAsked is already true by then).
 */
function startupContinuation(a: Active & { hud: Hud }, bannersDelayMs: number, coach = false): void {
  void (async () => {
    if (active !== a) return;
    const g = a.game;
    if (!g.data.memorial && g.data.species === 'cat' && g.save.ageAsked === false) {
      // The HUD (nameplate, rings) stays hidden while the questions run: the cat has no name until the first answer.
      a.hud.el.classList.add('intro-hide');
      await askPetAge(g, () => active === a);
      a.hud.el.classList.remove('intro-hide');
      if (active !== a) return;
    }
    if (!g.data.memorial) {
      if (!g.save.room.house.chosen && queryFlag('intro') !== '0') {
        await a.hud.chooseHome();
        if(active!==a) return;
      }
    }
    // The intro's three tips wait until the cat is home (they point at the needs rings, the cat and the dock).
    if (coach && g.mode === 'home') {
      await runCoachMarks(g, uiRoot, () => active === a && g.mode === 'home');
      if (active !== a) return;
    }
    if (!g.data.memorial) {
      await nudgeEarliestPhoto(g, () => active === a);
      if (active !== a) return;
    }
    const show = (): void => {
      if (active !== a) return;
      // A delayed holiday greeting must not cover controls during timed play or editing.
      if (g.mode !== 'home' || document.querySelector('#modals .scrim.in')) {
        setTimeout(show, 650);
        return;
      }
      // Drain the one-time startup achievement notice alongside the banner launch (never via
      // intro replay or QA, which do not reach startupContinuation).
      if (!isSaveSuppressed(a.game.data.id)) a.game.drainUnlockNotice();
      void showBanners(a.game);
    };
    if (bannersDelayMs > 0) setTimeout(show, bannersDelayMs);
    else show();
  })();
}

async function start(id: string): Promise<void> {
  if (switching) return;
  switching = true;
  try {
    if (active) {
      active.play.close();
      active.game.dispose();
      active.hud.dispose();
      active.hud.el.remove();
      active = null;
    }
    dio.setGuests([]);
    guests = [];
    redeem.remove();
    document.body.classList.toggle('previewing', previewing);
    closeAllModals();
    loading.classList.remove('gone');
    loading.style.display = '';
    bar.style.width = '8%';
    sub.textContent = 'Warming up the sunroom…';
    const data = pets.find((p) => p.id === id) ?? pets[0]!;
    applyTheme(data);
    const model = await loadPetModel(data, (f) => {
      bar.style.width = `${8 + f * 86}%`;
      if (f > 0.5) sub.textContent = 'Waking everyone up…';
    });
    const pet = new Pet(data, model);
    const qaParams = new URLSearchParams(location.search);
    const qaClip = qaParams.get('clip');
    const qaView = qaParams.get('view');
    const qaFur = qaParams.get('fur');
    const qaTime = qaParams.get('t');
    if (qaClip || qaView || qaFur !== null) {
      document.body.classList.add('portrait');
      uiRoot.replaceChildren();
      pet.idleAllowed = false;
      pet.qaHold = true;
      if (qaFur !== null) pet.setFur(qaFur !== '0');
      if (qaClip && pet.has(qaClip)) {
        const seconds = qaTime === null ? null : Number(qaTime);
        pet.playQaClip(qaClip, seconds !== null && Number.isFinite(seconds) ? seconds : null);
        pet.rig.lookStrength = 0;
      }
      dio.manual = true;
      dio.driftEnabled = false;
      dio.mode = 'manual';
      const angles: Record<string, number> = { front: 0, three_quarter: 0.55, side: Math.PI / 2, back: Math.PI, top: 0 };
      dio.az = angles[qaView ?? 'front'] ?? 0;
      dio.pol = qaView === 'top' ? 0.18 : 1.3;
      dio.dist = 2.7;
      dio.target.set(0, 0.34, 0);
      dio.dim = 0;
      dio.setChristmas(false);
      dio.xmas.group.visible = false;
      dio.effects.setSnow(false);
    }
    dio.setPet(pet);
    const game = new Game(dio, pet, data);
    if (qaClip || qaView || qaFur !== null) {
      // The Game constructor re-applies the seasonal decor and adds its props,
      // so reset the "pet alone on the platform" scene after it.
      if (qaFur !== null) pet.setFur(qaFur !== '0');
      dio.setChristmas(false);
      for (const child of dio.world.children) {
        if (child !== pet.root && child !== dio.effects.group) child.visible = child.type === 'Mesh';
      }
    }
    if (previewing) {
      furnish(game);
      const all = [pet];
      for (const other of pets.filter((p) => p.id !== data.id)) {
        const guest = new Pet(other, await loadPetModel(other));
        guest.setFur(game.settings.fur);
        guests.push(new Companion(dio, guest, () => all));
        all.push(guest);
      }
      dio.setGuests(guests.map((g) => g.pet));
      const others = guests.map((g) => g.pet);
      game.inTheWay = (from, to) => meets(from, to, others);
    }
    const play = new PlayHost(game, uiRoot);
    const unbox = new Unbox(game);
    const qaMode = qaClip !== null || qaView !== null || qaFur !== null;
    const hud = new Hud(uiRoot, game, play, app, () => undefined);
    if (qaMode) hud.el.style.display = 'none';
    // Guard for queued level-up celebrations: this game must still be the current one, in normal
    // home play (never QA, never memorial), and its save must not be suppressed (pet switch /
    // reset). Checked again inside the modal-wait loop in overlays.wireLevelUps.
    wireLevelUps(game, () => active?.game === game && !qaMode && !previewing && game.mode === 'home' && !game.data.memorial && !isSaveSuppressed(game.data.id));
    active = { game, play, unbox, hud };
    if (!qaMode && !previewing) void restoreKeepsakes(game, () => active?.game === game);
    if (!previewing) {
      const st = loadSettings();
      st.lastPet = data.id;
      saveSettings(st);
    }
    if (queryFlag('debug') === '1' && !document.querySelector('.debug')) debugPanel(game, uiRoot);
    // debug handles for QA / screenshots
    Object.assign(window, { __k: { dio, game, pet, play, unbox, clock, guests } });
    // Ask for notification permission once per launch (the OS only prompts the one time) and
    // post the gentle reminders on a pet's very first run. Never re-schedules on later visits,
    // so the reminders fire on their own schedule and never turn into nagging.
    // A pet whose first-run questions are still to come asks on its own "gentle reminders" screen instead.
    if (!notificationsStarted && !qaMode && !previewing && game.settings.notifications && game.fresh && !onboardingWillAsk(game)) {
      notificationsStarted = true;
      void (async () => {
        if (await requestPermission()) await schedule(game.data.name);
      })();
    }
    if (qaMode) {
      const qaFrame = window.parent !== window;
      const sendReady = (): void => window.parent.postMessage({ source: 'kindred-qa', type: 'ready', duration: pet.mixer && pet.playing ? (pet as any).current?.duration ?? 1 : 1 }, location.origin);
      if (qaFrame) {
        setTimeout(sendReady, 200);
        window.addEventListener('message', (event) => {
          if (event.source !== window.parent || event.origin !== location.origin || event.data?.source !== 'kindred-review') return;
          const message = event.data;
          const current = (window as any).__k?.pet as Pet | undefined;
          if (!current) return;
          if (message.type === 'clip' && typeof message.clip === 'string') current.playQaClip(message.clip);
          if (message.type === 'pause') current.setQaTime((current as any).current?.action?.time ?? 0);
          if (message.type === 'play') current.setQaTime(null);
          if (message.type === 'seek' && Number.isFinite(message.time)) current.setQaTime(Number(message.time));
          if (message.type === 'speed' && Number.isFinite(message.speed)) (current as any).current?.action?.setEffectiveTimeScale(Number(message.speed));
        });
      }
    }
    bar.style.width = '100%';
    await new Promise((r) => setTimeout(r, 120));
    loading.classList.add('gone');
    setTimeout(() => (loading.style.display = 'none'), 500);
    const skipIntro = queryFlag('intro') === '0';
    if (previewing) uiRoot.append(redeem);
    else if (!qaMode && (game.fresh || queryFlag('intro') === '1') && !skipIntro) beginIntro(active);
    else if (!qaMode) {
      if (skipIntro && !game.save.firstRunDone) {
        game.save.firstRunDone = game.save.coachDone = true;
        game.save.seenLevel = Math.max(game.save.seenLevel, 1);
      }
      if (active) startupContinuation(active, 2400);
    }
    if (!loopStarted) {
      loopStarted = true;
      let last = performance.now();
      const loop = (now: number): void => {
        const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
        last = now;
        const t = now / 1000;
        if (active?.play.stage) { // a round of a game: the home waits, and is not drawn
          active.play.update(dt, t);
          (active.play.stage ?? dio).render();
          requestAnimationFrame(loop);
          return;
        }
        if (active) {
          active.game.update(dt, t);
          active.game.pet.update(dt, t);
          for (const g of guests) { g.update(dt); g.pet.light = active.game.pet.light; g.pet.update(dt, t); }
          dio.update(dt, t, clock.hour());
        } else dio.update(dt, t, clock.hour());
        dio.render();
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    }
  } catch (e) {
    console.error(e);
    sub.textContent = 'Something went wrong loading your pet. Please reload.';
  } finally {
    switching = false;
  }
}

bindCurtainInput(dio, () => active?.game.mode === 'home' && !active.game.napping && !dio.portrait, () => {
  // A curtain was drawn: remember where every window's curtains are (src/scene/curtains.ts).
  if (!active) return;
  active.game.save.room.curtains = dio.room.house.curtainState();
  active.game.persist();
});
bindInput(dio, () => active);
window.addEventListener('resize', () => dio.resize());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) active?.game.persist(true);
});
window.addEventListener('pagehide', () => active?.game.persist(true));
// stop the browser's own gestures from interfering on mobile
document.addEventListener('contextmenu', (e) => e.preventDefault());

/** ?portrait=1 — square head-and-shoulders capture for launcher icons. Sets window.__portraitReady. */
async function runPortrait(): Promise<void> {
  const ids = await loadManifest();
  const data = await loadPetData(queryFlag('pet') ?? ids[0]!);
  applyTheme(data);
  document.body.classList.add('portrait');
  const side = Math.min(window.innerWidth, window.innerHeight);
  Object.assign(stage.style, { width: `${side}px`, height: `${side}px`, right: 'auto', bottom: 'auto' });
  dio.resize();
  const model = await loadPetModel(data);
  const pet = new Pet(data, model);
  pet.setFur(false); // keep the launcher icon crisp; the fur shells speckle at this close range
  pet.idleAllowed = false;
  dio.setPet(pet);
  dio.setPortrait(data.theme.cream, data.theme.blush);
  // freeze the idle clip on a calm frame (mixer paused), then let the look-at settle on the camera
  const head = pet.headWorld(new Vector3());
  dio.manual = true;
  dio.az = 0.12;
  dio.pol = 1.5;
  dio.target.set(head.x, head.y - 0.07, head.z);
  dio.dist = 1.5 * (PET_TARGET_HEIGHT / 1.05);
  dio.camera.fov = 34;
  dio.camera.updateProjectionMatrix();
  Object.assign(window, { __k: { dio, pet } });
  // no random ear twitches / tail flicks while capturing
  Object.assign(pet.rig, { nextTwitch: 1e9, nextFlick: 1e9 });
  pet.rig.happy = 0.9;
  let frames = 0;
  const step = (): void => {
    pet.rig.lookTarget = null; // clip frame 0 already faces the camera
    pet.rig.lookStrength = 1;
    pet.mixer?.setTime(0); // pin the idle clip on its first frame (calm, head level); look-at is applied on top
    // the procedural rig is deliberately NOT run: the capture must be the pure, deterministic clip pose
    const hd = pet.headWorld(new Vector3());
    dio.target.set(hd.x, hd.y - 0.06, hd.z);
    dio.update(frames < 20 ? 1 / 30 : 0, 1, 13);
    dio.render();
    if (++frames === 24) {
      loading.style.display = 'none';
      (window as unknown as { __portraitReady: boolean }).__portraitReady = true;
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

(async () => {
  if (queryFlag('portrait') === '1') return void (await runPortrait());
  const ids = await loadManifest();
  pets = (await Promise.all(ids.map((i) => loadPetData(i).catch(() => null)))).filter((p): p is PetData => !!p);
  pets.push(...await addedCats());
  const ready = (): void => {
    // Check quietly on launch; the card only appears once the game is idle (no modal, home mode, not mid-intro).
    startUpdateWatcher(() => !!active && active.game.mode === 'home' && !active.hud.el.classList.contains('intro-hide'));
    // Cats too: on launch, when the app comes back to the front, and now and then while it stays open.
    let last = 0;
    const check = (): void => { if (Date.now() - last > 60_000) { last = Date.now(); void checkCats().catch((e) => console.warn('[kindred] cat check failed', e)); } };
    check();
    setInterval(check, 15 * 60_000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  };
  if (!pets.length) {
    await startPreview();
    return ready();
  }
  const st = loadSettings();
  const requestedPet = queryFlag('pet');
  const first = pets.find((p) => p.id === requestedPet) ?? pets.find((p) => p.id === st.lastPet) ?? pets[0]!;
  await start(first.id);
  ready();
})();

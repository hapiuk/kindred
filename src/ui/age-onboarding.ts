import { h } from './dom';
import { openModal, type ModalHandle } from './modal';
import type { Game } from '../game/game';
import { isSaveSuppressed } from '../game/state';
import { importKittenPhoto } from './photo';
import { clock } from '../platform/clock';
import { audio } from '../platform/audio';
import { requestPermission, schedule } from '../platform/notifications';
import { heroIcon, portrait, show, stepHead, sub, title } from './onboard';
import { dateField, photoTiles, todayIso } from './pickers';
import { MAX_TAGS, PERSONALITY, pronounWord, type Pronoun } from '../game/identity';

const MAX_PHOTOS = 5;
const MIN_AGE = 0;
const MAX_AGE = 40;
type Step = 'name' | 'about' | 'age' | 'gotcha' | 'photos' | 'you' | 'reminders';
const STEPS: Step[] = ['name', 'about', 'age', 'gotcha', 'photos', 'you', 'reminders'];

/** True when the first-run questions will run for this pet (and so will ask about reminders themselves). */
export function onboardingWillAsk(game: Game): boolean {
  return !game.data.memorial && game.data.species === 'cat' && game.save.ageAsked === false;
}

/** Whole years between an ISO date and today, or null when it is not a usable past date. */
function yearsSince(iso: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const now = clock.date();
  let years = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) years--;
  return years >= MIN_AGE && years <= MAX_AGE ? years : null;
}

/** ISO date `years` before today (start of the date sheet when nothing is set yet). */
function yearsAgo(years: number): string {
  const n = clock.date();
  return `${n.getFullYear() - years}-${String(n.getMonth() + 1).padStart(2, '0')}-01`;
}

/**
 * The one-time "getting to know you" questions, one small screen each, in the order a new owner would tell it:
 * the cat's name (+ girl/boy) -> coat and personality -> age + birthday -> gotcha day -> photos -> the owner's name ->
 * gentle reminders. Nothing about a particular cat is assumed: every screen starts blank (pet.json's facts are never
 * shown; see src/game/identity.ts) and says "your cat" until a name is given. Every answer is optional; Skip keeps what
 * was already confirmed.
 *
 * Save compatibility: the old fields (`reportedAgeYears`, `birthday`, `gotchaDay`, `ownerName`) are written as before,
 * plus `petName`, `petPronoun`, `petCoat`, `petTags` (and `profileV` 2), each screen's Next committing its answers.
 * `ageAsked` is marked the moment the sheet opens, so Skip/dismiss/quit can never re-prompt. `alive()` guards every
 * async step against a stale game, a closed sheet or a reset. Resolves when the sheet is done with.
 */
export function askPetAge(game: Game, isActive: () => boolean = () => true): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    let closed = false;
    let saving = false;
    let remindersAnswered = false;
    let staged: File[] = [];
    let failed: File[] = [];
    let step = 0;
    const finish = (): void => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    /** Activity guard: the caller's game is still current, the sheet is still open, and no reset is in flight. */
    const alive = (): boolean => !closed && isActive() && !isSaveSuppressed(game.data.id);

    // ---- the draft (prefilled from the save only: never from pet.json)
    const s = game.save;
    const draft = {
      // A cat added with a code was named on its order, so start from that; it can still be changed here.
      name: s.petName || (game.data.files ? game.data.name : ''), pronoun: s.petPronoun as Pronoun | '', coat: s.petCoat, tags: [...s.petTags],
      age: s.reportedAgeYears ?? yearsSince(s.birthday), birthday: s.birthday, gotcha: s.gotchaDay, owner: s.ownerName,
    };
    const commit = (): void => {
      if (!alive()) return;
      s.petName = draft.name.trim().replace(/\s+/g, ' ').slice(0, 32);
      s.petPronoun = draft.pronoun;
      s.petCoat = draft.coat.trim().slice(0, 48);
      s.petTags = draft.tags.slice(0, MAX_TAGS);
      s.reportedAgeYears = draft.age;
      s.birthday = draft.birthday;
      s.gotchaDay = draft.gotcha;
      s.ownerName = draft.owner.trim().slice(0, 48);
      game.refreshIdentity();
      game.persist(true);
    };
    /** "Luna", or "your cat" until a name is given; `cap` for the start of a sentence. */
    const cat = (cap = false): string => draft.name.trim() || (cap ? 'Your cat' : 'your cat');
    const them = (): string => pronounWord(draft.pronoun || 'they', 'them');

    const titleId = `onb-title-${game.data.id}`;
    const status = h('p', { class: 'onb-status', role: 'status', 'aria-live': 'polite' });
    const setStatus = (msg: string, isError = false): void => {
      status.textContent = msg;
      status.classList.toggle('err', isError);
    };

    let lastGo = 0;
    const go = (to: number): void => {
      if (saving || !alive()) return;
      // A quick double tap on Next must not skip a question.
      const now = performance.now();
      if (now - lastGo < 320) return;
      lastGo = now;
      const back = to < step;
      step = to;
      setStatus('');
      show(m.body, screen(STEPS[step]!), back);
      m.el.querySelector('.panel')?.setAttribute('aria-labelledby', titleId);
    };
    const next = (): void => {
      audio.click();
      commit();
      go(step + 1);
    };
    const skip = (): void => {
      if (!saving) m.close();
    };
    const head = (): HTMLElement => stepHead({ step, total: STEPS.length, back: step > 0 ? () => go(step - 1) : null, skip });
    const nextBtn = (label = 'Next'): HTMLButtonElement => h('button', { type: 'submit', class: 'btn primary', 'aria-label': label, title: label }, label);
    const form = (kids: (Node | null)[], onSubmit: () => void): HTMLFormElement => h('form', { class: 'onb-form', novalidate: true, on: { submit: (e) => { e.preventDefault(); onSubmit(); } } }, ...kids);
    const label = (text: string, forId?: string, optional = true): HTMLElement => h(forId ? 'label' : 'span', { class: 'onb-label', for: forId }, text, optional ? h('small', null, 'optional') : null);
    /** A row of kit pill chips; `multi` toggles up to `limit`, otherwise one (tap again to clear). */
    const chips = (opts: readonly { id: string; text: string }[], isOn: (id: string) => boolean, toggle: (id: string) => void, groupLabel: string): HTMLElement => {
      const row = h('div', { class: 'onb-chips', role: 'group', 'aria-label': groupLabel });
      const paint = (): void => { for (const b of row.querySelectorAll<HTMLButtonElement>('button')) b.setAttribute('aria-pressed', String(isOn(b.dataset.id!))); };
      for (const o of opts) row.append(h('button', { type: 'button', class: 'onb-chip', 'data-id': o.id, 'aria-pressed': 'false', title: o.text, on: { click: () => { audio.click(); toggle(o.id); paint(); } } }, o.text));
      paint();
      return row;
    };

    // ---- screens
    const screen = (which: Step): HTMLElement => {
      if (which === 'name') {
        const input = h('input', { type: 'text', id: 'cat-name', maxlength: '32', autocomplete: 'off', autocapitalize: 'words', enterkeyhint: 'next', placeholder: 'e.g. Luna', value: draft.name, 'aria-describedby': 'cat-name-hint' }) as HTMLInputElement;
        input.addEventListener('input', () => { draft.name = input.value; setStatus(''); });
        const sex = chips([{ id: 'she', text: 'Girl' }, { id: 'he', text: 'Boy' }, { id: 'they', text: 'Not sure' }],
          (id) => draft.pronoun === id, (id) => { draft.pronoun = draft.pronoun === id ? '' : id as Pronoun; }, 'Girl or boy');
        return h('div', null, head(), portrait(game), title('What’s your cat called?', titleId), sub('Tell us about them and we’ll make this little one truly yours.'),
          form([
            h('div', null, label('Name', 'cat-name', false), h('div', { class: 'onb-field' }, input),
              h('p', { class: 'onb-hint', id: 'cat-name-hint' }, 'This is what we’ll call them all through the app.')),
            h('div', null, label('Girl or boy?'), sex),
            status,
            h('div', { class: 'onb-foot' }, nextBtn()),
          ], () => {
            if (!draft.name.trim()) { setStatus('Pop in a name first, or tap Skip.', true); input.focus(); return; }
            next();
          }));
      }

      if (which === 'about') {
        const coat = h('input', { type: 'text', id: 'cat-coat', maxlength: '48', autocomplete: 'off', enterkeyhint: 'next', placeholder: 'e.g. Tuxedo, ginger tabby', value: draft.coat }) as HTMLInputElement;
        coat.addEventListener('input', () => { draft.coat = coat.value; });
        const count = h('small', { class: 'onb-count' });
        const paintCount = (): void => { count.textContent = `${draft.tags.length} of ${MAX_TAGS}`; };
        const tags = chips(PERSONALITY.map((t) => ({ id: t, text: t })), (id) => draft.tags.includes(id), (id) => {
          if (draft.tags.includes(id)) draft.tags = draft.tags.filter((x) => x !== id);
          else if (draft.tags.length < MAX_TAGS) draft.tags.push(id);
          else setStatus(`Up to ${MAX_TAGS}: tap one to swap it out.`);
          paintCount();
        }, 'Personality');
        tags.classList.add('tags');
        paintCount();
        return h('div', null, head(), portrait(game, true), title(`Tell us about ${cat()}`, titleId), sub('Their coat and character, in a few taps.'),
          form([
            h('div', null, label('Coat or breed', 'cat-coat'), h('div', { class: 'onb-field' }, coat)),
            h('div', null, h('span', { class: 'onb-label' }, 'Personality', h('small', null, `pick up to ${MAX_TAGS}`), count), tags),
            status,
            h('div', { class: 'onb-foot' }, nextBtn()),
          ], next));
      }

      if (which === 'age') {
        const readout = h('div', { class: 'onb-readout', role: 'status', 'aria-live': 'polite' });
        const minus = h('button', { type: 'button', class: 'onb-round', 'aria-label': 'Younger', title: 'Younger' }, '−');
        const plus = h('button', { type: 'button', class: 'onb-round', 'aria-label': 'Older', title: 'Older' }, '+');
        const unsure = h('button', { type: 'button', class: 'onb-chip', 'aria-label': 'Not sure', title: 'Not sure' }, 'Not sure');
        const render = (): void => {
          const a = draft.age;
          readout.classList.toggle('unset', a === null);
          readout.replaceChildren(
            h('b', null, a === null ? '?' : a === 0 ? '< 1' : String(a)),
            h('small', null, a === null ? 'not sure yet' : a === 0 ? 'a kitten' : a === 1 ? 'year old' : 'years old'));
          minus.disabled = a === MIN_AGE;
          plus.disabled = a === MAX_AGE;
          unsure.setAttribute('aria-pressed', String(a === null));
        };
        const bump = (d: number): void => {
          audio.click();
          draft.age = draft.age === null ? (d > 0 ? 1 : 0) : Math.max(MIN_AGE, Math.min(MAX_AGE, draft.age + d));
          render();
        };
        minus.addEventListener('click', () => bump(-1));
        plus.addEventListener('click', () => bump(1));
        unsure.addEventListener('click', () => { audio.click(); draft.age = null; render(); });
        render();
        const bday = dateField({
          id: 'cat-birthday', label: 'Birthday', hint: 'We’ll throw a little party on the day.', value: draft.birthday,
          picker: { title: `${cat(true)}’s birthday`, sub: 'Not sure of the exact day? Pick the month — that’s plenty.', max: todayIso(), start: yearsAgo(draft.age ?? 3), unknown: 'I don’t know' },
          onChange: (v) => {
            draft.birthday = v;
            const y = yearsSince(v);
            if (y !== null) { draft.age = y; render(); }
          },
        });
        return h('div', null, head(), heroIcon({ lg: 'banner-birthday' }), title(`How old is ${cat()}?`, titleId), sub('A rough guess is perfect.'),
          form([
            h('div', { role: 'group', 'aria-label': `${cat(true)}’s age` }, h('div', { class: 'onb-stepper' }, minus, readout, plus), h('div', { class: 'onb-chips' }, unsure)),
            bday.el,
            h('div', { class: 'onb-foot' }, nextBtn()),
          ], next));
      }

      if (which === 'gotcha') {
        const field = dateField({
          id: 'cat-gotcha', label: 'Gotcha day', hint: 'The day you became a family. We’ll celebrate it every year.', value: draft.gotcha,
          picker: { title: 'Gotcha day', sub: `The day ${cat()} came home.`, max: todayIso(), start: draft.birthday || yearsAgo(Math.max(0, (draft.age ?? 2) - 1)), min: draft.birthday || undefined, unknown: 'I don’t know' },
          onChange: (v) => { draft.gotcha = v; },
        });
        return h('div', null, head(), heroIcon({ lg: 'banner-home' }), title(`When did ${cat()} come home?`, titleId), sub('Every family has a story. This is where yours began.'),
          form([field.el, h('div', { class: 'onb-foot' }, nextBtn())], next));
      }

      if (which === 'photos') {
        // Optional photos (staged; saved when Next is tapped), straight into the Memory Book.
        const kitten = draft.age === 0;
        const tiles = photoTiles({ max: MAX_PHOTOS, addLabel: 'Add photo', label: 'Photos', onChange: (f) => { staged = f; failed = []; setStatus(''); } });
        const nb = nextBtn();
        const retry = h('button', { type: 'button', class: 'btn primary', on: { click: () => { if (!saving && failed.length) void processPhotos(failed.slice()); } } }, 'Retry');
        const without = h('button', { type: 'button', class: 'btn ghost', on: { click: () => { if (!saving) { failed = []; go(step + 1); } } } }, 'Skip them');
        const mainRow = h('div', { class: 'onb-foot' }, nb);
        const retryRow = h('div', { class: 'onb-foot', style: 'display:none' }, without, retry);
        const setBusy = (busy: boolean): void => {
          for (const b of [nb, retry, without]) b.disabled = busy;
          tiles.setBusy(busy);
        };
        const processPhotos = async (files: File[]): Promise<void> => {
          saving = true;
          setBusy(true);
          failed = [];
          let ok = 0;
          try {
            for (let i = 0; i < files.length; i++) {
              if (!alive()) break;
              setStatus(`Saving photo ${i + 1} of ${files.length}…`);
              try {
                const saved = await importKittenPhoto(files[i]!, game.data.id, alive);
                if (!saved) break; // aborted (stale activity): neither a success nor a retryable failure
                ok++;
              } catch {
                if (alive()) failed.push(files[i]!);
              }
            }
          } finally {
            saving = false;
            setBusy(false);
          }
          if (!alive()) { m.close(); return; }
          staged = [];
          tiles.clear();
          if (failed.length) {
            setStatus(`${ok} photo${ok === 1 ? '' : 's'} saved, ${failed.length} could not be saved.`, true);
            mainRow.style.display = 'none';
            retryRow.style.display = '';
            return;
          }
          if (ok) game.ev.emit('toast', `${ok} photo${ok === 1 ? '' : 's'} added to the Memory Book`);
          go(step + 1);
        };
        staged = [];
        return h('div', null, head(), heroIcon({ lg: 'mem-photo' }),
          title(kitten ? `Any photos of ${cat()}?` : `Got photos of ${cat()} as a kitten?`, titleId),
          sub(`Up to ${MAX_PHOTOS}. They go straight into the Memory Book.`),
          form([tiles.el, status, mainRow, retryRow], () => {
            if (saving) return;
            audio.click();
            commit();
            if (staged.length) void processPhotos(staged.slice());
            else go(step + 1);
          }));
      }

      if (which === 'you') {
        const input = h('input', { type: 'text', id: 'owner-name', maxlength: '48', autocomplete: 'given-name', autocapitalize: 'words', enterkeyhint: 'next', placeholder: 'Your first name', value: draft.owner }) as HTMLInputElement;
        input.addEventListener('input', () => { draft.owner = input.value; });
        return h('div', null, head(), heroIcon({ file: 'nametag' }), title('And who are you?', titleId), sub(`${cat(true)} would love to know who’s looking after ${them()}.`),
          form([
            h('div', null, label('Your name', 'owner-name'), h('div', { class: 'onb-field' }, input),
              h('p', { class: 'onb-hint' }, 'Only used inside the app, for the odd “hello”.')),
            h('div', { class: 'onb-foot' }, nextBtn()),
          ], next));
      }

      // reminders
      const answer = (yes: boolean): void => {
        if (saving) return;
        audio.click();
        commit();
        remindersAnswered = true;
        if (yes) void requestPermission().then(() => { if (!isSaveSuppressed(game.data.id)) game.setSetting('notifications', true); });
        else game.setSetting('notifications', false);
        m.close();
      };
      const no = h('button', { type: 'button', class: 'btn ghost', 'aria-label': 'Not now', title: 'Not now', on: { click: () => answer(false) } }, 'Not now');
      const yes = h('button', { type: 'button', class: 'btn primary', 'aria-label': 'Yes, please', title: 'Yes, please', on: { click: () => answer(true) } }, 'Yes, please');
      return h('div', null, head(), heroIcon({ file: 'bell' }), title(`Can ${cat()} send you a hello?`, titleId),
        sub('A few gentle reminders a week, never nagging. You can turn them off any time in Settings.'),
        h('div', { class: 'onb-notif', 'aria-hidden': 'true' },
          portrait(game, true),
          h('span', null, h('b', null, 'Kindred · now'), `${cat(true)} is curled up by the window. Come and say hi when you have a minute?`)),
        h('div', { class: 'onb-foot' }, no, yes));
    };

    const m: ModalHandle = openModal('center', () => [], {
      cls: 'age-onboarding onb', dismissable: false,
      onClose: () => {
        const wasAlive = alive();
        closed = true;
        // Skipped before the reminders screen: keep the old behaviour (ask the OS once, if reminders are on).
        if (wasAlive && !remindersAnswered && game.settings.notifications) void (async () => { if (await requestPermission()) await schedule(game.data.name); })();
        finish();
      },
    });
    // Mark as asked IMMEDIATELY so Skip/dismiss/quit can't re-prompt on reload. From here on pet.json's personal facts
    // are never shown for this save (src/game/identity.ts).
    game.save.ageAsked = true;
    game.save.profileV = 2;
    game.refreshIdentity();
    game.persist(true);
    go(0);
  });
}

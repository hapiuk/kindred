import { h } from './dom';
import { openModal } from './modal';
import { audio } from '../platform/audio';
import { addCat, PackError } from '../pet/packs';
import type { PetData } from '../types';
import '../styles/addcat.css';

/** Type the code from the Kindred account; the cat downloads and moves in. */
export function addCatSheet(onAdded: (pet: PetData) => void): void {
  let busy = false;
  const input = h('input', { type: 'text', id: 'cat-code', maxlength: '12', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', enterkeyhint: 'go', placeholder: 'ABCD-EFGH', 'aria-describedby': 'cat-code-hint' }) as HTMLInputElement;
  const status = h('p', { class: 'addcat-status', role: 'status' });
  const go = h('button', { type: 'submit', class: 'btn primary' }, 'Bring them home');
  const say = (text: string, bad = false): void => { status.textContent = text; status.classList.toggle('bad', bad); };
  input.addEventListener('input', () => {
    const raw = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    input.value = raw.length > 4 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : raw;
    say('');
  });
  const modal = openModal('center', (m) => {
    const form = h('form', { class: 'addcat', novalidate: 'true' },
      h('h2', { class: 'center-title' }, 'Redeem a code'),
      h('p', { class: 'center-text', id: 'cat-code-hint' }, 'Sign in at hapitech.dev/kindred and choose “Get a code” next to your cat. Each code works once, and your cat lives on one phone at a time.'),
      h('label', { class: 'addcat-label', for: 'cat-code' }, 'Your code'),
      h('div', { class: 'onb-field' }, input), status,
      h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'btn ghost', on: { click: () => { if (!busy) { audio.click(); m.close(); } } } }, 'Cancel'), go));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (busy) return;
      if (input.value.length !== 9) { say('The code has 8 letters and numbers.', true); input.focus(); return; }
      busy = true; go.disabled = input.disabled = true; say('Checking your code…');
      void addCat(input.value, (t) => say(t)).then((pet) => { busy = false; modal.close(); onAdded(pet); }, (err: unknown) => {
        if (!(err instanceof PackError)) console.error(err);
        say(err instanceof PackError ? err.message : 'Something went wrong. Please try again.', true);
        busy = false; go.disabled = input.disabled = false; input.focus();
      });
    });
    return form;
  }, { dismissable: false });
}

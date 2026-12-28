import { h, icon, pawIcon } from './dom';
import { openModal } from './modal';
import type { Game } from '../game/game';
import { clock, dayKeyOf } from '../platform/clock';
import { audio } from '../platform/audio';
import { dateField } from './pickers';

const keyOf = (d: Date): string => dayKeyOf(d);

/** Simple month calendar showing ritual stamps and owner-added cat reminders. */
export function calendarSheet(game: Game): void {
  let shown = new Date(clock.date().getFullYear(), clock.date().getMonth(), 1);
  const root = h('section', { class: 'calendar-view' });
  openModal('sheet', () => root, { title: 'Cat Calendar' });
  // The kit date sheet (src/ui/pickers.ts) instead of the native picker; the grid below also sets it.
  const date = dateField({ id: 'cal-date', label: 'Date', optional: false, value: keyOf(clock.date()), picker: { title: 'Reminder date', unknown: null }, onChange: (v) => { if (v) { shown = new Date(`${v}T12:00:00`); render(); } } });
  const title = h('input', { type: 'text', required: true, maxlength: '80', placeholder: 'Vet visit, food order…', 'aria-label': 'Reminder title' });
  const note = h('input', { type: 'text', maxlength: '500', placeholder: 'Note (optional)', 'aria-label': 'Reminder note' });
  const render = (): void => {
    const year = shown.getFullYear();
    const month = shown.getMonth();
    const first = new Date(year, month, 1);
    const start = new Date(year, month, 1 - ((first.getDay() + 6) % 7));
    const days = Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
    const today = keyOf(clock.date());
    const selected = date.value;
    function selectDay(key: string) {
      date.value = key;
      shown = new Date(`${key}T12:00:00`);
      render();
    }
    const dates = h('div', { class: 'calendar-grid' },
      ...['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d) => h('b', { class: 'calendar-weekday' }, d)),
      ...days.map((date) => {
        const key = keyOf(date);
        const stamp = game.save.stamps.includes(key);
        const notes = game.save.calendarNotes.filter((n) => n.date === key);
        return h('button', { type: 'button', class: `calendar-day${date.getMonth() !== month ? ' outside' : ''}${stamp ? ' stamped' : ''}${key === today ? ' today' : ''}`,
          'aria-label': `${key}${stamp ? ', ritual complete' : ''}, ${notes.length} reminders`, 'aria-pressed': String(key === selected),
          on: { click: () => { selectDay(key); } } },
          h('span', null, String(date.getDate())),
          stamp ? h('i', { class: 'calendar-mark', html: pawIcon('ico') }) : null,
          notes.length ? h('i', { class: 'calendar-note-mark', title: `${notes.length} reminder${notes.length === 1 ? '' : 's'}` }) : null,
        );
      }),
    );
    const monthTitle = h('b', { class: 'calendar-month' }, shown.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }));
    const monthNav = h('div', { class: 'calendar-nav' },
      h('button', { class: 'btn ghost small', 'aria-label': 'Previous month', on: { click: () => selectDay(keyOf(new Date(year, month - 1, 1))) } }, '‹'),
      monthTitle,
      h('button', { class: 'btn ghost small', 'aria-label': 'Next month', on: { click: () => selectDay(keyOf(new Date(year, month + 1, 1))) } }, '›'),
    );
    const addForm = h('form', { class: 'calendar-add', on: { submit: (e: Event) => {
      e.preventDefault();
      const text = title.value.trim();
      if (!text || !date.value) return;
      game.save.calendarNotes.push({ id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, date: date.value, title: text, note: note.value.trim() });
      game.persist(true); audio.click(); title.value = note.value = ''; selectDay(date.value);
    } } }, h('b', null, 'Add a reminder'), date.el, title, note, h('button', { class: 'btn primary small', type: 'submit' }, 'Add'));
    const noteList = h('div', { class: 'calendar-note-list', 'aria-live': 'polite' }, ...game.save.calendarNotes.filter((n) => n.date === selected).map((n) =>
      h('div', { class: 'calendar-note' }, h('span', null, n.date), h('b', null, n.title), n.note ? h('small', null, n.note) : null,
        h('button', { type: 'button', class: 'btn ghost small', html: icon('close'), 'aria-label': `Delete ${n.title}`, on: { click: () => { game.save.calendarNotes = game.save.calendarNotes.filter((x) => x.id !== n.id); game.persist(true); render(); } } }),
      ),
    ));
    root.replaceChildren(monthNav, dates, h('p', { class: 'calendar-legend' }, h('span', { html: pawIcon('inline') }), ' Ritual complete · Dot = reminder'), noteList, addForm);
  };
  render();
}

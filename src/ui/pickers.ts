// Kit-quality pickers shared by onboarding, the memory editor and the calendar (src/styles/pickers.css):
//  - dateField(): a card-framed field that opens pickDate(), a pixel-kit date sheet (day / month / year steppers with
//    hold-to-repeat, drag and wheel, a quick year strip, an optional "I don't know");
//  - photoTiles(): polaroid tiles (frames/polaroid.png) with thumbnails, remove buttons, a "+" slot
//    (frames/polaroid_add.png), a count and a limit.
// Every frame is a 9-slice border-image at 1:1 (docs/UI_KIT.md); no flat CSS boxes.
import '../styles/pickers.css';
import { h, sprite } from './dom';
import { openModal } from './modal';
import { audio } from '../platform/audio';
import { haptics } from '../platform/haptics';
import { clock } from '../platform/clock';

const BASE = import.meta.env.BASE_URL || './';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const pad2 = (n: number): string => String(n).padStart(2, '0');
export const isoOf = (y: number, m: number, d: number): string => `${y}-${pad2(m)}-${pad2(d)}`;
const daysIn = (y: number, m: number): number => new Date(y, m, 0).getDate();
const parse = (iso: string): { y: number; m: number; d: number } | null => {
  const r = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!r) return null;
  const y = +r[1]!, m = +r[2]!, d = +r[3]!;
  return m >= 1 && m <= 12 && d >= 1 && d <= daysIn(y, m) ? { y, m, d } : null;
};
export function todayIso(): string {
  const n = clock.date();
  return isoOf(n.getFullYear(), n.getMonth() + 1, n.getDate());
}
/** "14 March 2020" (or "14 Mar 2020" when `short`). */
export function formatDate(iso: string, short = false): string {
  const p = parse(iso);
  if (!p) return '';
  const mon = MONTHS[p.m - 1]!;
  return `${p.d} ${short ? mon.slice(0, 3) : mon} ${p.y}`;
}
/** "today", "3 months ago", "6 years ago", "in 2 weeks"… */
export function relativeDate(iso: string): string {
  const p = parse(iso);
  if (!p) return '';
  const now = clock.date();
  const a = Date.UTC(p.y, p.m - 1, p.d), b = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((b - a) / 864e5);
  if (days === 0) return 'today';
  const abs = Math.abs(days);
  let years = now.getFullYear() - p.y;
  if (now.getMonth() + 1 < p.m || (now.getMonth() + 1 === p.m && now.getDate() < p.d)) years--;
  const unit = abs < 14 ? [abs, 'day'] as const : abs < 61 ? [Math.round(abs / 7), 'week'] as const : abs < 730 && Math.abs(years) < 2 ? [Math.round(abs / 30.44), 'month'] as const : [Math.abs(days > 0 ? years : Math.round(abs / 365.25)), 'year'] as const;
  const text = `${unit[0]} ${unit[1]}${unit[0] === 1 ? '' : 's'}`;
  return days > 0 ? `${text} ago` : `in ${text}`;
}

export interface DatePickOpts {
  title: string;
  sub?: string;
  value: string;
  /** Date shown when there is no value yet (default today, clamped). */
  start?: string;
  min?: string;
  max?: string;
  /** Label of the "I don't know" button (resolves ''), or null to hide it. */
  unknown?: string | null;
  doneLabel?: string;
}

/** The date sheet. Resolves the ISO date on Done, '' for "I don't know", undefined when closed without choosing. */
export function pickDate(o: DatePickOpts): Promise<string | undefined> {
  return new Promise((resolve) => {
    const max = parse(o.max ?? '') ?? null;
    const min = parse(o.min ?? '') ?? { y: (max?.y ?? clock.date().getFullYear()) - 40, m: 1, d: 1 };
    const start = parse(o.value) ?? parse(o.start ?? '') ?? parse(todayIso())!;
    const cur = { ...start };
    let result: string | undefined;
    const key = (p: { y: number; m: number; d: number }): number => p.y * 10000 + p.m * 100 + p.d;
    const clamp = (): void => {
      cur.d = Math.min(cur.d, daysIn(cur.y, cur.m));
      if (max && key(cur) > key(max)) Object.assign(cur, max);
      if (key(cur) < key(min)) Object.assign(cur, min);
    };
    clamp();

    const readDay = h('b', { class: 'dp-big' });
    const readRel = h('small', { class: 'dp-rel' });
    const readout = h('div', { class: 'dp-readout', role: 'status', 'aria-live': 'polite' }, readDay, readRel);
    const years = h('div', { class: 'dp-years', role: 'group', 'aria-label': 'Jump to a year' });
    const yHi = max?.y ?? clock.date().getFullYear() + 5, yLo = min.y;

    type Part = 'd' | 'm' | 'y';
    const vals: Record<Part, HTMLElement> = { d: h('b'), m: h('b'), y: h('b') };
    const bump = (part: Part, by: number): void => {
      if (part === 'd') { const n = daysIn(cur.y, cur.m); cur.d = ((cur.d - 1 + by) % n + n) % n + 1; }
      else if (part === 'm') { cur.m = ((cur.m - 1 + by) % 12 + 12) % 12 + 1; }
      else cur.y = Math.max(yLo, Math.min(yHi, cur.y + by));
      clamp();
      audio.blip(560 + (by > 0 ? 60 : 0), 0.03, 0.04, 'square');
      haptics.tick();
      render();
    };
    const render = (): void => {
      vals.d.textContent = String(cur.d);
      vals.m.textContent = MONTHS[cur.m - 1]!.slice(0, 3);
      vals.y.textContent = String(cur.y);
      const iso = isoOf(cur.y, cur.m, cur.d);
      const wd = new Date(cur.y, cur.m - 1, cur.d).toLocaleDateString('en-GB', { weekday: 'long' });
      readDay.textContent = formatDate(iso);
      readRel.textContent = `${wd} · ${relativeDate(iso)}`;
      for (const b of years.querySelectorAll<HTMLButtonElement>('button')) {
        const on = +b.dataset.y! === cur.y;
        if (b.getAttribute('aria-pressed') !== String(on)) b.setAttribute('aria-pressed', String(on));
      }
      const on = years.querySelector<HTMLElement>('[aria-pressed=true]');
      if (on) years.scrollTo({ left: on.offsetLeft - years.clientWidth / 2 + on.offsetWidth / 2, behavior: 'smooth' });
    };

    /** A ▲/▼ button: steps on press, repeats while held; keyboard activation (click with detail 0) steps once. */
    const stepBtn = (part: Part, by: number, label: string): HTMLButtonElement => {
      let t = 0, rep = 0;
      const stop = (): void => { clearTimeout(t); clearInterval(rep); };
      const b = h('button', { type: 'button', class: `dp-step ${by > 0 ? 'up' : 'down'}`, 'aria-label': label, title: label, html: sprite('sm', 'chev') });
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        bump(part, by);
        stop();
        t = window.setTimeout(() => { rep = window.setInterval(() => bump(part, by), 85); }, 380);
      });
      for (const ev of ['pointerup', 'pointerleave', 'pointercancel', 'blur']) b.addEventListener(ev, stop);
      b.addEventListener('click', (e) => { if (e.detail === 0) bump(part, by); });
      return b;
    };
    /** Drag a value up/down (or use the wheel) to spin it like a wheel. */
    const spin = (part: Part, el: HTMLElement): void => {
      let y0 = 0, acc = 0, id = -1;
      el.addEventListener('pointerdown', (e) => { id = e.pointerId; y0 = e.clientY; acc = 0; el.setPointerCapture(id); });
      el.addEventListener('pointermove', (e) => {
        if (e.pointerId !== id) return;
        acc += y0 - e.clientY; y0 = e.clientY;
        while (Math.abs(acc) >= 22) { bump(part, acc > 0 ? 1 : -1); acc -= 22 * Math.sign(acc); }
      });
      const up = (): void => { id = -1; };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('wheel', (e) => { e.preventDefault(); bump(part, e.deltaY < 0 ? 1 : -1); }, { passive: false });
    };
    const col = (part: Part, label: string): HTMLElement => {
      const v = h('div', { class: 'dp-val', role: 'spinbutton', 'aria-label': label, tabindex: '0' }, vals[part]);
      v.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowUp') { e.preventDefault(); bump(part, 1); }
        if (e.key === 'ArrowDown') { e.preventDefault(); bump(part, -1); }
      });
      spin(part, v);
      return h('div', { class: `dp-col ${part}` }, h('small', { class: 'dp-lab' }, label), stepBtn(part, 1, `Next ${label.toLowerCase()}`), v, stepBtn(part, -1, `Previous ${label.toLowerCase()}`));
    };
    for (let y = yHi; y >= yLo; y--) {
      years.append(h('button', { type: 'button', class: 'onb-chip dp-year', 'data-y': String(y), 'aria-pressed': 'false', on: { click: () => { audio.click(); cur.y = y; clamp(); render(); } } }, String(y)));
    }

    const done = h('button', { type: 'button', class: 'btn primary', 'aria-label': o.doneLabel ?? 'Done', title: o.doneLabel ?? 'Done', on: { click: () => { audio.click(); result = isoOf(cur.y, cur.m, cur.d); m.close(); } } }, o.doneLabel ?? 'Done');
    const unknown = o.unknown === null ? null : h('button', { type: 'button', class: 'btn ghost', 'aria-label': o.unknown ?? 'I don’t know', title: o.unknown ?? 'I don’t know', on: { click: () => { audio.click(); result = ''; m.close(); } } }, o.unknown ?? 'I don’t know');
    const m = openModal('center', () => [
      h('div', { class: 'dp' },
        h('div', { class: 'dp-head' },
          h('h2', { class: 'onb-title' }, o.title),
          h('button', { type: 'button', class: 'onb-nav dp-x', 'aria-label': 'Close', title: 'Close', html: sprite('sm', 'close'), on: { click: () => { audio.click(); m.close(); } } })),
        o.sub ? h('p', { class: 'onb-sub' }, o.sub) : null,
        readout,
        h('div', { class: 'dp-wheels' }, col('d', 'Day'), col('m', 'Month'), col('y', 'Year')),
        h('small', { class: 'dp-lab dp-years-lab' }, 'Quick jump'),
        years,
        h('div', { class: 'onb-foot' }, unknown, done),
      ),
    ], { cls: 'date-pick onb', onClose: () => resolve(result) });
    render();
    requestAnimationFrame(() => render());
  });
}

export interface DateField {
  el: HTMLElement;
  value: string;
}

/** A labelled date field (card frame) that opens the date sheet; a clear button when set. */
export function dateField(o: { id: string; label: string; hint?: string; optional?: boolean; value: string; onChange?: (v: string) => void; picker: Omit<DatePickOpts, 'value'>; placeholder?: string }): DateField {
  let value = parse(o.value) ? o.value : '';
  const text = h('span', { class: 'dp-text' });
  const rel = h('small', { class: 'dp-sub' });
  const open = h('button', {
    type: 'button', class: 'dp-field', id: o.id, 'aria-describedby': o.hint ? `${o.id}-hint` : null,
    html: `<img class="px-ico sm" src="${BASE}ui/calendar.png" alt="" draggable="false" width="24" height="24">`,
    on: { click: () => { audio.click(); void choose(); } },
  });
  open.append(h('span', { class: 'dp-lines' }, text, rel));
  const clear = h('button', { type: 'button', class: 'dp-clear', 'aria-label': `Clear ${o.label.toLowerCase()}`, title: 'Clear', html: sprite('sm', 'close'), on: { click: () => { audio.click(); set(''); } } });
  const wrap = h('div', { class: 'dp-wrap' },
    h('label', { class: 'onb-label', for: o.id }, o.label, o.optional === false ? null : h('small', null, 'optional')),
    h('div', { class: 'dp-row' }, open, clear),
    o.hint ? h('p', { class: 'onb-hint', id: `${o.id}-hint` }, o.hint) : null);
  const paint = (): void => {
    wrap.dataset.value = value;
    open.classList.toggle('empty', !value);
    text.textContent = value ? formatDate(value) : (o.placeholder ?? 'Choose a date');
    rel.textContent = value ? relativeDate(value) : 'Tap to pick';
    open.setAttribute('aria-label', value ? `${o.label}: ${formatDate(value)}. Change` : `${o.label}: not set. Choose a date`);
    clear.hidden = !value;
  };
  const set = (v: string): void => {
    value = v;
    paint();
    o.onChange?.(v);
  };
  const choose = async (): Promise<void> => {
    const v = await pickDate({ ...o.picker, value });
    if (v !== undefined && wrap.isConnected) set(v);
  };
  paint();
  return {
    el: wrap,
    get value() { return value; },
    set value(v: string) { value = parse(v) ? v : ''; paint(); },
  };
}

export interface PhotoTiles {
  el: HTMLElement;
  files(): File[];
  clear(): void;
  setBusy(busy: boolean): void;
}

/** Polaroid photo tiles: thumbnails with remove buttons, a "+" slot while under `max`, and a count. */
export function photoTiles(o: { max: number; addLabel?: string; hint?: string; onChange?: (files: File[]) => void; label?: string }): PhotoTiles {
  let files: { file: File; url: string }[] = [];
  let busy = false;
  const input = h('input', { type: 'file', accept: 'image/*', 'aria-hidden': 'true', tabindex: '-1', style: 'display:none' }) as HTMLInputElement;
  if (o.max > 1) input.multiple = true;
  const grid = h('ul', { class: `pt-grid${o.max === 1 ? ' one' : ''}`, role: 'list', 'aria-label': o.label ?? 'Photos' });
  const meta = h('p', { class: 'pt-meta', role: 'status', 'aria-live': 'polite' });
  let note = '';
  const render = (): void => {
    grid.replaceChildren(...files.map((f, i) => h('li', { class: 'pt-tile' },
      h('img', { class: 'pt-img', src: f.url, alt: `Photo ${i + 1}`, draggable: 'false' }),
      h('button', { type: 'button', class: 'pt-x', 'aria-label': `Remove photo ${i + 1}`, title: 'Remove', html: sprite('sm', 'close'), disabled: busy, on: { click: () => { if (busy) return; audio.click(); URL.revokeObjectURL(f.url); files.splice(i, 1); note = ''; changed(); } } }),
    )));
    if (files.length < o.max) {
      const label = files.length ? 'Add more' : (o.addLabel ?? 'Add photo');
      grid.append(h('li', { class: 'pt-tile add' },
        h('button', { type: 'button', class: 'pt-add', 'aria-label': label, title: label, disabled: busy, on: { click: () => { if (busy) return; audio.click(); input.click(); } } },
          h('span', { class: 'pt-plus', html: sprite('sm', 'plus') }), h('small', null, label))));
    }
    const count = o.max === 1 ? (files.length ? 'Photo ready' : (o.hint ?? 'Optional')) : `${files.length} of ${o.max}${files.length === o.max ? ' · that’s the limit' : ''}`;
    meta.textContent = note || count;
    meta.classList.toggle('err', !!note);
  };
  const changed = (): void => { render(); o.onChange?.(files.map((f) => f.file)); };
  input.addEventListener('change', () => {
    const picked = [...(input.files ?? [])];
    input.value = ''; // re-picking the same file still fires; cancel changes nothing
    if (!picked.length || busy) return;
    const room = o.max - files.length;
    if (o.max === 1) {
      for (const f of files) URL.revokeObjectURL(f.url);
      files = [];
    }
    const take = o.max === 1 ? picked.slice(0, 1) : picked.slice(0, Math.max(0, room));
    files.push(...take.map((file) => ({ file, url: URL.createObjectURL(file) })));
    note = o.max > 1 && picked.length > room ? `Only ${o.max} photos fit — kept the first ${take.length}.` : '';
    changed();
  });
  render();
  return {
    el: h('div', { class: 'pt' }, grid, meta, input),
    files: () => files.map((f) => f.file),
    clear: () => { for (const f of files) URL.revokeObjectURL(f.url); files = []; note = ''; render(); },
    setBusy: (b: boolean) => { busy = b; render(); },
  };
}

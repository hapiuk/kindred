import { h, icon } from './dom';
import { audio } from '../platform/audio';

export interface ModalHandle {
  el: HTMLElement;
  body: HTMLElement;
  close: () => void;
}

export type ModalKind = 'sheet' | 'center' | 'full';

const stack: ModalHandle[] = [];

export function modalRoot(): HTMLElement {
  return document.getElementById('modals')!;
}

export function openModal(kind: ModalKind, build: (m: ModalHandle) => Node | (Node | null)[], opts: { title?: string; onClose?: () => void; dismissable?: boolean; cls?: string } = {}): ModalHandle {
  const scrim = h('div', { class: `scrim ${kind} ${opts.cls ?? ''}` });
  const panel = h('div', { class: `panel ${kind}-panel`, role: 'dialog', 'aria-modal': 'true' });
  const body = h('div', { class: 'panel-body' });
  const handle: ModalHandle = {
    el: scrim,
    body,
    close: () => {
      const i = stack.indexOf(handle);
      if (i < 0) return;
      stack.splice(i, 1);
      scrim.classList.remove('in');
      setTimeout(() => scrim.remove(), 260);
      opts.onClose?.();
    },
  };
  if (opts.title || kind !== 'center') {
    const head = h('div', { class: 'panel-head' }, opts.title ? h('h2', null, opts.title) : null, h('button', { class: 'x', 'aria-label': 'Close', html: icon('close'), on: { click: () => { audio.click(); handle.close(); } } }));
    panel.append(head);
  }
  const content = build(handle);
  body.append(...(Array.isArray(content) ? content : [content]).filter((n): n is Node => !!n));
  panel.append(body);
  scrim.append(panel);
  if (opts.dismissable !== false) {
    scrim.addEventListener('pointerdown', (e) => {
      if (e.target === scrim) handle.close();
    });
  }
  modalRoot().append(scrim);
  requestAnimationFrame(() => scrim.classList.add('in'));
  stack.push(handle);
  return handle;
}

export function closeAllModals(): void {
  for (const m of [...stack]) m.close();
}
export const modalCount = (): number => stack.length;

export function confirmDialog(title: string, text: string, okLabel: string, danger = false): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: boolean, m: ModalHandle): void => {
      if (done) return;
      done = true;
      m.close();
      resolve(v);
    };
    openModal(
      'center',
      (m) => [
        h('h2', { class: 'center-title' }, title),
        h('p', { class: 'center-text' }, text),
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn ghost', on: { click: () => finish(false, m) } }, 'Cancel'),
          h('button', { class: `btn ${danger ? 'danger' : 'primary'}`, on: { click: () => finish(true, m) } }, okLabel),
        ),
      ],
      { onClose: () => { if (!done) { done = true; resolve(false); } } },
    );
  });
}

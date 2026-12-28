// Coach tips: a scrim with a hole around one control and a kit panel explaining it. Used by the first-run home tips
// (needs rings, stroking, the dock: overlays.ts) and the Blueprint tour after moving into a ready-made home (editmode.ts).
import '../styles/coach.css';
import { h, pip } from './dom';
import { audio } from '../platform/audio';

export interface CoachRect { left: number; top: number; width: number; height: number }
export interface CoachStep {
  /** What to ring: a CSS selector, a rect getter, or nothing (a centred card over the whole scrim). */
  target?: string | (() => CoachRect | null);
  title?: string;
  text: string;
  /** Runs before the step is measured (e.g. open the tool it talks about). */
  before?: () => void | Promise<void>;
  /** Extra space around the ring (px). */
  pad?: number;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Show the steps one at a time. Resolves true when the last tip is acknowledged, false when skipped or when `isActive`
 * stops holding (pet switch, reset, mode change). `skipLabel` adds a quiet skip link; omit it for short sequences.
 */
export function coachTour(root: HTMLElement, steps: CoachStep[], o: { isActive?: () => boolean; skipLabel?: string; doneLabel?: string } = {}): Promise<boolean> {
  return new Promise((resolve) => {
    const isActive = o.isActive ?? (() => true);
    let i = 0;
    let ended = false;
    const wrap = h('div', { class: 'coach' });
    const hole = h('div', { class: 'coach-hole' });
    const tip = h('div', { class: 'coach-tip', role: 'dialog', 'aria-live': 'polite' });
    wrap.append(hole, tip);
    root.append(wrap);
    const end = (finished: boolean): void => {
      if (ended) return;
      ended = true;
      window.removeEventListener('resize', place);
      wrap.remove();
      resolve(finished);
    };
    const rectOf = (s: CoachStep): CoachRect | null => {
      if (!s.target) return null;
      if (typeof s.target === 'function') return s.target();
      const el = document.querySelector(s.target) as HTMLElement | null;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return r.width || r.height ? { left: r.left, top: r.top, width: r.width, height: r.height } : null;
    };
    function place(): void {
      const s = steps[i];
      if (!s) return;
      const r = rectOf(s);
      wrap.classList.toggle('centred', !r);
      if (!r) {
        hole.style.cssText = `left:50%;top:50%;width:0;height:0;border-width:0`;
        tip.style.cssText = '';
        return;
      }
      const pad = s.pad ?? 8;
      hole.style.cssText = `left:${r.left - pad}px;top:${r.top - pad}px;width:${r.width + pad * 2}px;height:${r.height + pad * 2}px`;
      const below = r.top + r.height / 2 < window.innerHeight * 0.55;
      tip.style.cssText = below ? `top:${r.top + r.height + pad + 14}px` : `bottom:${window.innerHeight - r.top + pad + 14}px`;
    }
    const show = async (): Promise<void> => {
      const s = steps[i];
      if (!s || !isActive()) return end(false);
      tip.classList.add('busy');
      if (s.before) {
        await s.before();
        await sleep(280); // let the opened tool/panel settle before measuring it
        if (ended) return;
        if (!isActive()) return end(false);
      }
      const last = i === steps.length - 1;
      const doneLabel = o.doneLabel ?? 'Got it';
      const next = h('button', {
        type: 'button', class: 'btn primary small coach-next', 'aria-label': last ? doneLabel : 'Next tip', title: last ? doneLabel : 'Next tip',
        on: { click: () => { audio.click(); i++; if (i >= steps.length) end(true); else void show(); } },
      }, last ? doneLabel : 'Next');
      const skip = o.skipLabel && !last
        ? h('button', { type: 'button', class: 'coach-skip', 'aria-label': o.skipLabel, title: o.skipLabel, on: { click: () => { audio.click(); end(false); } } }, o.skipLabel)
        : null;
      const kids: Node[] = [];
      if (s.title) kids.push(h('h3', null, s.title));
      kids.push(h('p', null, s.text), h('div', { class: 'coach-foot' },
        h('span', { class: 'dots', html: steps.map((_, k) => pip(k <= i)).join('') }),
        h('span', { class: 'coach-acts' }, skip, next)));
      tip.replaceChildren(...kids);
      place();
      tip.classList.remove('busy');
    };
    window.addEventListener('resize', place);
    void show();
  });
}

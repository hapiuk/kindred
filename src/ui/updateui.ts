import { h, sprite, fillBar, setFill, toast, type LgSprite } from './dom';
import { openModal, modalCount, type ModalHandle } from './modal';
import { applyUpdate, checkForUpdate, type CheckForUpdateResult, type LatestManifest, type UpdateProgress } from '../platform/updater';
import { audio } from '../platform/audio';

/** Self-update UI: card with state icons + a pixel download bar, a launch watcher and a "new" dot on Settings. */

const SNOOZE_KEY = 'kindred.update.snooze.v1';
const SNOOZE_MS = 12 * 3600_000;
const MiB = 1024 * 1024;
const mib = (n: number): string => (n / MiB).toFixed(1);

let pending: LatestManifest | null = null;
let versionName = '';

// ------------------------------------------------------------------ badge
/** Pixel "new" dot on every Settings button (HUD side menu item + the settings row hint) and on the paw Menu button that hides it. Survives HUD rebuilds. */
function paintBadge(): void {
  const targets = document.querySelectorAll<HTMLElement>('.hud [aria-label="Settings"], .hud .menu-btn');
  targets.forEach((el) => {
    const has = el.querySelector('.new-dot');
    if (pending && !has) el.insertAdjacentHTML('beforeend', sprite('sm', 'new', 'new-dot'));
    else if (!pending && has) has.remove();
  });
}
let observing = false;
function observeHud(): void {
  if (observing) return;
  observing = true;
  const root = document.getElementById('ui') ?? document.body;
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; paintBadge(); });
  }).observe(root, { childList: true, subtree: true });
}
function setPending(m: LatestManifest | null): void {
  pending = m;
  observeHud();
  paintBadge();
}
export const updatePending = (): LatestManifest | null => pending;

// ------------------------------------------------------------------ card
type Phase = 'available' | 'permission' | 'downloading' | 'verifying' | 'installing' | 'error' | 'uptodate' | 'offline' | 'checking';
const PHASE_ICON: Record<Phase, LgSprite> = {
  available: 'update', permission: 'update', downloading: 'update-install', verifying: 'update-install', installing: 'update-install',
  error: 'update-fail', uptodate: 'update-ok', offline: 'update-offline', checking: 'update',
};

function friendlyError(raw: string): string {
  if (/sha-?256|mismatch/i.test(raw)) return "The download didn't match the checksum we expected, so nothing was installed. Your pet is safe. Please try again.";
  if (/space|storage|ENOSPC/i.test(raw)) return 'Not enough free space on this device to download the update.';
  if (/network|timeout|timed out|resolve|connect|offline/i.test(raw)) return 'The connection dropped during the download. Please try again on Wi-Fi.';
  return "Couldn't finish the update. Please try again in a moment.";
}

interface CardOpts { current?: string; dismissable?: boolean }
interface Card {
  m: ModalHandle;
  set(phase: Phase, title: string, text?: string): void;
  bar(frac: number | null, label: string): void;
  actions(...btns: HTMLElement[]): void;
}

function openCard(opts: CardOpts = {}): Card {
  const icon = h('div', { class: 'upd-icon' });
  const title = h('h2', { class: 'center-title' });
  const text = h('p', { class: 'center-text upd-text', 'aria-live': 'polite' });
  const fill = h('i');
  setFill(fill, 0);
  const barEl = h('div', { class: 'bar upd-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100' }, fill);
  const barLabel = h('div', { class: 'upd-bar-label' });
  const verify = h('div', { class: 'upd-verify' });
  const progress = h('div', { class: 'upd-progress', hidden: true }, barEl, barLabel, verify);
  const row = h('div', { class: 'btn-row' });
  const meta = h('p', { class: 'upd-meta' });
  const m = openModal('center', () => [h('div', { class: 'update-card' }, icon, title, text, meta, progress, row)], {
    cls: 'update-dialog',
    dismissable: opts.dismissable ?? true,
  });
  const card: Card = {
    m,
    set(phase, t, body = '') {
      icon.innerHTML = sprite('lg', PHASE_ICON[phase], `upd-ico ${phase}`);
      title.textContent = t;
      text.textContent = body;
      text.hidden = !body;
      progress.hidden = !(phase === 'downloading' || phase === 'verifying' || phase === 'installing');
      verify.innerHTML = phase === 'verifying' || phase === 'installing'
        ? `${sprite('sm', 'verified', 'inline')}<span>${phase === 'verifying' ? 'Checking it is the real Kindred…' : 'Verified. Handing over to Android…'}</span>`
        : '';
      m.el.dataset.phase = phase;
    },
    bar(frac, label) {
      barEl.classList.toggle('indeterminate', frac === null);
      if (frac !== null) {
        setFill(fill, frac);
        barEl.setAttribute('aria-valuenow', String(Math.round(frac * 100)));
      } else {
        setFill(fill, 0.35);
        barEl.removeAttribute('aria-valuenow');
      }
      barLabel.textContent = label;
    },
    actions(...btns) {
      row.replaceChildren(...btns);
    },
  };
  if (opts.current) { meta.textContent = opts.current; } else meta.hidden = true;
  return card;
}

const btn = (label: string, cls: string, fn: () => void): HTMLButtonElement =>
  h('button', { class: `btn ${cls}`, on: { click: () => { audio.click(); fn(); } } }, label) as HTMLButtonElement;

// ------------------------------------------------------------------ public flows
function showAvailable(manifest: LatestManifest, current: string, onLater?: () => void): void {
  const card = openCard({ current, dismissable: true });
  const notes = manifest.releaseNotes || 'A new version of Kindred is available.';
  const later = btn('Later', 'ghost', () => { card.m.close(); onLater?.(); });
  const go = btn('Update', 'primary', () => void run());
  card.set('available', `Kindred ${manifest.versionName} is ready`, notes);
  card.actions(later, go);
  const sizeMeta = card.m.body.querySelector<HTMLElement>('.upd-meta');
  if (sizeMeta) {
    sizeMeta.hidden = false;
    sizeMeta.textContent = `${current ? current + ' → ' : ''}${manifest.versionName} · ${mib(manifest.apkSize)} MiB`;
  }

  let busy = false;
  async function run(): Promise<void> {
    if (busy) return;
    busy = true;
    const total = manifest.apkSize;
    card.set('downloading', `Downloading ${manifest.versionName}…`);
    card.bar(null, 'Starting…');
    card.actions(h('button', { class: 'btn ghost', disabled: true }, 'Please wait'));
    try {
      const result = await applyUpdate(manifest, (e: UpdateProgress) => {
        const frac = e.percent >= 0 ? Math.min(1, e.percent / 100) : null;
        const got = e.receivedBytes || 0;
        const tot = e.totalBytes > 0 ? e.totalBytes : total;
        card.bar(frac, frac === null ? `${mib(got)} MiB` : `${Math.round(frac * 100)}% · ${mib(got)} / ${mib(tot)} MiB`);
        if (frac !== null && frac >= 1) card.set('verifying', 'Checking the download…');
      });
      if (!result.started) {
        card.set('permission', 'One quick permission', 'Android needs your OK to let Kindred install its own updates. Turn it on for Kindred, then come back and tap Try again.');
        card.actions(btn('Not now', 'ghost', () => card.m.close()), btn('Try again', 'primary', () => { busy = false; void run(); }));
      } else {
        card.set('installing', 'Installing…');
        card.bar(1, '100%');
        card.actions(btn('Close', 'ghost', () => card.m.close()));
      }
    } catch (err) {
      card.set('error', "The update didn't go through", friendlyError(err instanceof Error ? err.message : String(err)));
      card.actions(btn('Close', 'ghost', () => card.m.close()), btn('Try again', 'primary', () => { busy = false; void run(); }));
    } finally {
      busy = false;
    }
  }
}

const label = (r: CheckForUpdateResult): string => r.currentVersionName ? `Kindred ${r.currentVersionName}` : '';

/** Settings -> Check for updates. Shows a checking card first, then the result. */
export async function runUpdateCheck(): Promise<void> {
  const card = openCard({ dismissable: true });
  card.set('checking', 'Looking for a new Kindred…');
  card.bar(null, 'Checking…');
  card.m.body.querySelector<HTMLElement>('.upd-progress')?.removeAttribute('hidden');
  card.actions();
  const r = await checkForUpdate();
  card.m.close();
  if (r.hasUpdate && r.manifest) {
    setPending(r.manifest);
    versionName = r.currentVersionName ?? '';
    showAvailable(r.manifest, label(r));
    return;
  }
  setPending(null);
  const info = openCard({ dismissable: true });
  if (r.error) {
    const offline = !!r.offline;
    info.set(offline ? 'offline' : 'error', offline ? "Can't reach the update server" : "Couldn't check for updates",
      offline ? 'Check your connection and try again later. Your pet carries on regardless.' : 'Something went wrong while checking. Please try again later.');
  } else {
    info.set('uptodate', "You're up to date", label(r) ? `${label(r)} is the newest version.` : 'This is the newest version.');
  }
  info.actions(btn('Close', 'primary', () => info.m.close()));
}

/** Launch watcher: check quietly, show a gentle card once the game is idle, snooze "Later" for 12 h per version. */
export function startUpdateWatcher(isIdle: () => boolean): void {
  void checkForUpdate().then((r) => {
    if (!r.hasUpdate || !r.manifest) return;
    const manifest = r.manifest;
    setPending(manifest);
    versionName = r.currentVersionName ?? '';
    let snoozed = false;
    try {
      const s = JSON.parse(localStorage.getItem(SNOOZE_KEY) ?? 'null') as { code: number; until: number } | null;
      snoozed = !!s && s.code === manifest.versionCode && s.until > Date.now();
    } catch { /* ignore */ }
    if (snoozed) return;
    let tries = 0;
    const timer = window.setInterval(() => {
      tries++;
      if (tries > 60) return void window.clearInterval(timer); // give up after ~3 min; the Settings dot remains
      if (modalCount() > 0 || !isIdle()) return;
      window.clearInterval(timer);
      showAvailable(manifest, label(r), () => {
        try { localStorage.setItem(SNOOZE_KEY, JSON.stringify({ code: manifest.versionCode, until: Date.now() + SNOOZE_MS })); } catch { /* ignore */ }
        toast('Update waiting in Settings whenever you like.');
      });
    }, 3000);
  });
}

export const currentVersionName = (): string => versionName;

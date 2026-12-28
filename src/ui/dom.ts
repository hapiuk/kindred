/** Tiny DOM helpers + pixel sprite icon helpers (no UI framework, no external icon font). */
type Child = Node | string | number | null | undefined | false;
type Attrs = Record<string, unknown> & { class?: string; style?: string; on?: Record<string, (e: Event) => void> };

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs | null = null, ...kids: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = String(v);
      else if (k === 'style') el.setAttribute('style', String(v));
      else if (k === 'on') {
        for (const [ev, fn] of Object.entries(v as Record<string, (e: Event) => void>)) el.addEventListener(ev, fn);
      } else if (k === 'html') el.innerHTML = String(v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    }
  }
  for (const k of kids.flat()) {
    if (k === null || k === undefined || k === false) continue;
    el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
  return el;
}

export const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document): T => root.querySelector(sel) as T;

// ---------------------------------------------------------------------------------------------
// Pixel sprite icons (PixelLab UI kit in public/ui, see docs/UI_KIT.md).
// 1 art pixel = 1 CSS pixel: lg = 48px, sm = 24px, pips = 13px. Never scale them.
// ---------------------------------------------------------------------------------------------
export const LG_SPRITES = [
  'feed', 'play', 'nap', 'snap', 'laser', 'coin', 'flame', 'heart',
  'food-prawns', 'food-tuna', 'food-salmon', 'food-chicken', 'food-biscuits', 'food-cream', 'food-sardines', 'food-cheese', 'food-default',
  'banner-xmas', 'banner-birthday', 'banner-home',
  'mem-story', 'mem-fact', 'mem-quirk', 'mem-photo', 'mem-voice',
  'shop-furniture', 'shop-wallpaper', 'shop-carpet', 'shop-fabric', 'shop-wood', 'shop-light', 'shop-bowl', 'edit', 'store', 'rotate',
  'toy-laser-pointer', 'toy-feather-wand', 'toy-auto-feather', 'toy-jingle-bell', 'toy-treat-puzzle', 'toy-star-chime', 'toy-paper-ball', 'toy-crinkle-ball', 'toy-cardboard-tube', 'toy-catnip-mouse', 'toy-robot-mouse',
  'box-chase', 'box-brain', 'box-arcade', 'watch-basket', 'watch-dish', 'watch-bell', 'watch-feather',
  'update', 'update-ok', 'update-offline', 'update-install', 'update-fail',
] as const;
export const SM_SPRITES = [
  'hunger', 'energy', 'fun', 'affection', 'paw', 'flame', 'litter', 'book', 'shop', 'gear', 'lock', 'share', 'star',
  'close', 'check', 'swap', 'info', 'chev', 'plus', 'edit', 'store', 'rotate',
  'update', 'refresh', 'download', 'verified', 'warn', 'new', 'menu-paw', 'pause', 'tier-common', 'tier-rare', 'tier-epic',
] as const;
export type LgSprite = (typeof LG_SPRITES)[number];
export type SmSprite = (typeof SM_SPRITES)[number];

/** Public assets resolve against the page (Vite base './'), so this also works from file:// and the APK. */
const BASE = import.meta.env.BASE_URL || './';
const spriteUrl = (size: 'lg' | 'sm', name: string): string => `${BASE}ui/icons/${size}/${name}.png`;
const imgTag = (cls: string, src: string): string => `<img class="${cls}" src="${src}" alt="" draggable="false" width="${cls.includes('px-pip') ? 13 : cls.includes('lg') ? 48 : 24}" height="${cls.includes('px-pip') ? 13 : cls.includes('lg') ? 48 : 24}">`;

/** Typed sprite helper: `sprite('lg', 'food-tuna')`. Returns an HTML string (use with `html:` or innerHTML). */
export function sprite(size: 'lg', name: LgSprite, extra?: string): string;
export function sprite(size: 'sm', name: SmSprite, extra?: string): string;
export function sprite(size: 'lg' | 'sm', name: string, extra = ''): string {
  return imgTag(`px-ico ${size}${extra ? ' ' + extra : ''}`, spriteUrl(size, name));
}
/** Ritual-star pip (13px). */
export const pip = (on: boolean): string => imgTag('px-pip', spriteUrl('sm', on ? 'pip-on' : 'pip-off'));

type IconSpec = { size: 'lg'; name: LgSprite } | { size: 'sm'; name: SmSprite };
const lg = (name: LgSprite): IconSpec => ({ size: 'lg', name });
const sm = (name: SmSprite): IconSpec => ({ size: 'sm', name });
/** Old inline-SVG keys -> sprites. `big` is the variant used when the caller asks for an oversized icon ('xl'). */
export const ICONS = {
  feed: lg('feed'), play: lg('play'), nap: lg('nap'), snap: lg('snap'), laser: lg('laser'),
  hunger: sm('hunger'), energy: sm('energy'), fun: sm('fun'), affection: sm('affection'),
  bolt: sm('energy'), ball: sm('fun'), heart: sm('affection'),
  paw: sm('paw'), coin: lg('coin'), flame: sm('flame'),
  book: sm('book'), cart: sm('shop'), shop: sm('shop'), gear: sm('gear'), trash: sm('litter'), litter: sm('litter'),
  share: sm('share'), lock: sm('lock'), check: sm('check'), close: sm('close'), swap: sm('swap'), info: sm('info'), star: sm('star'),
  chev: sm('chev'), plus: sm('plus'), edit: sm('edit'), store: sm('store'), rotate: sm('rotate'),
} as const satisfies Record<string, IconSpec>;
export type IconKey = keyof typeof ICONS;
const BIG: Partial<Record<IconKey, IconSpec>> = { flame: lg('flame'), paw: lg('coin'), edit: lg('edit'), store: lg('store'), rotate: lg('rotate') };

/** Render an icon by key. `cls` may contain 'xl' to request the large (48px) variant where one exists; other tokens are passed through. */
export const icon = (k: IconKey, cls = ''): string => {
  const toks = cls.split(/\s+/).filter(Boolean);
  const wantBig = toks.includes('xl');
  const spec = (wantBig && BIG[k]) || ICONS[k];
  const extra = toks.filter((t) => !['ico', 'lg', 'xl', 'big'].includes(t)).join(' ');
  return (sprite as (s: string, n: string, e?: string) => string)(spec.size, spec.name, extra);
};

export const pawIcon = (cls = ''): string => icon('paw', cls);
/** "12 [paw]" inline currency, for HTML we control. */
export const pawsText = (n: number | string): string => `${n}${pawIcon('inline')}`;

/** Short-lived message at the top of the screen. */
export function toast(msg: string, ms = 2600): void {
  const host = document.getElementById('toasts');
  if (!host) return;
  const t = h('div', { class: 'toast' }, msg);
  host.append(t);
  requestAnimationFrame(() => t.classList.add('in'));
  setTimeout(() => {
    t.classList.remove('in');
    setTimeout(() => t.remove(), 400);
  }, ms);
}

/** Pixel progress bar: `.bar` track + `i` fill (gold, or rose for bond/affection). The fill is hidden at 0%. */
export function setFill(fill: HTMLElement, frac: number): void {
  const f = Math.min(1, Math.max(0, frac));
  fill.style.setProperty('--p', String(f));
  fill.hidden = f <= 0.004;
}
export function fillBar(frac: number, rose = false, cls = ''): HTMLElement {
  const i = document.createElement('i');
  setFill(i, frac);
  const bar = h('div', { class: `bar${rose ? ' rose' : ''}${cls ? ' ' + cls : ''}` }, i);
  return bar;
}

export const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

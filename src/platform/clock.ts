/**
 * Virtual clock: real time plus a debug offset (fast-forward), plus optional
 * ?hour= / ?date= URL overrides so QA can see every time of day and season.
 */
const params = new URLSearchParams(location.search);
let offsetMs = 0;

function initialOffset(): number {
  const dateP = params.get('date'); // YYYY-MM-DD
  const hourP = params.get('hour'); // 0-23.99
  if (!dateP && !hourP) return 0;
  const real = new Date();
  const d = new Date(real);
  if (dateP) {
    const [y, m, da] = dateP.split('-').map(Number);
    if (y && m && da) d.setFullYear(y, m - 1, da);
  }
  if (hourP) {
    const h = parseFloat(hourP);
    if (isFinite(h)) d.setHours(Math.floor(h), Math.round((h % 1) * 60), 0, 0);
  }
  return d.getTime() - real.getTime();
}
offsetMs = initialOffset();

export const clock = {
  now(): number {
    return Date.now() + offsetMs;
  },
  date(): Date {
    return new Date(Date.now() + offsetMs);
  },
  advance(ms: number): void {
    offsetMs += ms;
  },
  /** Local hour as a float 0..24 */
  hour(): number {
    const d = clock.date();
    return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
  },
  dayKey(): string {
    return dayKeyOf(clock.date());
  },
};

export function dayKeyOf(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const da = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${da}`;
}

export function dayIndex(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return Math.floor(Date.UTC(y!, (m ?? 1) - 1, d ?? 1) / 86400000);
}

export function weekKey(d: Date): string {
  // Monday-based week id
  const t = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const day = (new Date(t).getUTCDay() + 6) % 7;
  return String(Math.floor((t / 86400000 - day) / 7));
}

export const queryFlag = (name: string): string | null => params.get(name);

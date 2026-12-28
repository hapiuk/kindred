import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';

let enabled = true;
export const setHapticsEnabled = (v: boolean): void => {
  enabled = v;
};

const native = (): boolean => Capacitor.isNativePlatform();
const vib = (p: number | number[]): void => {
  try {
    navigator.vibrate?.(p);
  } catch {
    /* ignore */
  }
};

export const haptics = {
  tick(): void {
    if (!enabled) return;
    if (native()) void Haptics.impact({ style: ImpactStyle.Light }).catch(() => undefined);
    else vib(8);
  },
  soft(): void {
    if (!enabled) return;
    if (native()) void Haptics.impact({ style: ImpactStyle.Light }).catch(() => undefined);
    else vib(5);
  },
  medium(): void {
    if (!enabled) return;
    if (native()) void Haptics.impact({ style: ImpactStyle.Medium }).catch(() => undefined);
    else vib(18);
  },
  success(): void {
    if (!enabled) return;
    if (native()) void Haptics.notification({ type: NotificationType.Success }).catch(() => undefined);
    else vib([12, 40, 12]);
  },
  /** Celebration burst for level-ups. */
  burst(): void {
    if (!enabled) return;
    if (native()) {
      void Haptics.notification({ type: NotificationType.Success }).catch(() => undefined);
      [120, 240, 360].forEach((d) =>
        setTimeout(() => void Haptics.impact({ style: ImpactStyle.Medium }).catch(() => undefined), d),
      );
    } else vib([20, 40, 20, 40, 40, 60, 60]);
  },
};

import { Capacitor } from '@capacitor/core';
import { LocalNotifications, type LocalNotificationSchema } from '@capacitor/local-notifications';

// ---------------------------------------------------------------------------------------------
// Gentle, optional local-notification reminders. Nothing here is mandatory: the copy is soft,
// the reminders are few and far between, and the whole feature can be switched off in Settings.
// ---------------------------------------------------------------------------------------------

/** Android notification channel id. Created lazily; keeps the reminders named warmly in system settings. */
const CHANNEL_ID = 'kindred-reminders';
/** White-on-transparent silhouette (Android small icons must be a monochrome alpha mask). */
const SMALL_ICON = 'ic_stat_kindred';
/** Full-colour portrait for the expanded / large notification icon. */
const LARGE_ICON = 'ic_stat_kindred_large';

let enabled = true;
export const setNotificationsEnabled = (v: boolean): void => {
  enabled = v;
};

const native = (): boolean => Capacitor.isNativePlatform();

/** A soft, warm notification channel. Repeated creation is a no-op on Android. */
async function ensureChannel(): Promise<void> {
  if (!native()) return;
  await LocalNotifications.createChannel({
    id: CHANNEL_ID,
    name: 'Gentle reminders',
    description: 'A soft little hello from your pet, every now and then.',
    importance: 3,
  });
}

/**
 * Ask for permission to show notifications (Android 13+ maps this to POST_NOTIFICATIONS).
 * Only actually prompts the user when the OS has not already decided (`display === 'prompt'`),
 * so calling this again later can never re-open a prompt the user already answered.
 */
export async function requestPermission(): Promise<boolean> {
  if (!native()) return false;
  try {
    const status = await LocalNotifications.checkPermissions();
    if (status.display !== 'prompt') return status.display === 'granted';
    const asked = await LocalNotifications.requestPermissions();
    return asked.display === 'granted';
  } catch {
    return false;
  }
}

/** A date `dayOffset` days from now at `hour:minute` local time. */
function at(dayOffset: number, hour: number, minute: number): Date {
  const d = new Date();
  d.setDate(d.getDate() + dayOffset);
  d.setHours(hour, minute, 0, 0);
  return d;
}

function remindersFor(name: string): LocalNotificationSchema[] {
  const base = {
    smallIcon: SMALL_ICON,
    largeIcon: LARGE_ICON,
    channelId: CHANNEL_ID,
    autoCancel: true,
    // Inexact alarms keep these feeling like a nudge rather than a summons, and avoid
    // the exact-alarm permission prompt Android 12+ would otherwise raise.
    isExactNotification: false,
  } as const;
  return [
    { ...base, id: 1, title: `${name} is hungry`, body: 'The food bowl is looking a little empty — just a gentle nudge, nothing more.', schedule: { at: at(1, 18, 30) } },
    { ...base, id: 2, title: `${name} misses you`, body: 'Come say hello whenever you have a moment. A quick cuddle means the world.', schedule: { at: at(2, 10, 30) } },
    { ...base, id: 3, title: 'A photo for the Memory Book', body: `Snap a sweet moment of ${name} today — the scrapbook would love it.`, schedule: { at: at(3, 15, 0) } },
    { ...base, id: 5, title: `${name} left you a “special” gift`, body: 'Something fragrant may be waiting for you in the living room. Come and admire it (we are so sorry).', schedule: { at: at(2, 17, 45) } },
    { ...base, id: 4, title: `${name} says hello`, body: 'Just a little hello from your furry friend. They were thinking of you.', schedule: { at: at(4, 19, 0) } },
  ];
}

/** Post a few gentle reminders using the active pet's name. Safe to call again; ids are fixed so it replaces, never duplicates. */
export async function schedule(name: string): Promise<void> {
  if (!enabled || !native()) return;
  try {
    await ensureChannel();
    await LocalNotifications.schedule({ notifications: remindersFor(name) });
  } catch {
    /* ignore */
  }
}

/** Remove every pending reminder (and clear any still on screen). */
export async function cancelAll(): Promise<void> {
  if (!native()) return;
  try {
    await LocalNotifications.cancelAll();
    await LocalNotifications.removeAllDeliveredNotifications();
  } catch {
    /* ignore */
  }
}

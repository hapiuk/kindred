import { registerPlugin } from '@capacitor/core';

export interface AppInfo {
  versionCode: number;
  versionName: string;
  appId: string;
}

export interface LatestManifest {
  versionCode: number;
  versionName: string;
  apkUrl: string;
  apkSize: number;
  sha256: string;
  releaseNotes: string;
  publishedAt: string;
}

export interface UpdateProgress {
  receivedBytes: number;
  totalBytes: number;
  percent: number;
}

interface AppUpdaterPlugin {
  getAppInfo(): Promise<AppInfo>;
  fetchManifest(options: { url: string }): Promise<{ data: string }>;
  isInstallPermissionGranted(): Promise<{ granted: boolean }>;
  requestInstallPermission(): Promise<{ granted: boolean }>;
  downloadAndInstall(options: { url: string; sha256: string }): Promise<{ started: boolean }>;
  addListener(eventName: 'updateProgress', listener: (progress: UpdateProgress) => void): Promise<{ remove: () => Promise<void> }>;
}

/**
 * Dev-only fake plugin for UI QA in a desktop browser: `?updatemock=available|uptodate|offline|fail|sha|perm`.
 * Compiled out of production builds (MODE is 'production' there, even when NODE_ENV=development is exported).
 */
function makeMock(mode: string): AppUpdaterPlugin {
  const listeners = new Set<(p: UpdateProgress) => void>();
  const manifest: LatestManifest = {
    versionCode: 99999999, versionName: '9.9.9', apkUrl: 'https://example.invalid/Kindred.apk', apkSize: 47_185_920,
    sha256: 'a'.repeat(64), releaseNotes: 'Binky can nap on the sofa now.\nYou can move the furniture around.\nA few little fixes.', publishedAt: '2026-12-25T00:00:00Z',
  };
  let permission = mode !== 'perm';
  let asked = 0;
  return {
    async getAppInfo() { return { versionCode: 1, versionName: '0.3.0', appId: 'dev.hapitech.kindred.minka' }; },
    async fetchManifest() {
      if (mode === 'offline') throw new Error('Unable to resolve host');
      return { data: JSON.stringify(mode === 'uptodate' ? { ...manifest, versionCode: 1, versionName: '0.3.0' } : manifest) };
    },
    async isInstallPermissionGranted() { return { granted: permission }; },
    async requestInstallPermission() { if (++asked > 1) permission = true; return { granted: false }; },
    async downloadAndInstall() {
      const total = manifest.apkSize;
      for (let i = 0; i <= 20; i++) {
        await new Promise((r) => setTimeout(r, 250));
        if (mode === 'fail' && i === 9) throw new Error('timeout');
        listeners.forEach((l) => l({ receivedBytes: Math.round((total * i) / 20), totalBytes: total, percent: (i / 20) * 100 }));
      }
      if (mode === 'sha') throw new Error('SHA-256 mismatch');
      await new Promise((r) => setTimeout(r, 900));
      return { started: true };
    },
    async addListener(_e, l) { listeners.add(l); return { remove: async () => { listeners.delete(l); } }; },
  };
}
const mockMode = import.meta.env.MODE === 'development' ? new URLSearchParams(location.search).get('updatemock') : null;
export const AppUpdater: AppUpdaterPlugin = mockMode ? makeMock(mockMode) : registerPlugin<AppUpdaterPlugin>('AppUpdater');

// Base URL the app polls for `latest-<channel>.json` (and from which it downloads
// the APK named by that manifest's `apkUrl`). Point this at your PUBLIC endpoint:
//   VPS (recommended):  e.g. 'https://hapitech.dev/kindred/updates'
//   GitHub (public repo): 'https://github.com/OWNER/REPO/releases/latest/download'
// A private GitHub repo has no auth-free URL, so serve via the VPS.
export const UPDATE_BASE_URL = 'https://hapitech.dev/kindred/updates';

export interface CheckForUpdateResult {
  hasUpdate: boolean;
  currentVersionCode: number;
  /** Human version of the running build (e.g. "0.3.0"); empty when unavailable (browser dev). */
  currentVersionName?: string;
  /** True when the failure looks like a connectivity problem (as opposed to a bad manifest). */
  offline?: boolean;
  manifest?: LatestManifest;
  error?: string;
}

function isManifest(value: unknown): value is LatestManifest {
  if (!value || typeof value !== 'object') return false;
  const manifest = value as Partial<LatestManifest>;
  return Number.isFinite(manifest.versionCode)
    && typeof manifest.versionName === 'string'
    && typeof manifest.apkUrl === 'string'
    && manifest.apkUrl.startsWith('https://')
    && Number.isFinite(manifest.apkSize)
    && typeof manifest.sha256 === 'string'
    && /^[a-f0-9]{64}$/.test(manifest.sha256)
    && typeof manifest.releaseNotes === 'string'
    && typeof manifest.publishedAt === 'string';
}

export async function checkForUpdate(): Promise<CheckForUpdateResult> {
  let currentVersionCode = 0;
  let currentVersionName = '';
  try {
    const info = await AppUpdater.getAppInfo();
    currentVersionCode = info.versionCode;
    currentVersionName = info.versionName;
    const channel = info.appId.slice(info.appId.lastIndexOf('.') + 1);
    if (!channel) return { hasUpdate: false, currentVersionCode, currentVersionName, error: 'App channel is unavailable.' };
    const url = `${UPDATE_BASE_URL}/latest-${encodeURIComponent(channel)}.json`;
    const { data } = await AppUpdater.fetchManifest({ url });
    const parsed: unknown = JSON.parse(data);
    if (!isManifest(parsed)) return { hasUpdate: false, currentVersionCode, currentVersionName, error: 'Update manifest is invalid.' };
    return { hasUpdate: parsed.versionCode > currentVersionCode, currentVersionCode, currentVersionName, manifest: parsed };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unable to check for updates.';
    return {
      hasUpdate: false,
      currentVersionCode,
      currentVersionName,
      error: message,
      offline: /network|timeout|timed out|unable to resolve|unknownhost|connect|offline|failed to fetch/i.test(message),
    };
  }
}

export async function applyUpdate(
  manifest: LatestManifest,
  onProgress?: (progress: UpdateProgress) => void,
): Promise<{ started: boolean }> {
  const listener = onProgress
    ? await AppUpdater.addListener('updateProgress', onProgress)
    : undefined;
  try {
    let { granted } = await AppUpdater.isInstallPermissionGranted();
    if (!granted) {
      await AppUpdater.requestInstallPermission();
      ({ granted } = await AppUpdater.isInstallPermissionGranted());
    }
    if (!granted) return { started: false };
    return await AppUpdater.downloadAndInstall({ url: manifest.apkUrl, sha256: manifest.sha256 });
  } finally {
    await listener?.remove();
  }
}

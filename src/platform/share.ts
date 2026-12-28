import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

function dataUrlToBlob(dataUrl: string): Blob {
  const [head, b64] = dataUrl.split(',');
  const mime = /data:([^;]+)/.exec(head ?? '')?.[1] ?? 'image/png';
  const bin = atob(b64 ?? '');
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

export function downloadDataUrl(dataUrl: string, filename: string): void {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Returns true if a share sheet/download was triggered. */
export async function shareImage(dataUrl: string, filename: string, text: string): Promise<boolean> {
  try {
    if (Capacitor.isNativePlatform()) {
      const b64 = dataUrl.split(',')[1] ?? '';
      const written = await Filesystem.writeFile({
        path: filename,
        data: b64,
        directory: Directory.Cache,
      });
      await Share.share({ title: 'Kindred moment', text, files: [written.uri], dialogTitle: 'Share this moment' });
      return true;
    }
    const blob = dataUrlToBlob(dataUrl);
    const file = new File([blob], filename, { type: blob.type });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], text, title: 'Kindred moment' });
      return true;
    }
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') return false;
    console.warn('[kindred] share failed, falling back to download', e);
  }
  downloadDataUrl(dataUrl, filename);
  return true;
}

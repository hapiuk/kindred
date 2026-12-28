import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'dev.hapitech.kindred.app',
  appName: 'Kindred',
  webDir: 'dist',
  android: {
    backgroundColor: '#FFF6EC',
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;

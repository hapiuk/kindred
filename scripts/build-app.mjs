import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const debug = args.includes('--debug');
const skipWeb = args.includes('--skip-web');
// One app, the same for everyone; cats arrive as packs. `app` is what new customers install. `minka` and `binky` are the
// first two phones: identical contents under the application id they were installed with, so they update in place.
const CHANNELS = { app: 'dev.hapitech.kindred.app', minka: 'dev.hapitech.kindred.minka', binky: 'dev.hapitech.kindred.binky' };
const channel = args.find((arg) => !arg.startsWith('--'));
if (!Object.hasOwn(CHANNELS, channel ?? '')) {
  console.error('Usage: npm run app:build -- <app|minka|binky> [--debug] [--skip-web]');
  process.exit(2);
}

// Project-local toolchain environment (mirrors scripts/env.sh) so the script works without sourcing it.
{
  const c = (p) => path.join(root, '.cache', p);
  const sdk = path.join(root, '.tools', 'android-sdk');
  const jdk = path.join(root, '.tools', 'jdk');
  const bt = fs.existsSync(path.join(sdk, 'build-tools')) ? fs.readdirSync(path.join(sdk, 'build-tools')).sort().pop() : '';
  const toolEnv = {
    TMPDIR: c('tmp'), JAVA_HOME: jdk, ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk,
    GRADLE_USER_HOME: c('gradle'), ANDROID_USER_HOME: c('android-user'),
    JAVA_TOOL_OPTIONS: `-Duser.home=${c('home')}`, NODE_ENV: 'development', npm_config_cache: c('npm'),
  };
  delete process.env.ANDROID_SDK_HOME; // AGP rejects it alongside ANDROID_USER_HOME
  for (const [k, v] of Object.entries(toolEnv)) if (!process.env[k] || k === 'NODE_ENV' || k === 'npm_config_cache') process.env[k] = v;
  for (const d of ['tmp', 'gradle', 'android-user', 'config', 'state', 'home', 'capacitor']) fs.mkdirSync(c(d), { recursive: true });
  process.env.PATH = [path.join(jdk, 'bin'), path.join(sdk, 'cmdline-tools', 'latest', 'bin'), path.join(sdk, 'platform-tools'), bt && path.join(sdk, 'build-tools', bt), process.env.PATH].filter(Boolean).join(path.delimiter);
}
const run = (cmd, argv, options = {}) => {
  const { env = {}, ...rest } = options;
  return execFileSync(cmd, argv, { cwd: root, stdio: 'inherit', ...rest, env: { ...process.env, CAPACITOR_HOME: path.join(root, '.cache', 'capacitor'), XDG_CONFIG_HOME: path.join(root, '.cache', 'config'), XDG_STATE_HOME: path.join(root, '.cache', 'state'), ...env } });
};
const runAt = (cwd, cmd, argv, options = {}) => {
  const { env = {}, ...rest } = options;
  return execFileSync(cmd, argv, { cwd, stdio: 'inherit', ...rest, env: { ...process.env, CAPACITOR_HOME: path.join(root, '.cache', 'capacitor'), XDG_CONFIG_HOME: path.join(root, '.cache', 'config'), XDG_STATE_HOME: path.join(root, '.cache', 'state'), ...env } });
};
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const mkdir = (dir) => fs.mkdirSync(dir, { recursive: true });
const remove = (p) => fs.rmSync(p, { recursive: true, force: true });

const pkg = readJson(path.join(root, 'package.json'));
const appId = CHANNELS[channel];
const appName = 'Kindred';
const version = pkg.version || '0.1.0';
const versionCode = Math.max(1, Math.floor(Date.now() / 1000) - 1_700_000_000);
const cream = '#1E1B2E'; // icon and splash background: the title screen's ink

const configPath = path.join(root, 'capacitor.config.ts');
let config = fs.readFileSync(configPath, 'utf8');
config = config.replace(/appId:\s*(['"]).*?\1/, `appId: '${appId}'`).replace(/appName:\s*(['"]).*?\1/, `appName: '${appName.replaceAll("'", "\\'")}'`);
fs.writeFileSync(configPath, config);

const appGradle = path.join(root, 'android', 'app', 'build.gradle');
if (!fs.existsSync(appGradle)) throw new Error('android/ is missing; run npx cap add android first.');
let appGradleText = fs.readFileSync(appGradle, 'utf8');
appGradleText = appGradleText.replace(/applicationId\s+["'][^"']+["']/, `applicationId "${appId}"`)
  .replace(/versionCode\s+\d+/, `versionCode ${versionCode}`)
  .replace(/versionName\s+["'][^"']+["']/, `versionName "${version}"`);
fs.writeFileSync(appGradle, appGradleText);
const stringsPath = path.join(root, 'android', 'app', 'src', 'main', 'res', 'values', 'strings.xml');
let strings = fs.readFileSync(stringsPath, 'utf8');
strings = strings.replace(/(<string name="app_name">)[\s\S]*?(<\/string>)/, `$1${appName.replaceAll('&', '&amp;')}$2`)
  .replace(/(<string name="title_activity_main">)[\s\S]*?(<\/string>)/, `$1${appName.replaceAll('&', '&amp;')}$2`)
  .replace(/(<string name="package_name">)[\s\S]*?(<\/string>)/, `$1${appId}$2`)
  .replace(/(<string name="custom_url_scheme">)[\s\S]*?(<\/string>)/, `$1${appId}$2`);
fs.writeFileSync(stringsPath, strings);

const resources = path.join(root, 'android', 'app', 'src', 'main', 'res');
const density = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
const splashDensity = { mdpi: 320, hdpi: 480, xhdpi: 640, xxhdpi: 960, xxxhdpi: 1280 };
const iconSource = path.join(root, 'assets', 'app', 'icon.png'); // the title screen's paw; no particular cat
const createIcon = (size, output) => {
  const py = `from PIL import Image, ImageChops\nimport sys\nim=Image.open(sys.argv[1]).convert('RGBA')\n# Trim transparent and near-white background; retain a modest margin around the visible pet.\na=im.getchannel('A')\nwhite=Image.new('RGBA',im.size,(255,255,255,255))\nd=ImageChops.difference(im,white).convert('RGB').convert('L').point(lambda x: 255 if x>20 else 0)\nmask=ImageChops.lighter(a,d)\nb=mask.getbbox() or (0,0,*im.size)\nl,t,r,bm=b; w=r-l; h=bm-t; pad=int(max(w,h)*0.12); l=max(0,l-pad); t=max(0,t-pad); r=min(im.width,r+pad); bm=min(im.height,bm+pad)\nim=im.crop((l,t,r,bm)); side=max(im.size); canvas=Image.new('RGBA',(side,side),(0,0,0,0)); canvas.alpha_composite(im,((side-im.width)//2,(side-im.height)//2)); canvas=canvas.resize((int(sys.argv[3]),int(sys.argv[3])),Image.Resampling.LANCZOS); canvas.save(sys.argv[2])`;
  run('python3', ['-c', py, iconSource, output, String(size)]);
};
// Notification icons. The small status-bar icon must be a white-on-transparent silhouette; the
// large/content icon is the full-colour portrait. Both derive from the transparent portrait
// (falling back to icon.png), so the mask is the pet's real silhouette even for opaque sources.
const notifSource = iconSource;
const createNotifIcon = (size, output, silhouette) => {
  const py = `from PIL import Image, ImageChops\nimport sys\nim=Image.open(sys.argv[1]).convert('RGBA')\na=im.getchannel('A')\nif a.getextrema()[0] < 250:\n    mask=a\nelse:\n    white=Image.new('RGBA',im.size,(255,255,255,255))\n    mask=ImageChops.difference(im,white).convert('RGB').convert('L').point(lambda x: 255 if x>24 else 0)\nb=mask.getbbox() or (0,0,*im.size)\nl,t,r,bm=b; w=r-l; h=bm-t; pad=int(max(w,h)*0.12); l=max(0,l-pad); t=max(0,t-pad); r=min(im.width,r+pad); bm=min(im.height,bm+pad)\nmask=mask.crop((l,t,r,bm)); im=im.crop((l,t,r,bm)); side=max(mask.size)\ndef pad(x):\n    c=Image.new(x.mode,(side,side),0); c.paste(x,((side-x.width)//2,(side-x.height)//2)); return c\nmask=pad(mask).resize((int(sys.argv[3]),int(sys.argv[3])),Image.Resampling.LANCZOS)\nif sys.argv[4]=='silhouette':\n    solid=Image.new('L',mask.size,255)\n    out=Image.merge('RGBA',(solid,solid,solid,mask))\nelse:\n    out=pad(im).resize((int(sys.argv[3]),int(sys.argv[3])),Image.Resampling.LANCZOS)\nout.save(sys.argv[2])`;
  run('python3', ['-c', py, notifSource, output, String(size), silhouette ? 'silhouette' : 'full']);
};
const xml = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", "\\'");
for (const [d, size] of Object.entries(density)) {
  const folder = path.join(resources, `mipmap-${d}`); mkdir(folder);
  createIcon(size, path.join(folder, 'ic_launcher.png'));
  createIcon(size, path.join(folder, 'ic_launcher_round.png'));
  const adaptive = path.join(folder, 'ic_launcher_foreground.png');
  createIcon(Math.round(size * 1.5), adaptive);
  fs.rmSync(path.join(folder, 'ic_launcher_foreground.xml'), { force: true });
  for (const name of ['ic_launcher.xml', 'ic_launcher_round.xml']) fs.rmSync(path.join(folder, name), { force: true });
}
const adaptiveAny = path.join(resources, 'mipmap-anydpi-v26');
mkdir(adaptiveAny);
const foregroundRes = path.join(resources, 'drawable-v24', 'ic_launcher_foreground.xml');
fs.rmSync(foregroundRes, { force: true });
const foregroundDensity = path.join(resources, 'mipmap-xxxhdpi', 'ic_launcher_foreground.png');
for (const name of ['ic_launcher.xml', 'ic_launcher_round.xml']) {
  fs.writeFileSync(path.join(adaptiveAny, name), `<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android"><background android:drawable="@color/ic_launcher_background"/><foreground android:drawable="@drawable/ic_launcher_foreground"/></adaptive-icon>\n`);
}
const foregroundImage = path.join(resources, 'drawable-xxxhdpi');
mkdir(foregroundImage);
createIcon(288, path.join(foregroundImage, 'ic_launcher_foreground.png'));
const colorsPath = path.join(resources, 'values', 'colors.xml');
let colors = fs.existsSync(colorsPath) ? fs.readFileSync(colorsPath, 'utf8') : '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n</resources>\n';
colors = colors.replace(/\s*<color name="ic_launcher_background">[\s\S]*?<\/color>/, '');
const generatedColor = path.join(resources, 'values', 'ic_launcher_background.xml');
fs.writeFileSync(generatedColor, `<?xml version="1.0" encoding="utf-8"?>\n<resources><color name="ic_launcher_background">${xml(cream)}</color></resources>\n`);
fs.writeFileSync(colorsPath, colors);
for (const [d, size] of Object.entries(splashDensity)) {
  const folder = path.join(resources, `drawable-${d}`); mkdir(folder);
  const dest = path.join(folder, 'splash.png');
  createIcon(Math.round(size * 0.58), dest);
  const wrapper = path.join(folder, 'splash_background.xml');
  fs.writeFileSync(wrapper, `<?xml version="1.0" encoding="utf-8"?>\n<layer-list xmlns:android="http://schemas.android.com/apk/res/android"><item android:drawable="@color/ic_launcher_background"/><item><bitmap android:gravity="center" android:src="@drawable/splash"/></item></layer-list>\n`);
}
const defaultSplash = path.join(resources, 'drawable');
mkdir(defaultSplash);
createIcon(480, path.join(defaultSplash, 'splash.png'));
fs.writeFileSync(path.join(defaultSplash, 'splash_background.xml'), `<?xml version="1.0" encoding="utf-8"?>\n<layer-list xmlns:android="http://schemas.android.com/apk/res/android"><item android:drawable="@color/ic_launcher_background"/><item><bitmap android:gravity="center" android:src="@drawable/splash"/></item></layer-list>\n`);

// Notification icons (referenced by resource name from src/platform/notifications.ts).
const notifDir = path.join(resources, 'drawable-nodpi');
mkdir(notifDir);
createNotifIcon(192, path.join(notifDir, 'ic_stat_kindred.png'), true);
createNotifIcon(288, path.join(notifDir, 'ic_stat_kindred_large.png'), false);

if (!skipWeb) run('npm', ['run', 'build']);
if (fs.existsSync(path.join(root, 'dist', 'pets'))) throw new Error('dist/ contains cats. The app must ship without any.');
if (!fs.existsSync(path.join(root, 'dist'))) {
  mkdir(path.join(root, 'dist'));
  fs.writeFileSync(path.join(root, 'dist', 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Kindred</title></head><body><main>Kindred Android shell validation placeholder</main></body></html>\n');
}
run('npx', ['cap', 'sync', 'android']);
const keystore = path.join(root, '.keys', 'kindred-release.keystore');
const properties = path.join(root, '.keys', 'keystore.properties');
mkdir(path.dirname(keystore));
if (!debug && !fs.existsSync(keystore)) {
  // A new key means installed apps can never be updated again, so making one must be asked for by name.
  if (!args.includes('--new-release-key')) throw new Error(`No release key at ${keystore}. Copy the existing one here. Only a brand new project should pass --new-release-key.`);
  const storePassword = process.env.KINDRED_STORE_PASSWORD || `Kindred-${Math.random().toString(36).slice(2)}-${Date.now()}`;
  const keyPassword = process.env.KINDRED_KEY_PASSWORD || storePassword;
  run(path.join(root, '.tools', 'jdk', 'bin', 'keytool'), ['-genkeypair', '-keystore', keystore, '-storepass', storePassword, '-keypass', keyPassword, '-alias', 'kindred', '-keyalg', 'RSA', '-keysize', '3072', '-validity', '10000', '-dname', 'CN=Kindred, OU=Kindred, O=Hapitech, L=London, ST=London, C=GB']);
  fs.writeFileSync(properties, `storeFile=${keystore}\nstorePassword=${storePassword}\nkeyAlias=kindred\nkeyPassword=${keyPassword}\n`, { mode: 0o600 });
}
const gradle = path.join(root, 'android', 'gradlew');
const task = debug ? 'assembleDebug' : 'assembleRelease';
runAt(path.join(root, 'android'), gradle, [task, '--no-daemon', '-Djava.io.tmpdir=' + path.join(root, '.cache', 'tmp')]);
const variant = debug ? 'debug' : 'release';
const builtApk = path.join(root, 'android', 'app', 'build', 'outputs', 'apk', variant, `app-${variant}.apk`);
const outputDir = path.join(root, 'dist-apk'); mkdir(outputDir);
const outPath = path.join(outputDir, `Kindred-${channel}-${version}${debug ? '-debug' : ''}.apk`);
fs.copyFileSync(builtApk, outPath);
const size = fs.statSync(outPath).size;
console.log(`APK: ${outPath}\nSize: ${(size / 1024 / 1024).toFixed(2)} MiB\nApp ID: ${appId}`);
const buildToolsDir = fs.readdirSync(path.join(root, '.tools', 'android-sdk', 'build-tools')).sort().at(-1);
if (!buildToolsDir) throw new Error('Android build-tools are not installed. Run npm run setup:android.');
const buildTools = path.join(root, '.tools', 'android-sdk', 'build-tools', buildToolsDir);
run(path.join(buildTools, 'apksigner'), ['verify', '--print-certs', outPath]);
run(path.join(buildTools, 'aapt2'), ['dump', 'badging', outPath]);
try {
  const adb = path.join(root, '.tools', 'android-sdk', 'platform-tools', 'adb');
  const devices = execFileSync(adb, ['devices'], { cwd: root, encoding: 'utf8' });
  const attached = devices.split('\n').slice(1).filter((line) => line.trim() && !line.includes('offline'));
  console.log(attached.length ? `ADB devices detected (not installed):\n${attached.join('\n')}` : 'ADB: no attached devices');
} catch (error) { console.log(`ADB device check skipped: ${error.message}`); }

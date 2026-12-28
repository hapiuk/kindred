package dev.hapitech.kindred;

import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {

    private static final int TIMEOUT_MS = 30_000;
    private static final int MAX_REDIRECTS = 10;
    private static final long PROGRESS_INTERVAL_MS = 100;
    private static final long PROGRESS_INTERVAL_BYTES = 256 * 1024;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void getAppInfo(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("versionCode", BuildConfig.VERSION_CODE);
        ret.put("versionName", BuildConfig.VERSION_NAME);
        ret.put("appId", getContext().getPackageName());
        call.resolve(ret);
    }

    @PluginMethod
    public void fetchManifest(PluginCall call) {
        final String url = call.getString("url");
        if (url == null || url.isEmpty()) {
            call.reject("Missing url");
            return;
        }
        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                conn = openConnection(url);
                try (InputStream in = conn.getInputStream()) {
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        out.write(buf, 0, n);
                    }
                    JSObject ret = new JSObject();
                    ret.put("data", new String(out.toByteArray(), StandardCharsets.UTF_8));
                    call.resolve(ret);
                }
            } catch (Exception e) {
                call.reject("fetchManifest failed: " + e.getMessage(), e);
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    @PluginMethod
    public void isInstallPermissionGranted(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", canInstall());
        call.resolve(ret);
    }

    @PluginMethod
    public void requestInstallPermission(PluginCall call) {
        try {
            Intent intent = new Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + getContext().getPackageName())
            );
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (getActivity() != null) {
                getActivity().startActivity(intent);
            } else {
                getContext().startActivity(intent);
            }
        } catch (Exception e) {
            call.reject("Unable to open install settings: " + e.getMessage(), e);
            return;
        }
        JSObject ret = new JSObject();
        ret.put("granted", canInstall());
        call.resolve(ret);
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        final String url = call.getString("url");
        final String sha256 = call.getString("sha256");
        if (url == null || url.isEmpty()) {
            call.reject("Missing url");
            return;
        }
        if (sha256 == null || sha256.isEmpty()) {
            call.reject("Missing sha256");
            return;
        }
        executor.execute(() -> {
            File apk = new File(getContext().getFilesDir(), "update/app-update.apk");
            HttpURLConnection conn = null;
            try {
                File dir = apk.getParentFile();
                if (dir != null && !dir.exists() && !dir.mkdirs() && !dir.exists()) {
                    throw new IOException("Cannot create directory " + dir);
                }
                if (apk.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    apk.delete();
                }

                conn = openConnection(url);
                final long total = conn.getContentLengthLong();
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                long received = 0;
                long lastEmitTime = 0;
                long lastEmitBytes = 0;

                try (InputStream in = conn.getInputStream(); OutputStream out = new FileOutputStream(apk)) {
                    byte[] buf = new byte[32 * 1024];
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        out.write(buf, 0, n);
                        digest.update(buf, 0, n);
                        received += n;
                        long now = System.currentTimeMillis();
                        if (now - lastEmitTime >= PROGRESS_INTERVAL_MS || received - lastEmitBytes >= PROGRESS_INTERVAL_BYTES) {
                            emitProgress(received, total);
                            lastEmitTime = now;
                            lastEmitBytes = received;
                        }
                    }
                    out.flush();
                }
                emitProgress(received, total);

                String actual = toHex(digest.digest());
                if (!actual.equalsIgnoreCase(sha256.trim())) {
                    //noinspection ResultOfMethodCallIgnored
                    apk.delete();
                    call.reject("SHA-256 mismatch");
                    return;
                }

                launchInstall(apk);
                JSObject ret = new JSObject();
                ret.put("started", true);
                call.resolve(ret);
            } catch (Exception e) {
                //noinspection ResultOfMethodCallIgnored
                apk.delete();
                call.reject("downloadAndInstall failed: " + e.getMessage(), e);
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        executor.shutdown();
        super.handleOnDestroy();
    }

    private boolean canInstall() {
        return getContext().getPackageManager().canRequestPackageInstalls();
    }

    private void emitProgress(long received, long total) {
        JSObject p = new JSObject();
        p.put("receivedBytes", received);
        p.put("totalBytes", total);
        int percent = total > 0 ? (int) Math.min(100L, (received * 100L) / total) : -1;
        p.put("percent", percent);
        notifyListeners("updateProgress", p);
    }

    private void launchInstall(File apk) {
        Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        getContext().startActivity(intent);
    }

    /** Opens a GET connection, following redirects manually (also across http/https), and verifies a 2xx response. */
    private HttpURLConnection openConnection(String urlString) throws IOException {
        String current = urlString;
        for (int i = 0; i <= MAX_REDIRECTS; i++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(TIMEOUT_MS);
            conn.setReadTimeout(TIMEOUT_MS);
            conn.setInstanceFollowRedirects(false);
            conn.setRequestProperty("Accept-Encoding", "identity");
            int code = conn.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                if (location == null) {
                    throw new IOException("Redirect (" + code + ") without Location from " + current);
                }
                current = new URL(new URL(current), location).toString();
                continue;
            }
            if (code < 200 || code >= 300) {
                conn.disconnect();
                throw new IOException("HTTP " + code + " for " + current);
            }
            return conn;
        }
        throw new IOException("Too many redirects for " + urlString);
    }

    private static String toHex(byte[] bytes) {
        char[] hex = "0123456789abcdef".toCharArray();
        char[] out = new char[bytes.length * 2];
        for (int i = 0; i < bytes.length; i++) {
            int v = bytes[i] & 0xff;
            out[i * 2] = hex[v >>> 4];
            out[i * 2 + 1] = hex[v & 0x0f];
        }
        return new String(out);
    }
}

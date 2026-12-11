package ke.skulks.toolbox;

import android.app.Activity;
import android.app.ActivityManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.FeatureInfo;
import android.content.pm.InstallSourceInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Point;
import android.graphics.Rect;
import android.hardware.Sensor;
import android.hardware.SensorManager;
import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CameraMetadata;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Debug;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.os.StatFs;
import android.os.storage.StorageManager;
import android.app.usage.StorageStatsManager;
import android.os.storage.StorageVolume;
import android.provider.Settings;
import android.telephony.TelephonyManager;
import android.text.TextUtils;
import android.util.Base64;
import android.util.Range;
import android.util.SizeF;
import android.view.Display;
import android.view.DisplayCutout;
import android.hardware.display.DisplayManager;
import android.view.Surface;
import android.view.View;
import android.view.WindowInsets;
import androidx.activity.result.ActivityResult;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.FileReader;
import java.io.OutputStream;
import java.lang.reflect.Method;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.Security;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Read-only Android device inspector + exact system-settings deep links for This Phone.
 * Never collects IMEI, serial numbers, phone numbers or MAC addresses, and never simulates restricted toggles.
 */
@CapacitorPlugin(name = "StbDevice")
public class StbDevicePlugin extends Plugin {
    private static final int MAX_SAVE_BYTES = 24 * 1024 * 1024;
    private static final int MAX_SHARE_FILE_BYTES = 16 * 1024 * 1024;
    private static final int MAX_TEXT_PAYLOAD_CHARS = 100_000;
    private static final int MAX_SHARED_INTENT_CHARS = 20_000;
    private static final long SHARED_CACHE_TTL_MS = 24L * 60 * 60 * 1000;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private static final Object SHARE_LOCK = new Object();
    @Nullable private static StbDevicePlugin activeInstance;
    @Nullable private static JSObject pendingSharedPayload;

    @Override
    public void load() {
        super.load();
        activeInstance = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) activeInstance = null;
        executor.shutdownNow();
        super.handleOnDestroy();
    }

    // ---------------------------------------------------------------------
    // Share-to-STB text handoff (ACTION_SEND text/plain). Treated as untrusted data:
    // capped, never auto-opened, never resolved as an EXTRA_STREAM URI.
    // ---------------------------------------------------------------------

    public static void enqueueSharedIntent(@Nullable Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        String type = intent.getType();
        if (type != null && !type.toLowerCase(Locale.ROOT).startsWith("text/")) return;
        CharSequence raw = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        if (raw == null) return;
        String text = raw.toString().replace("\r\n", "\n").replace('\r', '\n').trim();
        if (text.isEmpty()) return;
        if (text.length() > MAX_SHARED_INTENT_CHARS) text = text.substring(0, MAX_SHARED_INTENT_CHARS);
        CharSequence subjectSeq = intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT);
        String title = subjectSeq != null ? subjectSeq.toString().trim() : "";
        if (title.length() > 160) title = title.substring(0, 160);

        JSObject payload = new JSObject();
        payload.put("text", text);
        payload.put("title", title);
        payload.put("receivedAt", System.currentTimeMillis());
        StbDevicePlugin target;
        synchronized (SHARE_LOCK) {
            pendingSharedPayload = payload;
            target = activeInstance;
        }
        if (target != null) {
            target.mainHandler.post(() -> {
                if (target.hasListeners("sharedText")) {
                    JSObject signal = new JSObject();
                    signal.put("available", true);
                    signal.put("receivedAt", payload.optLong("receivedAt", System.currentTimeMillis()));
                    target.notifyListeners("sharedText", signal, false);
                }
            });
        }
    }

    @PluginMethod
    public void consumeSharedText(PluginCall call) {
        JSObject payload;
        synchronized (SHARE_LOCK) {
            payload = pendingSharedPayload;
            pendingSharedPayload = null;
        }
        JSObject out = new JSObject();
        if (payload == null) {
            out.put("available", false);
        } else {
            out.put("available", true);
            out.put("text", payload.getString("text", ""));
            out.put("title", payload.getString("title", ""));
            out.put("receivedAt", payload.optLong("receivedAt", System.currentTimeMillis()));
        }
        call.resolve(out);
    }

    @PluginMethod
    public void getDeviceReport(PluginCall call) {
        View decor = getActivity() != null ? getActivity().getWindow().getDecorView() : null;
        final boolean hasCutout = detectCutout(decor);
        executor.execute(() -> {
            try {
                call.resolve(collectReport(hasCutout));
            } catch (Exception error) {
                call.reject("Device inspection failed: " + error.getMessage(), error);
            }
        });
    }

    @PluginMethod
    public void setClipboard(PluginCall call) {
        String text = call.getString("text", "");
        String label = call.getString("label", "STB");
        ClipboardManager clipboard = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
        boolean copied = false;
        if (clipboard != null && text != null) {
            clipboard.setPrimaryClip(ClipData.newPlainText(label, text));
            copied = true;
        }
        JSObject out = new JSObject();
        out.put("copied", copied);
        call.resolve(out);
    }

    /** Tap-only foreground clipboard read. STB never polls the clipboard in the background. */
    @PluginMethod
    public void readClipboard(PluginCall call) {
        mainHandler.post(() -> {
            JSObject out = new JSObject();
            try {
                ClipboardManager clipboard = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
                if (clipboard == null || !clipboard.hasPrimaryClip()) {
                    out.put("hasText", false);
                    out.put("text", "");
                    call.resolve(out);
                    return;
                }
                ClipData clip = clipboard.getPrimaryClip();
                CharSequence raw = clip != null && clip.getItemCount() > 0 ? clip.getItemAt(0).coerceToText(getContext()) : null;
                if (raw == null || raw.length() == 0) {
                    out.put("hasText", false);
                    out.put("text", "");
                    call.resolve(out);
                    return;
                }
                String text = raw.toString();
                boolean truncated = text.length() > MAX_TEXT_PAYLOAD_CHARS;
                if (truncated) text = text.substring(0, MAX_TEXT_PAYLOAD_CHARS);
                out.put("hasText", true);
                out.put("text", text);
                if (truncated) out.put("truncated", true);
                call.resolve(out);
            } catch (SecurityException error) {
                out.put("hasText", false);
                out.put("text", "");
                out.put("reason", "Android only lets the focused app read the clipboard. Keep STB in the foreground and tap Paste.");
                call.resolve(out);
            }
        });
    }

    /** Saves text or base64 bytes via Android's Storage Access Framework — no storage permission needed. */
    @PluginMethod
    public void saveFile(PluginCall call) {
        if (getActivity() == null) {
            call.reject("Open STB in the foreground to choose a save location.");
            return;
        }
        String mimeType = cleanMimeType(call.getString("mimeType", "application/octet-stream"));
        String fileName = safeFileName(call.getString("fileName", "stb-export.bin"), extensionForMime(mimeType));
        String text = call.getString("text", null);
        String base64 = call.getString("base64", null);
        long estimatedBytes;
        if (text != null) {
            estimatedBytes = text.getBytes(StandardCharsets.UTF_8).length;
        } else if (base64 != null) {
            int compactLength = 0;
            for (int i = 0; i < base64.length(); i++) if (!Character.isWhitespace(base64.charAt(i))) compactLength++;
            estimatedBytes = (compactLength / 4L) * 3L;
        } else {
            call.reject("Nothing to save: provide text or base64 content.");
            return;
        }
        if (estimatedBytes <= 0) {
            call.reject("That content is empty — nothing was saved.");
            return;
        }
        if (estimatedBytes > MAX_SAVE_BYTES) {
            call.reject("Native save supports up to 24 MiB per file.");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(mimeType);
        intent.putExtra(Intent.EXTRA_TITLE, fileName);
        startActivityForResult(call, intent, "fileSaved");
    }

    @ActivityCallback
    private void fileSaved(PluginCall call, ActivityResult result) {
        JSObject out = new JSObject();
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            out.put("saved", false);
            call.resolve(out);
            return;
        }
        Uri uri = result.getData().getData();
        String text = call.getString("text", null);
        String base64 = call.getString("base64", null);
        executor.execute(() -> {
            try {
                byte[] bytes = text != null
                    ? text.getBytes(StandardCharsets.UTF_8)
                    : Base64.decode(base64 != null ? base64 : "", Base64.DEFAULT);
                if (bytes.length == 0 || bytes.length > MAX_SAVE_BYTES) {
                    call.reject("Save payload is empty or exceeds 24 MiB.");
                    return;
                }
                try (OutputStream stream = getContext().getContentResolver().openOutputStream(uri, "wt")) {
                    if (stream == null) throw new IllegalStateException("Could not open the chosen destination.");
                    stream.write(bytes);
                    stream.flush();
                }
                out.put("saved", true);
                out.put("uri", uri.toString());
                out.put("bytes", bytes.length);
                call.resolve(out);
            } catch (IllegalArgumentException error) {
                call.reject("Invalid Base64 file payload.", error);
            } catch (Exception error) {
                call.reject("Could not save file: " + error.getMessage(), error);
            }
        });
    }

    /** Shares text or a small generated file through Android's system share sheet. */
    @PluginMethod
    public void shareContent(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Open STB in the foreground to share.");
            return;
        }
        String title = call.getString("title", "Skulks Tool Box");
        String text = call.getString("text", null);
        String base64 = call.getString("base64", null);
        if (text != null && !text.trim().isEmpty()) {
            if (text.length() > MAX_TEXT_PAYLOAD_CHARS) text = text.substring(0, MAX_TEXT_PAYLOAD_CHARS);
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType("text/plain");
            send.putExtra(Intent.EXTRA_SUBJECT, title);
            send.putExtra(Intent.EXTRA_TEXT, text);
            launchChooser(send, title, call);
            return;
        }
        if (base64 == null || base64.isEmpty()) {
            call.reject("Nothing to share.");
            return;
        }
        String mimeType = cleanMimeType(call.getString("mimeType", "application/octet-stream"));
        String fileName = safeFileName(call.getString("fileName", "stb-share.bin"), extensionForMime(mimeType));
        executor.execute(() -> {
            try {
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                if (bytes.length == 0 || bytes.length > MAX_SHARE_FILE_BYTES) {
                    call.reject("File sharing supports non-empty files up to 16 MiB.");
                    return;
                }
                File dir = new File(getContext().getCacheDir(), "shared");
                if (!dir.exists() && !dir.mkdirs()) throw new IllegalStateException("Could not prepare temporary share folder.");
                pruneSharedCache(dir);
                File file = new File(dir, System.currentTimeMillis() + "-" + fileName);
                try (FileOutputStream stream = new FileOutputStream(file)) {
                    stream.write(bytes);
                    stream.flush();
                }
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType(mimeType);
                send.putExtra(Intent.EXTRA_SUBJECT, title);
                send.putExtra(Intent.EXTRA_STREAM, uri);
                send.setClipData(ClipData.newRawUri(fileName, uri));
                send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                mainHandler.post(() -> launchChooser(send, title, call));
            } catch (IllegalArgumentException error) {
                call.reject("Invalid Base64 share payload.", error);
            } catch (Exception error) {
                call.reject("Could not prepare share: " + error.getMessage(), error);
            }
        });
    }

    private void launchChooser(Intent send, String title, PluginCall call) {
        try {
            Intent chooser = Intent.createChooser(send, title);
            if (send.getClipData() != null) chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Activity activity = getActivity();
            if (activity != null) activity.startActivity(chooser);
            else {
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(chooser);
            }
            JSObject out = new JSObject();
            out.put("shared", true);
            call.resolve(out);
        } catch (ActivityNotFoundException error) {
            call.reject("No Android app is available to handle this share.", error);
        }
    }

    private static void pruneSharedCache(File dir) {
        File[] files = dir.listFiles();
        if (files == null) return;
        long cutoff = System.currentTimeMillis() - SHARED_CACHE_TTL_MS;
        Arrays.sort(files, Comparator.comparingLong(File::lastModified));
        for (int i = 0; i < files.length; i++) {
            File f = files[i];
            if (f.lastModified() < cutoff || i < files.length - 12) {
                // Best-effort cleanup; active share grants remain valid for recent files.
                //noinspection ResultOfMethodCallIgnored
                f.delete();
            }
        }
    }

    // ---------------------------------------------------------------------
    // Verified in-app self-update (GitHub Releases APK -> SHA-256 -> Package Installer)
    // ---------------------------------------------------------------------

    private static final long MAX_UPDATE_APK_BYTES = 256L * 1024 * 1024;

    private static boolean isTrustedApkHost(String host) {
        if (host == null) return false;
        String h = host.toLowerCase(Locale.ROOT);
        return h.equals("github.com") || h.endsWith(".githubusercontent.com");
    }

    private void emitUpdateProgress(String phase, long received, long total, @Nullable String sha) {
        JSObject event = new JSObject();
        event.put("phase", phase);
        event.put("receivedBytes", received);
        event.put("totalBytes", total);
        if (sha != null) event.put("sha256", sha);
        notifyListeners("updateInstallProgress", event);
    }

    private static String sha256OfFile(File file) throws Exception {
        java.security.MessageDigest digest = java.security.MessageDigest.getInstance("SHA-256");
        try (java.io.InputStream in = new java.io.BufferedInputStream(new java.io.FileInputStream(file))) {
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = in.read(buffer)) != -1) digest.update(buffer, 0, read);
        }
        StringBuilder hex = new StringBuilder(64);
        for (byte b : digest.digest()) hex.append(String.format(Locale.ROOT, "%02x", b));
        return hex.toString();
    }

    @PluginMethod
    public void downloadAndInstallUpdate(PluginCall call) {
        String rawUrl = call.getString("url", "");
        String expectedSha = call.getString("sha256", "");
        String fileName = safeFileName(call.getString("fileName", "stb-update.apk"), ".apk");
        if (!fileName.endsWith(".apk")) fileName = fileName + ".apk";
        final long expectedBytes = call.getLong("expectedBytes", 0L);
        if (expectedSha == null || !expectedSha.matches("(?i)^[a-f0-9]{64}$")) {
            call.reject("A SHA-256 checksum is required before STB will install an update.");
            return;
        }
        final String sha = expectedSha.toLowerCase(Locale.ROOT);
        final Uri initial;
        try {
            URI parsed = new URI(rawUrl == null ? "" : rawUrl.trim());
            if (!"https".equalsIgnoreCase(parsed.getScheme()) || !isTrustedApkHost(parsed.getHost()) || parsed.getUserInfo() != null) {
                call.reject("STB updates only download over HTTPS from the official GitHub release hosts.");
                return;
            }
            initial = Uri.parse(parsed.toASCIIString());
        } catch (Exception error) {
            call.reject("Invalid update URL.", error);
            return;
        }
        final String finalName = fileName;
        executor.execute(() -> {
            File dir = new File(getContext().getFilesDir(), "updates");
            File target = new File(dir, finalName);
            File part = new File(dir, finalName + ".part");
            try {
                if (!dir.exists() && !dir.mkdirs()) throw new IllegalStateException("Could not create the updates folder.");
                // Reuse an already verified download (e.g. after granting "Install unknown apps").
                if (target.isFile() && target.length() > 0 && sha.equals(sha256OfFile(target))) {
                    emitUpdateProgress("cached", target.length(), target.length(), sha);
                    launchVerifiedApk(target, sha, true, call);
                    return;
                }

                java.net.HttpURLConnection conn = null;
                Uri current = initial;
                try {
                    int redirects = 0;
                    while (true) {
                        java.net.URL url = new java.net.URL(current.toString());
                        if (!"https".equalsIgnoreCase(url.getProtocol()) || !isTrustedApkHost(url.getHost()) || url.getUserInfo() != null) {
                            throw new SecurityException("Update redirect left the trusted GitHub HTTPS hosts.");
                        }
                        conn = (java.net.HttpURLConnection) url.openConnection();
                        conn.setInstanceFollowRedirects(false);
                        conn.setConnectTimeout(15_000);
                        conn.setReadTimeout(30_000);
                        conn.setRequestProperty("Accept", "application/octet-stream");
                        conn.setRequestProperty("User-Agent", "SkulksToolBox-Android-Updater");
                        int status = conn.getResponseCode();
                        if (status >= 300 && status < 400) {
                            String location = conn.getHeaderField("Location");
                            conn.disconnect();
                            if (location == null || ++redirects > 6) throw new java.io.IOException("Too many update redirects.");
                            current = Uri.parse(new java.net.URL(url, location).toString());
                            continue;
                        }
                        if (status != 200) throw new java.io.IOException("GitHub returned HTTP " + status + " for the APK.");
                        break;
                    }
                    long total = conn.getContentLengthLong();
                    if (total > MAX_UPDATE_APK_BYTES || expectedBytes > MAX_UPDATE_APK_BYTES) {
                        throw new IllegalStateException("APK exceeds the 256 MiB update safety limit.");
                    }
                    if (expectedBytes > 0 && total > 0 && total != expectedBytes) {
                        throw new SecurityException("APK size (" + total + ") does not match the signed release feed (" + expectedBytes + ").");
                    }
                    long free = new StatFs(dir.getAbsolutePath()).getAvailableBytes();
                    long needed = (total > 0 ? total : expectedBytes) + 32L * 1024 * 1024;
                    if (needed > 0 && free < needed) throw new IllegalStateException("Not enough free storage to stage this update.");

                    java.security.MessageDigest digest = java.security.MessageDigest.getInstance("SHA-256");
                    long received = 0;
                    long lastEmit = 0;
                    emitUpdateProgress("downloading", 0, Math.max(total, 0), null);
                    try (java.io.InputStream in = new java.io.BufferedInputStream(conn.getInputStream());
                         FileOutputStream out = new FileOutputStream(part)) {
                        byte[] buffer = new byte[64 * 1024];
                        int read;
                        while ((read = in.read(buffer)) != -1) {
                            received += read;
                            if (received > MAX_UPDATE_APK_BYTES) throw new IllegalStateException("APK exceeded the 256 MiB limit mid-download.");
                            digest.update(buffer, 0, read);
                            out.write(buffer, 0, read);
                            if (received - lastEmit >= 256 * 1024) {
                                lastEmit = received;
                                emitUpdateProgress("downloading", received, Math.max(total, 0), null);
                            }
                        }
                        out.flush();
                        out.getFD().sync();
                    }
                    StringBuilder hex = new StringBuilder(64);
                    for (byte b : digest.digest()) hex.append(String.format(Locale.ROOT, "%02x", b));
                    String actual = hex.toString();
                    emitUpdateProgress("verifying", received, Math.max(total, received), actual);
                    if (!sha.equals(actual)) {
                        //noinspection ResultOfMethodCallIgnored
                        part.delete();
                        throw new SecurityException("SHA-256 mismatch: expected " + sha + " but downloaded " + actual + ". Nothing was installed.");
                    }
                    if (target.exists() && !target.delete()) throw new IllegalStateException("Could not replace the previous staged APK.");
                    if (!part.renameTo(target)) throw new IllegalStateException("Could not finalize the verified APK.");
                    launchVerifiedApk(target, sha, false, call);
                } finally {
                    if (conn != null) conn.disconnect();
                }
            } catch (Exception error) {
                //noinspection ResultOfMethodCallIgnored
                part.delete();
                call.reject(error.getMessage() == null ? "Update download failed; your current STB is unchanged." : error.getMessage(), error);
            }
        });
    }

    private void launchVerifiedApk(File apk, String sha, boolean reused, PluginCall call) {
        mainHandler.post(() -> {
            try {
                Context context = getContext();
                if (Build.VERSION.SDK_INT >= 26 && !context.getPackageManager().canRequestPackageInstalls()) {
                    emitUpdateProgress("needs-permission", apk.length(), apk.length(), sha);
                    Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + context.getPackageName()));
                    Activity activity = getActivity();
                    if (activity != null) activity.startActivity(settings);
                    else {
                        settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        context.startActivity(settings);
                    }
                    JSObject out = new JSObject();
                    out.put("started", false);
                    out.put("needsUnknownApps", true);
                    out.put("verifiedSha256", sha);
                    out.put("reusedVerifiedDownload", reused);
                    call.resolve(out);
                    return;
                }
                Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", apk);
                Intent install = new Intent(Intent.ACTION_VIEW);
                install.setDataAndType(uri, "application/vnd.android.package-archive");
                install.setClipData(ClipData.newRawUri(apk.getName(), uri));
                install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(install);
                emitUpdateProgress("installing", apk.length(), apk.length(), sha);
                JSObject out = new JSObject();
                out.put("started", true);
                out.put("needsUnknownApps", false);
                out.put("verifiedSha256", sha);
                out.put("reusedVerifiedDownload", reused);
                call.resolve(out);
            } catch (Exception error) {
                call.reject("Could not open Android's package installer: " + error.getMessage(), error);
            }
        });
    }

    /** Opens an http(s) link in the user's browser; rejects credentials, control chars and non-web schemes. */
    @PluginMethod
    public void openExternal(PluginCall call) {
        String raw = call.getString("url", "");
        if (raw == null || raw.trim().isEmpty() || raw.length() > 8192) {
            call.reject("Enter a valid http:// or https:// URL.");
            return;
        }
        for (int i = 0; i < raw.length(); i++) {
            char c = raw.charAt(i);
            if (c < 0x20 || c == 0x7f || (c >= '\u200b' && c <= '\u200f') || (c >= '\u202a' && c <= '\u202e') || c == '\u2060' || (c >= '\u2066' && c <= '\u2069') || c == '\ufeff') {
                call.reject("Blocked URL containing control or invisible formatting characters.");
                return;
            }
        }
        try {
            URI parsed = new URI(raw.trim());
            String scheme = parsed.getScheme();
            if (scheme == null || !(scheme.equalsIgnoreCase("https") || scheme.equalsIgnoreCase("http")) || parsed.getHost() == null) {
                call.reject("Only http:// and https:// links with a valid host can be opened externally.");
                return;
            }
            if (!TextUtils.isEmpty(parsed.getUserInfo()) || (parsed.getRawAuthority() != null && parsed.getRawAuthority().contains("@"))) {
                call.reject("Blocked URL with embedded username/@ authority. Remove credentials and open the exact host directly.");
                return;
            }
            // Single-argument URI + toASCIIString preserves already-encoded %xx sequences without double-encoding.
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(parsed.toASCIIString()));
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            Activity activity = getActivity();
            if (activity != null) activity.startActivity(intent);
            else {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
            }
            JSObject out = new JSObject();
            out.put("opened", true);
            call.resolve(out);
        } catch (ActivityNotFoundException error) {
            call.reject("No browser is available to open that link.", error);
        } catch (Exception error) {
            call.reject("Could not parse that URL safely: " + error.getMessage(), error);
        }
    }

    private static String cleanMimeType(String raw) {
        if (raw == null) return "application/octet-stream";
        String value = raw.trim().toLowerCase(Locale.ROOT);
        int semi = value.indexOf(';');
        if (semi >= 0) value = value.substring(0, semi).trim();
        return value.matches("[a-z0-9!#$&^_.+-]+/[a-z0-9!#$&^_.+-]+") ? value : "application/octet-stream";
    }

    private static String extensionForMime(String mime) {
        switch (mime) {
            case "text/markdown": return "md";
            case "text/plain": return "txt";
            case "text/html": return "html";
            case "application/json": return "json";
            case "text/csv": return "csv";
            case "image/png": return "png";
            case "image/jpeg": return "jpg";
            case "image/webp": return "webp";
            default: return "bin";
        }
    }

    private static String safeFileName(@Nullable String raw, String defaultExt) {
        StringBuilder sb = new StringBuilder();
        if (raw != null) {
            for (int i = 0; i < raw.length(); i++) {
                char c = raw.charAt(i);
                boolean invalid = c < 0x20 || c == 0x7f || c == '<' || c == '>' || c == ':' || c == '"'
                    || c == '/' || c == '\\' || c == '|' || c == '?' || c == '*';
                sb.append(invalid ? '-' : c);
            }
        }
        String name = sb.toString().replaceAll("-{2,}", "-").replaceAll("[ -]+\\.", ".").trim();
        while (!name.isEmpty() && (name.startsWith(".") || name.startsWith(" ") || name.startsWith("-"))) name = name.substring(1);
        while (!name.isEmpty() && (name.endsWith(".") || name.endsWith(" ") || name.endsWith("-"))) name = name.substring(0, name.length() - 1);
        if (name.length() > 90) name = name.substring(0, 90).replaceAll("[. -]+$", "");
        if (name.isEmpty() || name.matches("(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\\..*)?$")) name = "stb-export";
        if (!name.contains(".")) name = name + "." + defaultExt;
        return name;
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        String target = call.getString("target", "home");
        Activity activity = getActivity();
        Context context = activity != null ? activity : getContext();
        List<Candidate> candidates = candidatesFor(target, context.getPackageName());
        JSObject out = new JSObject();
        boolean opened = false;
        boolean usedFallback = false;
        String openedLabel = labelFor(target);
        for (int i = 0; i < candidates.size(); i++) {
            Candidate candidate = candidates.get(i);
            Intent intent = new Intent(candidate.action);
            if (candidate.packageUri) intent.setData(Uri.parse("package:" + context.getPackageName()));
            if (candidate.appNotifications && Build.VERSION.SDK_INT >= 26) {
                intent.putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName());
            }
            if (activity == null) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                if (intent.resolveActivity(context.getPackageManager()) == null && activity == null) continue;
                context.startActivity(intent);
                opened = true;
                usedFallback = i > 0;
                if (usedFallback) openedLabel = candidate.fallbackLabel;
                break;
            } catch (ActivityNotFoundException | SecurityException ignored) {
                // Try the next documented Android panel.
            }
        }
        out.put("opened", opened);
        out.put("label", openedLabel);
        if (usedFallback) out.put("fallback", true);
        if (opened) call.resolve(out);
        else call.reject("This Android build does not expose “" + openedLabel + "” to third-party apps.");
    }

    private static final class Candidate {
        final String action;
        final boolean packageUri;
        final boolean appNotifications;
        final String fallbackLabel;

        Candidate(String action, String fallbackLabel) {
            this(action, false, false, fallbackLabel);
        }

        Candidate(String action, boolean packageUri, boolean appNotifications, String fallbackLabel) {
            this.action = action;
            this.packageUri = packageUri;
            this.appNotifications = appNotifications;
            this.fallbackLabel = fallbackLabel;
        }
    }

    private static String labelFor(String target) {
        switch (target) {
            case "about": return "About phone";
            case "appDetails": return "STB app settings";
            case "appNotifications": return "STB notifications";
            case "storage": return "Device storage";
            case "internalStorage": return "Storage manager";
            case "display": return "Display";
            case "nightDisplay": return "Night Light";
            case "sound": return "Sound & vibration";
            case "dnd": return "Do Not Disturb";
            case "battery": return "Battery";
            case "batterySaver": return "Battery saver";
            case "usageAccess": return "Usage access";
            case "wifi": return "Wi-Fi";
            case "bluetooth": return "Bluetooth";
            case "networkInternet": return "Network & internet";
            case "dataUsage": return "Data usage";
            case "airplaneMode": return "Airplane mode";
            case "nfc": return "NFC";
            case "cast": return "Cast";
            case "location": return "Location";
            case "security": return "Security";
            case "biometric": return "Security & biometrics";
            case "privacy": return "Privacy";
            case "accessibility": return "Accessibility";
            case "date": return "Date & time";
            case "language": return "Languages";
            case "developer": return "Developer options";
            case "unknownSources": return "Install unknown apps";
            default: return "Android settings";
        }
    }

    private static List<Candidate> candidatesFor(String target, String pkg) {
        List<Candidate> list = new ArrayList<>();
        switch (target) {
            case "about":
                list.add(new Candidate(Settings.ACTION_DEVICE_INFO_SETTINGS, "About phone"));
                list.add(new Candidate(Settings.ACTION_SETTINGS, "Settings home"));
                break;
            case "appDetails":
                list.add(new Candidate(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, true, false, "STB app settings"));
                list.add(new Candidate(Settings.ACTION_APPLICATION_SETTINGS, "Manage apps"));
                break;
            case "appNotifications":
                list.add(new Candidate(Settings.ACTION_APP_NOTIFICATION_SETTINGS, false, true, "STB notifications"));
                list.add(new Candidate(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, true, false, "STB app settings"));
                break;
            case "storage":
            case "internalStorage":
                list.add(new Candidate(Settings.ACTION_INTERNAL_STORAGE_SETTINGS, "Internal storage"));
                list.add(new Candidate(Settings.ACTION_MEMORY_CARD_SETTINGS, "Storage & memory"));
                list.add(new Candidate(Settings.ACTION_SETTINGS, "Settings home"));
                break;
            case "display":
                list.add(new Candidate(Settings.ACTION_DISPLAY_SETTINGS, "Display"));
                break;
            case "nightDisplay":
                list.add(new Candidate(Settings.ACTION_NIGHT_DISPLAY_SETTINGS, "Night Light"));
                list.add(new Candidate(Settings.ACTION_DISPLAY_SETTINGS, "Display"));
                break;
            case "sound":
                list.add(new Candidate(Settings.ACTION_SOUND_SETTINGS, "Sound & vibration"));
                break;
            case "dnd":
                // AOSP DND screen (not a public SDK constant), then documented priority + sound fallbacks.
                list.add(new Candidate("android.settings.ZEN_MODE_SETTINGS", "Do Not Disturb"));
                list.add(new Candidate(Settings.ACTION_ZEN_MODE_PRIORITY_SETTINGS, "Do Not Disturb priority"));
                list.add(new Candidate(Settings.ACTION_SOUND_SETTINGS, "Sound & vibration"));
                break;
            case "battery":
                list.add(new Candidate("android.intent.action.POWER_USAGE_SUMMARY", "Battery usage"));
                list.add(new Candidate(Settings.ACTION_BATTERY_SAVER_SETTINGS, "Battery saver"));
                list.add(new Candidate(Settings.ACTION_SETTINGS, "Settings home"));
                break;
            case "batterySaver":
                list.add(new Candidate(Settings.ACTION_BATTERY_SAVER_SETTINGS, "Battery saver"));
                break;
            case "usageAccess":
                list.add(new Candidate(Settings.ACTION_USAGE_ACCESS_SETTINGS, "Usage access"));
                break;
            case "wifi":
                list.add(new Candidate(Settings.Panel.ACTION_WIFI, "Wi-Fi panel"));
                list.add(new Candidate(Settings.ACTION_WIFI_SETTINGS, "Wi-Fi"));
                list.add(new Candidate(Settings.ACTION_WIRELESS_SETTINGS, "Network & internet"));
                break;
            case "bluetooth":
                list.add(new Candidate(Settings.ACTION_BLUETOOTH_SETTINGS, "Bluetooth"));
                list.add(new Candidate(Settings.ACTION_WIRELESS_SETTINGS, "Connected devices"));
                break;
            case "networkInternet":
                list.add(new Candidate(Settings.Panel.ACTION_INTERNET_CONNECTIVITY, "Internet panel"));
                list.add(new Candidate(Settings.ACTION_WIRELESS_SETTINGS, "Network & internet"));
                list.add(new Candidate(Settings.ACTION_WIFI_SETTINGS, "Wi-Fi"));
                break;
            case "dataUsage":
                list.add(new Candidate(Settings.ACTION_DATA_USAGE_SETTINGS, "Data usage"));
                list.add(new Candidate(Settings.ACTION_WIRELESS_SETTINGS, "Network & internet"));
                break;
            case "airplaneMode":
                list.add(new Candidate(Settings.ACTION_AIRPLANE_MODE_SETTINGS, "Airplane mode"));
                list.add(new Candidate(Settings.ACTION_WIRELESS_SETTINGS, "Network & internet"));
                break;
            case "nfc":
                list.add(new Candidate(Settings.ACTION_NFC_SETTINGS, "NFC"));
                list.add(new Candidate(Settings.ACTION_WIRELESS_SETTINGS, "Connected devices"));
                break;
            case "cast":
                list.add(new Candidate(Settings.ACTION_CAST_SETTINGS, "Cast"));
                list.add(new Candidate(Settings.ACTION_DISPLAY_SETTINGS, "Display"));
                break;
            case "location":
                list.add(new Candidate(Settings.ACTION_LOCATION_SOURCE_SETTINGS, "Location"));
                list.add(new Candidate(Settings.ACTION_SECURITY_SETTINGS, "Security & location"));
                break;
            case "security":
            case "biometric":
                list.add(new Candidate(Settings.ACTION_SECURITY_SETTINGS, "Security"));
                break;
            case "privacy":
                list.add(new Candidate(Settings.ACTION_PRIVACY_SETTINGS, "Privacy"));
                list.add(new Candidate(Settings.ACTION_SECURITY_SETTINGS, "Security & privacy"));
                break;
            case "accessibility":
                list.add(new Candidate(Settings.ACTION_ACCESSIBILITY_SETTINGS, "Accessibility"));
                break;
            case "date":
                list.add(new Candidate(Settings.ACTION_DATE_SETTINGS, "Date & time"));
                break;
            case "language":
                list.add(new Candidate(Settings.ACTION_LOCALE_SETTINGS, "Languages"));
                list.add(new Candidate(Settings.ACTION_INPUT_METHOD_SETTINGS, "Language & input"));
                break;
            case "developer":
                list.add(new Candidate(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS, "Developer options"));
                list.add(new Candidate(Settings.ACTION_DEVICE_INFO_SETTINGS, "About phone (unlock via Build number)"));
                break;
            case "unknownSources":
                if (Build.VERSION.SDK_INT >= 26) {
                    list.add(new Candidate(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, true, false, "Install unknown apps"));
                }
                list.add(new Candidate(Settings.ACTION_SECURITY_SETTINGS, "Security"));
                break;
            default:
                list.add(new Candidate(Settings.ACTION_SETTINGS, "Settings home"));
                break;
        }
        return list;
    }

    // ---------------------------------------------------------------------
    // Report collection
    // ---------------------------------------------------------------------

    private JSObject collectReport(boolean hasCutout) {
        Context context = getContext().getApplicationContext();
        JSObject root = new JSObject();
        root.put("available", true);
        root.put("collectedAt", System.currentTimeMillis());
        JSArray notes = new JSArray();
        root.put("os", osJson(context, notes));
        root.put("identity", identityJson(context));
        root.put("soc", socJson(notes));
        root.put("memory", memoryJson(context));
        root.put("storage", storageJson(context, notes));
        root.put("battery", batteryJson(context));
        root.put("display", displayJson(context, hasCutout));
        root.put("cameras", camerasJson(context, notes));
        root.put("features", featuresJson(context, notes));
        notes.put("STB never reads IMEI, device serial, phone number, SIM ICCID or Wi-Fi/Bluetooth MAC address.");
        notes.put("Android restricts direct third-party changes to radios, refresh rate, security and system toggles; STB opens the matching system panel instead.");
        root.put("notes", notes);
        return root;
    }

    private JSObject osJson(Context context, JSArray notes) {
        JSObject out = new JSObject();
        JSArray hints = new JSArray();
        String hyper = sysProp("ro.mi.os.version.name");
        String miui = sysProp("ro.miui.ui.version.name");
        String oneUi = sysProp("ro.build.version.oneui");
        String oplus = firstNonEmpty(sysProp("ro.build.version.oplusrom.display"), sysProp("ro.build.version.opporom"), sysProp("ro.oplus.image.my_manifest.version"));
        String vivo = firstNonEmpty(sysProp("ro.vivo.os.version"), sysProp("ro.vivo.os.build.display.id"));
        String emui = firstNonEmpty(sysProp("ro.build.version.emui"), sysProp("hw_sc.build.platform.version"));
        String magic = firstNonEmpty(sysProp("ro.build.version.magic"), sysProp("msc.config.magic.version"));
        String manufacturer = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER.toLowerCase(Locale.ROOT);
        String flavor;
        if (!isBlank(hyper)) {
            flavor = "Xiaomi HyperOS " + hyper;
            hints.put("HyperOS");
        } else if (!isBlank(miui)) {
            flavor = "Xiaomi MIUI " + miui;
            hints.put("MIUI " + miui);
        } else if (manufacturer.contains("samsung")) {
            flavor = "Samsung One UI" + formatOneUi(oneUi);
            if (!isBlank(oneUi)) hints.put("One UI build " + oneUi);
        } else if (!isBlank(oplus) || manufacturer.contains("oppo") || manufacturer.contains("realme") || manufacturer.contains("oneplus")) {
            String skin = manufacturer.contains("oneplus") ? "OxygenOS / ColorOS" : manufacturer.contains("realme") ? "realme UI / ColorOS" : "ColorOS";
            flavor = skin + (isBlank(oplus) ? "" : " · " + oplus);
            if (!isBlank(oplus)) hints.put(oplus);
        } else if (!isBlank(vivo) || manufacturer.contains("vivo") || manufacturer.contains("iqoo")) {
            flavor = "vivo / iQOO OriginOS or Funtouch OS" + (isBlank(vivo) ? "" : " · " + vivo);
            if (!isBlank(vivo)) hints.put(vivo);
        } else if (!isBlank(magic) || manufacturer.contains("honor")) {
            flavor = "Honor MagicOS" + (isBlank(magic) ? "" : " · " + magic);
        } else if (!isBlank(emui) || manufacturer.contains("huawei")) {
            flavor = "Huawei EMUI / HarmonyOS build" + (isBlank(emui) ? "" : " · " + emui);
        } else if (manufacturer.contains("google")) {
            flavor = "Google Pixel Android";
        } else if (manufacturer.contains("motorola") || manufacturer.contains("nothing") || manufacturer.contains("sony") || manufacturer.contains("asus")) {
            flavor = capitalize(Build.MANUFACTURER) + " Android (near-stock skin)";
        } else {
            flavor = isBlank(Build.DISPLAY) ? "Android (OEM build)" : "Android · " + Build.DISPLAY;
        }

        String installer = null;
        try {
            PackageManager pm = context.getPackageManager();
            if (Build.VERSION.SDK_INT >= 30) {
                InstallSourceInfo info = pm.getInstallSourceInfo(context.getPackageName());
                installer = info != null ? info.getInstallingPackageName() : null;
            } else {
                installer = pm.getInstallerPackageName(context.getPackageName());
            }
        } catch (PackageManager.NameNotFoundException | RuntimeException ignored) {}

        boolean testKeys = Build.TAGS != null && Build.TAGS.contains("test-keys");
        boolean suHint = false;
        for (String path : new String[]{"/system/bin/su", "/system/xbin/su", "/sbin/su", "/system/app/Superuser.apk", "/magisk"}) {
            try { if (new File(path).exists()) { suHint = true; break; } } catch (SecurityException ignored) {}
        }

        out.put("flavor", flavor);
        out.put("release", valueOrUnknown(Build.VERSION.RELEASE));
        out.put("sdkInt", Build.VERSION.SDK_INT);
        out.put("codename", valueOrUnknown(Build.VERSION.CODENAME));
        out.put("incremental", valueOrUnknown(Build.VERSION.INCREMENTAL));
        putNullable(out, "securityPatch", emptyToNull(Build.VERSION.SECURITY_PATCH));
        putNullable(out, "baseOs", emptyToNull(Build.VERSION.BASE_OS));
        out.put("previewSdkInt", Build.VERSION.PREVIEW_SDK_INT);
        out.put("fingerprint", valueOrUnknown(Build.FINGERPRINT));
        out.put("buildId", valueOrUnknown(Build.ID));
        out.put("buildType", valueOrUnknown(Build.TYPE));
        out.put("tags", valueOrUnknown(Build.TAGS));
        out.put("bootloader", valueOrUnknown(Build.BOOTLOADER));
        putNullable(out, "radio", emptyToNull(Build.getRadioVersion()));
        putNullable(out, "firstInstallSource", installer);
        putNullable(out, "installer", installer);
        out.put("isRootHint", testKeys || suHint);
        out.put("rootHintNote", "Heuristic only (test-keys tag or common su path). Reliable integrity verdicts require Play Integrity / hardware attestation; custom ROMs can also change build tags.");
        out.put("oemHints", hints);
        if (isBlank(Build.VERSION.SECURITY_PATCH)) notes.put("This build did not publish a SECURITY_PATCH string.");
        return out;
    }

    private JSObject identityJson(Context context) {
        JSObject out = new JSObject();
        out.put("manufacturer", valueOrUnknown(Build.MANUFACTURER));
        out.put("brand", valueOrUnknown(Build.BRAND));
        out.put("model", valueOrUnknown(Build.MODEL));
        out.put("device", valueOrUnknown(Build.DEVICE));
        out.put("product", valueOrUnknown(Build.PRODUCT));
        out.put("board", valueOrUnknown(Build.BOARD));
        out.put("hardware", valueOrUnknown(Build.HARDWARE));
        String deviceName = null;
        try {
            deviceName = Settings.Global.getString(context.getContentResolver(), Settings.Global.DEVICE_NAME);
        } catch (SecurityException ignored) {}
        putNullable(out, "deviceName", emptyToNull(deviceName));
        String marketing = firstNonEmpty(
            sysProp("ro.product.marketname"),
            sysProp("ro.config.marketing_name"),
            sysProp("ro.vendor.product.marketname")
        );
        putNullable(out, "marketingName", emptyToNull(marketing));
        out.put("supportedAbis", stringArray(Build.SUPPORTED_ABIS));
        out.put("supported64BitAbis", stringArray(Build.SUPPORTED_64_BIT_ABIS));
        out.put("supported32BitAbis", stringArray(Build.SUPPORTED_32_BIT_ABIS));
        return out;
    }

    private JSObject socJson(JSArray notes) {
        JSObject out = new JSObject();
        String socVendor = Build.VERSION.SDK_INT >= 31 ? Build.SOC_MANUFACTURER : null;
        String socModel = Build.VERSION.SDK_INT >= 31 ? Build.SOC_MODEL : null;
        putNullable(out, "socManufacturer", emptyToNull(socVendor));
        putNullable(out, "socModel", emptyToNull(socModel));
        out.put("hardware", valueOrUnknown(Build.HARDWARE));
        out.put("board", valueOrUnknown(Build.BOARD));
        int cores = Math.max(1, Runtime.getRuntime().availableProcessors());
        out.put("cpuCoreCount", cores);

        String cpuDescription = null;
        try (BufferedReader reader = new BufferedReader(new FileReader("/proc/cpuinfo"))) {
            String line;
            int lines = 0;
            String modelName = null, hardware = null, processor = null, implementer = null, part = null;
            while ((line = reader.readLine()) != null && ++lines < 400) {
                int colon = line.indexOf(':');
                if (colon < 0) continue;
                String key = line.substring(0, colon).trim().toLowerCase(Locale.ROOT);
                String val = line.substring(colon + 1).trim();
                if (key.equals("model name") && modelName == null) modelName = val;
                else if (key.equals("hardware") && hardware == null) hardware = val;
                else if (key.equals("processor") && processor == null && val.length() > 3) processor = val;
                else if (key.equals("cpu implementer") && implementer == null) implementer = val;
                else if (key.equals("cpu part") && part == null) part = val;
            }
            cpuDescription = firstNonEmpty(modelName, hardware, processor,
                implementer != null && part != null ? "ARM implementer " + implementer + ", part " + part : null);
        } catch (Exception ignored) {}
        putNullable(out, "processorDescription", emptyToNull(cpuDescription));

        JSArray governors = new JSArray();
        JSArray maxFreqs = new JSArray();
        Set<String> seenGov = new HashSet<>();
        boolean anyFreq = false;
        int maxCpuProbe = Math.min(16, Math.max(cores, countCpuDirs()));
        for (int i = 0; i < maxCpuProbe; i++) {
            Long khz = readLongFile("/sys/devices/system/cpu/cpu" + i + "/cpufreq/cpuinfo_max_freq");
            if (khz != null && khz > 0) { anyFreq = true; maxFreqs.put((long) khz); }
            else maxFreqs.put(JSONObject.NULL);
            String gov = readSmallFile("/sys/devices/system/cpu/cpu" + i + "/cpufreq/scaling_governor");
            if (!isBlank(gov) && seenGov.add(gov.trim())) governors.put(gov.trim());
        }
        out.put("cpuGovernors", governors);
        out.put("maxFrequenciesKHz", anyFreq ? maxFreqs : new JSArray());

        JSArray thermal = new JSArray();
        File thermalRoot = new File("/sys/class/thermal");
        File[] zones = thermalRoot.listFiles((dir, name) -> name.startsWith("thermal_zone"));
        if (zones != null) {
            Arrays.sort(zones, (a, b) -> a.getName().compareTo(b.getName()));
            for (File zone : zones) {
                if (thermal.length() >= 16) break;
                String type = readSmallFile(new File(zone, "type").getAbsolutePath());
                Long raw = readLongFile(new File(zone, "temp").getAbsolutePath());
                if (isBlank(type)) continue;
                JSObject item = new JSObject();
                item.put("type", type.trim());
                if (raw == null) item.put("temperatureC", JSONObject.NULL);
                else item.put("temperatureC", Math.abs(raw) > 1000 ? raw / 1000.0 : (double) raw);
                thermal.put(item);
            }
        }
        out.put("thermalZones", thermal);
        out.put("note", "SoC marketing model uses Build.SOC_MODEL (Android 12+). /sys cpufreq and thermal nodes are restricted by SELinux on many retail phones; missing values mean blocked, not absent hardware.");
        if (!anyFreq) notes.put("Per-core cpufreq sysfs is restricted or unpopulated on this device.");
        return out;
    }

    private int countCpuDirs() {
        File[] dirs = new File("/sys/devices/system/cpu").listFiles((dir, name) -> name.matches("cpu\\d+"));
        return dirs == null ? 0 : dirs.length;
    }

    private JSObject memoryJson(Context context) {
        JSObject out = new JSObject();
        ActivityManager am = (ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);
        ActivityManager.MemoryInfo info = new ActivityManager.MemoryInfo();
        long total = 0, avail = 0, threshold = 0, memClass = 0, largeClass = 0;
        boolean lowRam = false;
        if (am != null) {
            am.getMemoryInfo(info);
            total = info.totalMem;
            avail = info.availMem;
            threshold = info.threshold;
            memClass = am.getMemoryClass();
            largeClass = am.getLargeMemoryClass();
            if (Build.VERSION.SDK_INT >= 28) lowRam = am.isLowRamDevice();
            else lowRam = context.getPackageManager().hasSystemFeature("android.hardware.ram.low");
        }
        out.put("totalRamBytes", total);
        out.put("availableRamBytes", avail);
        out.put("lowMemoryThresholdBytes", threshold);
        out.put("isLowRamDevice", lowRam);
        out.put("maxAppHeapBytes", Runtime.getRuntime().maxMemory());
        out.put("nativeHeapAllocatedBytes", Debug.getNativeHeapAllocatedSize());
        out.put("nativeHeapSizeBytes", Debug.getNativeHeapSize());
        out.put("activityMemoryClassMb", memClass);
        out.put("largeMemoryClassMb", largeClass);
        return out;
    }

    private JSObject storageJson(Context context, JSArray notes) {
        JSObject out = new JSObject();
        JSArray volumes = new JSArray();
        Set<String> seenRoots = new HashSet<>();
        Long primaryApp = null, primaryCache = null, primaryExternal = null;
        StorageManager sm = (StorageManager) context.getSystemService(Context.STORAGE_SERVICE);
        StorageStatsManager stats = (StorageStatsManager) context.getSystemService(Context.STORAGE_STATS_SERVICE);

        // Prefer StorageManager volumes: public API, handles adopted/removable media without hidden getPath().
        if (sm != null) {
            try {
                for (StorageVolume volume : sm.getStorageVolumes()) {
                    File dir = null;
                    if (Build.VERSION.SDK_INT >= 30) dir = volume.getDirectory();
                    if (dir == null) {
                        for (File candidate : ContextCompat.getExternalFilesDirs(context, null)) {
                            if (candidate == null) continue;
                            boolean primary = volume.isPrimary();
                            if (primary && Environment.isExternalStorageEmulated(candidate)) { dir = mountRootFor(candidate); break; }
                            if (!primary && volume.isRemovable() && Environment.isExternalStorageRemovable(candidate)) { dir = mountRootFor(candidate); break; }
                        }
                    }
                    if (volume.isPrimary() && dir == null) dir = Environment.getExternalStorageDirectory();
                    if (dir == null) continue;
                    String rootPath = dir.getAbsolutePath();
                    if (!seenRoots.add(rootPath)) continue;
                    StatFs fs = safeStatFs(dir);
                    if (fs == null || fs.getTotalBytes() <= 0) continue;

                    Long appBytes = null, cacheBytes = null;
                    if (stats != null) {
                        UUID uuid = resolveVolumeUuid(volume);
                        if (uuid != null) {
                            try {
                                android.app.usage.StorageStats pkgStats = stats.queryStatsForPackage(uuid, context.getPackageName(), Process.myUserHandle());
                                appBytes = Math.max(0, pkgStats.getAppBytes());
                                cacheBytes = Math.max(0, pkgStats.getCacheBytes());
                                if (volume.isPrimary()) {
                                    primaryApp = appBytes;
                                    primaryCache = cacheBytes;
                                    primaryExternal = Math.max(0L, pkgStats.getDataBytes() - pkgStats.getAppBytes() - pkgStats.getCacheBytes());
                                }
                            } catch (Exception ignored) {}
                        }
                    }
                    String description;
                    try { description = volume.getDescription(context); } catch (RuntimeException e) { description = null; }
                    String label = volume.isPrimary()
                        ? "Internal shared storage"
                        : firstNonEmpty(description, volume.isRemovable() ? "SD card / removable storage" : "Secondary storage");

                    JSObject item = new JSObject();
                    item.put("id", firstNonEmpty(volume.getUuid(), rootPath));
                    item.put("label", label);
                    item.put("kind", volume.isRemovable() ? "removable" : volume.isPrimary() ? "shared" : "internal");
                    item.put("totalBytes", fs.getTotalBytes());
                    item.put("freeBytes", fs.getAvailableBytes());
                    item.put("usedBytes", Math.max(0L, fs.getTotalBytes() - fs.getFreeBytes()));
                    if (appBytes != null) item.put("appBytes", (long) appBytes);
                    if (cacheBytes != null) item.put("cacheBytes", (long) cacheBytes);
                    item.put("removable", volume.isRemovable());
                    item.put("emulated", volume.isEmulated());
                    item.put("state", firstNonEmpty(volume.getState(), Environment.MEDIA_MOUNTED));
                    volumes.put(item);
                }
            } catch (RuntimeException error) {
                notes.put("StorageManager volume enumeration was limited: " + error.getMessage());
            }
        }

        // Guaranteed fallback: app-private data filesystem (/data/user/0 → /data partition).
        StatFs dataFs = safeStatFs(context.getFilesDir());
        if (dataFs != null && volumes.length() == 0) {
            JSObject item = new JSObject();
            item.put("id", "data-partition");
            item.put("label", "Device storage (data partition)");
            item.put("kind", "internal");
            item.put("totalBytes", dataFs.getTotalBytes());
            item.put("freeBytes", dataFs.getAvailableBytes());
            item.put("usedBytes", Math.max(0L, dataFs.getTotalBytes() - dataFs.getFreeBytes()));
            item.put("removable", false);
            item.put("emulated", false);
            volumes.put(item);
        } else if (dataFs != null && volumes.length() == 1 && stats != null) {
            // On most modern phones /data and /storage/emulated/0 share userdata; StorageStats is authoritative there.
            try {
                long statTotal = stats.getTotalBytes(StorageManager.UUID_DEFAULT);
                long statFree = stats.getFreeBytes(StorageManager.UUID_DEFAULT);
                if (statTotal > 0) {
                    JSONObject first = volumes.getJSONObject(0);
                    first.put("totalBytes", statTotal);
                    first.put("freeBytes", statFree);
                    first.put("usedBytes", Math.max(0L, statTotal - statFree));
                }
            } catch (Exception ignored) {}
        }

        putNullable(out, "appDataBytes", primaryApp);
        putNullable(out, "appCacheBytes", primaryCache);
        putNullable(out, "appExternalBytes", primaryExternal);
        out.put("volumes", volumes);
        out.put("note", "Android reports filesystem free space including reserved/system overhead. ‘Used’ = total − unallocated blocks; STB’s own app/cache bytes come from StorageStatsManager for this package only.");
        return out;
    }

    @Nullable
    private static UUID resolveVolumeUuid(StorageVolume volume) {
        String uuid = volume.getUuid();
        if (uuid == null || StorageManager.UUID_DEFAULT.toString().equals(uuid)) return StorageManager.UUID_DEFAULT;
        try { return UUID.fromString(uuid); } catch (IllegalArgumentException ignored) { return null; }
    }

    private static File mountRootFor(File appSpecific) {
        String path = appSpecific.getAbsolutePath();
        int androidIdx = path.indexOf("/Android/data/");
        if (androidIdx > 0) return new File(path.substring(0, androidIdx));
        return Environment.getExternalStorageDirectory();
    }

    @Nullable
    private static StatFs safeStatFs(@Nullable File file) {
        if (file == null) return null;
        try { return new StatFs(file.getAbsolutePath()); } catch (RuntimeException ignored) { return null; }
    }

    private JSObject batteryJson(Context context) {
        JSObject out = new JSObject();
        Intent battery = null;
        try { battery = context.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED)); } catch (RuntimeException ignored) {}
        BatteryManager bm = (BatteryManager) context.getSystemService(Context.BATTERY_SERVICE);
        if (battery == null) {
            out.put("present", false);
            out.put("status", "unknown");
            out.put("plugged", "unknown");
            out.put("health", "unknown");
            out.put("chargingStatusNote", "No battery broadcast available on this device/emulator.");
            return out;
        }
        int level = battery.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
        int scale = battery.getIntExtra(BatteryManager.EXTRA_SCALE, -1);
        int status = battery.getIntExtra(BatteryManager.EXTRA_STATUS, BatteryManager.BATTERY_STATUS_UNKNOWN);
        int plugged = battery.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0);
        int health = battery.getIntExtra(BatteryManager.EXTRA_HEALTH, BatteryManager.BATTERY_HEALTH_UNKNOWN);
        int tempTenths = battery.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, Integer.MIN_VALUE);
        int voltageMv = battery.getIntExtra(BatteryManager.EXTRA_VOLTAGE, Integer.MIN_VALUE);
        Integer cycles = Build.VERSION.SDK_INT >= 34 && battery.hasExtra(BatteryManager.EXTRA_CYCLE_COUNT)
            ? battery.getIntExtra(BatteryManager.EXTRA_CYCLE_COUNT, -1) : null;
        if (cycles != null && cycles < 0) cycles = null;

        out.put("present", battery.getBooleanExtra(BatteryManager.EXTRA_PRESENT, true));
        putNullable(out, "levelPercent", level >= 0 ? Math.round(level * 100f / Math.max(1, scale)) : null);
        putNullable(out, "scale", scale > 0 ? scale : null);
        out.put("status", batteryStatus(status));
        out.put("plugged", batteryPlugged(plugged));
        out.put("health", batteryHealth(health));
        putNullable(out, "technology", emptyToNull(battery.getStringExtra(BatteryManager.EXTRA_TECHNOLOGY)));
        putNullable(out, "temperatureC", tempTenths != Integer.MIN_VALUE ? tempTenths / 10.0 : null);
        putNullable(out, "voltageV", voltageMv != Integer.MIN_VALUE && voltageMv > 0 ? voltageMv / 1000.0 : null);
        putNullable(out, "cycleCount", cycles);

        if (bm != null) {
            int capacity = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
            putNullable(out, "designCapacityPercent", capacity > 0 && capacity <= 100 ? capacity : null);
            long charge = bm.getLongProperty(BatteryManager.BATTERY_PROPERTY_CHARGE_COUNTER);
            putNullable(out, "chargeCounterUah", validCounter(charge) ? charge : null);
            long energy = bm.getLongProperty(BatteryManager.BATTERY_PROPERTY_ENERGY_COUNTER);
            putNullable(out, "energyCounterNwh", validCounter(energy) ? energy : null);
            long current = bm.getLongProperty(BatteryManager.BATTERY_PROPERTY_CURRENT_NOW);
            putNullable(out, "currentNowUa", validCounter(current) ? current : null);
        }
        out.put("chargingStatusNote", "Design-capacity %, charge/energy counters and cycle count depend on the fuel-gauge driver; current sign convention varies by OEM and is not a lab battery-health certification.");
        return out;
    }

    private static boolean validCounter(long value) {
        return value != Long.MIN_VALUE && value != Integer.MIN_VALUE && value > -100_000_000L && value < 1_000_000_000_000L;
    }

    private static String batteryStatus(int status) {
        switch (status) {
            case BatteryManager.BATTERY_STATUS_CHARGING: return "charging";
            case BatteryManager.BATTERY_STATUS_DISCHARGING: return "discharging";
            case BatteryManager.BATTERY_STATUS_FULL: return "full";
            case BatteryManager.BATTERY_STATUS_NOT_CHARGING: return "not-charging";
            default: return "unknown";
        }
    }

    private static String batteryPlugged(int plugged) {
        if ((plugged & BatteryManager.BATTERY_PLUGGED_AC) != 0) return "ac";
        if ((plugged & BatteryManager.BATTERY_PLUGGED_USB) != 0) return "usb";
        if ((plugged & BatteryManager.BATTERY_PLUGGED_WIRELESS) != 0) return "wireless";
        if (Build.VERSION.SDK_INT >= 33 && (plugged & BatteryManager.BATTERY_PLUGGED_DOCK) != 0) return "dock";
        return plugged == 0 ? "none" : "unknown";
    }

    private static String batteryHealth(int health) {
        switch (health) {
            case BatteryManager.BATTERY_HEALTH_GOOD: return "good";
            case BatteryManager.BATTERY_HEALTH_OVERHEAT: return "overheat";
            case BatteryManager.BATTERY_HEALTH_DEAD: return "dead";
            case BatteryManager.BATTERY_HEALTH_OVER_VOLTAGE: return "over-voltage";
            case BatteryManager.BATTERY_HEALTH_UNSPECIFIED_FAILURE: return "failure";
            case BatteryManager.BATTERY_HEALTH_COLD: return "cold";
            default: return "unknown";
        }
    }

    private boolean detectCutout(@Nullable View decor) {
        if (decor == null || Build.VERSION.SDK_INT < 28) return false;
        try {
            WindowInsets insets = decor.getRootWindowInsets();
            DisplayCutout cutout = insets == null ? null : insets.getDisplayCutout();
            return cutout != null && (!cutout.getBoundingRects().isEmpty() || cutout.getSafeInsetTop() > 0);
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    private JSObject displayJson(Context context, boolean cutoutFromInsets) {
        JSObject out = new JSObject();
        DisplayManager dm = (DisplayManager) context.getSystemService(Context.DISPLAY_SERVICE);
        Display display = dm != null ? dm.getDisplay(Display.DEFAULT_DISPLAY) : null;
        Configuration config = context.getResources().getConfiguration();
        android.util.DisplayMetrics metrics = context.getResources().getDisplayMetrics();
        Point real = new Point(metrics.widthPixels, metrics.heightPixels);
        if (display != null) {
            try { display.getRealSize(real); } catch (RuntimeException ignored) {}
        }
        out.put("name", display != null ? firstNonEmpty(display.getName(), "Built-in display") : "Default display");
        out.put("widthPx", real.x);
        out.put("heightPx", real.y);
        out.put("densityDpi", metrics.densityDpi);
        out.put("density", (double) metrics.density);
        out.put("scaledDensity", (double) metrics.scaledDensity);
        out.put("widthDp", config.screenWidthDp > 0 ? config.screenWidthDp : Math.round(real.x / metrics.density));
        out.put("heightDp", config.screenHeightDp > 0 ? config.screenHeightDp : Math.round(real.y / metrics.density));

        float currentHz = 60f;
        Float minHz = null, maxHz = null;
        JSArray modes = new JSArray();
        if (display != null) {
            try {
                currentHz = display.getRefreshRate();
                Display.Mode mode = display.getMode();
                if (mode != null) {
                    currentHz = mode.getRefreshRate();
                    float[] alternatives = mode.getAlternativeRefreshRates();
                    if (alternatives != null && alternatives.length > 0) {
                        minHz = alternatives[0];
                        maxHz = alternatives[alternatives.length - 1];
                        for (float hz : alternatives) {
                            minHz = Math.min(minHz, hz);
                            maxHz = Math.max(maxHz, hz);
                        }
                    }
                }
                Display.Mode[] supported = display.getSupportedModes();
                if (supported != null) {
                    for (Display.Mode item : supported) {
                        JSObject m = new JSObject();
                        m.put("id", item.getModeId());
                        m.put("widthPx", item.getPhysicalWidth());
                        m.put("heightPx", item.getPhysicalHeight());
                        m.put("refreshRateHz", Math.round(item.getRefreshRate() * 100.0) / 100.0);
                        modes.put(m);
                    }
                }
            } catch (RuntimeException ignored) {}
        }
        out.put("currentRefreshRateHz", Math.round(currentHz * 100.0) / 100.0);
        putNullable(out, "minRefreshRateHz", minHz == null ? null : Math.round(minHz * 100.0) / 100.0);
        putNullable(out, "maxRefreshRateHz", maxHz == null ? null : Math.round(maxHz * 100.0) / 100.0);
        out.put("modes", modes);

        JSArray hdr = new JSArray();
        Float minNits = null, maxNits = null, ratio = null;
        boolean wideGamut = config.isScreenWideColorGamut();
        boolean cutout = cutoutFromInsets;
        if (display != null) {
            try {
                Display.HdrCapabilities caps = display.getHdrCapabilities();
                if (caps != null) {
                    for (int type : caps.getSupportedHdrTypes()) {
                        switch (type) {
                            case Display.HdrCapabilities.HDR_TYPE_DOLBY_VISION: hdr.put("Dolby Vision"); break;
                            case Display.HdrCapabilities.HDR_TYPE_HDR10: hdr.put("HDR10"); break;
                            case Display.HdrCapabilities.HDR_TYPE_HDR10_PLUS: hdr.put("HDR10+"); break;
                            case Display.HdrCapabilities.HDR_TYPE_HLG: hdr.put("HLG"); break;
                            default: break;
                        }
                    }
                    if (caps.getDesiredMinLuminance() >= 0) minNits = caps.getDesiredMinLuminance();
                    if (caps.getDesiredMaxLuminance() > 0) maxNits = caps.getDesiredMaxLuminance();
                }
                wideGamut = wideGamut || display.isWideColorGamut();
                if (Build.VERSION.SDK_INT >= 30 && display.getCutout() != null) cutout = true;
                if (Build.VERSION.SDK_INT >= 34 && display.isHdrSdrRatioAvailable()) ratio = display.getHdrSdrRatio();
            } catch (RuntimeException ignored) {}
        }
        out.put("hdrTypes", hdr);
        putNullable(out, "minLuminanceNits", minNits);
        putNullable(out, "maxLuminanceNits", maxNits);
        putNullable(out, "hdrSdrRatio", ratio);
        out.put("wideColorGamut", wideGamut);
        out.put("cutout", cutout);
        out.put("round", config.isScreenRound());
        out.put("userRefreshRateNote", "Android can lower refresh rate dynamically while idle. Mode list shows hardware modes; per-app high-refresh or LTPO behavior may still require the OEM Display setting.");
        return out;
    }

    private JSObject camerasJson(Context context, JSArray notes) {
        JSObject out = new JSObject();
        JSArray lenses = new JSArray();
        CameraManager manager = (CameraManager) context.getSystemService(Context.CAMERA_SERVICE);
        int count = 0;
        if (manager != null && context.getPackageManager().hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
            try {
                String[] ids = manager.getCameraIdList();
                count = ids.length;
                for (String id : ids) {
                    try {
                        lenses.put(cameraLensJson(manager.getCameraCharacteristics(id), id));
                    } catch (RuntimeException | CameraAccessException error) {
                        JSObject item = new JSObject();
                        item.put("id", id);
                        item.put("facing", "unknown");
                        item.put("hardwareLevel", "unavailable");
                        item.put("focalLengthsMm", new JSArray());
                        item.put("apertures", new JSArray());
                        item.put("physicalCameraIds", new JSArray());
                        item.put("capabilities", new JSArray());
                        item.put("flash", false);
                        item.put("logicalMultiCamera", false);
                        lenses.put(item);
                    }
                }
            } catch (CameraAccessException | RuntimeException error) {
                notes.put("CameraManager characteristics unavailable: " + error.getMessage());
            }
        }
        out.put("lenses", lenses);
        out.put("logicalCount", count);
        out.put("note", "Public Camera2 characteristics only. Many OEMs hide auxiliary macro/depth/telephoto sensors behind vendor tags or report a fused logical camera; unreported focal lengths, apertures or megapixels are left as ‘Not reported’ rather than guessed.");
        return out;
    }

    private static void putFiniteDouble(JSArray array, double value) {
        if (Double.isNaN(value) || Double.isInfinite(value)) return;
        try {
            array.put(Math.round(value * 1000.0) / 1000.0);
        } catch (JSONException ignored) {}
    }

    private JSObject cameraLensJson(CameraCharacteristics c, String id) {
        JSObject out = new JSObject();
        out.put("id", id);
        Integer facing = c.get(CameraCharacteristics.LENS_FACING);
        out.put("facing", facing != null && facing == CameraCharacteristics.LENS_FACING_BACK ? "rear"
            : facing != null && facing == CameraCharacteristics.LENS_FACING_FRONT ? "front"
            : facing != null && facing == CameraCharacteristics.LENS_FACING_EXTERNAL ? "external" : "unknown");
        Integer level = c.get(CameraCharacteristics.INFO_SUPPORTED_HARDWARE_LEVEL);
        out.put("hardwareLevel", hardwareLevel(level));

        JSArray focals = new JSArray();
        float[] focalValues = c.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS);
        if (focalValues != null) for (float mm : focalValues) putFiniteDouble(focals, mm);
        out.put("focalLengthsMm", focals);

        JSArray apertures = new JSArray();
        float[] apertureValues = c.get(CameraCharacteristics.LENS_INFO_AVAILABLE_APERTURES);
        if (apertureValues != null) for (float f : apertureValues) putFiniteDouble(apertures, f);
        out.put("apertures", apertures);

        SizeF sensor = c.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE);
        putNullable(out, "sensorWidthMm", sensor == null ? null : (double) sensor.getWidth());
        putNullable(out, "sensorHeightMm", sensor == null ? null : (double) sensor.getHeight());

        android.util.Size pixelArray = c.get(CameraCharacteristics.SENSOR_INFO_PIXEL_ARRAY_SIZE);
        putNullable(out, "pixelArrayWidth", pixelArray == null ? null : pixelArray.getWidth());
        putNullable(out, "pixelArrayHeight", pixelArray == null ? null : pixelArray.getHeight());
        Rect active = c.get(CameraCharacteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE);
        putNullable(out, "activeArrayMegapixels", active != null && active.width() > 0
            ? Math.round((active.width() * (double) active.height() / 1_000_000.0) * 100.0) / 100.0 : null);

        Double maxMp = null;
        StreamConfigurationMap map = c.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
        if (map != null) {
            try {
                android.util.Size[] sizes = map.getOutputSizes(Surface.class);
                if (sizes == null) sizes = map.getOutputSizes(android.graphics.ImageFormat.PRIVATE);
                if (sizes != null) {
                    long best = 0;
                    for (android.util.Size size : sizes) best = Math.max(best, (long) size.getWidth() * size.getHeight());
                    if (best > 0) maxMp = Math.round((best / 1_000_000.0) * 100.0) / 100.0;
                }
            } catch (RuntimeException ignored) {}
        }
        putNullable(out, "maxResolutionMp", maxMp);

        int[] ois = c.get(CameraCharacteristics.LENS_INFO_AVAILABLE_OPTICAL_STABILIZATION);
        putNullable(out, "opticalStabilization", ois == null || ois.length == 0 ? null : containsInt(ois, CameraCharacteristics.LENS_OPTICAL_STABILIZATION_MODE_ON));
        int[] eis = c.get(CameraCharacteristics.CONTROL_AVAILABLE_VIDEO_STABILIZATION_MODES);
        putNullable(out, "digitalStabilization", eis == null || eis.length == 0 ? null : containsInt(eis, CameraCharacteristics.CONTROL_VIDEO_STABILIZATION_MODE_ON));
        Boolean flash = c.get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
        out.put("flash", Boolean.TRUE.equals(flash));

        int[] caps = c.get(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES);
        boolean logical = caps != null && containsInt(caps, CameraMetadata.REQUEST_AVAILABLE_CAPABILITIES_LOGICAL_MULTI_CAMERA);
        out.put("logicalMultiCamera", logical);
        JSArray physical = new JSArray();
        if (Build.VERSION.SDK_INT >= 28) {
            try {
                Set<String> ids = c.getPhysicalCameraIds();
                if (ids != null) for (String physicalId : ids) physical.put(physicalId);
            } catch (RuntimeException ignored) {}
        }
        out.put("physicalCameraIds", physical);

        if (Build.VERSION.SDK_INT >= 30) {
            Range<Float> zoom = c.get(CameraCharacteristics.CONTROL_ZOOM_RATIO_RANGE);
            if (zoom != null) {
                JSObject z = new JSObject();
                z.put("min", (double) zoom.getLower());
                z.put("max", (double) zoom.getUpper());
                out.put("zoomRatioRange", z);
            }
        }

        JSArray capNames = new JSArray();
        if (caps != null) {
            for (int cap : caps) {
                String name = capabilityName(cap);
                if (name != null) capNames.put(name);
            }
        }
        out.put("capabilities", capNames);
        return out;
    }

    private static String hardwareLevel(@Nullable Integer level) {
        if (level == null) return "unknown";
        if (level == CameraCharacteristics.INFO_SUPPORTED_HARDWARE_LEVEL_3) return "Level 3";
        if (level == CameraCharacteristics.INFO_SUPPORTED_HARDWARE_LEVEL_FULL) return "Full";
        if (level == CameraCharacteristics.INFO_SUPPORTED_HARDWARE_LEVEL_LIMITED) return "Limited";
        if (level == CameraCharacteristics.INFO_SUPPORTED_HARDWARE_LEVEL_LEGACY) return "Legacy";
        if (level == 4) return "External";
        return "Unknown (" + level + ")";
    }

    @Nullable
    private static String capabilityName(int cap) {
        switch (cap) {
            case 0: return null; // BACKWARD_COMPATIBLE is baseline, not a distinguishing badge
            case 1: return "Manual sensor";
            case 2: return "Manual post-processing";
            case 3: return "RAW";
            case 6: return "Burst capture";
            case 8: return "Depth output";
            case 9: return "High-speed video";
            case 10: return "Motion tracking";
            case 11: return "Logical multi-camera";
            case 12: return "Monochrome";
            case 13: return "Secure image data";
            case 16: return "Ultra-high-res sensor";
            case 17: return "Remosaic reprocessing";
            case 18: return "10-bit dynamic range";
            case 19: return "Stream use cases";
            default: return null;
        }
    }

    private JSObject featuresJson(Context context, JSArray notes) {
        JSObject out = new JSObject();
        PackageManager pm = context.getPackageManager();
        SensorManager sensors = (SensorManager) context.getSystemService(Context.SENSOR_SERVICE);
        TelephonyManager telephony = (TelephonyManager) context.getSystemService(Context.TELEPHONY_SERVICE);
        WifiManager wifi = (WifiManager) context.getApplicationContext().getSystemService(Context.WIFI_SERVICE);

        boolean hasTelephony = pm.hasSystemFeature(PackageManager.FEATURE_TELEPHONY);
        out.put("telephony", hasTelephony);
        Integer modems = null;
        if (hasTelephony && telephony != null) {
            try {
                modems = Build.VERSION.SDK_INT >= 30 ? telephony.getActiveModemCount() : telephony.getPhoneCount();
            } catch (SecurityException ignored) {}
        }
        putNullable(out, "simCount", modems);

        out.put("wifi", pm.hasSystemFeature(PackageManager.FEATURE_WIFI));
        out.put("wifi5Ghz", wifi != null && safeWifiBand(wifi, false));
        out.put("wifi6Ghz", Build.VERSION.SDK_INT >= 30 && wifi != null && safeWifiBand(wifi, true));
        out.put("wifiDirect", pm.hasSystemFeature(PackageManager.FEATURE_WIFI_DIRECT));
        out.put("bluetooth", pm.hasSystemFeature(PackageManager.FEATURE_BLUETOOTH));
        out.put("bluetoothLe", pm.hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE));
        out.put("nfc", pm.hasSystemFeature(PackageManager.FEATURE_NFC));
        out.put("uwb", pm.hasSystemFeature(PackageManager.FEATURE_UWB));
        out.put("fingerprint", pm.hasSystemFeature(PackageManager.FEATURE_FINGERPRINT));
        out.put("faceAuth", pm.hasSystemFeature(PackageManager.FEATURE_FACE));
        out.put("irisAuth", pm.hasSystemFeature(PackageManager.FEATURE_IRIS));
        out.put("strongboxKeystore", pm.hasSystemFeature(PackageManager.FEATURE_STRONGBOX_KEYSTORE));
        out.put("hardwareKeystore", pm.hasSystemFeature(PackageManager.FEATURE_HARDWARE_KEYSTORE));
        out.put("gyroscope", pm.hasSystemFeature(PackageManager.FEATURE_SENSOR_GYROSCOPE));
        out.put("accelerometer", pm.hasSystemFeature(PackageManager.FEATURE_SENSOR_ACCELEROMETER));
        out.put("barometer", pm.hasSystemFeature(PackageManager.FEATURE_SENSOR_BAROMETER));
        out.put("stepCounter", pm.hasSystemFeature(PackageManager.FEATURE_SENSOR_STEP_COUNTER));
        out.put("heartRate", sensors != null && sensors.getDefaultSensor(Sensor.TYPE_HEART_RATE) != null);
        out.put("ambientTemperature", sensors != null && sensors.getDefaultSensor(Sensor.TYPE_AMBIENT_TEMPERATURE) != null);
        out.put("microphone", pm.hasSystemFeature(PackageManager.FEATURE_MICROPHONE));
        out.put("usbHost", pm.hasSystemFeature(PackageManager.FEATURE_USB_HOST));
        out.put("usbAccessory", pm.hasSystemFeature(PackageManager.FEATURE_USB_ACCESSORY));
        out.put("audioLowLatency", pm.hasSystemFeature(PackageManager.FEATURE_AUDIO_LOW_LATENCY));
        out.put("audioPro", pm.hasSystemFeature(PackageManager.FEATURE_AUDIO_PRO));
        out.put("midi", pm.hasSystemFeature(PackageManager.FEATURE_MIDI));
        out.put("vrHighPerformance", pm.hasSystemFeature(PackageManager.FEATURE_VR_MODE_HIGH_PERFORMANCE));
        out.put("freeformWindows", pm.hasSystemFeature(PackageManager.FEATURE_FREEFORM_WINDOW_MANAGEMENT));
        out.put("pictureInPicture", pm.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE));
        out.put("appWidgets", pm.hasSystemFeature(PackageManager.FEATURE_APP_WIDGETS));

        JSArray folds = new JSArray();
        if (pm.hasSystemFeature(PackageManager.FEATURE_SENSOR_HINGE_ANGLE)) folds.put("Hinge-angle sensor");
        FeatureInfo foldFeature = findFeatureContaining(pm, "fold");
        if (foldFeature != null) folds.put(foldFeature.name);
        out.put("foldPostures", folds);

        String vbState = firstNonEmpty(sysProp("ro.boot.verifiedbootstate"), sysProp("ro.boot.flash.locked") != null
            ? ("1".equals(sysProp("ro.boot.flash.locked")) ? "green (locked hint)" : "orange (unlocked hint)") : null);
        putNullable(out, "verifiedBoot", emptyToNull(vbState));
        try {
            java.security.Provider[] providers = Security.getProviders();
            List<String> names = new ArrayList<>();
            for (int i = 0; i < Math.min(4, providers.length); i++) names.add(providers[i].getName() + " " + providers[i].getVersion());
            putNullable(out, "securityProvider", names.isEmpty() ? null : TextUtils.join(", ", names));
        } catch (RuntimeException ignored) {
            putNullable(out, "securityProvider", null);
        }

        out.put("network", networkJson(context));
        return out;
    }

    private static boolean safeWifiBand(WifiManager wifi, boolean sixGhz) {
        try { return sixGhz ? wifi.is6GHzBandSupported() : wifi.is5GHzBandSupported(); }
        catch (RuntimeException ignored) { return false; }
    }

    @Nullable
    private static FeatureInfo findFeatureContaining(PackageManager pm, String needle) {
        try {
            FeatureInfo[] features = pm.getSystemAvailableFeatures();
            if (features == null) return null;
            for (FeatureInfo feature : features) {
                if (feature.name != null && feature.name.toLowerCase(Locale.ROOT).contains(needle)) return feature;
            }
        } catch (RuntimeException ignored) {}
        return null;
    }

    private JSObject networkJson(Context context) {
        JSObject out = new JSObject();
        JSArray transports = new JSArray();
        boolean connected = false, validated = false, metered = true;
        Integer down = null, up = null;
        try {
            ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null) {
                Network active = cm.getActiveNetwork();
                NetworkCapabilities caps = active == null ? null : cm.getNetworkCapabilities(active);
                if (caps != null) {
                    connected = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
                    validated = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
                    if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) transports.put("VPN");
                    if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) transports.put("Wi-Fi");
                    if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) transports.put("Cellular");
                    if (caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) transports.put("Ethernet");
                    if (caps.hasTransport(NetworkCapabilities.TRANSPORT_BLUETOOTH)) transports.put("Bluetooth PAN");
                    if (caps.hasTransport(NetworkCapabilities.TRANSPORT_USB)) transports.put("USB");
                    int d = caps.getLinkDownstreamBandwidthKbps();
                    int u = caps.getLinkUpstreamBandwidthKbps();
                    if (d > 0) down = d;
                    if (u > 0) up = u;
                }
                metered = cm.isActiveNetworkMetered();
            }
        } catch (RuntimeException ignored) {}
        out.put("connected", connected);
        out.put("validated", validated);
        out.put("transports", transports);
        putNullable(out, "linkDownstreamKbps", down);
        putNullable(out, "linkUpstreamKbps", up);
        out.put("metered", metered);
        out.put("note", "Link bandwidth is the interface/capability estimate reported to ConnectivityManager (or carrier default), not a speed test. SIM count reports modem/slot count without READ_PHONE_STATE.");
        return out;
    }

    // ---------------------------------------------------------------------
    // Small helpers
    // ---------------------------------------------------------------------

    @Nullable
    private static String sysProp(String key) {
        try {
            Class<?> clazz = Class.forName("android.os.SystemProperties");
            Method get = clazz.getMethod("get", String.class);
            Object value = get.invoke(null, key);
            return value instanceof String ? emptyToNull(((String) value).trim()) : null;
        } catch (Exception ignored) {
            return null;
        }
    }

    @Nullable
    private static String readSmallFile(String path) {
        try (BufferedReader reader = new BufferedReader(new FileReader(path))) {
            return reader.readLine();
        } catch (Exception ignored) {
            return null;
        }
    }

    @Nullable
    private static Long readLongFile(String path) {
        String value = readSmallFile(path);
        if (isBlank(value)) return null;
        try { return Long.parseLong(value.trim()); } catch (NumberFormatException ignored) { return null; }
    }

    private static void putNullable(JSObject out, String key, @Nullable Object value) {
        out.put(key, value == null ? JSONObject.NULL : value);
    }

    private static JSArray stringArray(@Nullable String[] values) {
        JSArray out = new JSArray();
        if (values != null) for (String value : values) if (!isBlank(value)) out.put(value);
        return out;
    }

    private static boolean containsInt(int[] values, int target) {
        for (int value : values) if (value == target) return true;
        return false;
    }

    private static boolean isBlank(@Nullable String value) {
        return value == null || value.trim().isEmpty() || "unknown".equalsIgnoreCase(value.trim());
    }

    @Nullable
    private static String emptyToNull(@Nullable String value) {
        return isBlank(value) ? null : value.trim();
    }

    private static String valueOrUnknown(@Nullable String value) {
        String clean = emptyToNull(value);
        return clean == null ? "Unknown" : clean;
    }

    @Nullable
    private static String firstNonEmpty(@Nullable String... values) {
        if (values == null) return null;
        for (String value : values) if (!isBlank(value)) return value.trim();
        return null;
    }

    private static String formatOneUi(@Nullable String raw) {
        if (isBlank(raw) || raw.length() < 4) return "";
        try {
            int encoded = Integer.parseInt(raw);
            int major = encoded / 10000;
            int minor = (encoded / 100) % 100;
            int patch = encoded % 100;
            return " " + major + "." + minor + (patch > 0 ? "." + patch : "");
        } catch (NumberFormatException ignored) {
            return " · " + raw;
        }
    }

    private static String capitalize(@Nullable String value) {
        if (isBlank(value)) return "OEM";
        String lower = value.trim().toLowerCase(Locale.ROOT);
        return Character.toUpperCase(lower.charAt(0)) + lower.substring(1);
    }
}

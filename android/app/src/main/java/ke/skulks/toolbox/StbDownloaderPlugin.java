package ke.skulks.toolbox;

import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.database.Cursor;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Environment;
import android.os.StatFs;
import android.provider.DocumentsContract;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.util.Iterator;
import java.util.Locale;
import org.json.JSONObject;

/**
 * STB direct-media download engine.
 * Uses Android's system DownloadManager so downloads continue with the screen off / app backgrounded,
 * supports Wi-Fi-only rules and cancellation, publishes to the private STB offline library or a
 * user-picked SAF folder, and losslessly remuxes MP4 audio tracks to .m4a (never a fake .mp3).
 * Social watch pages are intentionally NOT scraped here; they plug into the ported Electron extractor.
 */
@CapacitorPlugin(name = "StbDownloader")
public class StbDownloaderPlugin extends Plugin {
    private static final String PREFS = "stb_downloader_jobs";
    private static final long PLAYBACK_CACHE_LIMIT = 1024L * 1024 * 1024; // 1 GiB LRU playback cache
    private final Object syncLock = new Object();
    private boolean receiverRegistered = false;

    private File libraryDir() {
        File dir = new File(getContext().getFilesDir(), "library");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private File stagingDir() {
        File dir = new File(getContext().getExternalFilesDir(null) != null
                ? getContext().getExternalFilesDir(null) : getContext().getFilesDir(), "stb_staging");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private File playbackCacheDir() {
        File dir = new File(getContext().getCacheDir(), "playback");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private JSONObject jobs() throws Exception {
        String raw = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("jobs", "{}");
        return new JSONObject(raw);
    }

    private void saveJobs(JSONObject jobs) {
        getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("jobs", jobs.toString()).apply();
    }

    private static String safeName(String raw, String fallbackExt) {
        String cleaned = raw == null ? "stb-media" : raw.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        if (cleaned.isEmpty()) cleaned = "stb-media";
        if (cleaned.length() > 110) cleaned = cleaned.substring(0, 110);
        if (!cleaned.contains(".")) cleaned = cleaned + "." + fallbackExt;
        return cleaned;
    }

    private static String sourceExtension(String url) {
        try {
            String path = Uri.parse(url).getPath();
            if (path == null) return "mp4";
            int slash = path.lastIndexOf('/');
            String last = slash >= 0 ? path.substring(slash + 1) : path;
            int dot = last.lastIndexOf('.');
            if (dot > 0 && dot < last.length() - 1) {
                String ext = last.substring(dot + 1).toLowerCase(Locale.ROOT);
                if (ext.matches("[a-z0-9]{2,5}")) return ext;
            }
        } catch (Exception ignored) { }
        return "mp4";
    }

    @Override
    protected void handleOnStart() {
        super.handleOnStart();
        registerCompletionReceiver();
    }

    @Override
    protected void handleOnDestroy() {
        if (receiverRegistered) {
            try { getContext().unregisterReceiver(completionReceiver); } catch (Exception ignored) { }
            receiverRegistered = false;
        }
        super.handleOnDestroy();
    }

    private void registerCompletionReceiver() {
        if (receiverRegistered) return;
        try {
            IntentFilter filter = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
            if (Build.VERSION.SDK_INT >= 33) {
                getContext().registerReceiver(completionReceiver, filter, Context.RECEIVER_EXPORTED);
            } else {
                getContext().registerReceiver(completionReceiver, filter);
            }
            receiverRegistered = true;
        } catch (Exception ignored) { }
    }

    private final BroadcastReceiver completionReceiver = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            new Thread(() -> syncAndEmit(null)).start();
        }
    };

    @PluginMethod
    public void getEnvironment(PluginCall call) {
        JSObject out = new JSObject();
        ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        boolean online = false, metered = false, wifi = false;
        if (cm != null) {
            android.net.Network network = cm.getActiveNetwork();
            NetworkCapabilities caps = network != null ? cm.getNetworkCapabilities(network) : null;
            if (caps != null) {
                online = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
                wifi = caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI);
            }
            metered = cm.isActiveNetworkMetered();
        }
        Intent battery = getContext().registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        boolean charging = false;
        if (battery != null) {
            int status = battery.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
            charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL;
        }
        out.put("online", online);
        out.put("onWifi", wifi);
        out.put("metered", metered);
        out.put("charging", charging);
        out.put("freeBytes", new StatFs(getContext().getFilesDir().getAbsolutePath()).getAvailableBytes());
        call.resolve(out);
    }

    @PluginMethod
    public void pickDestinationFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
        startActivityForResult(call, intent, "onFolderPicked");
    }

    @ActivityCallback
    private void onFolderPicked(PluginCall call, ActivityResult result) {
        JSObject out = new JSObject();
        if (result.getResultCode() != android.app.Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            out.put("picked", false);
            call.resolve(out);
            return;
        }
        Uri tree = result.getData().getData();
        try {
            getContext().getContentResolver().takePersistableUriPermission(tree,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        } catch (SecurityException ignored) { }
        String label = tree.getLastPathSegment();
        out.put("picked", true);
        out.put("kind", "saf");
        out.put("treeUri", tree.toString());
        out.put("label", label == null ? "Chosen folder" : Uri.decode(label).replace("primary:", "Internal · ").replace(":", " / "));
        call.resolve(out);
    }

    @PluginMethod
    public void startDownload(PluginCall call) {
        String taskId = call.getString("taskId", "");
        String url = call.getString("url", "");
        String outputExt = call.getString("outputExt", "mp4").toLowerCase(Locale.ROOT);
        String fileName = safeName(call.getString("fileName", "stb-media." + outputExt), outputExt);
        boolean audioOnly = Boolean.TRUE.equals(call.getBoolean("audioOnly", false));
        boolean wifiOnly = Boolean.TRUE.equals(call.getBoolean("wifiOnly", true));
        String treeUri = call.getString("treeUri", null);
        long maxBytes = call.getLong("maxBytes", 1024L * 1024 * 1024);
        if (taskId == null || taskId.isEmpty() || url == null || !(url.startsWith("https://") || url.startsWith("http://"))) {
            call.reject("A valid task id and http(s) URL are required.");
            return;
        }
        Uri uri = Uri.parse(url);
        if (uri.getUserInfo() != null) {
            call.reject("URLs with embedded @ credentials are not downloaded.");
            return;
        }
        try {
            synchronized (syncLock) {
                JSONObject all = jobs();
                if (all.has(taskId)) {
                    JSONObject existing = all.getJSONObject(taskId);
                    if ("done".equals(existing.optString("status"))) {
                        JSObject out = new JSObject();
                        out.put("jobId", existing.optString("dmId", "0"));
                        call.resolve(out);
                        return;
                    }
                }
                String sourceExt = sourceExtension(url);
                File staging = new File(stagingDir(), taskId + "." + sourceExt);
                if (staging.exists()) staging.delete();
                DownloadManager.Request request = new DownloadManager.Request(uri);
                request.setTitle(fileName);
                request.setDescription("Skulks Tool Box · " + (audioOnly ? "audio" : "video"));
                request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                request.setAllowedOverMetered(!wifiOnly);
                request.setAllowedOverRoaming(false);
                request.setDestinationUri(Uri.fromFile(staging));
                DownloadManager dm = (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
                long dmId = dm.enqueue(request);
                JSONObject job = new JSONObject();
                job.put("dmId", String.valueOf(dmId));
                job.put("url", url);
                job.put("fileName", fileName);
                job.put("audioOnly", audioOnly);
                job.put("outputExt", outputExt);
                job.put("sourceExt", sourceExt);
                job.put("treeUri", treeUri == null ? JSONObject.NULL : treeUri);
                job.put("maxBytes", maxBytes);
                job.put("status", "downloading");
                all.put(taskId, job);
                saveJobs(all);
                registerCompletionReceiver();
                JSObject out = new JSObject();
                out.put("jobId", String.valueOf(dmId));
                call.resolve(out);
            }
        } catch (Exception error) {
            call.reject("Could not start Android download: " + error.getMessage(), error);
        }
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        String taskId = call.getString("taskId", "");
        boolean cancelled = false;
        try {
            synchronized (syncLock) {
                JSONObject all = jobs();
                if (all.has(taskId)) {
                    JSONObject job = all.getJSONObject(taskId);
                    long dmId = Long.parseLong(job.optString("dmId", "0"));
                    if (dmId > 0) {
                        DownloadManager dm = (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
                        cancelled = dm.remove(dmId) > 0;
                    }
                    File staging = new File(stagingDir(), taskId + "." + job.optString("sourceExt", "mp4"));
                    if (staging.exists()) staging.delete();
                    job.put("status", "cancelled");
                    saveJobs(all);
                }
            }
        } catch (Exception ignored) { }
        JSObject event = new JSObject();
        event.put("taskId", taskId);
        event.put("phase", "cancelled");
        notifyListeners("downloadEvent", event);
        JSObject out = new JSObject();
        out.put("cancelled", cancelled);
        call.resolve(out);
    }

    @PluginMethod
    public void syncJobs(PluginCall call) {
        new Thread(() -> syncAndEmit(call)).start();
    }

    private void emit(JSObject event) { notifyListeners("downloadEvent", event); }

    private void syncAndEmit(PluginCall call) {
        JSArray events = new JSArray();
        synchronized (syncLock) {
            try {
                JSONObject all = jobs();
                DownloadManager dm = (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
                Iterator<String> keys = all.keys();
                while (keys.hasNext()) {
                    String taskId = keys.next();
                    JSONObject job = all.getJSONObject(taskId);
                    String status = job.optString("status", "downloading");
                    if (!"downloading".equals(status) && !"processing".equals(status)) continue;
                    long dmId = Long.parseLong(job.optString("dmId", "0"));
                    DownloadManager.Query query = new DownloadManager.Query().setFilterById(dmId);
                    try (Cursor cursor = dm.query(query)) {
                        if (cursor == null || !cursor.moveToFirst()) {
                            // DownloadManager pruned a very old record; only fail if staging is absent too.
                            File staging = new File(stagingDir(), taskId + "." + job.optString("sourceExt", "mp4"));
                            if (!staging.exists() || staging.length() == 0) {
                                job.put("status", "error");
                                events.put(errorEvent(taskId, "Android removed this incomplete download. Tap retry."));
                            }
                            continue;
                        }
                        int dmStatus = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                        long received = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
                        long total = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
                        long maxBytes = job.optLong("maxBytes", 1024L * 1024 * 1024);
                        if ((total > 0 && total > maxBytes) || received > maxBytes) {
                            dm.remove(dmId);
                            job.put("status", "error");
                            events.put(errorEvent(taskId, "Stopped: file exceeds your per-file size limit."));
                            continue;
                        }
                        if (dmStatus == DownloadManager.STATUS_RUNNING || dmStatus == DownloadManager.STATUS_PENDING || dmStatus == DownloadManager.STATUS_PAUSED) {
                            JSObject event = new JSObject();
                            event.put("taskId", taskId);
                            event.put("phase", "downloading");
                            event.put("receivedBytes", received);
                            event.put("totalBytes", Math.max(0, total));
                            events.put(event);
                            emit(event);
                        } else if (dmStatus == DownloadManager.STATUS_FAILED) {
                            int reason = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON));
                            job.put("status", "error");
                            events.put(errorEvent(taskId, "Android download failed (code " + reason + "). Check storage/connection and retry."));
                        } else if (dmStatus == DownloadManager.STATUS_SUCCESSFUL) {
                            job.put("status", "processing");
                            JSObject processing = new JSObject();
                            processing.put("taskId", taskId);
                            processing.put("phase", "processing");
                            processing.put("receivedBytes", received);
                            processing.put("totalBytes", Math.max(total, received));
                            emit(processing);
                            try {
                                JSObject done = publishFinished(taskId, job);
                                job.put("status", "done");
                                job.put("localRef", done.getString("localRef"));
                                job.put("playbackPath", done.getString("playbackPath"));
                                job.put("sizeBytes", done.getLong("sizeBytes"));
                                job.put("safUri", done.has("safUri") ? done.getString("safUri") : JSONObject.NULL);
                                events.put(done);
                                emit(done);
                            } catch (Exception publishError) {
                                job.put("status", "error");
                                JSObject err = errorEvent(taskId, publishError.getMessage() == null ? "Could not save the finished file." : publishError.getMessage());
                                events.put(err);
                                emit(err);
                            }
                        }
                    }
                }
                saveJobs(all);
            } catch (Exception error) {
                if (call != null) { call.reject("Sync failed: " + error.getMessage(), error); return; }
            }
        }
        if (call != null) {
            JSObject out = new JSObject();
            out.put("events", events);
            call.resolve(out);
        }
    }

    private static JSObject errorEvent(String taskId, String message) {
        JSObject event = new JSObject();
        event.put("taskId", taskId);
        event.put("phase", "error");
        event.put("error", message);
        return event;
    }

    /** Remuxes the first audio track of an MP4/MOV into .m4a without re-encoding (fast, lossless). */
    private File extractAudioToM4a(File source, String taskId) throws Exception {
        File outFile = new File(libraryDir(), taskId + ".m4a");
        MediaExtractor extractor = new MediaExtractor();
        MediaMuxer muxer = null;
        try {
            extractor.setDataSource(source.getAbsolutePath());
            int audioTrack = -1;
            String mime = null;
            for (int i = 0; i < extractor.getTrackCount(); i++) {
                MediaFormat format = extractor.getTrackFormat(i);
                String m = format.getString(MediaFormat.KEY_MIME);
                if (m != null && m.startsWith("audio/")) { audioTrack = i; mime = m; break; }
            }
            if (audioTrack < 0) throw new IllegalStateException("No audio track found in this file.");
            if (!"audio/mp4a-latm".equals(mime)) {
                throw new IllegalStateException("This file's audio codec (" + mime + ") cannot be losslessly saved as M4A. Choose MP4 to keep the original video + audio.");
            }
            extractor.selectTrack(audioTrack);
            muxer = new MediaMuxer(outFile.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
            int muxTrack = muxer.addTrack(extractor.getTrackFormat(audioTrack));
            muxer.start();
            ByteBuffer buffer = ByteBuffer.allocate(512 * 1024);
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            while (true) {
                info.size = extractor.readSampleData(buffer, 0);
                if (info.size < 0) break;
                info.presentationTimeUs = extractor.getSampleTime();
                info.flags = extractor.getSampleFlags();
                muxer.writeSampleData(muxTrack, buffer, info);
                extractor.advance();
            }
            muxer.stop();
            return outFile;
        } catch (Exception error) {
            if (outFile.exists()) outFile.delete();
            throw error;
        } finally {
            try { extractor.release(); } catch (Exception ignored) { }
            if (muxer != null) { try { muxer.release(); } catch (Exception ignored) { } }
        }
    }

    private JSObject publishFinished(String taskId, JSONObject job) throws Exception {
        boolean audioOnly = job.optBoolean("audioOnly", false);
        String sourceExt = job.optString("sourceExt", "mp4");
        String outputExt = job.optString("outputExt", "mp4");
        File staging = new File(stagingDir(), taskId + "." + sourceExt);
        if (!staging.isFile() || staging.length() == 0) throw new IllegalStateException("Downloaded file is empty.");

        File localFile;
        if (audioOnly && !sourceExt.equals(outputExt)) {
            localFile = extractAudioToM4a(staging, taskId);
            staging.delete();
        } else {
            localFile = new File(libraryDir(), taskId + "." + outputExt);
            if (localFile.exists()) localFile.delete();
            copyFile(staging, localFile);
            staging.delete();
        }

        JSObject out = new JSObject();
        out.put("taskId", taskId);
        out.put("phase", "done");
        out.put("receivedBytes", localFile.length());
        out.put("totalBytes", localFile.length());
        out.put("localRef", localFile.getAbsolutePath());
        out.put("playbackPath", localFile.getAbsolutePath());
        out.put("sizeBytes", localFile.length());

        String treeUri = job.optString("treeUri", "");
        if (treeUri != null && !treeUri.isEmpty() && !"null".equals(treeUri)) {
            // Also export a copy into the user's SAF folder; the private library copy keeps offline playback instant.
            Uri doc = exportToSaf(Uri.parse(treeUri), job.optString("fileName", localFile.getName()), localFile, audioOnly);
            if (doc != null) out.put("safUri", doc.toString());
        }
        return out;
    }

    private Uri exportToSaf(Uri tree, String displayName, File source, boolean audioOnly) {
        OutputStream out = null;
        try {
            Uri parent = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
            String mime = audioOnly
                    ? (displayName.endsWith(".mp3") ? "audio/mpeg" : "audio/mp4")
                    : (displayName.endsWith(".webm") ? "video/webm" : "video/mp4");
            Uri doc = DocumentsContract.createDocument(getContext().getContentResolver(), parent, mime, displayName);
            if (doc == null) return null;
            out = getContext().getContentResolver().openOutputStream(doc, "w");
            try (InputStream in = new FileInputStream(source)) {
                byte[] buffer = new byte[128 * 1024];
                int read;
                while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
            }
            out.flush();
            return doc;
        } catch (Exception error) {
            return null; // Library copy still succeeds; SAF export can be retried via Share.
        } finally {
            if (out != null) { try { out.close(); } catch (Exception ignored) { } }
        }
    }

    private static void copyFile(File source, File dest) throws Exception {
        try (InputStream in = new FileInputStream(source); OutputStream out = new FileOutputStream(dest)) {
            byte[] buffer = new byte[128 * 1024];
            int read;
            while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
            out.flush();
        }
    }

    @PluginMethod
    public void getPlaybackPath(PluginCall call) {
        String taskId = call.getString("taskId", "");
        try {
            JSONObject job = jobs().optJSONObject(taskId);
            if (job == null) { call.reject("Unknown download."); return; }
            String localRef = job.optString("localRef", "");
            File file = localRef.isEmpty() ? null : new File(localRef);
            if (file != null && file.isFile()) {
                JSObject out = new JSObject();
                out.put("path", file.getAbsolutePath());
                out.put("fileUri", Uri.fromFile(file).toString());
                call.resolve(out);
                return;
            }
            String safUri = job.optString("safUri", "");
            if (!safUri.isEmpty() && !"null".equals(safUri)) {
                File cached = new File(playbackCacheDir(), taskId + "." + job.optString("outputExt", "mp4"));
                if (!cached.isFile() || cached.length() == 0) {
                    prunePlaybackCache();
                    try (InputStream in = getContext().getContentResolver().openInputStream(Uri.parse(safUri));
                         OutputStream outStream = new FileOutputStream(cached)) {
                        if (in == null) throw new IllegalStateException("The saved folder copy is no longer accessible.");
                        byte[] buffer = new byte[128 * 1024];
                        int read;
                        while ((read = in.read(buffer)) != -1) outStream.write(buffer, 0, read);
                    }
                }
                JSObject out = new JSObject();
                out.put("path", cached.getAbsolutePath());
                out.put("fileUri", Uri.fromFile(cached).toString());
                call.resolve(out);
                return;
            }
            call.reject("File is missing. It may have been deleted from STB Library.");
        } catch (Exception error) {
            call.reject("Could not prepare offline playback: " + error.getMessage(), error);
        }
    }

    private void prunePlaybackCache() {
        File[] files = playbackCacheDir().listFiles();
        if (files == null) return;
        java.util.Arrays.sort(files, java.util.Comparator.comparingLong(File::lastModified));
        long total = 0;
        for (File f : files) total += f.length();
        for (File f : files) {
            if (total <= PLAYBACK_CACHE_LIMIT) break;
            total -= f.length();
            f.delete();
        }
    }

    @PluginMethod
    public void deleteDownload(PluginCall call) {
        String taskId = call.getString("taskId", "");
        boolean deleted = false;
        try {
            synchronized (syncLock) {
                JSONObject all = jobs();
                JSONObject job = all.optJSONObject(taskId);
                if (job != null) {
                    String localRef = job.optString("localRef", "");
                    if (!localRef.isEmpty()) { File f = new File(localRef); if (f.exists()) deleted = f.delete(); }
                    String safUri = job.optString("safUri", "");
                    if (!safUri.isEmpty() && !"null".equals(safUri)) {
                        try { DocumentsContract.deleteDocument(getContext().getContentResolver(), Uri.parse(safUri)); } catch (Exception ignored) { }
                    }
                    all.remove(taskId);
                    saveJobs(all);
                }
            }
            File[] cached = playbackCacheDir().listFiles((dir, name) -> name.startsWith(taskId + "."));
            if (cached != null) for (File f : cached) f.delete();
            deleted = true;
        } catch (Exception ignored) { }
        JSObject out = new JSObject();
        out.put("deleted", deleted);
        call.resolve(out);
    }

    @PluginMethod
    public void shareDownload(PluginCall call) {
        String taskId = call.getString("taskId", "");
        try {
            JSONObject job = jobs().optJSONObject(taskId);
            if (job == null) { call.reject("Unknown download."); return; }
            String localRef = job.optString("localRef", "");
            File file = localRef.isEmpty() ? null : new File(localRef);
            Uri uri;
            if (file != null && file.isFile()) {
                uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
            } else {
                String safUri = job.optString("safUri", "");
                if (safUri.isEmpty() || "null".equals(safUri)) { call.reject("File is unavailable to share."); return; }
                uri = Uri.parse(safUri);
            }
            boolean audioOnly = job.optBoolean("audioOnly", false);
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType(audioOnly ? "audio/*" : "video/*");
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.setClipData(ClipData.newRawUri(job.optString("fileName", "stb-media"), uri));
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(send, "Share from STB");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getContext().startActivity(chooser);
            JSObject out = new JSObject();
            out.put("shared", true);
            call.resolve(out);
        } catch (Exception error) {
            call.reject("Could not share this file: " + error.getMessage(), error);
        }
    }
}

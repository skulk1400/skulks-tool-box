package ke.skulks.toolbox;

import android.Manifest;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Size;
import androidx.activity.result.ActivityResult;
import androidx.annotation.Nullable;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import ke.skulks.toolbox.music.StbDsp;
import ke.skulks.toolbox.music.StbMusicService;

/** Capacitor bridge for STB Music: native engine commands, MediaStore/SAF import, artwork and backups. */
@CapacitorPlugin(
    name = "StbMusic",
    permissions = {
        @Permission(alias = StbMusicPlugin.ALIAS_AUDIO_MODERN, strings = {Manifest.permission.READ_MEDIA_AUDIO}),
        @Permission(alias = StbMusicPlugin.ALIAS_AUDIO_LEGACY, strings = {Manifest.permission.READ_EXTERNAL_STORAGE}),
        @Permission(alias = StbMusicPlugin.ALIAS_NOTIFICATIONS, strings = {Manifest.permission.POST_NOTIFICATIONS}),
    }
)
public class StbMusicPlugin extends Plugin {
    static final String ALIAS_AUDIO_MODERN = "audioModern";
    static final String ALIAS_AUDIO_LEGACY = "audioLegacy";
    static final String ALIAS_NOTIFICATIONS = "notifications";

    private static final String PERM_PREFS = "stb_music_permissions";
    private static final int MAX_BACKUP_BYTES = 12 * 1024 * 1024;
    private static final int MAX_TREE_TRACKS = 5000;
    private static final int MAX_TREE_DIRS = 250;
    private static final long MAX_ART_CACHE_BYTES = 80L * 1024 * 1024;
    private static final Set<String> AUDIO_EXTENSIONS = new HashSet<>(Arrays.asList(
        "mp3", "flac", "m4a", "mp4", "aac", "ogg", "oga", "opus", "wav", "wave", "weba", "wma", "aiff", "aif", "alac"
    ));

    private final ExecutorService ioExecutor = Executors.newFixedThreadPool(2);
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    @Nullable private StbMusicService forwardingService;
    private final StbMusicService.StateListener stateForwarder = state -> {
        if (hasListeners("state")) notifyListeners("state", state, false);
    };

    @Override
    protected void handleOnDestroy() {
        if (forwardingService != null) forwardingService.setStateListener(null);
        ioExecutor.shutdownNow();
        super.handleOnDestroy();
    }

    // ---------------------------------------------------------------------
    // Engine proxy
    // ---------------------------------------------------------------------

    private interface ServiceCall {
        void run(StbMusicService service, PluginCall call) throws Exception;
    }

    private void withService(PluginCall call, boolean includeQueueOnResolve, ServiceCall action) {
        ioExecutor.execute(() -> {
            try {
                Context context = getContext().getApplicationContext();
                StbMusicService service = StbMusicService.getInstance();
                if (service == null) {
                    Intent intent = new Intent(context, StbMusicService.class);
                    context.startService(intent);
                    long deadline = System.currentTimeMillis() + 5000;
                    while (service == null && System.currentTimeMillis() < deadline) {
                        Thread.sleep(25);
                        service = StbMusicService.getInstance();
                    }
                }
                if (service == null) {
                    call.reject("Android playback service did not start in time.");
                    return;
                }
                final StbMusicService ready = service;
                mainHandler.post(() -> {
                    attachForwarder(ready);
                    try {
                        action.run(ready, call);
                        call.resolve(ready.snapshot(includeQueueOnResolve, true));
                    } catch (Exception error) {
                        call.reject(error.getMessage() != null ? error.getMessage() : "Native audio command failed.", error);
                    }
                });
            } catch (IllegalStateException error) {
                call.reject("Android could not start playback service in the background. Open STB and press Play.", error);
            } catch (Exception error) {
                call.reject(error.getMessage() != null ? error.getMessage() : "Native audio service unavailable.", error);
            }
        });
    }

    private void attachForwarder(StbMusicService service) {
        if (forwardingService == service) return;
        if (forwardingService != null) forwardingService.setStateListener(null);
        forwardingService = service;
        service.setStateListener(stateForwarder);
    }

    private static List<StbMusicService.TrackItem> parseTracks(@Nullable JSArray array) {
        List<StbMusicService.TrackItem> out = new ArrayList<>();
        if (array == null) return out;
        for (int i = 0; i < array.length(); i++) {
            org.json.JSONObject obj = array.optJSONObject(i);
            if (obj != null) out.add(new StbMusicService.TrackItem(obj));
        }
        return out;
    }

    @PluginMethod
    public void initEngine(PluginCall call) {
        JSObject dsp = call.getObject("dsp", new JSObject());
        withService(call, true, (service, pluginCall) -> service.initEngine(dsp));
    }

    @PluginMethod
    public void getState(PluginCall call) {
        withService(call, false, (service, pluginCall) -> {});
    }

    @PluginMethod
    public void getQueue(PluginCall call) {
        withService(call, true, (service, pluginCall) -> {
            JSObject snapshot = service.snapshot(true, false);
            JSObject out = new JSObject();
            out.put("queueVersion", snapshot.getLong("queueVersion"));
            out.put("queue", snapshot.get("queue"));
            pluginCall.resolve(out);
        });
    }

    @PluginMethod
    public void setQueue(PluginCall call) {
        try {
            List<StbMusicService.TrackItem> tracks = parseTracks(call.getArray("tracks"));
            int startIndex = intOr(call.getInt("startIndex"), 0);
            boolean play = boolOr(call.getBoolean("playWhenReady"), false);
            long position = longOr(call.getLong("positionMs"), 0L);
            boolean shuffle = boolOr(call.getBoolean("shuffle"), false);
            String repeat = call.getString("repeatMode", "off");
            withService(call, true, (service, pluginCall) -> service.setQueue(tracks, startIndex, play, position, shuffle, repeat));
        } catch (Exception error) {
            call.reject("Invalid queue payload.", error);
        }
    }

    @PluginMethod
    public void updateQueue(PluginCall call) {
        try {
            List<StbMusicService.TrackItem> tracks = parseTracks(call.getArray("tracks"));
            int currentIndex = intOr(call.getInt("currentIndex"), 0);
            String currentId = call.getString("currentTrackId", null);
            boolean shuffle = boolOr(call.getBoolean("shuffle"), false);
            String repeat = call.getString("repeatMode", "off");
            withService(call, true, (service, pluginCall) -> service.updateQueue(tracks, currentIndex, currentId, shuffle, repeat));
        } catch (Exception error) {
            call.reject("Invalid queue update payload.", error);
        }
    }

    @PluginMethod
    public void transport(PluginCall call) {
        String action = call.getString("action", "");
        boolean clear = boolOr(call.getBoolean("clearQueue"), false);
        if (!Arrays.asList("play", "pause", "next", "previous", "stop").contains(action)) {
            call.reject("Unknown transport action: " + action);
            return;
        }
        withService(call, false, (service, pluginCall) -> service.transport(action, clear));
    }

    @PluginMethod
    public void seekTo(PluginCall call) {
        long position = longOr(call.getLong("positionMs"), 0L);
        withService(call, false, (service, pluginCall) -> service.seekTo(position));
    }

    @PluginMethod
    public void skipToIndex(PluginCall call) {
        int index = intOr(call.getInt("index"), 0);
        Boolean play = call.getBoolean("playWhenReady", null);
        withService(call, false, (service, pluginCall) -> service.skipToIndex(index, play, 0));
    }

    @PluginMethod
    public void setRepeat(PluginCall call) {
        String mode = call.getString("mode", "off");
        withService(call, false, (service, pluginCall) -> service.setRepeat(mode));
    }

    @PluginMethod
    public void setDsp(PluginCall call) {
        withService(call, false, (service, pluginCall) -> service.setDsp(call.getData()));
    }

    @PluginMethod
    public void setSleepTimer(PluginCall call) {
        String mode = call.getString("mode", "off");
        int minutes = intOr(call.getInt("minutes"), 30);
        withService(call, false, (service, pluginCall) -> service.setSleepTimer(mode, minutes));
    }

    // ---------------------------------------------------------------------
    // Permissions
    // ---------------------------------------------------------------------

    private String audioPermission() {
        return Build.VERSION.SDK_INT >= 33 ? Manifest.permission.READ_MEDIA_AUDIO : Manifest.permission.READ_EXTERNAL_STORAGE;
    }

    private String audioAlias() {
        return Build.VERSION.SDK_INT >= 33 ? ALIAS_AUDIO_MODERN : ALIAS_AUDIO_LEGACY;
    }

    private JSObject libraryPermissionResult() {
        Context context = getContext();
        String permission = audioPermission();
        boolean granted = ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED;
        SharedPreferences prefs = context.getSharedPreferences(PERM_PREFS, Context.MODE_PRIVATE);
        boolean asked = prefs.getBoolean("asked_" + permission, false);
        boolean rationale = getActivity() != null && ActivityCompat.shouldShowRequestPermissionRationale(getActivity(), permission);
        JSObject out = new JSObject();
        out.put("state", granted ? "granted" : (asked && !rationale ? "denied" : "prompt"));
        out.put("canAskAgain", granted || !asked || rationale);
        out.put("sdkInt", Build.VERSION.SDK_INT);
        return out;
    }

    @PluginMethod
    public void checkLibraryPermission(PluginCall call) {
        call.resolve(libraryPermissionResult());
    }

    @PluginMethod
    public void requestLibraryPermission(PluginCall call) {
        if (ContextCompat.checkSelfPermission(getContext(), audioPermission()) == PackageManager.PERMISSION_GRANTED) {
            call.resolve(libraryPermissionResult());
            return;
        }
        if (getActivity() == null) {
            call.reject("Open STB before requesting audio access.");
            return;
        }
        getContext().getSharedPreferences(PERM_PREFS, Context.MODE_PRIVATE)
            .edit().putBoolean("asked_" + audioPermission(), true).apply();
        requestPermissionForAlias(audioAlias(), call, "audioPermissionCallback");
    }

    @PermissionCallback
    private void audioPermissionCallback(PluginCall call) {
        call.resolve(libraryPermissionResult());
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        JSObject out = new JSObject();
        if (Build.VERSION.SDK_INT < 33) {
            boolean enabled = NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
            out.put("state", enabled ? "not-required" : "denied");
            call.resolve(out);
            return;
        }
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
            out.put("state", "granted");
            call.resolve(out);
            return;
        }
        if (getActivity() == null) {
            out.put("state", "prompt");
            call.resolve(out);
            return;
        }
        requestPermissionForAlias(ALIAS_NOTIFICATIONS, call, "notificationPermissionCallback");
    }

    @PermissionCallback
    private void notificationPermissionCallback(PluginCall call) {
        boolean granted = Build.VERSION.SDK_INT < 33
            || ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
        JSObject out = new JSObject();
        out.put("state", granted ? "granted" : "denied");
        call.resolve(out);
    }

    // ---------------------------------------------------------------------
    // MediaStore scan
    // ---------------------------------------------------------------------

    @PluginMethod
    public void scanDeviceAudio(PluginCall call) {
        if (ContextCompat.checkSelfPermission(getContext(), audioPermission()) != PackageManager.PERMISSION_GRANTED) {
            call.reject("Music & audio permission is not granted.");
            return;
        }
        long minDuration = Math.max(0L, longOr(call.getLong("minDurationMs"), 30_000L));
        boolean musicOnly = boolOr(call.getBoolean("musicOnly"), true);
        ioExecutor.execute(() -> {
            try {
                call.resolve(scanMediaStore(minDuration, musicOnly));
            } catch (SecurityException error) {
                call.reject("Android revoked or denied access to shared audio. Re-grant permission or use Pick files.", error);
            } catch (Exception error) {
                call.reject(error.getMessage() != null ? error.getMessage() : "MediaStore scan failed.", error);
            }
        });
    }

    private JSObject scanMediaStore(long minDurationMs, boolean musicOnly) {
        ContentResolver resolver = getContext().getContentResolver();
        List<String> projection = new ArrayList<>(Arrays.asList(
            MediaStore.Audio.Media._ID,
            MediaStore.Audio.Media.TITLE,
            MediaStore.Audio.Media.ARTIST,
            MediaStore.Audio.Media.ALBUM,
            MediaStore.Audio.Media.ALBUM_ID,
            MediaStore.Audio.Media.TRACK,
            MediaStore.Audio.Media.YEAR,
            MediaStore.Audio.Media.DURATION,
            MediaStore.Audio.Media.DATE_ADDED,
            MediaStore.Audio.Media.SIZE,
            MediaStore.Audio.Media.DISPLAY_NAME,
            MediaStore.Audio.Media.MIME_TYPE,
            MediaStore.Audio.Media.IS_MUSIC,
            MediaStore.Audio.Media.IS_RINGTONE,
            MediaStore.Audio.Media.IS_NOTIFICATION,
            MediaStore.Audio.Media.IS_ALARM
        ));
        if (Build.VERSION.SDK_INT >= 29) projection.add(MediaStore.Audio.Media.RELATIVE_PATH);
        else projection.add(MediaStore.Audio.Media.DATA);

        StringBuilder selection = new StringBuilder();
        List<String> args = new ArrayList<>();
        if (minDurationMs > 0) {
            selection.append(MediaStore.Audio.Media.DURATION).append(" >= ?");
            args.add(String.valueOf(minDurationMs));
        }
        if (musicOnly) {
            if (selection.length() > 0) selection.append(" AND ");
            selection.append("(")
                .append(MediaStore.Audio.Media.IS_MUSIC).append(" != 0 OR (")
                .append(MediaStore.Audio.Media.IS_RINGTONE).append(" = 0 AND ")
                .append(MediaStore.Audio.Media.IS_NOTIFICATION).append(" = 0 AND ")
                .append(MediaStore.Audio.Media.IS_ALARM).append(" = 0))");
        }

        JSArray tracks = new JSArray();
        int scanned = 0;
        try (Cursor cursor = resolver.query(
            MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
            projection.toArray(new String[0]),
            selection.length() > 0 ? selection.toString() : null,
            args.isEmpty() ? null : args.toArray(new String[0]),
            MediaStore.Audio.Media.DATE_ADDED + " DESC"
        )) {
            if (cursor != null) {
                while (cursor.moveToNext() && scanned < 20_000) {
                    scanned++;
                    long id = getLong(cursor, MediaStore.Audio.Media._ID, 0);
                    if (id <= 0) continue;
                    String displayName = getString(cursor, MediaStore.Audio.Media.DISPLAY_NAME);
                    String title = getString(cursor, MediaStore.Audio.Media.TITLE);
                    String artist = getString(cursor, MediaStore.Audio.Media.ARTIST);
                    String album = getString(cursor, MediaStore.Audio.Media.ALBUM);
                    long duration = getLong(cursor, MediaStore.Audio.Media.DURATION, 0);
                    long size = getLong(cursor, MediaStore.Audio.Media.SIZE, 0);
                    long albumId = getLong(cursor, MediaStore.Audio.Media.ALBUM_ID, 0);
                    long rawTrack = getLong(cursor, MediaStore.Audio.Media.TRACK, 0);
                    long year = getLong(cursor, MediaStore.Audio.Media.YEAR, 0);
                    long addedSeconds = getLong(cursor, MediaStore.Audio.Media.DATE_ADDED, 0);
                    String folder = null;
                    if (Build.VERSION.SDK_INT >= 29) {
                        folder = trimSlash(getString(cursor, MediaStore.Audio.Media.RELATIVE_PATH));
                    } else {
                        String data = getString(cursor, MediaStore.Audio.Media.DATA);
                        if (data != null && data.contains("/")) {
                            int slash = data.lastIndexOf('/');
                            folder = data.substring(0, slash);
                        }
                    }

                    JSObject item = new JSObject();
                    item.put("id", "android-media:" + id);
                    item.put("source", "android-media");
                    item.put("title", cleanTag(title, stripExtension(displayName, "Unknown title")));
                    item.put("artist", cleanArtist(artist));
                    item.put("album", cleanTag(album, "Unknown album"));
                    item.put("durationMs", Math.max(0, duration));
                    item.put("uri", ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, id).toString());
                    if (albumId > 0) item.put("albumId", String.valueOf(albumId));
                    if (rawTrack > 0) {
                        if (rawTrack >= 1000) {
                            item.put("discNumber", (int) (rawTrack / 1000));
                            item.put("trackNumber", (int) (rawTrack % 1000));
                        } else {
                            item.put("trackNumber", (int) rawTrack);
                        }
                    }
                    if (year > 0) item.put("year", (int) year);
                    if (folder != null && !folder.isEmpty()) item.put("folder", folder);
                    if (displayName != null) item.put("fileName", displayName);
                    String mime = getString(cursor, MediaStore.Audio.Media.MIME_TYPE);
                    if (mime != null) item.put("mimeType", mime);
                    if (size > 0) item.put("sizeBytes", size);
                    if (size > 0 && duration > 1000) item.put("bitrateKbps", Math.round((size * 8.0) / duration));
                    item.put("dateAdded", addedSeconds > 0 ? addedSeconds * 1000L : System.currentTimeMillis());
                    tracks.put(item);
                }
            }
        }
        JSObject out = new JSObject();
        out.put("tracks", tracks);
        out.put("mediaStoreVersion", Build.VERSION.SDK_INT >= 29 ? MediaStore.getVersion(getContext()) : "legacy");
        return out;
    }

    // ---------------------------------------------------------------------
    // Storage Access Framework: files & folders (no broad storage permission)
    // ---------------------------------------------------------------------

    @PluginMethod
    public void pickAudioFiles(PluginCall call) {
        if (getActivity() == null) {
            call.reject("File picker requires STB to be open.");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("audio/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
            "audio/*", "application/ogg", "application/x-flac", "video/mp4", "application/mp4"
        });
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, intent, "pickedAudioFiles");
    }

    @ActivityCallback
    private void pickedAudioFiles(PluginCall call, ActivityResult result) {
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            JSObject out = new JSObject();
            out.put("tracks", new JSArray());
            out.put("cancelled", true);
            call.resolve(out);
            return;
        }
        Intent data = result.getData();
        List<Uri> uris = new ArrayList<>();
        if (data.getClipData() != null) {
            for (int i = 0; i < data.getClipData().getItemCount() && i < 1000; i++) {
                Uri uri = data.getClipData().getItemAt(i).getUri();
                if (uri != null) uris.add(uri);
            }
        } else if (data.getData() != null) {
            uris.add(data.getData());
        }
        int flags = data.getFlags() & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        ioExecutor.execute(() -> {
            JSArray tracks = new JSArray();
            Set<String> seen = new HashSet<>();
            for (Uri uri : uris) {
                persistUri(uri, flags);
                if (!seen.add(uri.toString())) continue;
                JSObject track = describeDocument(uri, null);
                if (track != null) tracks.put(track);
            }
            JSObject out = new JSObject();
            out.put("tracks", tracks);
            out.put("cancelled", false);
            call.resolve(out);
        });
    }

    @PluginMethod
    public void pickAudioFolder(PluginCall call) {
        if (getActivity() == null) {
            call.reject("Folder picker requires STB to be open.");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
            | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
            | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
        startActivityForResult(call, intent, "pickedAudioFolder");
    }

    @ActivityCallback
    private void pickedAudioFolder(PluginCall call, ActivityResult result) {
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            JSObject out = new JSObject();
            out.put("tracks", new JSArray());
            out.put("cancelled", true);
            call.resolve(out);
            return;
        }
        Intent data = result.getData();
        Uri treeUri = data.getData();
        int flags = data.getFlags() & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        persistUri(treeUri, flags);
        ioExecutor.execute(() -> {
            JSArray tracks = new JSArray();
            boolean truncated = false;
            String rootLabel = "Selected folder";
            ContentResolver resolver = getContext().getContentResolver();
            String rootDocId = DocumentsContract.getTreeDocumentId(treeUri);
            Uri rootDoc = DocumentsContract.buildDocumentUriUsingTree(treeUri, rootDocId);
            String[] name = queryDocumentBasics(rootDoc);
            if (name != null && name[0] != null) rootLabel = name[0];

            ArrayDeque<String[]> pending = new ArrayDeque<>();
            pending.add(new String[]{rootDocId, rootLabel});
            Set<String> visited = new HashSet<>();
            int dirs = 0;
            while (!pending.isEmpty()) {
                if (tracks.length() >= MAX_TREE_TRACKS || dirs >= MAX_TREE_DIRS) {
                    truncated = true;
                    break;
                }
                String[] current = pending.pollFirst();
                if (current == null || !visited.add(current[0])) continue;
                if (current[1].startsWith(".") && dirs > 0) continue;
                dirs++;
                Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, current[0]);
                try (Cursor cursor = resolver.query(childrenUri, new String[]{
                    DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                    DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                    DocumentsContract.Document.COLUMN_MIME_TYPE,
                    DocumentsContract.Document.COLUMN_FLAGS,
                }, null, null, null)) {
                    if (cursor == null) continue;
                    while (cursor.moveToNext()) {
                        if (tracks.length() >= MAX_TREE_TRACKS) { truncated = true; break; }
                        String docId = cursor.getString(0);
                        String display = cursor.getString(1);
                        String mime = cursor.getString(2);
                        if (display == null || display.startsWith(".")) continue;
                        if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                            pending.addLast(new String[]{docId, current[1] + "/" + display});
                        } else if (isAudio(display, mime)) {
                            Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
                            JSObject item = describeDocument(docUri, current[1]);
                            if (item != null) tracks.put(item);
                        }
                    }
                } catch (SecurityException ignored) {
                    // Revoked sub-tree access: keep whatever was readable.
                }
            }
            JSObject out = new JSObject();
            out.put("tracks", tracks);
            out.put("treeUri", treeUri.toString());
            out.put("folderLabel", rootLabel);
            out.put("cancelled", false);
            out.put("truncated", truncated);
            call.resolve(out);
        });
    }

    @Nullable
    private String[] queryDocumentBasics(Uri uri) {
        try (Cursor cursor = getContext().getContentResolver().query(uri, new String[]{
            OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE
        }, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                return new String[]{cursor.getString(0), cursor.isNull(1) ? "0" : String.valueOf(cursor.getLong(1))};
            }
        } catch (RuntimeException ignored) {}
        return null;
    }

    @Nullable
    private JSObject describeDocument(Uri uri, @Nullable String folder) {
        ContentResolver resolver = getContext().getContentResolver();
        String[] basics = queryDocumentBasics(uri);
        String displayName = basics != null && basics[0] != null ? basics[0] : lastSegment(uri);
        long size = basics != null ? parseLong(basics[1], 0) : 0;
        String mime = null;
        try { mime = resolver.getType(uri); } catch (RuntimeException ignored) {}
        if (!isAudio(displayName, mime)) return null;

        MediaMetadataRetriever retriever = new MediaMetadataRetriever();
        String title = null, artist = null, album = null, albumArtist = null, genre = null;
        long duration = 0, bitrate = 0, sampleRate = 0;
        int trackNumber = 0, discNumber = 0, year = 0;
        try {
            retriever.setDataSource(getContext(), uri);
            title = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE);
            artist = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST);
            album = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM);
            albumArtist = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUMARTIST);
            genre = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_GENRE);
            duration = parseLong(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION), 0);
            bitrate = parseLong(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_BITRATE), 0);
            trackNumber = parseLeadingInt(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_CD_TRACK_NUMBER));
            discNumber = parseLeadingInt(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DISC_NUMBER));
            year = parseLeadingInt(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_YEAR));
            if (year <= 0) {
                String date = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DATE);
                year = parseLeadingInt(date);
            }
            if (Build.VERSION.SDK_INT >= 31) {
                sampleRate = parseLong(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_SAMPLERATE), 0);
            }
        } catch (RuntimeException ignored) {
            // Unusual container: still list it if the OS picker exposed it as audio.
        } finally {
            try { retriever.release(); } catch (Exception ignored) {}
        }

        JSObject item = new JSObject();
        item.put("id", "android-doc:" + shortHash(uri.toString()));
        item.put("source", "android-document");
        item.put("title", cleanTag(title, stripExtension(displayName, "Unknown title")));
        item.put("artist", cleanArtist(artist));
        item.put("album", cleanTag(album, folder != null ? lastSegmentName(folder) : "Unknown album"));
        if (albumArtist != null && !albumArtist.trim().isEmpty()) item.put("albumArtist", albumArtist.trim());
        if (genre != null && !genre.trim().isEmpty()) item.put("genre", genre.trim());
        if (year > 0) item.put("year", year);
        if (trackNumber > 0) item.put("trackNumber", trackNumber);
        if (discNumber > 0) item.put("discNumber", discNumber);
        item.put("durationMs", Math.max(0, duration));
        item.put("uri", uri.toString());
        if (folder != null) item.put("folder", folder);
        item.put("fileName", displayName);
        if (mime != null) item.put("mimeType", mime);
        if (size > 0) item.put("sizeBytes", size);
        if (bitrate > 0) item.put("bitrateKbps", Math.max(1, Math.round(bitrate / 1000.0)));
        else if (size > 0 && duration > 1000) item.put("bitrateKbps", Math.round((size * 8.0) / duration));
        if (sampleRate > 0) item.put("sampleRateHz", sampleRate);
        item.put("dateAdded", System.currentTimeMillis());
        if (duration <= 0) item.put("unsupported", true);
        return item;
    }

    private void persistUri(Uri uri, int flags) {
        try {
            int mode = flags & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            if (mode == 0) mode = Intent.FLAG_GRANT_READ_URI_PERMISSION;
            getContext().getContentResolver().takePersistableUriPermission(uri, mode);
        } catch (SecurityException ignored) {
            // Providers without persistable grants still work for the current process session.
        }
    }

    // ---------------------------------------------------------------------
    // Artwork cache
    // ---------------------------------------------------------------------

    @PluginMethod
    public void getArtwork(PluginCall call) {
        String uriString = call.getString("uri", "");
        String key = call.getString("key", uriString);
        int sizePx = Math.max(96, Math.min(768, intOr(call.getInt("sizePx"), 384)));
        if (uriString == null || uriString.isEmpty()) {
            JSObject out = new JSObject();
            out.put("fileUrl", org.json.JSONObject.NULL);
            call.resolve(out);
            return;
        }
        final String targetUri = uriString;
        final String cacheKey = key == null ? uriString : key;
        ioExecutor.execute(() -> {
            JSObject out = new JSObject();
            try {
                File dir = new File(getContext().getCacheDir(), "stb-art");
                if (!dir.exists()) dir.mkdirs();
                File target = new File(dir, shortHash(cacheKey + ":" + sizePx) + ".webp");
                if (!target.exists() || target.length() == 0) {
                    Bitmap art = loadArtworkBitmap(targetUri, cacheKey, sizePx);
                    if (art == null) {
                        out.put("fileUrl", org.json.JSONObject.NULL);
                        call.resolve(out);
                        return;
                    }
                    File temp = new File(dir, target.getName() + ".tmp");
                    try (FileOutputStream stream = new FileOutputStream(temp)) {
                        if (Build.VERSION.SDK_INT >= 30) art.compress(Bitmap.CompressFormat.WEBP_LOSSY, 86, stream);
                        else art.compress(Bitmap.CompressFormat.WEBP, 86, stream);
                    }
                    art.recycle();
                    if (!temp.renameTo(target)) {
                        if (target.exists()) target.delete();
                        temp.renameTo(target);
                    }
                    trimArtCache(dir);
                }
                out.put("fileUrl", target.exists() ? Uri.fromFile(target).toString() : null);
                call.resolve(out);
            } catch (Exception error) {
                out.put("fileUrl", org.json.JSONObject.NULL);
                call.resolve(out);
            }
        });
    }

    @Nullable
    private Bitmap loadArtworkBitmap(String uriString, String cacheKey, int sizePx) {
        ContentResolver resolver = getContext().getContentResolver();
        Uri uri = Uri.parse(uriString);
        if (Build.VERSION.SDK_INT >= 29) {
            try {
                Bitmap thumb = resolver.loadThumbnail(uri, new Size(sizePx, sizePx), null);
                if (thumb != null) return squareScale(thumb, sizePx);
            } catch (Exception ignored) {}
        }
        MediaMetadataRetriever retriever = new MediaMetadataRetriever();
        try {
            retriever.setDataSource(getContext(), uri);
            byte[] embedded = retriever.getEmbeddedPicture();
            if (embedded != null && embedded.length > 0) {
                Bitmap decoded = BitmapFactory.decodeByteArray(embedded, 0, embedded.length);
                if (decoded != null) return squareScale(decoded, sizePx);
            }
        } catch (RuntimeException ignored) {
        } finally {
            try { retriever.release(); } catch (Exception ignored) {}
        }
        if (cacheKey.startsWith("album-")) {
            String albumId = cacheKey.substring("album-".length());
            if (albumId.matches("\\d+")) {
                Uri artUri = Uri.parse("content://media/external/audio/albumart/" + albumId);
                try (InputStream stream = resolver.openInputStream(artUri)) {
                    if (stream != null) {
                        Bitmap decoded = BitmapFactory.decodeStream(stream);
                        if (decoded != null) return squareScale(decoded, sizePx);
                    }
                } catch (Exception ignored) {}
            }
        }
        return null;
    }

    private static Bitmap squareScale(Bitmap source, int size) {
        if (source.getWidth() == size && source.getHeight() == size) return source;
        int side = Math.min(source.getWidth(), source.getHeight());
        int x = Math.max(0, (source.getWidth() - side) / 2);
        int y = Math.max(0, (source.getHeight() - side) / 2);
        Bitmap cropped = Bitmap.createBitmap(source, x, y, side, side);
        Bitmap scaled = Bitmap.createScaledBitmap(cropped, size, size, true);
        if (cropped != source) cropped.recycle();
        if (scaled != source) source.recycle();
        return scaled;
    }

    private static void trimArtCache(File dir) {
        File[] files = dir.listFiles((d, name) -> name.endsWith(".webp") || name.endsWith(".tmp"));
        if (files == null) return;
        long total = 0;
        for (File file : files) total += file.length();
        if (total <= MAX_ART_CACHE_BYTES) return;
        Arrays.sort(files, Comparator.comparingLong(File::lastModified));
        for (File file : files) {
            if (total <= MAX_ART_CACHE_BYTES * 0.8) break;
            long length = file.length();
            if (file.delete()) total -= length;
        }
    }

    // ---------------------------------------------------------------------
    // Backup export / import via SAF
    // ---------------------------------------------------------------------

    @PluginMethod
    public void exportBackup(PluginCall call) {
        String fileName = call.getString("fileName", "stb-music-backup.json");
        if (!fileName.endsWith(".json")) fileName = fileName + ".json";
        String json = call.getString("json", "");
        if (json == null || json.getBytes(StandardCharsets.UTF_8).length > MAX_BACKUP_BYTES) {
            call.reject("Backup payload is empty or exceeds 12 MiB.");
            return;
        }
        if (getActivity() == null) {
            call.reject("Open STB to choose a backup destination.");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/json");
        intent.putExtra(Intent.EXTRA_TITLE, fileName);
        startActivityForResult(call, intent, "backupExported");
    }

    @ActivityCallback
    private void backupExported(PluginCall call, ActivityResult result) {
        JSObject out = new JSObject();
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            out.put("saved", false);
            call.resolve(out);
            return;
        }
        Uri uri = result.getData().getData();
        String json = call.getString("json", "");
        ioExecutor.execute(() -> {
            try (OutputStream stream = getContext().getContentResolver().openOutputStream(uri, "wt")) {
                if (stream == null) throw new IllegalStateException("Could not open the chosen backup file.");
                stream.write(json.getBytes(StandardCharsets.UTF_8));
                stream.flush();
                out.put("saved", true);
                out.put("uri", uri.toString());
                call.resolve(out);
            } catch (Exception error) {
                call.reject("Could not write backup: " + error.getMessage(), error);
            }
        });
    }

    @PluginMethod
    public void importBackup(PluginCall call) {
        if (getActivity() == null) {
            call.reject("Open STB to choose a backup file.");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        // Some Android file managers label .json as text/plain or octet-stream; schema is validated in TS.
        intent.setType("*/*");
        startActivityForResult(call, intent, "backupImported");
    }

    @ActivityCallback
    private void backupImported(PluginCall call, ActivityResult result) {
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            JSObject out = new JSObject();
            out.put("cancelled", true);
            call.resolve(out);
            return;
        }
        Uri uri = result.getData().getData();
        ioExecutor.execute(() -> {
            try (InputStream stream = getContext().getContentResolver().openInputStream(uri)) {
                if (stream == null) throw new IllegalStateException("Could not open the chosen file.");
                ByteArrayOutputStream buffer = new ByteArrayOutputStream();
                byte[] chunk = new byte[16_384];
                int read;
                while ((read = stream.read(chunk)) != -1) {
                    if (buffer.size() + read > MAX_BACKUP_BYTES) {
                        call.reject("That file exceeds the 12 MiB STB backup limit.");
                        return;
                    }
                    buffer.write(chunk, 0, read);
                }
                JSObject out = new JSObject();
                out.put("cancelled", false);
                out.put("json", buffer.toString(StandardCharsets.UTF_8.name()));
                call.resolve(out);
            } catch (Exception error) {
                call.reject("Could not read backup: " + error.getMessage(), error);
            }
        });
    }

    // ---------------------------------------------------------------------
    // Small helpers
    // ---------------------------------------------------------------------

    private static int intOr(@Nullable Integer value, int fallback) { return value == null ? fallback : value; }
    private static long longOr(@Nullable Long value, long fallback) { return value == null ? fallback : value; }
    private static boolean boolOr(@Nullable Boolean value, boolean fallback) { return value == null ? fallback : value; }

    private static long parseLong(@Nullable String value, long fallback) {
        if (value == null) return fallback;
        try { return Long.parseLong(value.trim()); } catch (NumberFormatException ignored) { return fallback; }
    }

    private static int parseLeadingInt(@Nullable String value) {
        if (value == null) return 0;
        String trimmed = value.trim();
        int end = 0;
        while (end < trimmed.length() && Character.isDigit(trimmed.charAt(end))) end++;
        if (end == 0) return 0;
        try { return Integer.parseInt(trimmed.substring(0, end)); } catch (NumberFormatException ignored) { return 0; }
    }

    @Nullable
    private static String getString(Cursor cursor, String column) {
        int index = cursor.getColumnIndex(column);
        return index < 0 || cursor.isNull(index) ? null : cursor.getString(index);
    }

    private static long getLong(Cursor cursor, String column, long fallback) {
        int index = cursor.getColumnIndex(column);
        return index < 0 || cursor.isNull(index) ? fallback : cursor.getLong(index);
    }

    private static String cleanTag(@Nullable String value, String fallback) {
        if (value == null) return fallback;
        String trimmed = value.trim();
        return trimmed.isEmpty() || "<unknown>".equalsIgnoreCase(trimmed) ? fallback : trimmed;
    }

    private static String cleanArtist(@Nullable String value) {
        return cleanTag(value, "Unknown artist");
    }

    private static String stripExtension(@Nullable String name, String fallback) {
        if (name == null || name.trim().isEmpty()) return fallback;
        String clean = name.trim();
        int dot = clean.lastIndexOf('.');
        return dot > 0 ? clean.substring(0, dot) : clean;
    }

    private static boolean isAudio(@Nullable String name, @Nullable String mime) {
        if (mime != null && (mime.startsWith("audio/") || "application/ogg".equals(mime) || "application/x-flac".equals(mime))) return true;
        if (name == null) return false;
        int dot = name.lastIndexOf('.');
        return dot >= 0 && AUDIO_EXTENSIONS.contains(name.substring(dot + 1).toLowerCase(Locale.ROOT));
    }

    @Nullable
    private static String trimSlash(@Nullable String value) {
        if (value == null) return null;
        String out = value;
        while (out.endsWith("/")) out = out.substring(0, out.length() - 1);
        return out;
    }

    private static String lastSegment(Uri uri) {
        String segment = uri.getLastPathSegment();
        return segment == null ? "audio" : segment;
    }

    private static String lastSegmentName(String path) {
        int slash = path.lastIndexOf('/');
        return slash >= 0 && slash + 1 < path.length() ? path.substring(slash + 1) : path;
    }

    private static String shortHash(String input) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(input.getBytes(StandardCharsets.UTF_8));
            StringBuilder out = new StringBuilder(24);
            for (int i = 0; i < 12; i++) out.append(String.format(Locale.ROOT, "%02x", hash[i]));
            return out.toString();
        } catch (Exception error) {
            return Integer.toHexString(input.hashCode());
        }
    }
}

package ke.skulks.toolbox.music;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.audiofx.BassBoost;
import android.media.audiofx.Equalizer;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.ForwardingSimpleBasePlayer;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.common.util.Util;
import androidx.media3.datasource.DataSourceBitmapLoader;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.session.CacheBitmapLoader;
import androidx.media3.session.DefaultMediaNotificationProvider;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import ke.skulks.toolbox.MainActivity;
import ke.skulks.toolbox.R;
import org.json.JSONObject;

/**
 * Native STB Music playback service.
 *
 * Both ExoPlayers hold the same mediaId-keyed queue. The active deck owns audio focus and
 * becoming-noisy handling; the standby deck pre-buffers the next item and plays the incoming
 * half of a crossfade. ForwardingSimpleBasePlayer hands the MediaSession to the incoming deck
 * at overlap completion without tearing down lock-screen/headset controllers.
 */
@OptIn(markerClass = UnstableApi.class)
public class StbMusicService extends MediaSessionService {
    public static final String CHANNEL_ID = "stb_playback";
    private static final String PREFS = "stb_native_music_v1";
    private static final int NOTIFICATION_ID = 4101;
    private static final int MAX_PERSISTED_QUEUE = 2000;
    private static final long TICK_MS = 100L;

    public interface StateListener {
        void onState(JSObject state);
    }

    public static final class TrackItem {
        public final String id;
        public final String uri;
        public final String title;
        public final String artist;
        public final String album;
        public final long durationMs;
        @Nullable public final String albumId;

        public TrackItem(JSONObject raw) {
            id = safe(raw.optString("id", raw.optString("uri", "")));
            uri = safe(raw.optString("uri", ""));
            title = safe(raw.optString("title", "Unknown title"));
            artist = safe(raw.optString("artist", "Unknown artist"));
            album = safe(raw.optString("album", "Unknown album"));
            Long dur = StbDsp.readLong(raw, "durationMs");
            durationMs = dur == null ? 0L : Math.max(0L, dur);
            String rawAlbumId = raw.optString("albumId", "");
            albumId = rawAlbumId.isEmpty() ? null : rawAlbumId;
        }

        public MediaItem toMediaItem() {
            MediaMetadata.Builder meta = new MediaMetadata.Builder()
                .setTitle(title)
                .setArtist(artist)
                .setAlbumTitle(album)
                .setMediaType(MediaMetadata.MEDIA_TYPE_MUSIC)
                .setIsPlayable(true);
            if (durationMs > 0) meta.setDurationMs(durationMs);
            if (albumId != null && !albumId.isEmpty()) {
                meta.setArtworkUri(Uri.parse("content://media/external/audio/albumart/" + albumId));
            }
            return new MediaItem.Builder()
                .setMediaId(id.isEmpty() ? uri : id)
                .setUri(Uri.parse(uri))
                .setMediaMetadata(meta.build())
                .build();
        }

        public JSObject toJson() {
            JSObject out = new JSObject();
            out.put("id", id);
            out.put("uri", uri);
            out.put("title", title);
            out.put("artist", artist);
            out.put("album", album);
            out.put("durationMs", durationMs);
            if (albumId != null) out.put("albumId", albumId);
            return out;
        }

        private static String safe(@Nullable String value) {
            return value == null ? "" : value;
        }
    }

    /** One ExoPlayer plus its audio-session-scoped platform effects. */
    private final class Deck implements Player.Listener {
        final int slot;
        final ExoPlayer player;
        int sessionId;
        @Nullable Equalizer equalizer;
        @Nullable BassBoost bassBoost;
        float fadeWeight;

        Deck(int slot, boolean ownsTransportFocus) {
            this.slot = slot;
            this.fadeWeight = slot == 0 ? 1f : 0f;
            this.sessionId = Util.generateAudioSessionId(StbMusicService.this);
            AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA)
                .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                .build();
            player = new ExoPlayer.Builder(StbMusicService.this)
                .setAudioAttributes(attrs, ownsTransportFocus)
                .setHandleAudioBecomingNoisy(ownsTransportFocus)
                .setWakeMode(C.WAKE_MODE_LOCAL)
                .setPauseAtEndOfMediaItems(false)
                .build();
            // Pre-assign the session ID so platform effects exist before the first prepare.
            player.setAudioSessionId(sessionId);
            player.setRepeatMode(exoRepeatMode());
            player.setShuffleModeEnabled(false);
            player.setPlaybackParameters(new PlaybackParameters(dsp.playbackSpeed));
            player.addListener(this);
            attachEffects(sessionId);
            applyEffects();
            applyVolume();
        }

        void attachEffects(int newSessionId) {
            if (newSessionId == C.AUDIO_SESSION_ID_UNSET || newSessionId == 0) return;
            if (newSessionId == sessionId && equalizer != null) return;
            sessionId = newSessionId;
            releaseEffects();
            try {
                equalizer = new Equalizer(0, sessionId);
                equalizer.setEnabled(dsp.eqEnabled);
            } catch (RuntimeException error) {
                equalizer = null;
            }
            try {
                bassBoost = new BassBoost(0, sessionId);
                bassBoost.setEnabled(dsp.eqEnabled && dsp.bassBoostStrength > 0);
            } catch (RuntimeException error) {
                bassBoost = null;
            }
        }

        void releaseEffects() {
            if (equalizer != null) {
                try { equalizer.release(); } catch (RuntimeException ignored) {}
                equalizer = null;
            }
            if (bassBoost != null) {
                try { bassBoost.release(); } catch (RuntimeException ignored) {}
                bassBoost = null;
            }
        }

        void applyEffects() {
            Equalizer eq = equalizer;
            if (eq != null) {
                try {
                    short[] range = eq.getBandLevelRange();
                    short bands = eq.getNumberOfBands();
                    for (short band = 0; band < bands; band++) {
                        double centerHz = eq.getCenterFreq(band) / 1000.0;
                        double gainDb = StbDsp.clamp(dsp.interpolate(centerHz), range[0] / 100.0, range[1] / 100.0);
                        short mb = (short) Math.round(gainDb * 100);
                        eq.setBandLevel(band, (short) Math.max(range[0], Math.min(range[1], mb)));
                    }
                    eq.setEnabled(dsp.eqEnabled);
                } catch (RuntimeException ignored) {
                    // Some OEM effects reject updates while their audio track is re-opening.
                }
            }
            BassBoost bass = bassBoost;
            if (bass != null) {
                try {
                    short strength = (short) StbDsp.clamp(dsp.bassBoostStrength, 0, 1000);
                    if (bass.getStrengthSupported()) bass.setStrength(strength);
                    bass.setEnabled(dsp.eqEnabled && strength > 0);
                } catch (RuntimeException ignored) {}
            }
        }

        void applyVolume() {
            float volume = (float) StbDsp.clamp(fadeWeight * dsp.preampLinear(), 0f, 1f);
            player.setVolume(volume);
        }

        void setOwnsTransport(boolean owns) {
            AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA)
                .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                .build();
            player.setAudioAttributes(attrs, owns);
            player.setHandleAudioBecomingNoisy(owns);
        }

        void release() {
            player.removeListener(this);
            releaseEffects();
            player.release();
        }

        @Override
        public void onAudioSessionIdChanged(int audioSessionId) {
            attachEffects(audioSessionId);
            applyEffects();
            emitThrottled(true);
        }

        @Override
        public void onMediaItemTransition(@Nullable MediaItem mediaItem, int reason) {
            if (slot != activeSlot) return;
            if (reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO
                || reason == Player.MEDIA_ITEM_TRANSITION_REASON_SEEK) {
                if (crossfading && reason == Player.MEDIA_ITEM_TRANSITION_REASON_SEEK) {
                    cancelCrossfade();
                }
                preparedStandbyIndex = -1;
                errorSkipCount = 0;
                lastError = null;
            }
            persistSessionSoon();
            emitThrottled(true);
            scheduleTick();
        }

        @Override
        public void onEvents(Player source, Player.Events events) {
            if (slot != activeSlot) return;
            if (events.contains(Player.EVENT_IS_PLAYING_CHANGED)
                || events.contains(Player.EVENT_PLAYBACK_STATE_CHANGED)
                || events.contains(Player.EVENT_PLAY_WHEN_READY_CHANGED)) {
                if (crossfading && !isPlaying()) {
                    // User or audio-focus loss paused the active deck mid-overlap: pause both.
                    decks[1 - activeSlot].player.pause();
                    cancelCrossfade();
                }
                if (source.getPlaybackState() == Player.STATE_ENDED && !crossfading) {
                    handleNaturalEnd();
                }
                persistSessionSoon();
                emitThrottled(true);
                scheduleTick();
            }
        }

        @Override
        public void onPlayerError(PlaybackException error) {
            if (slot != activeSlot) return;
            String message = error.getMessage() != null ? error.getMessage() : "Playback error";
            lastError = "Could not play this item (" + error.getErrorCodeName() + "): " + message;
            int idx = currentIndex();
            int next = nextIndex(idx);
            if (next >= 0 && next != idx && errorSkipCount < Math.min(queue.size(), 3)) {
                errorSkipCount++;
                mainHandler.postDelayed(() -> {
                    if (slot != activeSlot || queue.isEmpty()) return;
                    int target = nextIndex(currentIndex());
                    if (target >= 0) skipToIndex(target, true, 0);
                }, 250);
            }
            emitThrottled(true);
        }
    }

    @OptIn(markerClass = UnstableApi.class)
    private static final class DeckFacade extends ForwardingSimpleBasePlayer {
        DeckFacade(Player initial) {
            super(initial);
        }

        void handOff(Player next) {
            setPlayer(next);
        }
    }

    private static volatile StbMusicService instance;

    @Nullable
    public static StbMusicService getInstance() {
        return instance;
    }

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Deck[] decks = new Deck[2];
    private final List<TrackItem> queue = new ArrayList<>();
    private StbDsp dsp = new StbDsp();
    private DeckFacade facade;
    @Nullable private MediaSession mediaSession;
    @Nullable private volatile StateListener stateListener;

    private int activeSlot = 0;
    private long queueVersion = 0;
    private long operation = 0;
    private boolean shuffle = false;
    private String repeatMode = "off";
    private String sleepMode = "off";
    private long sleepEndsAt = 0;
    private int preparedStandbyIndex = -1;
    private long preparedForOperation = -1;
    private boolean crossfading = false;
    private int fadeFromSlot = 0;
    private int fadeToSlot = 1;
    private long fadeStartedAt = 0;
    private long fadeDurationMs = 0;
    private float fadeProgress = 0;
    private int errorSkipCount = 0;
    @Nullable private String lastError = null;
    private boolean restoredFromDisk = false;
    private long lastEmitMs = 0;
    private boolean tickScheduled = false;
    private boolean persistScheduled = false;

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            tickScheduled = false;
            stepEngine();
            scheduleTick();
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        createChannel();
        restoreDiskState();

        decks[0] = new Deck(0, true);
        decks[1] = new Deck(1, false);
        facade = new DeckFacade(decks[0].player);
        applyEffectsToDecks();

        if (!queue.isEmpty()) {
            List<MediaItem> items = mediaItems();
            int start = Math.max(0, Math.min(restoredIndex, queue.size() - 1));
            for (Deck deck : decks) {
                deck.player.setMediaItems(items, start, deck.slot == 0 ? Math.max(0, restoredPositionMs) : 0);
                deck.player.setShuffleModeEnabled(false);
                deck.player.prepare();
            }
            activeSlot = 0;
        }

        DefaultMediaNotificationProvider notificationProvider = new DefaultMediaNotificationProvider.Builder(this)
            .setChannelId(CHANNEL_ID)
            .setChannelName(R.string.notification_channel_playback)
            .setNotificationId(NOTIFICATION_ID)
            .build();
        notificationProvider.setSmallIcon(R.drawable.ic_stat_stb);
        setMediaNotificationProvider(notificationProvider);

        Intent openApp = new Intent(this, MainActivity.class);
        openApp.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent sessionActivity = PendingIntent.getActivity(
            this,
            41,
            openApp,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        mediaSession = new MediaSession.Builder(this, facade)
            .setId("stb_music")
            .setSessionActivity(sessionActivity)
            .setBitmapLoader(new CacheBitmapLoader(new DataSourceBitmapLoader.Builder(this).build()))
            .build();

        setListener(new MediaSessionService.Listener() {
            @Override
            public void onForegroundServiceStartNotAllowedException() {
                lastError = "Android blocked background playback start. Open STB once and press Play, then lock the screen.";
                emitThrottled(true);
                pauseAllPlayersAndStopSelf();
            }
        });

        emitThrottled(true);
        scheduleTick();
    }

    @Nullable
    @Override
    public MediaSession onGetSession(MediaSession.ControllerInfo controllerInfo) {
        return mediaSession;
    }

    @Override
    public int onStartCommand(@Nullable Intent intent, int flags, int startId) {
        instance = this;
        return super.onStartCommand(intent, flags, startId);
    }

    @Override
    public void onTaskRemoved(@Nullable Intent rootIntent) {
        if (crossfading) {
            decks[1 - activeSlot].player.pause();
            cancelCrossfade();
        }
        if (!isPlaying()) {
            persistSessionNow();
            pauseAllPlayersAndStopSelf();
        }
    }

    @Override
    public void onDestroy() {
        mainHandler.removeCallbacksAndMessages(null);
        persistSessionNow();
        if (mediaSession != null) {
            mediaSession.release();
            mediaSession = null;
        }
        for (int i = 0; i < decks.length; i++) {
            if (decks[i] != null) {
                decks[i].release();
                decks[i] = null;
            }
        }
        if (instance == this) instance = null;
        super.onDestroy();
    }

    public void setStateListener(@Nullable StateListener listener) {
        stateListener = listener;
    }

    // ---------------------------------------------------------------------
    // Commands (called on the main thread by StbMusicPlugin)
    // ---------------------------------------------------------------------

    public void initEngine(JSObject rawDsp) {
        if (rawDsp != null) {
            dsp.apply(rawDsp);
            applyEffectsToDecks();
            applySpeedToDecks();
            applyVolumes();
        }
        restoredFromDisk = false;
        persistSessionNow();
        emitThrottled(true);
        scheduleTick();
    }

    public void setDsp(JSObject rawDsp) {
        long previousFade = dsp.crossfadeMs;
        float previousSpeed = dsp.playbackSpeed;
        dsp.apply(rawDsp);
        if (dsp.crossfadeMs < 1000 && previousFade >= 1000 && crossfading) {
            // Keep an already-running overlap smooth, but stop preparing new ones.
            preparedStandbyIndex = -1;
        }
        if (dsp.playbackSpeed != previousSpeed) applySpeedToDecks();
        applyEffectsToDecks();
        applyVolumes();
        persistSessionSoon();
        emitThrottled(true);
    }

    public void setQueue(
        List<TrackItem> incoming,
        int startIndex,
        boolean playWhenReady,
        long positionMs,
        boolean shuffleEnabled,
        String repeat
    ) {
        cancelCrossfade();
        operation++;
        lastError = null;
        errorSkipCount = 0;
        queue.clear();
        for (TrackItem item : incoming) {
            if (item.uri != null && !item.uri.isEmpty()) queue.add(item);
        }
        queueVersion++;
        shuffle = shuffleEnabled;
        repeatMode = sanitizeRepeat(repeat);
        preparedStandbyIndex = -1;
        restoredFromDisk = false;
        applyRepeatToDecks();

        for (Deck deck : decks) {
            deck.player.pause();
            deck.player.clearMediaItems();
        }
        activeSlot = 0;
        decks[0].setOwnsTransport(true);
        decks[1].setOwnsTransport(false);
        decks[0].fadeWeight = 1f;
        decks[1].fadeWeight = 0f;
        applyVolumes();
        facade.handOff(decks[0].player);

        if (!queue.isEmpty()) {
            int index = Math.max(0, Math.min(startIndex, queue.size() - 1));
            long pos = Math.max(0, positionMs);
            List<MediaItem> items = mediaItems();
            decks[0].player.setMediaItems(items, index, pos);
            decks[0].player.setShuffleModeEnabled(false);
            decks[0].player.prepare();
            decks[1].player.setMediaItems(items, index, 0);
            decks[1].player.setShuffleModeEnabled(false);
            if (playWhenReady) decks[0].player.play();
        }
        persistSessionNow();
        emitThrottled(true);
        scheduleTick();
    }

    public void updateQueue(
        List<TrackItem> incoming,
        int requestedIndex,
        @Nullable String requestedCurrentId,
        boolean shuffleEnabled,
        String repeat
    ) {
        operation++;
        shuffle = shuffleEnabled;
        repeatMode = sanitizeRepeat(repeat);
        String previousCurrentId = currentTrackId();
        long position = positionMs();
        boolean wasPlaying = isPlaying();

        queue.clear();
        for (TrackItem item : incoming) {
            if (item.uri != null && !item.uri.isEmpty()) queue.add(item);
        }
        queueVersion++;

        if (queue.isEmpty()) {
            setQueue(new ArrayList<>(), 0, false, 0, shuffle, repeatMode);
            return;
        }

        int targetIndex = indexOfId(requestedCurrentId);
        if (targetIndex < 0 && previousCurrentId != null) targetIndex = indexOfId(previousCurrentId);
        if (targetIndex < 0) targetIndex = Math.max(0, Math.min(requestedIndex, queue.size() - 1));
        boolean sameCurrent = previousCurrentId != null && previousCurrentId.equals(queue.get(targetIndex).id);

        if (crossfading) {
            int incomingIndex = decks[fadeToSlot].player.getCurrentMediaItemIndex();
            TrackItem fadingTrack = fadingIncomingTrack;
            String incomingId = fadingTrack == null ? null : fadingTrack.id;
            int newIncomingIndex = indexOfId(incomingId);
            if (newIncomingIndex < 0) {
                cancelCrossfade();
            } else if (newIncomingIndex != incomingIndex) {
                long incomingPos = decks[fadeToSlot].player.getCurrentPosition();
                decks[fadeToSlot].player.setMediaItems(mediaItems(), newIncomingIndex, incomingPos);
                decks[fadeToSlot].player.setShuffleModeEnabled(false);
                decks[fadeToSlot].player.prepare();
                decks[fadeToSlot].player.setPlayWhenReady(wasPlaying);
            }
        }

        Deck active = decks[activeSlot];
        List<MediaItem> items = mediaItems();
        if (sameCurrent && !crossfading) {
            active.player.setMediaItems(items, false);
            active.player.setShuffleModeEnabled(false);
        } else if (!crossfading) {
            active.player.setMediaItems(items, targetIndex, sameCurrent ? position : 0);
            active.player.setShuffleModeEnabled(false);
            active.player.prepare();
            active.player.setPlayWhenReady(wasPlaying);
        } else {
            // Outgoing deck is fading out; update its list without changing audible fade weights.
            decks[fadeFromSlot].player.setMediaItems(items, false);
            decks[fadeFromSlot].player.setShuffleModeEnabled(false);
        }

        Deck standby = decks[1 - activeSlot];
        if (!crossfading) {
            standby.player.pause();
            standby.player.setMediaItems(items, targetIndex, 0);
            standby.player.setShuffleModeEnabled(false);
            preparedStandbyIndex = -1;
        }
        persistSessionNow();
        emitThrottled(true);
        scheduleTick();
    }

    public void transport(String action, boolean clearQueue) {
        switch (action) {
            case "play": {
                if (queue.isEmpty()) return;
                restoredFromDisk = false;
                lastError = null;
                if (currentIndex() < 0) skipToIndex(0, true, 0);
                else {
                    decks[activeSlot].player.play();
                    if (crossfading) decks[1 - activeSlot].player.play();
                }
                break;
            }
            case "pause": {
                decks[0].player.pause();
                decks[1].player.pause();
                if (crossfading) cancelCrossfade();
                persistSessionNow();
                break;
            }
            case "next": {
                next();
                break;
            }
            case "previous": {
                previous();
                break;
            }
            case "stop": {
                decks[0].player.pause();
                decks[1].player.pause();
                cancelCrossfade();
                if (clearQueue) {
                    setQueue(new ArrayList<>(), 0, false, 0, shuffle, repeatMode);
                    return;
                }
                if (!queue.isEmpty()) decks[activeSlot].player.seekTo(Math.max(0, currentIndex()), 0);
                sleepMode = "off";
                sleepEndsAt = 0;
                break;
            }
            default:
                break;
        }
        persistSessionSoon();
        emitThrottled(true);
        scheduleTick();
    }

    public void seekTo(long positionMs) {
        if (queue.isEmpty()) return;
        operation++;
        if (crossfading) cancelCrossfade();
        preparedStandbyIndex = -1;
        decks[activeSlot].player.seekTo(Math.max(0, currentIndex()), Math.max(0, positionMs));
        lastError = null;
        persistSessionSoon();
        emitThrottled(true);
    }

    public void skipToIndex(int index, @Nullable Boolean playWhenReady, long startPositionMs) {
        if (queue.isEmpty()) return;
        int target = Math.max(0, Math.min(index, queue.size() - 1));
        cancelCrossfade();
        operation++;
        preparedStandbyIndex = -1;
        errorSkipCount = 0;
        lastError = null;
        Deck active = decks[activeSlot];
        active.player.seekTo(target, Math.max(0, startPositionMs));
        active.player.prepare();
        if (playWhenReady != null) active.player.setPlayWhenReady(playWhenReady);
        Deck standby = decks[1 - activeSlot];
        standby.player.pause();
        standby.player.seekTo(target, 0);
        persistSessionSoon();
        emitThrottled(true);
        scheduleTick();
    }

    public void next() {
        int next = nextIndex(currentIndex());
        if (next < 0) {
            transport("pause", false);
            return;
        }
        boolean shouldPlay = isPlaying() || decks[activeSlot].player.getPlayWhenReady();
        skipToIndex(next, shouldPlay, 0);
    }

    public void previous() {
        if (positionMs() > 3000 || crossfading) {
            if (crossfading) {
                int target = decks[1 - activeSlot].player.getCurrentMediaItemIndex();
                cancelCrossfade();
                skipToIndex(Math.max(0, target), isPlaying(), 0);
            } else {
                seekTo(0);
            }
            return;
        }
        int idx = currentIndex();
        int target = idx > 0 ? idx - 1 : ("all".equals(repeatMode) && queue.size() > 1 ? queue.size() - 1 : idx);
        skipToIndex(target, isPlaying() || decks[activeSlot].player.getPlayWhenReady(), 0);
    }

    public void setRepeat(String mode) {
        repeatMode = sanitizeRepeat(mode);
        applyRepeatToDecks();
        persistSessionSoon();
        emitThrottled(true);
    }

    public void setSleepTimer(String mode, int minutes) {
        if ("minutes".equals(mode)) {
            sleepMode = "minutes";
            sleepEndsAt = System.currentTimeMillis() + Math.max(1, Math.min(720, minutes)) * 60_000L;
        } else if ("end-of-track".equals(mode)) {
            sleepMode = "end-of-track";
            sleepEndsAt = 0;
        } else {
            sleepMode = "off";
            sleepEndsAt = 0;
        }
        emitThrottled(true);
        scheduleTick();
    }

    // ---------------------------------------------------------------------
    // Crossfade + sleep loop
    // ---------------------------------------------------------------------

    @Nullable private TrackItem fadingIncomingTrack = null;

    private void stepEngine() {
        if (decks[0] == null || decks[1] == null) return;
        long nowWall = System.currentTimeMillis();

        if ("minutes".equals(sleepMode) && sleepEndsAt > 0 && nowWall >= sleepEndsAt) {
            sleepMode = "off";
            sleepEndsAt = 0;
            transport("pause", false);
            return;
        }

        if (crossfading) {
            long elapsed = SystemClock.elapsedRealtime() - fadeStartedAt;
            float t = (float) StbDsp.clamp(elapsed / (double) Math.max(1, fadeDurationMs), 0, 1);
            fadeProgress = t;
            float[] gains = StbDsp.curveGains(dsp.crossfadeCurve, t);
            decks[fadeFromSlot].fadeWeight = gains[0];
            decks[fadeToSlot].fadeWeight = gains[1];
            applyVolumes();
            ExoPlayer outgoing = decks[fadeFromSlot].player;
            boolean outgoingDone = outgoing.getPlaybackState() == Player.STATE_ENDED
                || (outgoing.getDuration() != C.TIME_UNSET && outgoing.getCurrentPosition() >= outgoing.getDuration() - 60);
            if (t >= 1f || outgoingDone) {
                finishCrossfade();
            }
            if (t > 0.02f) emitThrottled(false);
            return;
        }

        Deck active = decks[activeSlot];
        Player player = active.player;
        if (queue.isEmpty() || !player.isPlaying()) return;
        restoredFromDisk = false;
        int idx = currentIndex();
        if (idx < 0 || idx >= queue.size()) return;

        long duration = durationMs();
        long position = positionMs();
        if (duration <= 0) return;
        long remaining = duration - position;

        if ("end-of-track".equals(sleepMode) && remaining <= 320 && remaining > -2000) {
            sleepMode = "off";
            sleepEndsAt = 0;
            transport("pause", false);
            return;
        }

        if ("one".equals(repeatMode) || "end-of-track".equals(sleepMode)) return;
        long fadeMs = StbDsp.effectiveCrossfadeMs(duration, dsp.crossfadeMs);
        if (fadeMs < 1000) return;
        int next = nextIndex(idx);
        if (next < 0 || next == idx) return;

        TrackItem incoming = queue.get(next);
        if (incoming.durationMs > 0) fadeMs = Math.min(fadeMs, (long) Math.floor(incoming.durationMs * 0.45));
        if (fadeMs < 800) return;

        Deck standby = decks[1 - activeSlot];
        long op = operation;

        // Pre-buffer the incoming item silently before the overlap window opens.
        if (remaining <= fadeMs + 2200 && remaining > fadeMs + 200
            && (preparedStandbyIndex != next || preparedForOperation != op)) {
            standby.player.pause();
            standby.fadeWeight = 0f;
            standby.applyVolume();
            standby.player.seekTo(next, 0);
            standby.player.prepare();
            preparedStandbyIndex = next;
            preparedForOperation = op;
        }

        if (remaining <= fadeMs + 110 && remaining > 140 && op == operation) {
            if (preparedStandbyIndex != next || preparedForOperation != op) {
                standby.player.seekTo(next, 0);
                standby.player.prepare();
            }
            crossfading = true;
            fadeFromSlot = activeSlot;
            fadeToSlot = 1 - activeSlot;
            fadeStartedAt = SystemClock.elapsedRealtime();
            fadeDurationMs = Math.max(400L, Math.min(fadeMs, Math.max(400L, remaining + 160L)));
            fadeProgress = 0f;
            fadingIncomingTrack = incoming;
            decks[fadeToSlot].fadeWeight = 0f;
            decks[fadeToSlot].applyVolume();
            decks[fadeToSlot].player.setPlayWhenReady(true);
            emitThrottled(true);
        }
    }

    private void finishCrossfade() {
        if (!crossfading) return;
        int oldSlot = fadeFromSlot;
        int newSlot = fadeToSlot;
        Deck oldDeck = decks[oldSlot];
        Deck newDeck = decks[newSlot];

        crossfading = false;
        fadeProgress = 0f;
        preparedStandbyIndex = -1;
        fadingIncomingTrack = null;

        oldDeck.player.setPlayWhenReady(false);
        oldDeck.setOwnsTransport(false);
        newDeck.setOwnsTransport(true);
        newDeck.fadeWeight = 1f;
        activeSlot = newSlot;
        facade.handOff(newDeck.player);
        oldDeck.fadeWeight = 1f;
        oldDeck.applyVolume();
        newDeck.applyVolume();
        errorSkipCount = 0;
        lastError = null;
        persistSessionSoon();
        emitThrottled(true);
    }

    private void cancelCrossfade() {
        if (!crossfading) return;
        Deck standby = decks[1 - activeSlot];
        standby.player.pause();
        crossfading = false;
        fadeProgress = 0f;
        preparedStandbyIndex = -1;
        fadingIncomingTrack = null;
        decks[activeSlot].fadeWeight = 1f;
        standby.fadeWeight = 0f;
        applyVolumes();
        standby.fadeWeight = 1f;
    }

    private void handleNaturalEnd() {
        if (queue.isEmpty()) return;
        int idx = Math.max(0, Math.min(currentIndex(), queue.size() - 1));
        if ("end-of-track".equals(sleepMode)) {
            sleepMode = "off";
            sleepEndsAt = 0;
            decks[activeSlot].player.pause();
            return;
        }
        if ("one".equals(repeatMode)) {
            skipToIndex(idx, true, 0);
            return;
        }
        int next = nextIndex(idx);
        if (next >= 0) skipToIndex(next, true, 0);
        else {
            decks[activeSlot].player.pause();
            emitThrottled(true);
        }
    }

    private int nextIndex(int index) {
        if (queue.isEmpty()) return -1;
        if (index < 0) return 0;
        if (index + 1 < queue.size()) return index + 1;
        return "all".equals(repeatMode) && queue.size() > 0 ? 0 : -1;
    }

    private void scheduleTick() {
        if (tickScheduled) return;
        boolean activeSleep = !"off".equals(sleepMode);
        if (!isPlaying() && !crossfading && !activeSleep) return;
        tickScheduled = true;
        mainHandler.postDelayed(tick, crossfading ? 33L : TICK_MS);
    }

    // ---------------------------------------------------------------------
    // Helpers + snapshot
    // ---------------------------------------------------------------------

    private List<MediaItem> mediaItems() {
        List<MediaItem> items = new ArrayList<>(queue.size());
        for (TrackItem item : queue) items.add(item.toMediaItem());
        return items;
    }

    private int indexOfId(@Nullable String id) {
        if (id == null) return -1;
        for (int i = 0; i < queue.size(); i++) {
            if (id.equals(queue.get(i).id)) return i;
        }
        return -1;
    }

    public int currentIndex() {
        if (queue.isEmpty() || decks[activeSlot] == null) return -1;
        int idx = decks[activeSlot].player.getCurrentMediaItemIndex();
        return idx >= 0 && idx < queue.size() ? idx : 0;
    }

    @Nullable
    public String currentTrackId() {
        int idx = currentIndex();
        return idx >= 0 && idx < queue.size() ? queue.get(idx).id : null;
    }

    public long positionMs() {
        if (decks[activeSlot] == null || queue.isEmpty()) return 0;
        long pos = decks[activeSlot].player.getCurrentPosition();
        return Math.max(0, pos == C.TIME_UNSET ? 0 : pos);
    }

    public long durationMs() {
        if (decks[activeSlot] == null || queue.isEmpty()) return 0;
        long dur = decks[activeSlot].player.getDuration();
        if (dur != C.TIME_UNSET && dur > 0) return dur;
        int idx = currentIndex();
        return idx >= 0 && idx < queue.size() ? queue.get(idx).durationMs : 0;
    }

    public long bufferedMs() {
        if (decks[activeSlot] == null || queue.isEmpty()) return 0;
        long buffered = decks[activeSlot].player.getBufferedPosition();
        return Math.max(0, buffered == C.TIME_UNSET ? 0 : buffered);
    }

    public boolean isPlaying() {
        return decks[activeSlot] != null && decks[activeSlot].player.isPlaying();
    }

    private boolean isBuffering() {
        if (decks[activeSlot] == null) return false;
        int state = decks[activeSlot].player.getPlaybackState();
        return state == Player.STATE_BUFFERING || (decks[activeSlot].player.getPlayWhenReady() && state == Player.STATE_IDLE && !queue.isEmpty());
    }

    private void applyEffectsToDecks() {
        for (Deck deck : decks) if (deck != null) deck.applyEffects();
    }

    private void applyVolumes() {
        for (Deck deck : decks) if (deck != null) deck.applyVolume();
    }

    private void applySpeedToDecks() {
        for (Deck deck : decks) if (deck != null) deck.player.setPlaybackParameters(new PlaybackParameters(dsp.playbackSpeed));
    }

    @Player.RepeatMode
    private int exoRepeatMode() {
        if ("one".equals(repeatMode)) return Player.REPEAT_MODE_ONE;
        if ("all".equals(repeatMode)) return Player.REPEAT_MODE_ALL;
        return Player.REPEAT_MODE_OFF;
    }

    private void applyRepeatToDecks() {
        for (Deck deck : decks) {
            if (deck == null) continue;
            deck.player.setRepeatMode(exoRepeatMode());
            deck.player.setShuffleModeEnabled(false);
        }
    }

    private static String sanitizeRepeat(@Nullable String mode) {
        return "one".equals(mode) || "all".equals(mode) ? mode : "off";
    }

    public synchronized JSObject snapshot(boolean includeQueue, boolean includeCapabilities) {
        JSObject out = new JSObject();
        boolean hasQueue = !queue.isEmpty();
        boolean buffering = isBuffering();
        String status = lastError != null && !isPlaying() ? "error" : buffering && hasQueue ? "loading" : hasQueue ? "ready" : "idle";
        out.put("status", status);
        out.put("queueVersion", queueVersion);
        if (includeQueue) {
            JSArray items = new JSArray();
            for (TrackItem item : queue) items.put(item.toJson());
            out.put("queue", items);
        }
        out.put("currentIndex", currentIndex());
        putNullable(out, "currentTrackId", currentTrackId());
        out.put("positionMs", positionMs());
        out.put("durationMs", durationMs());
        out.put("bufferedMs", bufferedMs());
        out.put("isPlaying", isPlaying());
        out.put("isBuffering", buffering);
        out.put("shuffle", shuffle);
        out.put("repeatMode", repeatMode);
        out.put("playbackSpeed", (double) dsp.playbackSpeed);
        out.put("crossfadeActive", crossfading);
        putNullable(out, "incomingTrackId", crossfading && fadingIncomingTrack != null ? fadingIncomingTrack.id : null);
        out.put("crossfadeProgress", (double) fadeProgress);
        out.put("sleepMode", sleepMode);
        if ("minutes".equals(sleepMode) && sleepEndsAt > 0) {
            out.put("sleepEndsAt", sleepEndsAt);
            out.put("sleepRemainingMs", Math.max(0L, sleepEndsAt - System.currentTimeMillis()));
        } else {
            out.put("sleepEndsAt", JSONObject.NULL);
            out.put("sleepRemainingMs", JSONObject.NULL);
        }
        out.put("effectivePreampDb", Math.min(0, dsp.preampDb));
        putNullable(out, "error", lastError);
        if (includeCapabilities) out.put("capabilities", capabilitiesJson());
        return out;
    }

    private JSObject capabilitiesJson() {
        JSObject out = new JSObject();
        Deck reference = decks[0] != null && decks[0].equalizer != null ? decks[0] : decks[1];
        Equalizer eq = reference == null ? null : reference.equalizer;
        JSArray bands = new JSArray();
        double minDb = -12;
        double maxDb = 12;
        boolean eqOk = false;
        if (eq != null) {
            try {
                short[] range = eq.getBandLevelRange();
                minDb = range[0] / 100.0;
                maxDb = range[1] / 100.0;
                short count = eq.getNumberOfBands();
                eqOk = count > 0;
                for (short band = 0; band < count; band++) {
                    int[] freqRange = eq.getBandFreqRange(band);
                    double centerHz = Math.round((eq.getCenterFreq(band) / 1000.0) * 10) / 10.0;
                    double gainDb = Math.round(StbDsp.clamp(dsp.interpolate(centerHz), minDb, maxDb) * 100) / 100.0;
                    JSObject item = new JSObject();
                    item.put("band", (int) band);
                    item.put("centerHz", centerHz);
                    item.put("minHz", Math.max(0, Math.round(freqRange[0] / 1000.0)));
                    item.put("maxHz", Math.max(0, Math.round(freqRange[1] / 1000.0)));
                    item.put("gainDb", gainDb);
                    bands.put(item);
                }
            } catch (RuntimeException error) {
                eqOk = false;
            }
        }
        boolean bassOk = reference != null && reference.bassBoost != null;
        out.put("equalizer", eqOk);
        out.put("hardwareBands", bands);
        out.put("minEqDb", minDb);
        out.put("maxEqDb", maxDb);
        out.put("bassBoost", bassOk);
        out.put("limiter", false);
        JSArray notes = new JSArray();
        if (!eqOk) notes.put("This device or audio route did not expose a platform Equalizer for the STB audio session.");
        if (!bassOk) notes.put("Platform BassBoost is not exposed on this audio route.");
        if (dsp.preampDb > 0.05) notes.put("Positive preamp above 0 dB is capped at unity on Android to prevent clipping; cuts and auto-headroom apply per deck.");
        out.put("notes", notes);
        return out;
    }

    private void emitThrottled(boolean force) {
        StateListener listener = stateListener;
        if (listener == null) return;
        long now = SystemClock.elapsedRealtime();
        if (!force && now - lastEmitMs < 180) return;
        lastEmitMs = now;
        try {
            listener.onState(snapshot(false, force));
        } catch (RuntimeException ignored) {}
    }

    private static void putNullable(JSObject target, String key, @Nullable Object value) {
        target.put(key, value == null ? JSONObject.NULL : value);
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null && manager.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    getString(R.string.notification_channel_playback),
                    NotificationManager.IMPORTANCE_LOW
                );
                channel.setDescription(getString(R.string.notification_channel_description));
                channel.setShowBadge(false);
                channel.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
                manager.createNotificationChannel(channel);
            }
        }
    }

    // Lightweight native persistence so headset/notification resume works even before the WebView loads.
    private int restoredIndex = 0;
    private long restoredPositionMs = 0;

    private void restoreDiskState() {
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String dspJson = prefs.getString("dsp", null);
            if (dspJson != null) dsp.apply(new JSObject(dspJson));
            shuffle = prefs.getBoolean("shuffle", false);
            repeatMode = sanitizeRepeat(prefs.getString("repeatMode", "off"));
            queueVersion = prefs.getLong("queueVersion", 0);
            String queueJson = prefs.getString("queue", null);
            if (queueJson != null) {
                JSArray array = new JSArray(queueJson);
                for (int i = 0; i < Math.min(array.length(), MAX_PERSISTED_QUEUE); i++) {
                    JSONObject obj = array.optJSONObject(i);
                    if (obj != null) {
                        TrackItem item = new TrackItem(obj);
                        if (!item.uri.isEmpty()) queue.add(item);
                    }
                }
                restoredIndex = prefs.getInt("index", 0);
                restoredPositionMs = prefs.getLong("positionMs", 0);
                restoredFromDisk = !queue.isEmpty();
            }
        } catch (Exception ignored) {
            // Corrupt native cache should never block playback startup.
        }
    }

    private void persistSessionSoon() {
        if (persistScheduled || restoredFromDisk) return;
        persistScheduled = true;
        mainHandler.postDelayed(() -> {
            persistScheduled = false;
            persistSessionNow();
        }, 1200);
    }

    private void persistSessionNow() {
        if (restoredFromDisk) return;
        try {
            JSArray items = new JSArray();
            for (int i = 0; i < Math.min(queue.size(), MAX_PERSISTED_QUEUE); i++) {
                items.put(queue.get(i).toJson());
            }
            getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit()
                .putString("dsp", dsp.toJson().toString())
                .putBoolean("shuffle", shuffle)
                .putString("repeatMode", repeatMode)
                .putLong("queueVersion", queueVersion)
                .putString("queue", items.toString())
                .putInt("index", Math.max(0, currentIndex()))
                .putLong("positionMs", positionMs())
                .apply();
        } catch (RuntimeException ignored) {}
    }
}

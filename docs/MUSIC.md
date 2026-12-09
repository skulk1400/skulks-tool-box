# Module 01 — STB Music architecture & behavior

STB Music is a **local-file** player with a Spotify-inspired browsing experience (library, albums, artists, playlists, Liked, queue, full-screen player). It does **not** connect to Spotify, access DRM streams, or EQ/crossfade Spotify playback.

## Engine boundary

`src/features/music/engine/AudioBackend.ts` defines the single player contract used by `MusicContext`:

- **Web (`WebAudioBackend`)**: per-deck Web Audio graph — source → 10 `peaking` `BiquadFilterNode`s (Q `1.15` below 8 kHz, `0.9` at 8/16 kHz; center capped at `sampleRate × 0.45` for high sample rates) → 115 Hz `lowshelf` bass-boost filter (Q `0.7`) → preamp gain → optional `DynamicsCompressorNode` safety limiter (−1.5 dB threshold, 20:1 ratio, 3 ms attack, 120 ms release) → output. Two deck elements/graphs overlap during crossfade; `setValueCurveAtTime` schedules equal-power/linear/smooth curves, and `cancelScheduledValues(0)` cancels an active curve reliably (canceling at `now` alone does not reliably halt a running curve across engines). `seekTo` bumps an operation token so stale async work cannot clobber a newer seek/track.
- **Android (`NativeAndroidBackend` → `StbMusic` Capacitor plugin → `StbMusicService`)**: `MediaSessionService` hosting two Media3 `ExoPlayer` decks behind a `ForwardingSimpleBasePlayer` facade (`DeckFacade`) so lock-screen / Bluetooth / notification controls see one logical queue while the standby deck pre-buffers near track end for gapless handoff or timed crossfade.
  - Active deck owns audio focus (`setAudioAttributes(..., true)`) and becoming-noisy handling (headphone unplug pauses); repeat mode is mirrored onto decks (`off` / `one` / `all`).
  - Notification channel `stb_playback`, notification ID `4101`, status icon `ic_stat_stb`, session activity opens `MainActivity`.
  - Artwork loader: `CacheBitmapLoader(DataSourceBitmapLoader)` so MediaSession notifications resolve artwork URIs without blocking the UI thread.
  - Native queue/session snapshot (≤2,000 items) is kept in `SharedPreferences("stb_native_music_v1")` once playback becomes active, so process death / cold service restart restores the last queue and position.
  - `MusicContext` polls native state every 250 ms while active and also listens to throttled native `'state'` events (~180 ms; 33 ms fade ticks / 100 ms normal ticks drive handoff); `pagehide` / `visibilitychange` flushes web session metadata.

Track sources (`web-file`, `web-demo`, `android-media`, `android-document`) carry their own URI (`idb://…`, `content://media/…`, `content://…documents…`). No streaming-service source is fabricated.

## Importing audio

### Web
- **Files / folder picker**: stores audio `Blob`s in IndexedDB (`skulks-tool-box`, v1) and indexes metadata.
- **Tag readers** (`lib/metadata.ts`, zero native dependencies):
  - **ID3v2.2 / v2.3 / v2.4** (sync-safe sizes, v2.3 tag & v2.4 frame unsynchronisation, ISO-8859-1 / UTF-8 / UTF-16LE / BE text, `APIC`/`PIC` artwork, `TRCK`/`TPOS` pairs, `TDRC`/`TYER`) + **ID3v1 / v1.1** fallback.
  - **FLAC**: `STREAMINFO` sample-rate & 36-bit total-sample duration, Vorbis comments (`TITLE`, `ARTIST`, `ALBUM`, `ALBUMARTIST`, `GENRE`, `DATE`, `TRACKNUMBER`, `DISCNUMBER`), `PICTURE` block.
  - **MP4 / M4A**: bounded box walk (`moov` → `mvhd` v0/v1 duration; `udta` → `meta` → `ilst` `©nam`, `©ART`, `aART`, `©alb`, `©gen`, `©day`, `trkn`, `disk`, `covr`).
  - Read caps: 8 MiB tag window, 10 MiB artwork cap, depth/guard limits on boxes; malformed tags never block import — filename `Artist - Title` / track-prefix fallback and folder album fallback still produce a usable entry.
- **Duration**: HTMLAudio metadata probe (8 s timeout, `Infinity`-duration workaround) wins over container duration when available.
- **Codec honesty**: `.wma`, `.ape`, `.dsf`, `.dff`, `.mka`, `.aif`/`.aiff` are flagged `unsupported` (“need codec check”) rather than silently dropped or promised to play; actual decodability still depends on browser/WebView codecs.
- **Demo loops**: two locally synthesized 26 s WAV loops (`Foundry Pulse` 104 BPM, `Amber Circuit` 118 BPM) test gapless, crossfade and EQ with zero downloads or copyrighted audio.

### Android
- **Scan device audio**: runtime permission is SDK-split (`READ_MEDIA_AUDIO` on API 33+, `READ_EXTERNAL_STORAGE` on API 26–32), with rationale before re-prompt and App Settings fallback when permanently denied. Queries `MediaStore.Audio.Media.EXTERNAL_CONTENT_URI` newest-first (≤20,000 rows), honoring Settings’ minimum duration and “music only” filter (`IS_MUSIC` plus ringtone/notification/alarm exclusion). Rescan replaces only `android-media` rows and reports honest `added` / `updated` counts (unchanged rows count as neither).
- **Pick audio files / Pick folder**: Storage Access Framework (`ACTION_OPEN_DOCUMENT` / `ACTION_OPEN_DOCUMENT_TREE`) with persistable read permission; `MediaMetadataRetriever` extracts tags, duration and embedded art; recursive tree walk caps at 5,000 tracks / 250 directories (file picker ≤1,000 items) and reports `truncated`.
- **Artwork cache**: embedded images are downscaled into `cacheDir/stb-art/*.webp` under an 80 MiB LRU budget and returned as `file://` URLs; `MusicContext.ensureArtwork` passes native `file://` URLs through `Capacitor.convertFileSrc` so the WebView can load them, and revokes web object URLs on eviction/unmount.

## EQ, preamp, bass & headroom

- **Bands**: `32, 64, 125, 250, 500, 1k, 2k, 4k, 8k, 16k` Hz, each **−12…+12 dB**; **13 presets** plus `custom` detection when any band moves off a preset.
- **Preamp**: −12…+6 dB. **Auto-headroom** applies `max(0, …bands) + 0.5 × max(0, bassBoostDb)` dB of attenuation only when EQ is enabled; manual preamp is respected when auto-headroom is off.
- **Android hardware mapping**: Android’s `Equalizer` effect exposes device-specific band counts/ranges, so `StbDsp` interpolates STB’s 10-band curve in log frequency onto each hardware band center (clamped to `[minLevel, maxLevel]`), attaches on both the preselected session ID (`Util.generateAudioSessionId`) and `onAudioSessionIdChanged`, and maps bass boost to `BassBoost` strength `round(clamp(bassBoostDb/12, 0, 1) × 1000)`. Positive preamp on Android is capped at 0 dB to avoid digital clipping; negative preamp scales deck volume. Reported `capabilities` give the DSP panel real hardware band count, dB range, bass-boost availability and `limiter: false` instead of pretending a software limiter ran natively. OEM builds that reject effect creation degrade to clean playback with capability notes.

## Crossfade, gapless & sleep

- **Curves**: `equal-power` (constant power), `linear` (constant amplitude), `smooth` (smoothstep-shaped equal-power with gentler endpoints).
- **Bounds**: UI 0–12 s; native applies from 1 s (sub-500 ms treated as off on web) and caps overlap at **45% of track duration**.
- **Skip rules**: no crossfade on `repeat: one`, on `sleep: end-of-track`, when paused, with no next item, or inside the final ~60–140 ms tail; gapless handoff does not double-start a crossfade.
- **Sleep timer**: 1–180 minute wall-clock countdown (`endsAt`-based, survives background throttling) or **End of track**; countdown display rounds up remaining seconds.

## Queue & library rules

- Fisher–Yates shuffle samples its RNG once per swap (deterministic under test) and keeps the current item anchored; toggling shuffle off restores original order with newly queued items preserved.
- **Play next** inserts after current; **Add to queue** appends; both deduplicate IDs already queued and report how many were actually added.
- **Previous** restarts the current track once position > 3 s; otherwise steps back, wrapping in `repeat: all`.
- Reordering/removing non-current items preserves the current track’s index; removing current advances safely.
- Search folds NFKD accents, lowercases, trims and collapses repeated whitespace across title, artist, album artist, album, genre and folder. Albums group by normalized `(albumArtist || artist)::album` and label multi-artist albums **Various artists**; album tracks sort by disc → track → natural title.

## Persistence & JSON backup (schema v1)

- Web preferences: `stb.app.settings.v1`, `stb.music.dsp.v1`, `stb.music.session.v1` (localStorage); tracks/blobs/playlists/stats in IndexedDB `skulks-tool-box`.
- Export (`stb-music-backup-YYYY-MM-DD.json`): playlists, Liked refs and sanitized DSP. Audio files themselves are **not** embedded; dangling track IDs are omitted on export.
- Restore matching order per reference:
  1. exact track `id`;
  2. exact non-`idb://` URI (`idb://` blobs are browser-local and never falsely matched across browsers);
  3. normalized `title|artist|round(durationMs/2000)`;
  4. fallback: same normalized `title|artist` with closest duration within **±3 s** (covers VBR MP3 duration estimates straddling a 2 s bucket boundary across MediaStore vs browser probes).
- Restore merges without duplicating an identical playlist (same case-insensitive name + resolved track list), unions Liked IDs, sanitizes playlist/DSP fields, enforces a 12 MiB text cap, and reports matched vs missing references. Android export/import uses SAF (`CREATE_DOCUMENT` / `OPEN_DOCUMENT`, ≤12 MiB).

## Unit-tested pure logic

`src/features/music/lib/*.test.ts` covers formatting/filename parsing, shuffle/queue/repeat/reorder/removal, accent/whitespace search & grouping & honest rescan counts, EQ headroom/sanitize/log interpolation/hardware clamping, crossfade unity-power/unity-amplitude & start rules, sleep clamping/expiry, ID3v2.3/v2.4/v1 + FLAC + MP4 fixture parsing, backup v1 round-trip / bucket-edge / idempotence / hostile-payload sanitization, and GitHub release-feed fail-closed resolution.

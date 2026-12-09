import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';
import { Capacitor } from '@capacitor/core';
import { DEFAULT_DSP, EQ_PRESETS } from '../constants';
import { createMusicBackend, isAndroidNativeMusicAvailable } from '../engine/createBackend';
import type { AudioBackend } from '../engine/AudioBackend';
import { backupFileName, createMusicBackup, parseMusicBackup, restoreMusicBackup } from '../lib/backup';
import { createDemoTracks } from '../lib/demoAudio';
import { matchesPreset, sanitizeDsp } from '../lib/eq';
import { importBrowserFiles } from '../lib/importFiles';
import { cleanCredit, mergeTracks } from '../lib/library';
import {
  buildInitialOrder,
  cycleRepeat,
  insertQueuedIds,
  moveQueueItem,
  rebuildOriginalIds,
  removeQueueIndex,
  toggleShuffleOrder,
} from '../lib/queue';
import { StbMusicNative, type LibraryPermissionResult, type NativeLibraryTrack } from '../native/StbMusicPlugin';
import {
  clearStoredWebAudio,
  EMPTY_LIBRARY,
  loadLibrarySnapshot,
  saveLibrarySnapshot,
  type LibrarySnapshot,
} from '../storage/db';
import { debounce, readPreference, writePreference } from '../storage/preferences';
import { forgetTrackUrls, resolveWebArtworkUrl, resolveWebAudioUrl } from '../storage/urlCache';
import type {
  BackendTrack,
  DspSettings,
  ImportSummary,
  MusicTrack,
  PersistedSession,
  PlayerSnapshot,
  Playlist,
  RepeatMode,
  SleepMode,
} from '../types';

const DSP_KEY = 'stb.music.dsp.v1';
const SESSION_KEY = 'stb.music.session.v1';

export type NoticeTone = 'info' | 'success' | 'warning' | 'error';
export interface MusicNotice {
  id: number;
  tone: NoticeTone;
  message: string;
}

export interface BusyState {
  active: boolean;
  label: string;
  done: number;
  total: number;
}

export interface ScanOptions {
  minDurationMs?: number;
  musicOnly?: boolean;
}

export interface MusicDataActions {
  playTracks: (tracks: readonly MusicTrack[], startIndex?: number, options?: { shuffle?: boolean; label?: string }) => Promise<void>;
  toggleFavorite: (trackId: string) => void;
  createPlaylist: (name: string, trackIds?: readonly string[], description?: string) => Playlist | null;
  renamePlaylist: (playlistId: string, name: string, description?: string) => void;
  deletePlaylist: (playlistId: string) => void;
  addToPlaylist: (playlistId: string, trackIds: readonly string[]) => number;
  removeFromPlaylist: (playlistId: string, trackId: string) => void;
  movePlaylistTrack: (playlistId: string, from: number, to: number) => void;
  removeFromLibrary: (trackIds: readonly string[]) => Promise<void>;
  scanDevice: (options?: ScanOptions) => Promise<ImportSummary | null>;
  pickDeviceFiles: () => Promise<ImportSummary | null>;
  pickDeviceFolder: () => Promise<ImportSummary | null>;
  importFiles: (files: readonly File[], folderLabel?: string) => Promise<ImportSummary>;
  loadDemoLoops: (autoplay?: boolean) => Promise<ImportSummary>;
  exportBackup: () => Promise<void>;
  importBackup: (file?: File) => Promise<{ matched: number; missing: number; playlists: number } | null>;
  ensureArtwork: (track: MusicTrack) => Promise<string | null>;
  notify: (message: string, tone?: NoticeTone) => void;
  dismissNotice: () => void;
}

export interface MusicDataContextValue extends MusicDataActions {
  ready: boolean;
  nativeAndroid: boolean;
  persistentMetadata: boolean;
  tracks: MusicTrack[];
  trackMap: ReadonlyMap<string, MusicTrack>;
  playlists: Playlist[];
  favoriteIds: ReadonlySet<string>;
  playCounts: Readonly<Record<string, number>>;
  recentIds: string[];
  dsp: DspSettings;
  artworkUrls: Readonly<Record<string, string>>;
  busy: BusyState;
  notice: MusicNotice | null;
  permission: LibraryPermissionResult | null;
}

export interface MusicPlayerContextValue {
  player: PlayerSnapshot;
  originalOrder: string[];
  sourceLabel: string;
  playPause: () => Promise<void>;
  play: () => Promise<void>;
  pause: () => Promise<void>;
  next: () => Promise<void>;
  previous: () => Promise<void>;
  seekTo: (positionMs: number) => Promise<void>;
  playQueueIndex: (index: number) => Promise<void>;
  toggleShuffle: () => Promise<void>;
  cycleRepeatMode: () => Promise<void>;
  setRepeat: (mode: RepeatMode) => Promise<void>;
  enqueue: (trackIds: readonly string[], placement?: 'next' | 'end') => Promise<number>;
  moveQueue: (from: number, to: number) => Promise<void>;
  removeQueueAt: (index: number) => Promise<void>;
  clearQueue: (clearUpcomingOnly?: boolean) => Promise<void>;
  saveQueueAsPlaylist: (name: string) => Playlist | null;
  updateDsp: (patch: Partial<DspSettings>) => void;
  applyPreset: (presetId: string) => void;
  setBandGain: (index: number, gainDb: number) => void;
  resetEq: () => void;
  setSleepTimer: (mode: SleepMode, minutes?: number) => Promise<void>;
}

const DataContext = createContext<MusicDataContextValue | null>(null);
const PlayerContext = createContext<MusicPlayerContextValue | null>(null);

function makePlaylistId(): string {
  const random = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  return `playlist-${Date.now().toString(36)}-${random}`;
}

function uniqueIds(ids: readonly string[], valid: ReadonlyMap<string, MusicTrack>): string[] {
  const seen = new Set<string>();
  return ids.filter((id) => {
    if (!valid.has(id) || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function mapNativeTrack(raw: NativeLibraryTrack): MusicTrack {
  return {
    ...raw,
    title: cleanCredit(raw.title, raw.fileName || 'Unknown title'),
    artist: cleanCredit(raw.artist, 'Unknown artist'),
    album: cleanCredit(raw.album, 'Unknown album'),
    albumArtist: raw.albumArtist ? cleanCredit(raw.albumArtist, 'Unknown artist') : undefined,
    durationMs: Math.max(0, Number(raw.durationMs) || 0),
    dateAdded: Number(raw.dateAdded) || Date.now(),
    hasArtwork: true,
  };
}

function downloadJson(fileName: string, json: string): void {
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function MusicProvider({ children }: PropsWithChildren) {
  const nativeAndroid = useMemo(() => isAndroidNativeMusicAvailable(), []);
  const backendRef = useRef<AudioBackend | null>(null);
  const [ready, setReady] = useState(false);
  const [persistentMetadata, setPersistentMetadata] = useState(true);
  const [tracks, setTracks] = useState<MusicTrack[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [favoriteIds, setFavoriteIds] = useState<ReadonlySet<string>>(() => new Set());
  const [playCounts, setPlayCounts] = useState<Record<string, number>>({});
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [dsp, setDsp] = useState<DspSettings>({ ...DEFAULT_DSP, bands: [...DEFAULT_DSP.bands] });
  const [player, setPlayer] = useState<PlayerSnapshot | null>(null);
  const [originalOrder, setOriginalOrder] = useState<string[]>([]);
  const [sourceLabel, setSourceLabel] = useState('Queue');
  const [artworkUrls, setArtworkUrls] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<BusyState>({ active: false, label: '', done: 0, total: 0 });
  const [notice, setNotice] = useState<MusicNotice | null>(null);
  const [permission, setPermission] = useState<LibraryPermissionResult | null>(null);

  const tracksRef = useRef<MusicTrack[]>([]);
  const playlistsRef = useRef<Playlist[]>([]);
  const favoritesRef = useRef<ReadonlySet<string>>(new Set());
  const playCountsRef = useRef<Record<string, number>>({});
  const recentIdsRef = useRef<string[]>([]);
  const dspRef = useRef<DspSettings>(dsp);
  const playerRef = useRef<PlayerSnapshot | null>(null);
  const originalOrderRef = useRef<string[]>([]);
  const sourceLabelRef = useRef('Queue');
  const artworkInflight = useRef(new Set<string>());
  const artworkFailed = useRef(new Set<string>());
  const artworkUrlsRef = useRef<Record<string, string>>({});
  const lastCountedKey = useRef<string | null>(null);

  tracksRef.current = tracks;
  playlistsRef.current = playlists;
  favoritesRef.current = favoriteIds;
  playCountsRef.current = playCounts;
  recentIdsRef.current = recentIds;
  dspRef.current = dsp;
  playerRef.current = player;
  originalOrderRef.current = originalOrder;
  sourceLabelRef.current = sourceLabel;
  artworkUrlsRef.current = artworkUrls;

  const trackMap = useMemo(() => new Map(tracks.map((track) => [track.id, track])), [tracks]);

  const notify = useCallback((message: string, tone: NoticeTone = 'info') => {
    setNotice({ id: Date.now() + Math.random(), tone, message });
  }, []);
  const dismissNotice = useCallback(() => setNotice(null), []);

  const persistLibrary = useMemo(() => debounce(() => {
    const snapshot: LibrarySnapshot = {
      tracks: tracksRef.current,
      playlists: playlistsRef.current,
      favoriteIds: [...favoritesRef.current],
      playCounts: playCountsRef.current,
      recentIds: recentIdsRef.current,
    };
    void saveLibrarySnapshot(snapshot);
  }, 350), []);

  const persistDsp = useMemo(() => debounce((value: DspSettings) => {
    void writePreference(DSP_KEY, value);
  }, 180), []);

  const persistSession = useMemo(() => debounce((positionMs: number) => {
    const current = playerRef.current;
    if (!current || !current.queue.length) {
      void writePreference(SESSION_KEY, null);
      return;
    }
    const session: PersistedSession = {
      originalIds: originalOrderRef.current,
      orderIds: current.queue.map((track) => track.id),
      currentTrackId: current.currentTrackId,
      positionMs: Math.round(current.isPlaying ? positionMs : current.positionMs),
      shuffle: current.shuffle,
      repeatMode: current.repeatMode,
      sourceLabel: sourceLabelRef.current,
      updatedAt: Date.now(),
    };
    void writePreference(SESSION_KEY, session);
  }, 1200), []);

  useEffect(() => () => {
    persistLibrary.flush();
    persistDsp.flush();
    persistSession.flush();
  }, [persistDsp, persistLibrary, persistSession]);

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;
    let lastSessionWrite = 0;

    const bootstrap = async () => {
      const [{ snapshot, persistent }, savedDsp, savedSession] = await Promise.all([
        loadLibrarySnapshot(),
        readPreference<DspSettings>(DSP_KEY),
        readPreference<PersistedSession | null>(SESSION_KEY),
      ]);
      if (cancelled) return;
      const cleanDsp = sanitizeDsp(savedDsp ?? DEFAULT_DSP);
      setPersistentMetadata(persistent);
      setTracks(snapshot.tracks);
      setPlaylists(snapshot.playlists);
      setFavoriteIds(new Set(snapshot.favoriteIds));
      setPlayCounts(snapshot.playCounts);
      setRecentIds(snapshot.recentIds);
      setDsp(cleanDsp);
      tracksRef.current = snapshot.tracks;
      dspRef.current = cleanDsp;

      const backend = createMusicBackend();
      backendRef.current = backend;
      unsubscribe = backend.subscribe((next) => {
        if (cancelled) return;
        playerRef.current = next;
        setPlayer(next);
        const countKey = next.isPlaying && next.currentTrackId ? `${next.currentTrackId}:${next.currentIndex}` : null;
        if (countKey && countKey !== lastCountedKey.current) {
          lastCountedKey.current = countKey;
          const id = next.currentTrackId!;
          setPlayCounts((prev) => ({ ...prev, [id]: (prev[id] ?? 0) + 1 }));
          setRecentIds((prev) => [id, ...prev.filter((item) => item !== id)].slice(0, 100));
        }
        const now = Date.now();
        if (!next.isPlaying || now - lastSessionWrite > 5000) {
          lastSessionWrite = now;
          persistSession(next.positionMs);
        }
      });

      try {
        const initial = await backend.init({
          dsp: cleanDsp,
          resolveUri: async (item, pinned) => {
            const full = tracksRef.current.find((track) => track.id === item.id);
            return full ? resolveWebAudioUrl(full, pinned) : item.uri;
          },
        });
        if (cancelled) return;
        if (nativeAndroid) {
          try { setPermission(await StbMusicNative.checkLibraryPermission()); } catch { /* Optional until scan. */ }
        }
        // If native kept playing while the WebView was closed, keep its live queue.
        const liveNativeQueue = nativeAndroid && initial.queue.length > 0;
        if (!liveNativeQueue && savedSession && Array.isArray(savedSession.orderIds) && savedSession.orderIds.length) {
          const valid = new Map(snapshot.tracks.map((track) => [track.id, track]));
          const orderIds = uniqueIds(savedSession.orderIds, valid);
          const originalIds = uniqueIds(savedSession.originalIds ?? [], valid);
          if (orderIds.length) {
            const currentId = savedSession.currentTrackId && orderIds.includes(savedSession.currentTrackId) ? savedSession.currentTrackId : orderIds[0];
            const index = Math.max(0, orderIds.indexOf(currentId));
            const queueTracks = orderIds.map((id) => valid.get(id)!);
            originalOrderRef.current = originalIds.length ? originalIds : orderIds;
            sourceLabelRef.current = savedSession.sourceLabel || 'Last session';
            setOriginalOrder(originalOrderRef.current);
            setSourceLabel(sourceLabelRef.current);
            await backend.setQueue({
              tracks: queueTracks,
              startIndex: index,
              playWhenReady: false,
              positionMs: Math.max(0, savedSession.positionMs || 0),
              shuffle: Boolean(savedSession.shuffle),
              repeatMode: savedSession.repeatMode ?? 'off',
            });
          }
        } else if (liveNativeQueue) {
          const ids = initial.queue.map((track) => track.id);
          originalOrderRef.current = ids;
          sourceLabelRef.current = 'Playing on this phone';
          setOriginalOrder(ids);
          setSourceLabel(sourceLabelRef.current);
        }
      } catch (error) {
        notify(error instanceof Error ? error.message : 'The audio engine could not start.', 'error');
      } finally {
        if (!cancelled) setReady(true);
      }
    };

    void bootstrap();
    return () => {
      cancelled = true;
      unsubscribe?.();
      persistSession.flush();
      void backendRef.current?.dispose();
      backendRef.current = null;
    };
    // Bootstrap intentionally runs once per app mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // WebAudioBackend.tick() advances position silently (notify=false); poll at 4 Hz
  // so seek bars, crossfade progress and sleep countdowns update without churning subscribers at 8 Hz.
  const needsLivePoll = Boolean(player?.isPlaying || player?.crossfade.active || (player && player.sleepTimer.mode !== 'off'));
  useEffect(() => {
    if (!needsLivePoll) return;
    const timer = window.setInterval(() => {
      void backendRef.current?.refresh();
    }, 250);
    return () => window.clearInterval(timer);
  }, [needsLivePoll]);

  useEffect(() => {
    const flush = () => {
      const current = playerRef.current;
      if (current?.currentTrackId) persistSession(current.positionMs);
      persistSession.flush();
      persistLibrary.flush();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [persistLibrary, persistSession]);

  useEffect(() => {
    if (ready) persistLibrary();
  }, [favoriteIds, persistLibrary, playCounts, playlists, ready, recentIds, tracks]);

  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(() => setNotice((current) => current?.id === notice.id ? null : current), notice.tone === 'error' ? 8000 : 4500);
    return () => clearTimeout(timeout);
  }, [notice]);

  const toBackendTrack = useCallback((track: MusicTrack): BackendTrack => ({
    id: track.id,
    uri: track.uri,
    title: track.title,
    artist: track.artist,
    album: track.album,
    durationMs: track.durationMs,
    artworkUrl: artworkUrls[track.id],
  }), [artworkUrls]);

  const ensureArtwork = useCallback(async (track: MusicTrack): Promise<string | null> => {
    const existing = artworkUrlsRef.current[track.id];
    if (existing) return existing;
    if (artworkFailed.current.has(track.id) || artworkInflight.current.has(track.id)) return null;
    if (!nativeAndroid && !track.hasArtwork) return null;
    artworkInflight.current.add(track.id);
    try {
      const nativeFileUrl = nativeAndroid
        ? (await StbMusicNative.getArtwork({ uri: track.uri, key: track.albumId ? `album-${track.albumId}` : track.id, sizePx: 384 })).fileUrl
        : null;
      const url = nativeAndroid
        ? (nativeFileUrl ? Capacitor.convertFileSrc(nativeFileUrl) : null)
        : await resolveWebArtworkUrl(track);
      if (!url) {
        artworkFailed.current.add(track.id);
        return null;
      }
      setArtworkUrls((prev) => prev[track.id] ? prev : { ...prev, [track.id]: url });
      return url;
    } catch {
      artworkFailed.current.add(track.id);
      return null;
    } finally {
      artworkInflight.current.delete(track.id);
    }
  }, [nativeAndroid]);

  const currentBackendTrack = player?.currentTrackId ? trackMap.get(player.currentTrackId) : undefined;
  useEffect(() => {
    if (currentBackendTrack) void ensureArtwork(currentBackendTrack);
  }, [currentBackendTrack, ensureArtwork]);

  const playTracks = useCallback(async (
    list: readonly MusicTrack[],
    startIndex = 0,
    options: { shuffle?: boolean; label?: string } = {},
  ) => {
    const backend = backendRef.current;
    if (!backend || !list.length) return;
    const valid = new Map(list.map((track) => [track.id, track]));
    const ids = uniqueIds(list.map((track) => track.id), valid);
    if (!ids.length) return;
    const safeStart = Math.min(ids.length - 1, Math.max(0, startIndex));
    const shuffle = Boolean(options.shuffle);
    const orderIds = buildInitialOrder(ids, safeStart, shuffle);
    const ordered = orderIds.map((id) => valid.get(id)!);
    const selectedId = ids[safeStart];
    const index = Math.max(0, orderIds.indexOf(selectedId));
    originalOrderRef.current = ids;
    sourceLabelRef.current = options.label ?? 'All songs';
    lastCountedKey.current = null;
    setOriginalOrder(ids);
    setSourceLabel(sourceLabelRef.current);
    const firstArtwork = await ensureArtwork(ordered[index]);
    await backend.setQueue({
      tracks: ordered.map((track) => ({ ...toBackendTrack(track), artworkUrl: track.id === selectedId ? firstArtwork ?? artworkUrls[track.id] : artworkUrls[track.id] })),
      startIndex: index,
      playWhenReady: true,
      positionMs: 0,
      shuffle,
      repeatMode: playerRef.current?.repeatMode ?? 'off',
    });
    if (nativeAndroid) void StbMusicNative.requestNotificationPermission().catch(() => undefined);
  }, [artworkUrls, ensureArtwork, nativeAndroid, toBackendTrack]);

  const playPause = useCallback(async () => {
    const backend = backendRef.current;
    if (!backend) return;
    if (playerRef.current?.queue.length) await backend.toggle();
    else if (tracksRef.current.length) await playTracks(tracksRef.current, 0, { label: 'All songs' });
  }, [playTracks]);
  const play = useCallback(async () => { await backendRef.current?.play(); }, []);
  const pause = useCallback(async () => { await backendRef.current?.pause(); persistSession.flush(); }, [persistSession]);
  const next = useCallback(async () => { await backendRef.current?.next(); }, []);
  const previous = useCallback(async () => { await backendRef.current?.previous(); }, []);
  const seekTo = useCallback(async (positionMs: number) => { await backendRef.current?.seekTo(positionMs); }, []);
  const playQueueIndex = useCallback(async (index: number) => {
    lastCountedKey.current = null;
    await backendRef.current?.skipToIndex(index, true);
  }, []);

  const syncQueue = useCallback(async (orderIds: string[], currentIndex: number, shuffle: boolean, nextOriginal?: string[]) => {
    const backend = backendRef.current;
    if (!backend) return;
    const currentTrackId = orderIds[currentIndex] ?? null;
    const ordered = orderIds.map((id) => tracksRef.current.find((track) => track.id === id) ?? playerRef.current?.queue.find((track) => track.id === id)).filter((track): track is MusicTrack | BackendTrack => Boolean(track));
    if (nextOriginal) {
      originalOrderRef.current = nextOriginal;
      setOriginalOrder(nextOriginal);
    }
    await backend.updateQueue({
      tracks: ordered.map((track) => ({ id: track.id, uri: track.uri, title: track.title, artist: track.artist, album: track.album, durationMs: track.durationMs, artworkUrl: artworkUrls[track.id] })),
      currentIndex,
      currentTrackId,
      shuffle,
      repeatMode: playerRef.current?.repeatMode ?? 'off',
    });
    persistSession(playerRef.current?.positionMs ?? 0);
  }, [artworkUrls, persistSession]);

  const toggleShuffle = useCallback(async () => {
    const current = playerRef.current;
    if (!current?.queue.length) return;
    const enable = !current.shuffle;
    const orderIds = current.queue.map((track) => track.id);
    const { order, index } = toggleShuffleOrder(originalOrderRef.current, orderIds, current.currentTrackId, enable);
    await syncQueue(order, index, enable);
  }, [syncQueue]);

  const setRepeat = useCallback(async (mode: RepeatMode) => {
    await backendRef.current?.setRepeat(mode);
    persistSession(playerRef.current?.positionMs ?? 0);
  }, [persistSession]);
  const cycleRepeatMode = useCallback(async () => {
    await setRepeat(cycleRepeat(playerRef.current?.repeatMode ?? 'off'));
  }, [setRepeat]);

  const enqueue = useCallback(async (trackIds: readonly string[], placement: 'next' | 'end' = 'end'): Promise<number> => {
    const current = playerRef.current;
    const validIds = uniqueIds(trackIds, new Map(tracksRef.current.map((track) => [track.id, track])));
    if (!validIds.length) return 0;
    if (!current?.queue.length) {
      await playTracks(validIds.map((id) => tracksRef.current.find((track) => track.id === id)!), 0, { label: 'Queue' });
      return validIds.length;
    }
    const order = current.queue.map((track) => track.id);
    const result = insertQueuedIds(order, current.currentIndex, validIds, placement);
    if (result.added) {
      const combined = rebuildOriginalIds([...originalOrderRef.current, ...validIds], result.order);
      await syncQueue(result.order, current.currentIndex, current.shuffle, combined);
    }
    return result.added;
  }, [playTracks, syncQueue]);

  const moveQueue = useCallback(async (from: number, to: number) => {
    const current = playerRef.current;
    if (!current) return;
    const moved = moveQueueItem(current.queue.map((track) => track.id), current.currentIndex, from, to);
    await syncQueue(moved.order, moved.currentIndex, current.shuffle);
  }, [syncQueue]);

  const removeQueueAt = useCallback(async (index: number) => {
    const current = playerRef.current;
    const backend = backendRef.current;
    if (!current || !backend) return;
    const result = removeQueueIndex(current.queue.map((track) => track.id), current.currentIndex, index);
    const nextOriginal = rebuildOriginalIds(originalOrderRef.current, result.order);
    originalOrderRef.current = nextOriginal;
    setOriginalOrder(nextOriginal);
    if (!result.order.length) {
      await backend.stop(true);
      return;
    }
    if (result.removedCurrent) {
      lastCountedKey.current = null;
      const list = result.order.map((id) => tracksRef.current.find((track) => track.id === id)).filter((track): track is MusicTrack => Boolean(track));
      await backend.setQueue({
        tracks: list.map(toBackendTrack),
        startIndex: result.currentIndex,
        playWhenReady: current.isPlaying,
        positionMs: 0,
        shuffle: current.shuffle,
        repeatMode: current.repeatMode,
      });
      return;
    }
    await syncQueue(result.order, result.currentIndex, current.shuffle);
  }, [syncQueue, toBackendTrack]);

  const clearQueue = useCallback(async (clearUpcomingOnly = false) => {
    const current = playerRef.current;
    const backend = backendRef.current;
    if (!current || !backend) return;
    if (!clearUpcomingOnly || !current.currentTrackId) {
      originalOrderRef.current = [];
      setOriginalOrder([]);
      await backend.stop(true);
      persistSession(0);
      return;
    }
    const keep = current.queue.slice(0, current.currentIndex + 1).map((track) => track.id);
    await syncQueue(keep, current.currentIndex, current.shuffle, rebuildOriginalIds(originalOrderRef.current, keep));
  }, [persistSession, syncQueue]);

  const createPlaylist = useCallback((name: string, trackIds: readonly string[] = [], description = ''): Playlist | null => {
    const trimmed = name.trim().slice(0, 80);
    if (!trimmed) return null;
    const now = Date.now();
    const playlist: Playlist = {
      id: makePlaylistId(),
      name: trimmed,
      description: description.trim().slice(0, 240) || undefined,
      trackIds: uniqueIds(trackIds, new Map(tracksRef.current.map((track) => [track.id, track]))),
      createdAt: now,
      updatedAt: now,
    };
    setPlaylists((prev) => [playlist, ...prev]);
    return playlist;
  }, []);

  const saveQueueAsPlaylist = useCallback((name: string): Playlist | null => {
    const ids = playerRef.current?.queue.map((track) => track.id) ?? [];
    const playlist = createPlaylist(name, ids, `Saved from ${sourceLabelRef.current}`);
    if (playlist) notify(`Saved ${playlist.trackIds.length} tracks to “${playlist.name}”.`, 'success');
    return playlist;
  }, [createPlaylist, notify]);

  const renamePlaylist = useCallback((playlistId: string, name: string, description?: string) => {
    const trimmed = name.trim().slice(0, 80);
    if (!trimmed) return;
    setPlaylists((prev) => prev.map((item) => item.id === playlistId ? { ...item, name: trimmed, description: description?.trim().slice(0, 240) || undefined, updatedAt: Date.now() } : item));
  }, []);

  const deletePlaylist = useCallback((playlistId: string) => {
    setPlaylists((prev) => prev.filter((item) => item.id !== playlistId));
  }, []);

  const addToPlaylist = useCallback((playlistId: string, trackIds: readonly string[]): number => {
    const valid = uniqueIds(trackIds, new Map(tracksRef.current.map((track) => [track.id, track])));
    const target = playlistsRef.current.find((item) => item.id === playlistId);
    if (!target || !valid.length) return 0;
    const seen = new Set(target.trackIds);
    const additions = valid.filter((id) => {
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    if (!additions.length) return 0;
    const updated: Playlist = { ...target, trackIds: [...target.trackIds, ...additions], updatedAt: Date.now() };
    setPlaylists((prev) => prev.map((item) => item.id === playlistId ? updated : item));
    return additions.length;
  }, []);

  const removeFromPlaylist = useCallback((playlistId: string, trackId: string) => {
    setPlaylists((prev) => prev.map((item) => item.id === playlistId ? { ...item, trackIds: item.trackIds.filter((id) => id !== trackId), updatedAt: Date.now() } : item));
  }, []);

  const movePlaylistTrack = useCallback((playlistId: string, from: number, to: number) => {
    setPlaylists((prev) => prev.map((item) => {
      if (item.id !== playlistId) return item;
      const moved = moveQueueItem(item.trackIds, -1, from, to);
      return { ...item, trackIds: moved.order, updatedAt: Date.now() };
    }));
  }, []);

  const toggleFavorite = useCallback((trackId: string) => {
    setFavoriteIds((prev) => {
      const next = new Set(prev);
      if (next.has(trackId)) next.delete(trackId);
      else next.add(trackId);
      return next;
    });
  }, []);

  const commitImported = useCallback((incoming: MusicTrack[], replaceSources: MusicTrack['source'][] = []): MusicTrack[] => {
    const merged = mergeTracks(tracksRef.current, incoming, replaceSources);
    setTracks(merged.tracks);
    return merged.tracks;
  }, []);

  const summarizeImport = useCallback((summary: ImportSummary, context: string) => {
    const parts: string[] = [];
    if (summary.added) parts.push(`${summary.added} added`);
    if (summary.updated) parts.push(`${summary.updated} updated`);
    if (summary.skipped) parts.push(`${summary.skipped} skipped`);
    if (summary.unsupported) parts.push(`${summary.unsupported} need codec check`);
    const detail = summary.errors[0] ? ` · ${summary.errors[0]}` : '';
    if (!parts.length) notify(`${context}: no new playable audio found.`, 'info');
    else notify(`${context}: ${parts.join(', ')}${detail}`, summary.errors.length ? 'warning' : 'success');
  }, [notify]);

  const importFiles = useCallback(async (files: readonly File[], folderLabel?: string): Promise<ImportSummary> => {
    if (!files.length) return { added: 0, updated: 0, skipped: 0, unsupported: 0, errors: [] };
    setBusy({ active: true, label: folderLabel ? `Reading ${folderLabel}` : 'Importing audio', done: 0, total: files.length });
    try {
      const result = await importBrowserFiles(files, tracksRef.current, {
        folderLabel,
        onProgress: (done, total, name) => setBusy({ active: true, label: `Reading ${name}`, done, total }),
      });
      commitImported(result.tracks);
      summarizeImport(result.summary, folderLabel ? `Folder ${folderLabel}` : 'Import');
      return result.summary;
    } finally {
      setBusy({ active: false, label: '', done: 0, total: 0 });
    }
  }, [commitImported, summarizeImport]);

  const loadDemoLoops = useCallback(async (autoplay = true): Promise<ImportSummary> => {
    setBusy({ active: true, label: 'Synthesizing STB test loops', done: 0, total: 2 });
    try {
      const demo = await createDemoTracks();
      const existing = new Set(tracksRef.current.map((track) => track.id));
      const summary: ImportSummary = {
        added: demo.filter((track) => !existing.has(track.id)).length,
        updated: demo.filter((track) => existing.has(track.id)).length,
        skipped: 0,
        unsupported: 0,
        errors: [],
      };
      commitImported(demo);
      summarizeImport(summary, 'STB Test Bench');
      if (autoplay) await playTracks(demo, 0, { label: 'STB Test Bench' });
      return summary;
    } catch (error) {
      const summary = { added: 0, updated: 0, skipped: 2, unsupported: 0, errors: [error instanceof Error ? error.message : 'Demo synthesis failed'] };
      notify(summary.errors[0], 'error');
      return summary;
    } finally {
      setBusy({ active: false, label: '', done: 0, total: 0 });
    }
  }, [commitImported, notify, playTracks, summarizeImport]);

  const scanDevice = useCallback(async (options: ScanOptions = {}): Promise<ImportSummary | null> => {
    if (!nativeAndroid) return null;
    setBusy({ active: true, label: 'Checking audio access', done: 0, total: 0 });
    try {
      let perm = await StbMusicNative.checkLibraryPermission();
      if (perm.state !== 'granted') perm = await StbMusicNative.requestLibraryPermission();
      setPermission(perm);
      if (perm.state !== 'granted') {
        notify('Audio access was not granted. You can still use “Pick files” or “Add folder” without broad library access.', 'warning');
        return null;
      }
      setBusy({ active: true, label: 'Scanning MediaStore on this phone', done: 0, total: 0 });
      const previousCount = tracksRef.current.filter((track) => track.source === 'android-media').length;
      const result = await StbMusicNative.scanDeviceAudio({ minDurationMs: options.minDurationMs ?? 30_000, musicOnly: options.musicOnly ?? true });
      const incoming = result.tracks.map(mapNativeTrack);
      if (!incoming.length && previousCount > 0) {
        notify('Android returned 0 tracks this time, so STB kept your previous device list. Check audio permission or filters.', 'warning');
        return { added: 0, updated: 0, skipped: previousCount, unsupported: 0, errors: ['Empty MediaStore result'] };
      }
      const summary: ImportSummary = {
        added: incoming.filter((track) => !tracksRef.current.some((item) => item.id === track.id)).length,
        updated: incoming.filter((track) => tracksRef.current.some((item) => item.id === track.id)).length,
        skipped: 0,
        unsupported: incoming.filter((track) => track.unsupported).length,
        errors: [],
      };
      commitImported(incoming, ['android-media']);
      summarizeImport(summary, `Phone scan · ${incoming.length} indexed`);
      return summary;
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Device audio scan failed.', 'error');
      return null;
    } finally {
      setBusy({ active: false, label: '', done: 0, total: 0 });
    }
  }, [commitImported, nativeAndroid, notify, summarizeImport]);

  const pickNative = useCallback(async (folder: boolean): Promise<ImportSummary | null> => {
    if (!nativeAndroid) return null;
    setBusy({ active: true, label: folder ? 'Reading selected folder' : 'Reading selected audio', done: 0, total: 0 });
    try {
      const result = folder ? await StbMusicNative.pickAudioFolder() : await StbMusicNative.pickAudioFiles();
      if (result.cancelled) return null;
      const incoming = result.tracks.map(mapNativeTrack);
      const merged = mergeTracks(tracksRef.current, incoming);
      const summary: ImportSummary = {
        added: merged.added,
        updated: merged.updated,
        skipped: 0,
        unsupported: incoming.filter((track) => track.unsupported).length,
        errors: 'truncated' in result && result.truncated ? ['Folder scan limit reached (5,000 tracks or 250 folders)'] : [],
      };
      setTracks(merged.tracks);
      summarizeImport(summary, folder ? `Folder ${'folderLabel' in result && result.folderLabel ? result.folderLabel : ''}`.trim() : 'Selected files');
      return summary;
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not read the selected audio.', 'error');
      return null;
    } finally {
      setBusy({ active: false, label: '', done: 0, total: 0 });
    }
  }, [nativeAndroid, notify, summarizeImport]);

  const pickDeviceFiles = useCallback(() => pickNative(false), [pickNative]);
  const pickDeviceFolder = useCallback(() => pickNative(true), [pickNative]);

  const removeFromLibrary = useCallback(async (ids: readonly string[]) => {
    const removeSet = new Set(ids);
    const removed = tracksRef.current.filter((track) => removeSet.has(track.id));
    if (!removed.length) return;
    const remaining = tracksRef.current.filter((track) => !removeSet.has(track.id));
    setTracks(remaining);
    setPlaylists((prev) => prev.map((playlist) => ({ ...playlist, trackIds: playlist.trackIds.filter((id) => !removeSet.has(id)) })));
    setFavoriteIds((prev) => new Set([...prev].filter((id) => !removeSet.has(id))));
    const webIds = removed.filter((track) => track.uri.startsWith('idb://')).map((track) => track.id);
    removed.forEach((track) => {
      forgetTrackUrls(track.id);
      setArtworkUrls((prev) => {
        if (!(track.id in prev)) return prev;
        const next = { ...prev };
        delete next[track.id];
        return next;
      });
    });
    await clearStoredWebAudio(webIds);
    const current = playerRef.current;
    if (current?.queue.some((track) => removeSet.has(track.id))) {
      const keptQueue = current.queue.filter((track) => !removeSet.has(track.id));
      if (!keptQueue.length) await backendRef.current?.stop(true);
      else if (current.currentTrackId && removeSet.has(current.currentTrackId)) {
        const nextIndex = Math.min(current.currentIndex, keptQueue.length - 1);
        await backendRef.current?.setQueue({ tracks: keptQueue, startIndex: Math.max(0, nextIndex), playWhenReady: current.isPlaying, positionMs: 0, shuffle: current.shuffle, repeatMode: current.repeatMode });
      } else {
        const index = keptQueue.findIndex((track) => track.id === current.currentTrackId);
        await backendRef.current?.updateQueue({ tracks: keptQueue, currentIndex: Math.max(0, index), currentTrackId: current.currentTrackId, shuffle: current.shuffle, repeatMode: current.repeatMode });
      }
    }
    const nativeCount = removed.length - webIds.length;
    notify(
      nativeCount
        ? `Removed from STB only. ${nativeCount} phone file${nativeCount === 1 ? '' : 's'} were not deleted; a full phone scan may list them again.`
        : `Removed ${removed.length} item${removed.length === 1 ? '' : 's'} and browser-stored copies.`,
      'info',
    );
  }, [notify]);

  const updateDsp = useCallback((patch: Partial<DspSettings>) => {
    const next = sanitizeDsp({ ...dspRef.current, ...patch });
    dspRef.current = next;
    setDsp(next);
    persistDsp(next);
    void backendRef.current?.setDsp(next).catch((error) => notify(error instanceof Error ? error.message : 'DSP update failed.', 'warning'));
  }, [notify, persistDsp]);

  const applyPreset = useCallback((presetId: string) => {
    const preset = EQ_PRESETS.find((item) => item.id === presetId);
    if (!preset) return;
    updateDsp({ presetId, bands: [...preset.gains], eqEnabled: true });
  }, [updateDsp]);

  const setBandGain = useCallback((index: number, gainDb: number) => {
    const bands = [...dspRef.current.bands];
    if (index < 0 || index >= bands.length) return;
    bands[index] = gainDb;
    updateDsp({ bands, presetId: matchesPreset(bands), eqEnabled: true });
  }, [updateDsp]);

  const resetEq = useCallback(() => {
    updateDsp({ presetId: 'flat', bands: [...EQ_PRESETS[0].gains], preampDb: 0, bassBoostDb: 0 });
  }, [updateDsp]);

  const setSleepTimer = useCallback(async (mode: SleepMode, minutes = 30) => {
    await backendRef.current?.setSleepTimer(mode, minutes);
  }, []);

  const exportBackup = useCallback(async () => {
    const backup = createMusicBackup({ tracks: tracksRef.current, playlists: playlistsRef.current, favoriteIds: favoritesRef.current, dsp: dspRef.current });
    const json = JSON.stringify(backup, null, 2);
    const fileName = backupFileName();
    try {
      if (nativeAndroid) {
        const result = await StbMusicNative.exportBackup({ fileName, json });
        if (result.saved) notify('Music backup saved. Audio files themselves stay in their original locations.', 'success');
      } else {
        downloadJson(fileName, json);
        notify('Downloaded STB Music metadata backup (playlists, favorites and DSP).', 'success');
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Backup export failed.', 'error');
    }
  }, [nativeAndroid, notify]);

  const importBackup = useCallback(async (file?: File) => {
    try {
      const json = nativeAndroid && !file ? (await StbMusicNative.importBackup()).json : file ? await file.text() : null;
      if (!json) return null;
      const backup = parseMusicBackup(json);
      const restored = restoreMusicBackup(backup, tracksRef.current, playlistsRef.current, favoritesRef.current);
      setPlaylists(restored.playlists);
      setFavoriteIds(restored.favoriteIds);
      updateDsp(restored.dsp);
      const summary = {
        matched: restored.matchedReferences,
        missing: restored.missingReferences,
        playlists: restored.playlists.length - playlistsRef.current.length,
      };
      notify(
        `Backup restored: ${summary.playlists} playlist${summary.playlists === 1 ? '' : 's'} merged, ${summary.matched} track references matched${summary.missing ? `, ${summary.missing} missing on this device` : ''}.`,
        summary.missing ? 'warning' : 'success',
      );
      return summary;
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not restore this backup.', 'error');
      return null;
    }
  }, [nativeAndroid, notify, updateDsp]);

  const dataValue = useMemo<MusicDataContextValue>(() => ({
    ready,
    nativeAndroid,
    persistentMetadata,
    tracks,
    trackMap,
    playlists,
    favoriteIds,
    playCounts,
    recentIds,
    dsp,
    artworkUrls,
    busy,
    notice,
    permission,
    playTracks,
    toggleFavorite,
    createPlaylist,
    renamePlaylist,
    deletePlaylist,
    addToPlaylist,
    removeFromPlaylist,
    movePlaylistTrack,
    removeFromLibrary,
    scanDevice,
    pickDeviceFiles,
    pickDeviceFolder,
    importFiles,
    loadDemoLoops,
    exportBackup,
    importBackup,
    ensureArtwork,
    notify,
    dismissNotice,
  }), [
    addToPlaylist, artworkUrls, busy, createPlaylist, deletePlaylist, dismissNotice, dsp, ensureArtwork, exportBackup,
    favoriteIds, importBackup, importFiles, loadDemoLoops, movePlaylistTrack, nativeAndroid, notice, notify, permission,
    persistentMetadata, pickDeviceFiles, pickDeviceFolder, playCounts, playTracks, playlists, ready, recentIds,
    removeFromLibrary, removeFromPlaylist, renamePlaylist, scanDevice, toggleFavorite, trackMap, tracks,
  ]);

  const playerValue = useMemo<MusicPlayerContextValue | null>(() => player ? ({
    player,
    originalOrder,
    sourceLabel,
    playPause,
    play,
    pause,
    next,
    previous,
    seekTo,
    playQueueIndex,
    toggleShuffle,
    cycleRepeatMode,
    setRepeat,
    enqueue,
    moveQueue,
    removeQueueAt,
    clearQueue,
    saveQueueAsPlaylist,
    updateDsp,
    applyPreset,
    setBandGain,
    resetEq,
    setSleepTimer,
  }) : null, [
    applyPreset, clearQueue, cycleRepeatMode, enqueue, moveQueue, next, originalOrder, pause, play, playPause,
    playQueueIndex, player, previous, removeQueueAt, resetEq, saveQueueAsPlaylist, seekTo, setBandGain, setRepeat,
    setSleepTimer, sourceLabel, toggleShuffle, updateDsp,
  ]);

  return (
    <DataContext.Provider value={dataValue}>
      <PlayerContext.Provider value={playerValue}>
        {children}
      </PlayerContext.Provider>
    </DataContext.Provider>
  );
}

export function useMusicData(): MusicDataContextValue {
  const value = useContext(DataContext);
  if (!value) throw new Error('useMusicData must be used inside MusicProvider.');
  return value;
}

export function useMusicPlayer(): MusicPlayerContextValue {
  const value = useContext(PlayerContext);
  if (!value) throw new Error('useMusicPlayer is not ready yet.');
  return value;
}

export function useOptionalMusicPlayer(): MusicPlayerContextValue | null {
  return useContext(PlayerContext);
}

export function useMusic(): MusicDataContextValue & MusicPlayerContextValue {
  return { ...useMusicData(), ...useMusicPlayer() };
}

export function useTrackArtwork(track?: MusicTrack | BackendTrack | null): string | null {
  const { artworkUrls, ensureArtwork, trackMap } = useMusicData();
  const id = track?.id ?? null;
  useEffect(() => {
    if (!id) return;
    const full = trackMap.get(id) ?? (track && 'source' in track ? track : undefined);
    if (full) void ensureArtwork(full);
  }, [ensureArtwork, id, track, trackMap]);
  return id ? artworkUrls[id] ?? null : null;
}

export function platformTag(): string {
  return Capacitor.isNativePlatform() ? Capacitor.getPlatform() : 'web';
}

export { EMPTY_LIBRARY };

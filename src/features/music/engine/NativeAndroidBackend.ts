import type { PluginListenerHandle } from '@capacitor/core';
import { ANDROID_CAPABILITIES, DEFAULT_DSP, EMPTY_SNAPSHOT, EQ_FREQUENCIES } from '../constants';
import { effectivePreampDb } from '../lib/eq';
import { clamp } from '../lib/format';
import { StbMusicNative, type NativeDspPayload, type NativePlayerEvent, type NativeTrack } from '../native/StbMusicPlugin';
import type { BackendTrack, DspSettings, PlayerCapabilities, PlayerSnapshot, RepeatMode, SleepMode } from '../types';
import { SnapshotEmitter, type BackendInitOptions, type LoadQueueOptions, type UpdateQueueOptions } from './AudioBackend';

export function toNativeDsp(dsp: DspSettings): NativeDspPayload {
  return {
    eqEnabled: dsp.eqEnabled,
    frequencies: [...EQ_FREQUENCIES],
    gains: dsp.eqEnabled ? [...dsp.bands] : EQ_FREQUENCIES.map(() => 0),
    preampDb: effectivePreampDb(dsp),
    bassBoostStrength: dsp.eqEnabled ? Math.round(clamp(dsp.bassBoostDb / 12, 0, 1) * 1000) : 0,
    crossfadeMs: Math.round(clamp(dsp.crossfadeSeconds, 0, 12) * 1000),
    crossfadeCurve: dsp.crossfadeCurve,
    playbackSpeed: dsp.playbackSpeed,
  };
}

export class NativeAndroidBackend extends SnapshotEmitter {
  readonly kind = 'android' as const;
  private dsp: DspSettings = { ...DEFAULT_DSP, bands: [...DEFAULT_DSP.bands] };
  private queue: NativeTrack[] = [];
  private queueVersion = -1;
  private listener: PluginListenerHandle | null = null;
  private syncingQueue = false;
  private disposed = false;

  constructor() {
    super({ ...EMPTY_SNAPSHOT, backend: 'android', capabilities: ANDROID_CAPABILITIES });
  }

  async init(_options: BackendInitOptions): Promise<PlayerSnapshot> {
    this.dsp = _options.dsp;
    this.listener = await StbMusicNative.addListener('state', (event) => {
      void this.acceptEvent(event);
    });
    const initial = await StbMusicNative.initEngine({ dsp: toNativeDsp(this.dsp) });
    return this.acceptEvent(initial);
  }

  private mergeCapabilities(raw?: NativePlayerEvent['capabilities']): PlayerCapabilities {
    if (!raw) return this.snapshot.capabilities;
    return {
      ...ANDROID_CAPABILITIES,
      equalizer: raw.equalizer,
      eqMode: raw.equalizer ? 'android-mapped' : 'unavailable',
      hardwareBands: Array.isArray(raw.hardwareBands) ? raw.hardwareBands : [],
      minEqDb: Number.isFinite(raw.minEqDb) ? raw.minEqDb : -12,
      maxEqDb: Number.isFinite(raw.maxEqDb) ? raw.maxEqDb : 12,
      bassBoost: Boolean(raw.bassBoost),
      limiter: Boolean(raw.limiter),
      notes: [...ANDROID_CAPABILITIES.notes, ...(Array.isArray(raw.notes) ? raw.notes : [])].slice(0, 4),
    };
  }

  private acceptEvent(event: NativePlayerEvent): PlayerSnapshot {
    if (this.disposed) return this.snapshot;
    if (Array.isArray(event.queue)) {
      this.queue = event.queue;
      this.queueVersion = event.queueVersion;
    } else if (event.queueVersion !== this.queueVersion && !this.syncingQueue) {
      void this.syncQueue(event.queueVersion);
    }
    return this.patch({
      status: event.status,
      backend: 'android',
      queue: [...this.queue],
      currentIndex: event.currentIndex,
      currentTrackId: event.currentTrackId,
      positionMs: Math.max(0, event.positionMs || 0),
      durationMs: Math.max(0, event.durationMs || 0),
      bufferedMs: Math.max(0, event.bufferedMs || 0),
      isPlaying: Boolean(event.isPlaying),
      isBuffering: Boolean(event.isBuffering),
      shuffle: Boolean(event.shuffle),
      repeatMode: event.repeatMode ?? 'off',
      playbackSpeed: event.playbackSpeed || this.dsp.playbackSpeed,
      crossfade: {
        active: Boolean(event.crossfadeActive),
        incomingTrackId: event.incomingTrackId ?? null,
        progress: clamp(event.crossfadeProgress || 0, 0, 1),
      },
      sleepTimer: {
        mode: event.sleepMode ?? 'off',
        endsAt: event.sleepEndsAt ?? null,
        remainingMs: event.sleepRemainingMs ?? null,
      },
      effectivePreampDb: Number.isFinite(event.effectivePreampDb) ? event.effectivePreampDb : effectivePreampDb(this.dsp),
      capabilities: this.mergeCapabilities(event.capabilities),
      error: event.error ?? null,
    });
  }

  private async syncQueue(version: number): Promise<void> {
    this.syncingQueue = true;
    try {
      const result = await StbMusicNative.getQueue();
      if (this.disposed || result.queueVersion < version || result.queueVersion < this.queueVersion) return;
      this.queue = result.queue;
      this.queueVersion = result.queueVersion;
      this.patch({ queue: [...this.queue] });
    } catch {
      // A following state event with queue payload will retry.
    } finally {
      this.syncingQueue = false;
    }
  }

  private apply(result: NativePlayerEvent): void {
    this.acceptEvent(result);
  }

  async refresh(): Promise<PlayerSnapshot> {
    return this.acceptEvent(await StbMusicNative.getState());
  }

  private toNative(track: BackendTrack): NativeTrack {
    return {
      id: track.id,
      uri: track.uri,
      title: track.title,
      artist: track.artist,
      album: track.album,
      durationMs: Math.round(track.durationMs || 0),
    };
  }

  async setQueue(options: LoadQueueOptions): Promise<void> {
    this.apply(await StbMusicNative.setQueue({
      tracks: options.tracks.map((track) => this.toNative(track)),
      startIndex: options.startIndex,
      playWhenReady: options.playWhenReady,
      positionMs: Math.round(options.positionMs ?? 0),
      shuffle: options.shuffle,
      repeatMode: options.repeatMode,
    }));
  }

  async updateQueue(options: UpdateQueueOptions): Promise<void> {
    this.apply(await StbMusicNative.updateQueue({
      tracks: options.tracks.map((track) => this.toNative(track)),
      currentIndex: options.currentIndex,
      currentTrackId: options.currentTrackId,
      shuffle: options.shuffle,
      repeatMode: options.repeatMode,
    }));
  }

  async play(): Promise<void> {
    this.apply(await StbMusicNative.transport({ action: 'play' }));
  }

  async pause(): Promise<void> {
    this.apply(await StbMusicNative.transport({ action: 'pause' }));
  }

  async toggle(): Promise<void> {
    if (this.snapshot.isPlaying) await this.pause();
    else await this.play();
  }

  async seekTo(positionMs: number): Promise<void> {
    this.apply(await StbMusicNative.seekTo({ positionMs: Math.round(positionMs) }));
  }

  async skipToIndex(index: number, playWhenReady?: boolean): Promise<void> {
    this.apply(await StbMusicNative.skipToIndex({ index, playWhenReady }));
  }

  async next(): Promise<void> {
    this.apply(await StbMusicNative.transport({ action: 'next' }));
  }

  async previous(): Promise<void> {
    this.apply(await StbMusicNative.transport({ action: 'previous' }));
  }

  async setRepeat(mode: RepeatMode): Promise<void> {
    this.apply(await StbMusicNative.setRepeat({ mode }));
  }

  async setDsp(dsp: DspSettings): Promise<void> {
    this.dsp = { ...dsp, bands: [...dsp.bands] };
    this.apply(await StbMusicNative.setDsp(toNativeDsp(this.dsp)));
  }

  async setSleepTimer(mode: SleepMode, minutes = 30): Promise<void> {
    this.apply(await StbMusicNative.setSleepTimer({ mode, minutes }));
  }

  async stop(clearQueue = false): Promise<void> {
    this.apply(await StbMusicNative.transport({ action: 'stop', clearQueue }));
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    await this.listener?.remove();
    this.listener = null;
    this.clearListeners();
  }
}

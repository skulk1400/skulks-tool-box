import { registerPlugin } from '@capacitor/core';
import type { BackendTrack, CrossfadeCurve, HardwareEqBand, RepeatMode, SleepMode } from '../types';

export interface NativeTrack extends BackendTrack {
  albumId?: string;
}

export interface NativeDspPayload {
  eqEnabled: boolean;
  frequencies: number[];
  gains: number[];
  preampDb: number;
  bassBoostStrength: number;
  crossfadeMs: number;
  crossfadeCurve: CrossfadeCurve;
  playbackSpeed: number;
}

export interface NativeCapabilities {
  equalizer: boolean;
  hardwareBands: HardwareEqBand[];
  minEqDb: number;
  maxEqDb: number;
  bassBoost: boolean;
  limiter: boolean;
  notes: string[];
}

export interface NativePlayerEvent {
  status: 'idle' | 'loading' | 'ready' | 'error';
  queueVersion: number;
  queue?: NativeTrack[];
  currentIndex: number;
  currentTrackId: string | null;
  positionMs: number;
  durationMs: number;
  bufferedMs: number;
  isPlaying: boolean;
  isBuffering: boolean;
  shuffle: boolean;
  repeatMode: RepeatMode;
  playbackSpeed: number;
  crossfadeActive: boolean;
  incomingTrackId: string | null;
  crossfadeProgress: number;
  sleepMode: SleepMode;
  sleepEndsAt: number | null;
  sleepRemainingMs: number | null;
  effectivePreampDb: number;
  error: string | null;
  capabilities?: NativeCapabilities;
}

export interface NativeLibraryTrack {
  id: string;
  source: 'android-media' | 'android-document';
  title: string;
  artist: string;
  album: string;
  albumArtist?: string;
  genre?: string;
  year?: number;
  trackNumber?: number;
  discNumber?: number;
  durationMs: number;
  uri: string;
  albumId?: string;
  folder?: string;
  fileName?: string;
  mimeType?: string;
  sizeBytes?: number;
  bitrateKbps?: number;
  sampleRateHz?: number;
  dateAdded: number;
  unsupported?: boolean;
}

export interface LibraryPermissionResult {
  state: 'granted' | 'denied' | 'prompt';
  canAskAgain: boolean;
  sdkInt: number;
}

export interface StbMusicNativePlugin {
  initEngine(options: { dsp: NativeDspPayload }): Promise<NativePlayerEvent>;
  getState(): Promise<NativePlayerEvent>;
  getQueue(): Promise<{ queueVersion: number; queue: NativeTrack[] }>;
  setQueue(options: {
    tracks: NativeTrack[];
    startIndex: number;
    playWhenReady: boolean;
    positionMs: number;
    shuffle: boolean;
    repeatMode: RepeatMode;
  }): Promise<NativePlayerEvent>;
  updateQueue(options: {
    tracks: NativeTrack[];
    currentIndex: number;
    currentTrackId: string | null;
    shuffle: boolean;
    repeatMode: RepeatMode;
  }): Promise<NativePlayerEvent>;
  transport(options: { action: 'play' | 'pause' | 'next' | 'previous' | 'stop'; clearQueue?: boolean }): Promise<NativePlayerEvent>;
  seekTo(options: { positionMs: number }): Promise<NativePlayerEvent>;
  skipToIndex(options: { index: number; playWhenReady?: boolean }): Promise<NativePlayerEvent>;
  setRepeat(options: { mode: RepeatMode }): Promise<NativePlayerEvent>;
  setDsp(options: NativeDspPayload): Promise<NativePlayerEvent>;
  setSleepTimer(options: { mode: SleepMode; minutes?: number }): Promise<NativePlayerEvent>;

  checkLibraryPermission(): Promise<LibraryPermissionResult>;
  requestLibraryPermission(): Promise<LibraryPermissionResult>;
  scanDeviceAudio(options: { minDurationMs: number; musicOnly: boolean }): Promise<{ tracks: NativeLibraryTrack[]; mediaStoreVersion: string }>;
  pickAudioFiles(): Promise<{ tracks: NativeLibraryTrack[]; cancelled: boolean }>;
  pickAudioFolder(): Promise<{ tracks: NativeLibraryTrack[]; treeUri?: string; folderLabel?: string; cancelled: boolean; truncated?: boolean }>;
  getArtwork(options: { uri: string; key: string; sizePx?: number }): Promise<{ fileUrl: string | null }>;
  requestNotificationPermission(): Promise<{ state: 'granted' | 'denied' | 'prompt' | 'not-required' }>;
  exportBackup(options: { fileName: string; json: string }): Promise<{ saved: boolean; uri?: string }>;
  importBackup(): Promise<{ cancelled: boolean; json?: string }>;

  addListener(eventName: 'state', listener: (event: NativePlayerEvent) => void): Promise<{ remove: () => Promise<void> }>;
}

export const StbMusicNative = registerPlugin<StbMusicNativePlugin>('StbMusic');

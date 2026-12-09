export type TrackSource = 'android-media' | 'android-document' | 'web-file' | 'web-demo';
export type RepeatMode = 'off' | 'all' | 'one';
export type CrossfadeCurve = 'equal-power' | 'linear' | 'smooth';
export type SleepMode = 'off' | 'minutes' | 'end-of-track';
export type LibrarySort = 'title' | 'artist' | 'album' | 'recent' | 'duration' | 'plays';
export type MusicView = 'songs' | 'albums' | 'artists' | 'playlists' | 'favorites' | 'dsp';

export interface MusicTrack {
  id: string;
  source: TrackSource;
  title: string;
  artist: string;
  album: string;
  albumArtist?: string;
  genre?: string;
  year?: number;
  trackNumber?: number;
  discNumber?: number;
  durationMs: number;
  /** Native content/file URI, or idb://<trackId> for browser-stored audio. */
  uri: string;
  albumId?: string;
  folder?: string;
  fileName?: string;
  mimeType?: string;
  sizeBytes?: number;
  bitrateKbps?: number;
  sampleRateHz?: number;
  dateAdded: number;
  hasArtwork?: boolean;
  unsupported?: boolean;
}

export interface BackendTrack {
  id: string;
  uri: string;
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  artworkUrl?: string;
}

export interface Playlist {
  id: string;
  name: string;
  description?: string;
  trackIds: string[];
  createdAt: number;
  updatedAt: number;
}

export interface DspSettings {
  eqEnabled: boolean;
  presetId: string;
  /** dB values aligned with EQ_FREQUENCIES. */
  bands: number[];
  preampDb: number;
  autoHeadroom: boolean;
  bassBoostDb: number;
  limiterEnabled: boolean;
  crossfadeSeconds: number;
  crossfadeCurve: CrossfadeCurve;
  playbackSpeed: number;
}

export interface HardwareEqBand {
  band: number;
  centerHz: number;
  minHz: number;
  maxHz: number;
  gainDb: number;
}

export interface PlayerCapabilities {
  backendLabel: string;
  backgroundPlayback: boolean;
  systemMediaControls: boolean;
  deviceLibraryScan: boolean;
  crossfade: boolean;
  gapless: boolean;
  equalizer: boolean;
  eqMode: 'web-10-band' | 'android-mapped' | 'unavailable';
  hardwareBands: HardwareEqBand[];
  minEqDb: number;
  maxEqDb: number;
  bassBoost: boolean;
  limiter: boolean;
  speed: boolean;
  notes: string[];
}

export interface CrossfadeSnapshot {
  active: boolean;
  incomingTrackId: string | null;
  progress: number;
}

export interface SleepTimerSnapshot {
  mode: SleepMode;
  endsAt: number | null;
  remainingMs: number | null;
}

export interface PlayerSnapshot {
  status: 'idle' | 'loading' | 'ready' | 'error';
  backend: 'web' | 'android';
  queue: BackendTrack[];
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
  crossfade: CrossfadeSnapshot;
  sleepTimer: SleepTimerSnapshot;
  capabilities: PlayerCapabilities;
  effectivePreampDb: number;
  error: string | null;
  revision: number;
}

export interface PersistedSession {
  originalIds: string[];
  orderIds: string[];
  currentTrackId: string | null;
  positionMs: number;
  shuffle: boolean;
  repeatMode: RepeatMode;
  sourceLabel: string;
  updatedAt: number;
}

export interface MusicBackup {
  schemaVersion: 1;
  product: 'skulks-tool-box';
  exportedAt: string;
  playlists: Array<Omit<Playlist, 'trackIds'> & { tracks: Array<{ id: string; uri: string; title: string; artist: string; durationMs: number }> }>;
  favoriteTracks: Array<{ id: string; uri: string; title: string; artist: string; durationMs: number }>;
  dsp: DspSettings;
}

export interface ImportSummary {
  added: number;
  updated: number;
  skipped: number;
  unsupported: number;
  errors: string[];
}

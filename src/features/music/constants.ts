import type { DspSettings, PlayerCapabilities, PlayerSnapshot } from './types';

export const UNKNOWN_ARTIST = 'Unknown artist';
export const UNKNOWN_ALBUM = 'Unknown album';

export const EQ_FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;
export const MIN_EQ_DB = -12;
export const MAX_EQ_DB = 12;
export const MIN_PREAMP_DB = -12;
export const MAX_PREAMP_DB = 6;

export interface EqPreset {
  id: string;
  name: string;
  shortName: string;
  description: string;
  gains: number[];
}

export const EQ_PRESETS: readonly EqPreset[] = [
  { id: 'flat', name: 'Flat', shortName: 'Flat', description: 'Untouched studio balance.', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { id: 'bass', name: 'Bass lift', shortName: 'Bass', description: 'Weight and sub-bass without drowning mids.', gains: [6, 5, 3, 1, 0, 0, -1, 0, 1, 2] },
  { id: 'treble', name: 'Treble air', shortName: 'Treble', description: 'Extra detail and cymbal air.', gains: [-2, -1, 0, 0, 1, 2, 3, 4, 5, 5] },
  { id: 'vocal', name: 'Vocals forward', shortName: 'Vocal', description: 'Clearer lead vocals and dialogue.', gains: [-2, -1, 0, 1, 3, 4, 3, 1, 0, -1] },
  { id: 'rock', name: 'Rock', shortName: 'Rock', description: 'Punchy lows and guitars with a mid dip.', gains: [4, 3, 1, 0, -1, 0, 2, 3, 4, 4] },
  { id: 'pop', name: 'Pop', shortName: 'Pop', description: 'Present vocals with gentle low-end support.', gains: [-1, 0, 1, 2, 3, 2, 0, -1, 0, 1] },
  { id: 'electronic', name: 'Electronic', shortName: 'EDM', description: 'Deep kick, tight mids, bright synths.', gains: [5, 4, 1, 0, -2, 0, 1, 2, 4, 5] },
  { id: 'hip-hop', name: 'Hip-hop', shortName: 'Hip-hop', description: 'Rounded low end and crisp hats.', gains: [5, 4, 2, 1, -1, -1, 1, 2, 3, 3] },
  { id: 'jazz', name: 'Jazz', shortName: 'Jazz', description: 'Warm upright bass and open brass.', gains: [3, 2, 0, 1, -1, -1, 0, 1, 2, 3] },
  { id: 'acoustic', name: 'Acoustic', shortName: 'Acoustic', description: 'Natural body and string definition.', gains: [3, 2, 1, 1, 2, 1, 2, 2, 1, 2] },
  { id: 'classical', name: 'Classical', shortName: 'Classic', description: 'Wide orchestral foundation and hall air.', gains: [3, 2, 0, 0, -1, -1, 0, 2, 3, 3] },
  { id: 'podcast', name: 'Voice / podcast', shortName: 'Voice', description: 'Cuts rumble and sharpens speech.', gains: [-4, -2, 0, 2, 4, 4, 3, 1, -1, -3] },
  { id: 'late-night', name: 'Late night', shortName: 'Night', description: 'Softer edges for quiet listening.', gains: [2, 1, 0, -1, -1, 0, 0, -1, -2, -2] },
] as const;

export const DEFAULT_DSP: DspSettings = {
  eqEnabled: true,
  presetId: 'flat',
  bands: [...EQ_PRESETS[0].gains],
  preampDb: 0,
  autoHeadroom: true,
  bassBoostDb: 0,
  limiterEnabled: true,
  crossfadeSeconds: 6,
  crossfadeCurve: 'equal-power',
  playbackSpeed: 1,
};

export const WEB_CAPABILITIES: PlayerCapabilities = {
  backendLabel: 'STB Web Audio · dual deck',
  backgroundPlayback: false,
  systemMediaControls: true,
  deviceLibraryScan: false,
  crossfade: true,
  gapless: false,
  equalizer: true,
  eqMode: 'web-10-band',
  hardwareBands: [],
  minEqDb: MIN_EQ_DB,
  maxEqDb: MAX_EQ_DB,
  bassBoost: true,
  limiter: true,
  speed: true,
  notes: [
    'Browser playback needs the tab to stay open; OS media keys work in supported browsers.',
    'Choose local files or a folder. Audio stays on this device in IndexedDB.',
  ],
};

export const ANDROID_CAPABILITIES: PlayerCapabilities = {
  backendLabel: 'STB Android · dual ExoPlayer',
  backgroundPlayback: true,
  systemMediaControls: true,
  deviceLibraryScan: true,
  crossfade: true,
  gapless: true,
  equalizer: true,
  eqMode: 'android-mapped',
  hardwareBands: [],
  minEqDb: -12,
  maxEqDb: 12,
  bassBoost: true,
  limiter: false,
  speed: true,
  notes: [
    'Background audio, audio focus, noisy-headphone pause and lock-screen controls run natively.',
    'The 10-band curve is mapped to the equalizer bands exposed by your phone.',
  ],
};

export const EMPTY_SNAPSHOT: PlayerSnapshot = {
  status: 'idle',
  backend: 'web',
  queue: [],
  currentIndex: -1,
  currentTrackId: null,
  positionMs: 0,
  durationMs: 0,
  bufferedMs: 0,
  isPlaying: false,
  isBuffering: false,
  shuffle: false,
  repeatMode: 'off',
  playbackSpeed: 1,
  crossfade: { active: false, incomingTrackId: null, progress: 0 },
  sleepTimer: { mode: 'off', endsAt: null, remainingMs: null },
  capabilities: WEB_CAPABILITIES,
  effectivePreampDb: 0,
  error: null,
  revision: 0,
};

export const AUDIO_ACCEPT = '.mp3,.flac,.m4a,.mp4,.aac,.ogg,.oga,.opus,.wav,.wave,.weba,audio/*';
export const MIN_SCAN_DURATION_OPTIONS = [
  { value: 0, label: 'All audio' },
  { value: 15_000, label: '15s+' },
  { value: 30_000, label: '30s+ (default)' },
  { value: 60_000, label: '60s+' },
] as const;

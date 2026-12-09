import type { BackendTrack, DspSettings, PlayerSnapshot, RepeatMode, SleepMode } from '../types';

export interface BackendInitOptions {
  dsp: DspSettings;
  resolveUri: (track: BackendTrack, pinnedIds: readonly string[]) => Promise<string>;
}

export interface LoadQueueOptions {
  tracks: BackendTrack[];
  startIndex: number;
  playWhenReady: boolean;
  positionMs?: number;
  shuffle: boolean;
  repeatMode: RepeatMode;
}

export interface UpdateQueueOptions {
  tracks: BackendTrack[];
  currentIndex: number;
  currentTrackId: string | null;
  shuffle: boolean;
  repeatMode: RepeatMode;
}

export type SnapshotListener = (snapshot: PlayerSnapshot) => void;

export interface AudioBackend {
  readonly kind: 'web' | 'android';
  init(options: BackendInitOptions): Promise<PlayerSnapshot>;
  refresh(): Promise<PlayerSnapshot>;
  getSnapshot(): PlayerSnapshot;
  setQueue(options: LoadQueueOptions): Promise<void>;
  updateQueue(options: UpdateQueueOptions): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  toggle(): Promise<void>;
  seekTo(positionMs: number): Promise<void>;
  skipToIndex(index: number, playWhenReady?: boolean): Promise<void>;
  next(): Promise<void>;
  previous(): Promise<void>;
  setRepeat(mode: RepeatMode): Promise<void>;
  setDsp(dsp: DspSettings): Promise<void>;
  setSleepTimer(mode: SleepMode, minutes?: number): Promise<void>;
  stop(clearQueue?: boolean): Promise<void>;
  subscribe(listener: SnapshotListener): () => void;
  dispose(): Promise<void>;
}

export abstract class SnapshotEmitter {
  protected snapshot: PlayerSnapshot;
  private readonly listeners = new Set<SnapshotListener>();

  protected constructor(initial: PlayerSnapshot) {
    this.snapshot = initial;
  }

  getSnapshot(): PlayerSnapshot {
    return this.snapshot;
  }

  subscribe = (listener: SnapshotListener): (() => void) => {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => this.listeners.delete(listener);
  };

  protected patch(patch: Partial<PlayerSnapshot>, notify = true): PlayerSnapshot {
    this.snapshot = {
      ...this.snapshot,
      ...patch,
      revision: this.snapshot.revision + 1,
    };
    if (notify) this.listeners.forEach((listener) => listener(this.snapshot));
    return this.snapshot;
  }

  protected clearListeners(): void {
    this.listeners.clear();
  }
}

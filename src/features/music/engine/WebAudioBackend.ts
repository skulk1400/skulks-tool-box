import { DEFAULT_DSP, EMPTY_SNAPSHOT, EQ_FREQUENCIES, MAX_EQ_DB, MIN_EQ_DB, WEB_CAPABILITIES } from '../constants';
import { dbToGain, effectivePreampDb } from '../lib/eq';
import { clamp } from '../lib/format';
import { crossfadeCurveSamples, effectiveCrossfadeMs, shouldStartCrossfade } from '../lib/crossfade';
import { nextQueueIndex, previousQueueIndex } from '../lib/queue';
import { createSleepTimer, tickSleepTimer } from '../lib/sleep';
import type { BackendTrack, DspSettings, PlayerSnapshot, RepeatMode, SleepMode } from '../types';
import { SnapshotEmitter, type BackendInitOptions, type LoadQueueOptions, type UpdateQueueOptions } from './AudioBackend';

interface Deck {
  slot: 0 | 1;
  audio: HTMLAudioElement;
  source: MediaElementAudioSourceNode;
  gain: GainNode;
  trackId: string | null;
  token: number;
}

interface ActiveFade {
  outgoing: Deck;
  incoming: Deck;
  targetIndex: number;
  startedAt: number;
  endsAt: number;
}

type AudioContextConstructor = typeof AudioContext;

function getAudioContextConstructor(): AudioContextConstructor {
  const win = window as unknown as { AudioContext?: AudioContextConstructor; webkitAudioContext?: AudioContextConstructor };
  const Ctor = win.AudioContext ?? win.webkitAudioContext;
  if (!Ctor) throw new Error('Web Audio is not supported in this browser.');
  return Ctor;
}

function waitForMetadata(audio: HTMLAudioElement, timeoutMs = 8000): Promise<void> {
  if (audio.readyState >= HTMLMediaElement.HAVE_METADATA) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const done = (error?: Error) => {
      clearTimeout(timer);
      audio.removeEventListener('loadedmetadata', onReady);
      audio.removeEventListener('error', onError);
      if (error) reject(error);
      else resolve();
    };
    const onReady = () => done();
    const onError = () => done(new Error('This audio file could not be decoded by the browser.'));
    const timer = setTimeout(() => done(), timeoutMs);
    audio.addEventListener('loadedmetadata', onReady, { once: true });
    audio.addEventListener('error', onError, { once: true });
  });
}

export class WebAudioBackend extends SnapshotEmitter {
  readonly kind = 'web' as const;
  private context: AudioContext | null = null;
  private decks: [Deck, Deck] | null = null;
  private activeSlot: 0 | 1 = 0;
  private preamp: GainNode | null = null;
  private bassShelf: BiquadFilterNode | null = null;
  private filters: BiquadFilterNode[] = [];
  private limiter: DynamicsCompressorNode | null = null;
  private output: GainNode | null = null;
  private dsp: DspSettings = { ...DEFAULT_DSP, bands: [...DEFAULT_DSP.bands] };
  private queue: BackendTrack[] = [];
  private currentIndex = -1;
  private shuffle = false;
  private repeatMode: RepeatMode = 'off';
  private sleepTimer = createSleepTimer('off');
  private fade: ActiveFade | null = null;
  private startingFade = false;
  private finishingFade = false;
  private operation = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private resolveUri: BackendInitOptions['resolveUri'] = async (track) => track.uri;
  private mediaSessionInstalled = false;
  private disposed = false;

  constructor() {
    super({
      ...EMPTY_SNAPSHOT,
      capabilities: {
        ...WEB_CAPABILITIES,
        systemMediaControls: typeof navigator !== 'undefined' && 'mediaSession' in navigator,
      },
    });
  }

  async init(options: BackendInitOptions): Promise<PlayerSnapshot> {
    this.dsp = options.dsp;
    this.resolveUri = options.resolveUri;
    this.ensureGraph();
    this.applyDsp(false);
    this.installMediaSession();
    if (!this.timer) this.timer = setInterval(() => this.tick(), 120);
    return this.patch({ backend: 'web', effectivePreampDb: effectivePreampDb(this.dsp), playbackSpeed: this.dsp.playbackSpeed });
  }

  async refresh(): Promise<PlayerSnapshot> {
    return this.emitProgress();
  }

  private get activeDeck(): Deck | null {
    return this.decks?.[this.activeSlot] ?? null;
  }

  private get inactiveDeck(): Deck | null {
    return this.decks?.[this.activeSlot === 0 ? 1 : 0] ?? null;
  }

  private ensureGraph(): void {
    if (this.context && this.decks) return;
    const Ctor = getAudioContextConstructor();
    const context = new Ctor({ latencyHint: 'playback' });
    const mixBus = context.createGain();
    const preamp = context.createGain();
    const bassShelf = context.createBiquadFilter();
    bassShelf.type = 'lowshelf';
    bassShelf.frequency.value = 115;
    bassShelf.Q.value = 0.7;
    const filters = EQ_FREQUENCIES.map((frequency) => {
      const filter = context.createBiquadFilter();
      filter.type = 'peaking';
      filter.frequency.value = Math.min(frequency, context.sampleRate * 0.45);
      filter.Q.value = frequency >= 8000 ? 0.9 : 1.15;
      return filter;
    });
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -1.5;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.12;
    const output = context.createGain();
    output.gain.value = 1;

    mixBus.connect(preamp);
    preamp.connect(bassShelf);
    let tail: AudioNode = bassShelf;
    filters.forEach((filter) => {
      tail.connect(filter);
      tail = filter;
    });
    limiter.connect(output);
    output.connect(context.destination);

    const makeDeck = (slot: 0 | 1): Deck => {
      const audio = new Audio();
      audio.preload = 'auto';
      const pitched = audio as HTMLAudioElement & { preservesPitch?: boolean; mozPreservesPitch?: boolean; webkitPreservesPitch?: boolean };
      pitched.preservesPitch = true;
      pitched.mozPreservesPitch = true;
      pitched.webkitPreservesPitch = true;
      const source = context.createMediaElementSource(audio);
      const gain = context.createGain();
      gain.gain.value = slot === this.activeSlot ? 1 : 0;
      source.connect(gain);
      gain.connect(mixBus);
      const deck: Deck = { slot, audio, source, gain, trackId: null, token: 0 };
      audio.addEventListener('ended', () => void this.onDeckEnded(deck));
      audio.addEventListener('error', () => {
        if (this.fade?.incoming === deck) {
          const title = this.queue[this.fade.targetIndex]?.title ?? 'Next track';
          this.cancelCrossfade();
          this.patch({ error: `Could not crossfade into “${title}”. Check its format.` });
        } else if (deck === this.activeDeck && deck.trackId) {
          this.patch({ isPlaying: false, isBuffering: false, status: 'error', error: 'The browser could not decode this track. Android ExoPlayer supports more local codecs.' });
        }
      });
      audio.addEventListener('waiting', () => {
        if (deck === this.activeDeck) this.patch({ isBuffering: true }, false);
      });
      audio.addEventListener('playing', () => {
        if (deck === this.activeDeck) this.patch({ isPlaying: true, isBuffering: false, status: 'ready', error: null });
      });
      audio.addEventListener('pause', () => {
        if (deck === this.activeDeck && !this.fade && !this.disposed) this.emitProgress();
      });
      return deck;
    };

    this.context = context;
    this.decks = [makeDeck(0), makeDeck(1)];
    this.preamp = preamp;
    this.bassShelf = bassShelf;
    this.filters = filters;
    this.limiter = limiter;
    this.output = output;
    this.routeLimiter();
  }

  private routeLimiter(): void {
    const tail = this.filters[this.filters.length - 1];
    if (!tail || !this.output || !this.limiter) return;
    try {
      tail.disconnect();
    } catch {
      // Already disconnected.
    }
    if (this.dsp.limiterEnabled) tail.connect(this.limiter);
    else tail.connect(this.output);
  }

  private applyDsp(smooth = true): void {
    if (!this.context || !this.preamp || !this.bassShelf) return;
    const now = this.context.currentTime;
    const set = (param: AudioParam, value: number) => {
      param.cancelScheduledValues(now);
      if (smooth) param.setTargetAtTime(value, now, 0.018);
      else param.setValueAtTime(value, now);
    };
    const preampDb = effectivePreampDb(this.dsp);
    set(this.preamp.gain, dbToGain(preampDb));
    set(this.bassShelf.gain, this.dsp.eqEnabled ? this.dsp.bassBoostDb : 0);
    this.filters.forEach((filter, index) => {
      const gain = this.dsp.eqEnabled ? clamp(this.dsp.bands[index] ?? 0, MIN_EQ_DB, MAX_EQ_DB) : 0;
      set(filter.gain, gain);
    });
    this.decks?.forEach((deck) => {
      deck.audio.playbackRate = this.dsp.playbackSpeed;
    });
    this.routeLimiter();
    this.patch({ effectivePreampDb: preampDb, playbackSpeed: this.dsp.playbackSpeed }, false);
  }

  private pinnedIds(): string[] {
    return [this.activeDeck?.trackId, this.fade?.incoming.trackId].filter((id): id is string => Boolean(id));
  }

  private async prepareDeck(deck: Deck, track: BackendTrack, positionMs = 0): Promise<void> {
    this.ensureGraph();
    const token = ++deck.token;
    const reuse = deck.trackId === track.id && Boolean(deck.audio.src);
    deck.trackId = track.id;
    if (!reuse) {
      deck.audio.pause();
      deck.audio.removeAttribute('src');
      const url = await this.resolveUri(track, [...this.pinnedIds(), track.id]);
      if (token !== deck.token || this.disposed) return;
      deck.audio.src = url;
      deck.audio.playbackRate = this.dsp.playbackSpeed;
      deck.audio.load();
      try {
        await waitForMetadata(deck.audio);
      } catch (error) {
        if (token === deck.token) throw error;
        return;
      }
    }
    if (token !== deck.token || this.disposed) return;
    const durationSec = Number.isFinite(deck.audio.duration) ? deck.audio.duration : positionMs / 1000 + 1;
    const targetSec = clamp(positionMs / 1000, 0, Math.max(0, durationSec - 0.05));
    if (targetSec > 0 || deck.audio.currentTime > 0) deck.audio.currentTime = targetSec;
  }

  private setDeckGain(deck: Deck, value: number): void {
    if (!this.context) return;
    const now = this.context.currentTime;
    // Cancel from 0 so an already-running setValueCurveAtTime automation is removed too.
    deck.gain.gain.cancelScheduledValues(0);
    deck.gain.gain.setValueAtTime(clamp(value, 0, 1), now);
  }

  private async startDeck(deck: Deck): Promise<void> {
    this.ensureGraph();
    if (!this.context) return;
    if (this.context.state === 'suspended') await this.context.resume();
    try {
      await deck.audio.play();
    } catch (error) {
      const message = error instanceof DOMException && error.name === 'NotAllowedError'
        ? 'Tap Play once to allow browser audio playback.'
        : error instanceof Error ? error.message : 'Playback could not start.';
      this.patch({ isPlaying: false, isBuffering: false, error: message });
      throw error;
    }
  }

  async setQueue(options: LoadQueueOptions): Promise<void> {
    this.ensureGraph();
    const op = ++this.operation;
    this.cancelCrossfade();
    this.queue = [...options.tracks];
    this.shuffle = options.shuffle;
    this.repeatMode = options.repeatMode;
    this.activeSlot = 0;
    this.decks?.forEach((deck) => {
      deck.audio.pause();
      this.setDeckGain(deck, deck.slot === 0 ? 1 : 0);
    });
    if (!this.queue.length) {
      this.currentIndex = -1;
      if (this.activeDeck) this.activeDeck.trackId = null;
      this.updateMediaMetadata();
      this.patch({ queue: [], currentIndex: -1, currentTrackId: null, positionMs: 0, durationMs: 0, isPlaying: false, isBuffering: false, status: 'idle', shuffle: this.shuffle, repeatMode: this.repeatMode, error: null });
      return;
    }
    this.currentIndex = clamp(Math.floor(options.startIndex), 0, this.queue.length - 1);
    const track = this.queue[this.currentIndex];
    this.patch({ queue: [...this.queue], currentIndex: this.currentIndex, currentTrackId: track.id, status: 'loading', isBuffering: true, positionMs: options.positionMs ?? 0, durationMs: track.durationMs, isPlaying: false, shuffle: this.shuffle, repeatMode: this.repeatMode, error: null });
    try {
      await this.prepareDeck(this.activeDeck!, track, options.positionMs ?? 0);
      if (op !== this.operation) return;
      this.updateMediaMetadata();
      if (options.playWhenReady) await this.startDeck(this.activeDeck!);
      if (op !== this.operation) return;
      this.emitProgress();
    } catch (error) {
      if (op !== this.operation) return;
      this.patch({ status: 'error', isBuffering: false, isPlaying: false, error: error instanceof Error ? error.message : 'Could not load track.' });
    }
  }

  async updateQueue(options: UpdateQueueOptions): Promise<void> {
    const activeId = this.activeDeck?.trackId ?? null;
    this.queue = [...options.tracks];
    this.shuffle = options.shuffle;
    this.repeatMode = options.repeatMode;
    this.currentIndex = options.currentIndex;
    if (this.fade && this.queue[this.fade.targetIndex]?.id !== this.fade.incoming.trackId) this.cancelCrossfade();
    if (options.currentTrackId && activeId !== options.currentTrackId) {
      const wasPlaying = this.snapshot.isPlaying;
      await this.setQueue({ tracks: options.tracks, startIndex: Math.max(0, options.currentIndex), playWhenReady: wasPlaying, positionMs: 0, shuffle: options.shuffle, repeatMode: options.repeatMode });
      return;
    }
    if (!this.queue.length) {
      await this.stop(true);
      return;
    }
    this.patch({ queue: [...this.queue], currentIndex: this.currentIndex, currentTrackId: options.currentTrackId, shuffle: this.shuffle, repeatMode: this.repeatMode });
  }

  async play(): Promise<void> {
    const deck = this.activeDeck;
    if (!deck?.trackId && this.queue.length) {
      await this.setQueue({ tracks: this.queue, startIndex: Math.max(0, this.currentIndex), playWhenReady: true, positionMs: this.snapshot.positionMs, shuffle: this.shuffle, repeatMode: this.repeatMode });
      return;
    }
    if (!deck) return;
    if (Number.isFinite(deck.audio.duration) && deck.audio.currentTime >= deck.audio.duration - 0.08) deck.audio.currentTime = 0;
    this.setDeckGain(deck, 1);
    try {
      await this.startDeck(deck);
      this.emitProgress();
    } catch {
      // startDeck already surfaced a readable error.
    }
  }

  async pause(): Promise<void> {
    this.operation += 1;
    this.cancelCrossfade();
    this.activeDeck?.audio.pause();
    this.emitProgress();
  }

  async toggle(): Promise<void> {
    if (this.snapshot.isPlaying) await this.pause();
    else await this.play();
  }

  async seekTo(positionMs: number): Promise<void> {
    const deck = this.activeDeck;
    if (!deck?.trackId) return;
    this.operation += 1;
    this.cancelCrossfade();
    const duration = Number.isFinite(deck.audio.duration) ? deck.audio.duration * 1000 : this.snapshot.durationMs;
    const target = clamp(positionMs, 0, Math.max(0, duration - 40));
    deck.audio.currentTime = target / 1000;
    this.emitProgress();
  }

  private async switchTo(index: number, autoplay: boolean, positionMs = 0): Promise<void> {
    if (index < 0 || index >= this.queue.length) return;
    await this.setQueue({ tracks: this.queue, startIndex: index, playWhenReady: autoplay, positionMs, shuffle: this.shuffle, repeatMode: this.repeatMode });
  }

  async skipToIndex(index: number, playWhenReady = this.snapshot.isPlaying || Boolean(this.fade)): Promise<void> {
    if (this.fade && index === this.fade.targetIndex) {
      await this.completeCrossfade();
      if (playWhenReady && !this.snapshot.isPlaying) await this.play();
      return;
    }
    await this.switchTo(index, playWhenReady);
  }

  async next(): Promise<void> {
    if (this.fade) {
      await this.completeCrossfade();
      return;
    }
    const index = nextQueueIndex(this.queue.length, this.currentIndex, this.repeatMode);
    if (index === null) {
      await this.pause();
      return;
    }
    await this.switchTo(index, this.snapshot.isPlaying);
  }

  async previous(): Promise<void> {
    const position = (this.activeDeck?.audio.currentTime ?? 0) * 1000;
    const index = previousQueueIndex(this.queue.length, this.currentIndex, position, this.repeatMode);
    if (index === null) return;
    if (index === this.currentIndex) await this.seekTo(0);
    else await this.switchTo(index, this.snapshot.isPlaying);
  }

  async setRepeat(mode: RepeatMode): Promise<void> {
    this.repeatMode = mode;
    this.patch({ repeatMode: mode });
  }

  async setDsp(dsp: DspSettings): Promise<void> {
    const speedChanged = dsp.playbackSpeed !== this.dsp.playbackSpeed;
    this.dsp = { ...dsp, bands: [...dsp.bands] };
    this.ensureGraph();
    this.applyDsp();
    if (speedChanged && this.fade) {
      // Keep an already-started overlap coherent when speed changes mid-fade.
      await this.completeCrossfade();
    }
    this.emitProgress();
  }

  async setSleepTimer(mode: SleepMode, minutes = 30): Promise<void> {
    this.sleepTimer = createSleepTimer(mode, minutes);
    if (mode === 'end-of-track') this.cancelCrossfade();
    this.patch({ sleepTimer: this.sleepTimer });
  }

  async stop(clearQueue = false): Promise<void> {
    this.operation += 1;
    this.cancelCrossfade();
    this.decks?.forEach((deck) => {
      deck.audio.pause();
      deck.audio.currentTime = 0;
    });
    if (clearQueue) {
      this.queue = [];
      this.currentIndex = -1;
      if (this.activeDeck) this.activeDeck.trackId = null;
    }
    this.sleepTimer = createSleepTimer('off');
    this.updateMediaMetadata();
    this.patch({
      queue: clearQueue ? [] : [...this.queue],
      currentIndex: clearQueue ? -1 : this.currentIndex,
      currentTrackId: clearQueue ? null : this.activeDeck?.trackId ?? null,
      positionMs: 0,
      isPlaying: false,
      isBuffering: false,
      status: clearQueue ? 'idle' : 'ready',
      sleepTimer: this.sleepTimer,
    });
  }

  private async onDeckEnded(deck: Deck): Promise<void> {
    if (this.disposed) return;
    if (this.fade?.outgoing === deck) {
      await this.completeCrossfade();
      return;
    }
    if (deck !== this.activeDeck) return;
    if (this.sleepTimer.mode === 'end-of-track') {
      this.sleepTimer = createSleepTimer('off');
      const next = this.repeatMode === 'one' ? this.currentIndex : nextQueueIndex(this.queue.length, this.currentIndex, this.repeatMode);
      if (next !== null) await this.switchTo(next, false);
      else this.emitProgress();
      this.patch({ sleepTimer: this.sleepTimer, isPlaying: false });
      return;
    }
    if (this.repeatMode === 'one') {
      deck.audio.currentTime = 0;
      await this.play();
      return;
    }
    const next = nextQueueIndex(this.queue.length, this.currentIndex, this.repeatMode);
    if (next !== null) await this.switchTo(next, true);
    else this.emitProgress();
  }

  private tick(): void {
    if (this.disposed || !this.context) return;
    const sleepTick = tickSleepTimer(this.sleepTimer);
    if (sleepTick.expired) {
      this.sleepTimer = sleepTick.timer;
      void this.pause();
      this.patch({ sleepTimer: this.sleepTimer });
      return;
    }
    this.sleepTimer = sleepTick.timer;

    if (this.fade && !this.finishingFade) {
      const now = performance.now();
      const total = Math.max(1, this.fade.endsAt - this.fade.startedAt);
      const progress = clamp((now - this.fade.startedAt) / total, 0, 1);
      if (progress >= 1) void this.completeCrossfade();
      else this.patch({ crossfade: { active: true, incomingTrackId: this.fade.incoming.trackId, progress } }, false);
    } else if (!this.fade && !this.startingFade) {
      const deck = this.activeDeck;
      if (deck?.trackId && deck.audio.readyState >= HTMLMediaElement.HAVE_METADATA) {
        const durationMs = deck.audio.duration * 1000;
        const positionMs = deck.audio.currentTime * 1000;
        const next = nextQueueIndex(this.queue.length, this.currentIndex, this.repeatMode);
        if (next !== null && shouldStartCrossfade({
          positionMs,
          durationMs,
          crossfadeSeconds: this.dsp.crossfadeSeconds,
          repeatMode: this.repeatMode,
          hasNext: true,
          sleepMode: this.sleepTimer.mode,
          isPlaying: !deck.audio.paused && !deck.audio.ended,
        })) {
          void this.beginCrossfade(next);
        }
      }
    }
    this.emitProgress(false);
  }

  private async beginCrossfade(targetIndex: number): Promise<void> {
    const outgoing = this.activeDeck;
    const incoming = this.inactiveDeck;
    const track = this.queue[targetIndex];
    if (!outgoing || !incoming || !track || this.fade || this.startingFade) return;
    this.startingFade = true;
    const op = this.operation;
    try {
      this.setDeckGain(incoming, 0);
      await this.prepareDeck(incoming, track, 0);
      if (op !== this.operation || this.fade || outgoing.audio.paused || outgoing.audio.ended) return;
      const remainingCheck = outgoing.audio.duration - outgoing.audio.currentTime;
      const maxFadeCheck = effectiveCrossfadeMs(outgoing.audio.duration * 1000, this.dsp.crossfadeSeconds) / 1000;
      if (remainingCheck > maxFadeCheck + 0.25 || remainingCheck <= 0.12) return;
      await this.startDeck(incoming);
      if (op !== this.operation || !this.context) {
        incoming.audio.pause();
        return;
      }
      const remainingSec = Math.max(0.2, outgoing.audio.duration - outgoing.audio.currentTime);
      const fadeSec = Math.max(0.2, Math.min(maxFadeCheck, remainingSec + 0.04));
      const samples = crossfadeCurveSamples(this.dsp.crossfadeCurve, 96);
      const now = this.context.currentTime;
      outgoing.gain.gain.cancelScheduledValues(0);
      incoming.gain.gain.cancelScheduledValues(0);
      outgoing.gain.gain.setValueAtTime(clamp(outgoing.gain.gain.value, 0.01, 1), now);
      incoming.gain.gain.setValueAtTime(0, now);
      outgoing.gain.gain.setValueCurveAtTime(samples.outgoing, now, fadeSec);
      incoming.gain.gain.setValueCurveAtTime(samples.incoming, now, fadeSec);
      const wallStart = performance.now();
      this.fade = { outgoing, incoming, targetIndex, startedAt: wallStart, endsAt: wallStart + fadeSec * 1000 };
      this.patch({ crossfade: { active: true, incomingTrackId: track.id, progress: 0 }, error: null });
    } catch (error) {
      incoming.audio.pause();
      this.setDeckGain(incoming, 0);
      this.setDeckGain(outgoing, 1);
      this.patch({ error: error instanceof Error ? `Crossfade skipped: ${error.message}` : 'Crossfade skipped for this file.' });
    } finally {
      this.startingFade = false;
    }
  }

  private cancelCrossfade(): void {
    if (!this.fade) return;
    const { outgoing, incoming } = this.fade;
    incoming.audio.pause();
    this.setDeckGain(incoming, 0);
    this.setDeckGain(outgoing, 1);
    this.fade = null;
    this.patch({ crossfade: { active: false, incomingTrackId: null, progress: 0 } }, false);
  }

  private async completeCrossfade(): Promise<void> {
    const fade = this.fade;
    if (!fade || this.finishingFade) return;
    this.finishingFade = true;
    try {
      const { outgoing, incoming, targetIndex } = fade;
      outgoing.audio.pause();
      this.setDeckGain(outgoing, 0);
      this.setDeckGain(incoming, 1);
      this.activeSlot = incoming.slot;
      this.currentIndex = targetIndex;
      this.fade = null;
      this.updateMediaMetadata();
      this.patch({
        currentIndex: targetIndex,
        currentTrackId: incoming.trackId,
        positionMs: incoming.audio.currentTime * 1000,
        durationMs: Number.isFinite(incoming.audio.duration) ? incoming.audio.duration * 1000 : this.queue[targetIndex]?.durationMs ?? 0,
        isPlaying: !incoming.audio.paused,
        crossfade: { active: false, incomingTrackId: null, progress: 0 },
        status: 'ready',
      });
      if (this.sleepTimer.mode === 'end-of-track') {
        this.sleepTimer = createSleepTimer('off');
        await this.pause();
      }
    } finally {
      this.finishingFade = false;
    }
  }

  private bufferedEndMs(deck: Deck | null): number {
    if (!deck) return 0;
    const ranges = deck.audio.buffered;
    const now = deck.audio.currentTime;
    for (let i = 0; i < ranges.length; i += 1) {
      if (now >= ranges.start(i) && now <= ranges.end(i)) return ranges.end(i) * 1000;
    }
    return ranges.length ? ranges.end(ranges.length - 1) * 1000 : 0;
  }

  private emitProgress(notify = true): PlayerSnapshot {
    const deck = this.activeDeck;
    const hasTrack = Boolean(deck?.trackId);
    const durationSec = deck?.audio.duration;
    const durationMs = hasTrack
      ? Number.isFinite(durationSec) && (durationSec ?? 0) > 0 ? durationSec! * 1000 : this.queue[this.currentIndex]?.durationMs ?? 0
      : 0;
    const positionMs = hasTrack ? (deck?.audio.currentTime ?? 0) * 1000 : 0;
    const isPlaying = Boolean(deck && !deck.audio.paused && !deck.audio.ended);
    const fade = this.fade;
    const nextStatus = this.snapshot.status === 'error' && this.snapshot.error
      ? 'error'
      : hasTrack ? (this.snapshot.isBuffering && !isPlaying ? 'loading' : 'ready') : 'idle';
    const snapshot = this.patch({
      queue: [...this.queue],
      currentIndex: this.currentIndex,
      currentTrackId: deck?.trackId ?? null,
      positionMs,
      durationMs,
      bufferedMs: this.bufferedEndMs(deck),
      isPlaying,
      isBuffering: hasTrack && deck!.audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA && isPlaying,
      shuffle: this.shuffle,
      repeatMode: this.repeatMode,
      playbackSpeed: this.dsp.playbackSpeed,
      crossfade: fade ? { active: true, incomingTrackId: fade.incoming.trackId, progress: clamp((performance.now() - fade.startedAt) / Math.max(1, fade.endsAt - fade.startedAt), 0, 1) } : { active: false, incomingTrackId: null, progress: 0 },
      sleepTimer: this.sleepTimer,
      effectivePreampDb: effectivePreampDb(this.dsp),
      status: nextStatus,
    }, notify);
    this.updatePositionState(positionMs, durationMs);
    return snapshot;
  }

  private installMediaSession(): void {
    if (this.mediaSessionInstalled || typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    this.mediaSessionInstalled = true;
    const ms = navigator.mediaSession;
    const safe = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try { ms.setActionHandler(action, handler); } catch { /* Unsupported action. */ }
    };
    safe('play', () => void this.play());
    safe('pause', () => void this.pause());
    safe('previoustrack', () => void this.previous());
    safe('nexttrack', () => void this.next());
    safe('seekbackward', (details) => void this.seekTo(this.snapshot.positionMs - (details.seekOffset ?? 10) * 1000));
    safe('seekforward', (details) => void this.seekTo(this.snapshot.positionMs + (details.seekOffset ?? 10) * 1000));
    safe('seekto', (details) => { if (typeof details.seekTime === 'number') void this.seekTo(details.seekTime * 1000); });
    safe('stop', () => void this.pause());
  }

  private updateMediaMetadata(): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
    const track = this.queue[this.currentIndex];
    if (!track) {
      navigator.mediaSession.metadata = null;
      return;
    }
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: track.album || 'STB Music',
      artwork: track.artworkUrl ? [{ src: track.artworkUrl, sizes: '512x512' }] : [],
    });
  }

  private updatePositionState(positionMs: number, durationMs: number): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    ms.playbackState = this.snapshot.isPlaying ? 'playing' : this.snapshot.currentTrackId ? 'paused' : 'none';
    if (!('setPositionState' in ms) || !Number.isFinite(durationMs) || durationMs <= 0) return;
    try {
      ms.setPositionState({
        duration: durationMs / 1000,
        playbackRate: this.dsp.playbackSpeed,
        position: clamp(positionMs / 1000, 0, durationMs / 1000),
      });
    } catch {
      // Some engines reject position updates while metadata is changing.
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.operation += 1;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.decks?.forEach((deck) => {
      deck.token += 1;
      deck.audio.pause();
      deck.audio.removeAttribute('src');
      deck.source.disconnect();
      deck.gain.disconnect();
    });
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      navigator.mediaSession.metadata = null;
    }
    if (this.context && this.context.state !== 'closed') await this.context.close();
    this.context = null;
    this.decks = null;
    this.clearListeners();
  }
}

import type { CrossfadeCurve, RepeatMode, SleepMode } from '../types';
import { clamp } from './format';

export interface CrossfadeGains {
  outgoing: number;
  incoming: number;
  progress: number;
}

export function smoothStep(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

export function crossfadeGains(progress: number, curve: CrossfadeCurve): CrossfadeGains {
  const t = clamp(progress, 0, 1);
  if (curve === 'linear') return { outgoing: 1 - t, incoming: t, progress: t };
  const shaped = curve === 'smooth' ? smoothStep(t) : t;
  return {
    outgoing: Math.cos((shaped * Math.PI) / 2),
    incoming: Math.sin((shaped * Math.PI) / 2),
    progress: t,
  };
}

export function crossfadeCurveSamples(curve: CrossfadeCurve, count = 64): { outgoing: Float32Array; incoming: Float32Array } {
  const size = Math.max(2, Math.floor(count));
  const outgoing = new Float32Array(size);
  const incoming = new Float32Array(size);
  for (let i = 0; i < size; i += 1) {
    const gains = crossfadeGains(i / (size - 1), curve);
    outgoing[i] = gains.outgoing;
    incoming[i] = gains.incoming;
  }
  return { outgoing, incoming };
}

export function effectiveCrossfadeMs(durationMs: number, crossfadeSeconds: number): number {
  const requested = Math.max(0, crossfadeSeconds * 1000);
  if (requested < 500 || !Number.isFinite(durationMs) || durationMs <= 0) return 0;
  return Math.min(requested, Math.floor(durationMs * 0.45));
}

export function shouldStartCrossfade(args: {
  positionMs: number;
  durationMs: number;
  crossfadeSeconds: number;
  repeatMode: RepeatMode;
  hasNext: boolean;
  sleepMode: SleepMode;
  isPlaying: boolean;
  toleranceMs?: number;
}): boolean {
  const { positionMs, durationMs, crossfadeSeconds, repeatMode, hasNext, sleepMode, isPlaying, toleranceMs = 140 } = args;
  if (!isPlaying || !hasNext || repeatMode === 'one' || sleepMode === 'end-of-track') return false;
  const fadeMs = effectiveCrossfadeMs(durationMs, crossfadeSeconds);
  if (fadeMs < 1000 || positionMs < 0) return false;
  const remaining = durationMs - positionMs;
  return remaining <= fadeMs + toleranceMs && remaining > 120;
}

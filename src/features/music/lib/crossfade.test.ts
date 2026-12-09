import { describe, expect, it } from 'vitest';
import {
  crossfadeCurveSamples,
  crossfadeGains,
  effectiveCrossfadeMs,
  shouldStartCrossfade,
  smoothStep,
} from './crossfade';

describe('crossfade curves & boundary rules', () => {
  it('preserves unity power on equal-power and unity amplitude on linear', () => {
    for (const t of [0, 0.2, 0.5, 0.8, 1]) {
      const ep = crossfadeGains(t, 'equal-power');
      expect(ep.outgoing ** 2 + ep.incoming ** 2).toBeCloseTo(1, 6);
      const lin = crossfadeGains(t, 'linear');
      expect(lin.outgoing + lin.incoming).toBeCloseTo(1, 6);
      const sm = crossfadeGains(t, 'smooth');
      expect(sm.outgoing ** 2 + sm.incoming ** 2).toBeCloseTo(1, 6);
    }
    expect(crossfadeGains(0, 'linear')).toMatchObject({ outgoing: 1, incoming: 0 });
    expect(crossfadeGains(1, 'equal-power').outgoing).toBeCloseTo(0, 6);
    expect(crossfadeGains(1, 'equal-power').incoming).toBeCloseTo(1, 6);
  });

  it('shapes smoothstep below and above the identity line', () => {
    expect(smoothStep(0)).toBe(0);
    expect(smoothStep(1)).toBe(1);
    expect(smoothStep(0.25)).toBeCloseTo(0.15625);
    expect(smoothStep(0.75)).toBeCloseTo(0.84375);
    expect(crossfadeGains(0.25, 'smooth').incoming).toBeLessThan(crossfadeGains(0.25, 'equal-power').incoming);
    const table = crossfadeCurveSamples('equal-power', 96);
    expect(table.outgoing.length).toBe(96);
    expect(table.outgoing[95]).toBeCloseTo(0, 6);
  });

  it('caps overlap at 45% of track length and disables sub-500ms requests', () => {
    expect(effectiveCrossfadeMs(20_000, 12)).toBe(9000);
    expect(effectiveCrossfadeMs(60_000, 6)).toBe(6000);
    expect(effectiveCrossfadeMs(60_000, 0.25)).toBe(0);
    expect(effectiveCrossfadeMs(0, 6)).toBe(0);
  });

  it('starts inside the fade window only when playing with a valid successor', () => {
    const base = {
      positionMs: 174_000,
      durationMs: 180_000,
      crossfadeSeconds: 6,
      repeatMode: 'off' as const,
      hasNext: true,
      sleepMode: 'off' as const,
      isPlaying: true,
    };
    expect(shouldStartCrossfade(base)).toBe(true);
    expect(shouldStartCrossfade({ ...base, positionMs: 160_000 })).toBe(false);
    expect(shouldStartCrossfade({ ...base, positionMs: 179_950 })).toBe(false);
    expect(shouldStartCrossfade({ ...base, repeatMode: 'one' })).toBe(false);
    expect(shouldStartCrossfade({ ...base, sleepMode: 'end-of-track' })).toBe(false);
    expect(shouldStartCrossfade({ ...base, hasNext: false })).toBe(false);
    expect(shouldStartCrossfade({ ...base, isPlaying: false })).toBe(false);
    expect(shouldStartCrossfade({ ...base, crossfadeSeconds: 0.5 })).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { DEFAULT_DSP, EQ_FREQUENCIES, EQ_PRESETS } from '../constants';
import type { HardwareEqBand } from '../types';
import {
  approximateResponseDb,
  dbToGain,
  effectivePreampDb,
  interpolateEqGain,
  mapToHardwareBands,
  matchesPreset,
  sanitizeDsp,
} from './eq';

describe('equalizer & headroom math', () => {
  it('computes auto-headroom from positive band peaks and half the bass boost', () => {
    const bass = EQ_PRESETS.find((p) => p.id === 'bass')!;
    expect(effectivePreampDb({ eqEnabled: true, bands: bass.gains, preampDb: 2, autoHeadroom: true, bassBoostDb: 4 })).toBe(-6);
    expect(effectivePreampDb({ eqEnabled: true, bands: bass.gains, preampDb: 2, autoHeadroom: false, bassBoostDb: 4 })).toBe(2);
    expect(effectivePreampDb({ eqEnabled: false, bands: bass.gains, preampDb: 2, autoHeadroom: true, bassBoostDb: 4 })).toBe(2);
    expect(effectivePreampDb({ eqEnabled: true, bands: bass.gains, preampDb: -10, autoHeadroom: true, bassBoostDb: 12 })).toBe(-22);
    expect(dbToGain(0)).toBeCloseTo(1);
    expect(dbToGain(-6)).toBeCloseTo(0.501187, 5);
  });

  it('sanitizes out-of-range values and detects preset vs custom curves', () => {
    const clean = sanitizeDsp({
      eqEnabled: true,
      bands: [99, -40, ...EQ_FREQUENCIES.slice(2).map(() => 0)],
      preampDb: 30,
      crossfadeSeconds: 99,
      crossfadeCurve: 'nope',
      playbackSpeed: 5,
    });
    expect(clean.bands[0]).toBe(12);
    expect(clean.bands[1]).toBe(-12);
    expect(clean.preampDb).toBe(6);
    expect(clean.crossfadeSeconds).toBe(12);
    expect(clean.crossfadeCurve).toBe(DEFAULT_DSP.crossfadeCurve);
    expect(clean.playbackSpeed).toBe(1.5);
    expect(clean.presetId).toBe('custom');

    const vocal = EQ_PRESETS.find((p) => p.id === 'vocal')!;
    const restored = sanitizeDsp({ ...DEFAULT_DSP, presetId: 'vocal', bands: [...vocal.gains] });
    expect(restored.presetId).toBe('vocal');
    expect(matchesPreset(vocal.gains)).toBe('vocal');
    const touched = [...vocal.gains];
    touched[4] += 1;
    expect(matchesPreset(touched)).toBe('custom');
  });

  it('interpolates in log frequency and clamps to hardware band range', () => {
    const freqs = [100, 1000, 10000];
    const gains = [0, 6, -6];
    expect(interpolateEqGain(freqs, gains, 50)).toBe(0);
    expect(interpolateEqGain(freqs, gains, 20000)).toBe(-6);
    const geometricMid = Math.sqrt(100 * 1000);
    expect(interpolateEqGain(freqs, gains, geometricMid)).toBeCloseTo(3, 6);

    const hardware: HardwareEqBand[] = [
      { band: 0, centerHz: 60, minHz: 30, maxHz: 120, gainDb: 0 },
      { band: 1, centerHz: 1000, minHz: 120, maxHz: 4000, gainDb: 0 },
    ];
    const mapped = mapToHardwareBands({ ...DEFAULT_DSP, eqEnabled: true, bands: EQ_FREQUENCIES.map(() => 12) }, hardware, -10, 10);
    expect(mapped[0].gainDb).toBe(10);
    const bypassed = mapToHardwareBands({ ...DEFAULT_DSP, eqEnabled: false, bands: EQ_FREQUENCIES.map(() => 12) }, hardware, -10, 10);
    expect(bypassed.every((b) => b.gainDb === 0)).toBe(true);
  });

  it('keeps the visual response approximation bounded', () => {
    expect(approximateResponseDb(1000, EQ_FREQUENCIES.map(() => 0), 0)).toBeCloseTo(0, 6);
    expect(approximateResponseDb(64, EQ_FREQUENCIES.map(() => 12), 12)).toBeLessThanOrEqual(16);
    expect(approximateResponseDb(64, EQ_FREQUENCIES.map(() => -12), 0)).toBeGreaterThanOrEqual(-16);
  });
});

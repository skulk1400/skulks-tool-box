import {
  DEFAULT_DSP,
  EQ_FREQUENCIES,
  EQ_PRESETS,
  MAX_EQ_DB,
  MAX_PREAMP_DB,
  MIN_EQ_DB,
  MIN_PREAMP_DB,
} from '../constants';
import type { CrossfadeCurve, DspSettings, HardwareEqBand } from '../types';
import { clamp, roundTo } from './format';

const CURVES: readonly CrossfadeCurve[] = ['equal-power', 'linear', 'smooth'];

function numberIn(value: unknown, fallback: number, min: number, max: number, digits = 1): number {
  return typeof value === 'number' && Number.isFinite(value) ? roundTo(clamp(value, min, max), digits) : fallback;
}

export function presetById(id: string) {
  return EQ_PRESETS.find((preset) => preset.id === id);
}

export function matchesPreset(gains: number[]): string {
  return EQ_PRESETS.find((preset) => preset.gains.length === gains.length && preset.gains.every((gain, i) => Math.abs(gain - gains[i]) < 0.05))?.id ?? 'custom';
}

export function effectivePreampDb(dsp: Pick<DspSettings, 'eqEnabled' | 'bands' | 'preampDb' | 'autoHeadroom' | 'bassBoostDb'>): number {
  const peakBoost = dsp.eqEnabled ? Math.max(0, ...dsp.bands) + Math.max(0, dsp.bassBoostDb) * 0.5 : 0;
  const headroom = dsp.autoHeadroom ? peakBoost : 0;
  return roundTo(clamp(dsp.preampDb - headroom, -36, MAX_PREAMP_DB), 2);
}

export function dbToGain(db: number): number {
  return 10 ** (db / 20);
}

export function sanitizeDsp(input: unknown): DspSettings {
  if (!input || typeof input !== 'object') return { ...DEFAULT_DSP, bands: [...DEFAULT_DSP.bands] };
  const raw = input as Partial<DspSettings>;
  const inputBands = Array.isArray(raw.bands) ? raw.bands : DEFAULT_DSP.bands;
  const bands = EQ_FREQUENCIES.map((_, i) => numberIn(inputBands[i], DEFAULT_DSP.bands[i] ?? 0, MIN_EQ_DB, MAX_EQ_DB));
  const requestedPreset = typeof raw.presetId === 'string' ? raw.presetId : 'custom';
  const presetId = requestedPreset === 'custom' ? matchesPreset(bands) : presetById(requestedPreset) && matchesPreset(bands) === requestedPreset ? requestedPreset : matchesPreset(bands);
  return {
    eqEnabled: typeof raw.eqEnabled === 'boolean' ? raw.eqEnabled : DEFAULT_DSP.eqEnabled,
    presetId,
    bands,
    preampDb: numberIn(raw.preampDb, DEFAULT_DSP.preampDb, MIN_PREAMP_DB, MAX_PREAMP_DB),
    autoHeadroom: typeof raw.autoHeadroom === 'boolean' ? raw.autoHeadroom : DEFAULT_DSP.autoHeadroom,
    bassBoostDb: numberIn(raw.bassBoostDb, DEFAULT_DSP.bassBoostDb, 0, 12),
    limiterEnabled: typeof raw.limiterEnabled === 'boolean' ? raw.limiterEnabled : DEFAULT_DSP.limiterEnabled,
    crossfadeSeconds: numberIn(raw.crossfadeSeconds, DEFAULT_DSP.crossfadeSeconds, 0, 12),
    crossfadeCurve: CURVES.includes(raw.crossfadeCurve as CrossfadeCurve) ? (raw.crossfadeCurve as CrossfadeCurve) : DEFAULT_DSP.crossfadeCurve,
    playbackSpeed: numberIn(raw.playbackSpeed, 1, 0.75, 1.5, 2),
  };
}

/** Log-frequency linear interpolation of the 10-band curve for hardware EQ mapping. */
export function interpolateEqGain(frequencies: readonly number[], gains: readonly number[], targetHz: number): number {
  if (!frequencies.length || frequencies.length !== gains.length || targetHz <= 0) return 0;
  if (targetHz <= frequencies[0]) return gains[0] ?? 0;
  const last = frequencies.length - 1;
  if (targetHz >= frequencies[last]) return gains[last] ?? 0;
  const logTarget = Math.log10(targetHz);
  for (let i = 0; i < last; i += 1) {
    const leftHz = frequencies[i];
    const rightHz = frequencies[i + 1];
    if (targetHz >= leftHz && targetHz <= rightHz) {
      const span = Math.log10(rightHz) - Math.log10(leftHz);
      const t = span === 0 ? 0 : (logTarget - Math.log10(leftHz)) / span;
      return (gains[i] ?? 0) + t * ((gains[i + 1] ?? 0) - (gains[i] ?? 0));
    }
  }
  return 0;
}

export function mapToHardwareBands(
  dsp: DspSettings,
  hardware: readonly HardwareEqBand[],
  minDb: number,
  maxDb: number,
): Array<{ band: number; centerHz: number; gainDb: number }> {
  return hardware.map((item) => {
    const gain = dsp.eqEnabled ? interpolateEqGain(EQ_FREQUENCIES, dsp.bands, item.centerHz) : 0;
    return { band: item.band, centerHz: item.centerHz, gainDb: roundTo(clamp(gain, minDb, maxDb), 2) };
  });
}

/** Smooth visual approximation for the EQ graph (not a measurement). */
export function approximateResponseDb(hz: number, gains: readonly number[], bassBoostDb = 0): number {
  const logHz = Math.log10(Math.max(10, hz));
  let response = bassBoostDb * Math.exp(-0.5 * ((logHz - Math.log10(90)) / 0.3) ** 2);
  EQ_FREQUENCIES.forEach((frequency, index) => {
    const distance = Math.abs(Math.log10(frequency) - logHz);
    response += (gains[index] ?? 0) * Math.exp(-0.5 * (distance / 0.22) ** 2);
  });
  return clamp(response, -16, 16);
}

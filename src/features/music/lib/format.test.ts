import { describe, expect, it } from 'vitest';
import {
  clamp,
  formatBytes,
  formatCompactCount,
  formatFrequency,
  formatGain,
  formatLongDuration,
  formatTime,
  parseArtistTitle,
  roundTo,
  safeFileStem,
  totalDurationMs,
} from './format';

describe('format helpers', () => {
  it('clamps finite values and falls back to min for non-finite input', () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-2, 0, 10)).toBe(0);
    expect(clamp(42, 0, 10)).toBe(10);
    expect(clamp(Number.NaN, -3, 10)).toBe(-3);
    expect(clamp(Number.POSITIVE_INFINITY, -3, 10)).toBe(-3);
  });

  it('formats seek times, hours, tenths and invalid positions', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(59_999)).toBe('0:59');
    expect(formatTime(61_000)).toBe('1:01');
    expect(formatTime(3_661_500)).toBe('1:01:01');
    expect(formatTime(3_661_500, { alwaysHours: true, tenths: true })).toBe('1:01:01.5');
    expect(formatTime(1_250, { tenths: true })).toBe('0:01.2');
    expect(formatTime(-5)).toBe('0:00');
    expect(formatTime(Number.NaN, { tenths: true })).toBe('0:00.0');
  });

  it('formats sizes, counts, frequencies, gains and long durations', () => {
    expect(formatBytes(0)).toBe('Unknown size');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5 MB');
    expect(formatCompactCount(950)).toBe('950');
    expect(formatCompactCount(1250)).toBe('1.3K');
    expect(formatFrequency(32)).toBe('32');
    expect(formatFrequency(1000)).toBe('1k');
    expect(formatFrequency(16000)).toBe('16k');
    expect(formatGain(0)).toBe('0.0 dB');
    expect(formatGain(4.5)).toBe('+4.5 dB');
    expect(formatGain(-3)).toBe('-3.0 dB');
    expect(formatLongDuration(26_000)).toBe('26 sec');
    expect(formatLongDuration(3_660_000)).toBe('1 hr 1 min');
    expect(totalDurationMs([1000, -5, Number.NaN, 2500])).toBe(3500);
    expect(roundTo(1.26, 1)).toBe(1.3);
  });

  it('parses common filename conventions without leaking video suffixes', () => {
    expect(safeFileStem('07_amber__circuit.flac')).toBe('07 amber circuit');
    expect(parseArtistTitle('03 - Amani - Night Drive.mp3')).toEqual({ artist: 'Amani', title: 'Night Drive' });
    expect(parseArtistTitle('Skulk - Foundry Pulse (Official Audio).wav')).toEqual({ artist: 'Skulk', title: 'Foundry Pulse' });
    expect(parseArtistTitle('standalone_mix.ogg')).toEqual({ title: 'standalone mix' });
    expect(parseArtistTitle('.mp3')).toEqual({ title: 'Unknown title' });
  });
});

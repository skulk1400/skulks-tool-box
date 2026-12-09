export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function roundTo(value: number, digits = 1): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function formatTime(ms: number, options: { alwaysHours?: boolean; tenths?: boolean } = {}): string {
  if (!Number.isFinite(ms) || ms < 0) return options.tenths ? '0:00.0' : '0:00';
  const totalTenths = Math.floor(ms / 100);
  const totalSeconds = Math.floor(ms / 1000);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const base = hours > 0 || options.alwaysHours
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
    : `${Math.floor(totalSeconds / 60)}:${String(seconds).padStart(2, '0')}`;
  return options.tenths ? `${base}.${totalTenths % 10}` : base;
}

export function formatCompactCount(count: number): string {
  if (count < 1000) return String(count);
  if (count < 1_000_000) return `${roundTo(count / 1000, count >= 10_000 ? 0 : 1)}K`;
  return `${roundTo(count / 1_000_000, 1)}M`;
}

export function formatBytes(bytes?: number): string {
  if (!bytes || bytes < 0 || !Number.isFinite(bytes)) return 'Unknown size';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value >= 100 || index === 0 ? Math.round(value) : roundTo(value, 1)} ${units[index]}`;
}

export function formatFrequency(hz: number): string {
  if (hz >= 1000) return `${Number((hz / 1000).toFixed(hz % 1000 === 0 ? 0 : 1))}k`;
  return String(Math.round(hz));
}

export function formatGain(db: number): string {
  const rounded = roundTo(db, 1);
  if (Math.abs(rounded) < 0.05) return '0.0 dB';
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)} dB`;
}

export function totalDurationMs(durations: number[]): number {
  return durations.reduce((sum, value) => sum + (Number.isFinite(value) && value > 0 ? value : 0), 0);
}

export function formatLongDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return `${Math.max(0, Math.round(ms / 1000))} sec`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours} hr ${rest} min` : `${hours} hr`;
}

export function safeFileStem(fileName: string): string {
  return fileName
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim() || 'Unknown title';
}

export function parseArtistTitle(fileName: string): { artist?: string; title: string } {
  const stem = safeFileStem(fileName)
    .replace(/^\d{1,3}\s*[-.]\s*/, '')
    .replace(/\s*\((official\s*)?(audio|video|lyric[s]? video|visuali[sz]er)\)\s*$/i, '')
    .trim();
  const parts = stem.split(/\s+-\s+/);
  if (parts.length >= 2 && parts[0] && parts.slice(1).join(' - ').trim()) {
    return { artist: parts[0].trim(), title: parts.slice(1).join(' - ').trim() };
  }
  return { title: stem };
}

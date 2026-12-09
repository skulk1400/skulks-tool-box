export interface WebRefreshRateSample {
  fps: number | null;
  samples: number;
  note: string;
}

/** Estimates display cadence from rAF timestamps; background tabs / power saving can skew it. */
export function estimateWebRefreshRate(timeoutMs = 1400): Promise<WebRefreshRateSample> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame !== 'function') {
      resolve({ fps: null, samples: 0, note: 'requestAnimationFrame is unavailable.' });
      return;
    }
    const deltas: number[] = [];
    let last: number | null = null;
    const started = performance.now();
    const step = (now: number) => {
      if (last !== null) {
        const delta = now - last;
        if (delta >= 4 && delta <= 80) deltas.push(delta);
      }
      last = now;
      if (now - started < timeoutMs && deltas.length < 90 && document.visibilityState === 'visible') {
        requestAnimationFrame(step);
        return;
      }
      if (deltas.length < 8) {
        resolve({ fps: null, samples: deltas.length, note: 'Not enough foreground frames to estimate cadence.' });
        return;
      }
      const sorted = [...deltas].sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)];
      const fps = Math.round(1000 / median);
      const snapped = [60, 90, 120, 144, 165, 240].find((target) => Math.abs(fps - target) <= 2) ?? fps;
      resolve({
        fps: snapped,
        samples: deltas.length,
        note: 'rAF median estimate. Browsers may cap callbacks below the panel’s true refresh rate.',
      });
    };
    requestAnimationFrame(step);
  });
}

export interface WebStorageEstimate {
  usageBytes: number | null;
  quotaBytes: number | null;
  persisted: boolean | null;
}

export async function estimateWebStorage(): Promise<WebStorageEstimate> {
  try {
    const estimate = await navigator.storage?.estimate?.();
    let persisted: boolean | null = null;
    try { persisted = (await navigator.storage?.persisted?.()) ?? null; } catch { persisted = null; }
    return {
      usageBytes: typeof estimate?.usage === 'number' ? estimate.usage : null,
      quotaBytes: typeof estimate?.quota === 'number' ? estimate.quota : null,
      persisted,
    };
  } catch {
    return { usageBytes: null, quotaBytes: null, persisted: null };
  }
}

export interface WebBatterySample {
  levelPercent: number;
  charging: boolean;
  chargingTimeSeconds: number | null;
  dischargingTimeSeconds: number | null;
}

interface BatteryManagerLike extends EventTarget {
  level: number;
  charging: boolean;
  chargingTime: number;
  dischargingTime: number;
}

export async function readWebBattery(): Promise<WebBatterySample | null> {
  const getBattery = (navigator as Navigator & { getBattery?: () => Promise<BatteryManagerLike> }).getBattery;
  if (typeof getBattery !== 'function') return null;
  try {
    const battery = await getBattery.call(navigator);
    return {
      levelPercent: Math.round(battery.level * 100),
      charging: Boolean(battery.charging),
      chargingTimeSeconds: Number.isFinite(battery.chargingTime) ? battery.chargingTime : null,
      dischargingTimeSeconds: Number.isFinite(battery.dischargingTime) ? battery.dischargingTime : null,
    };
  } catch {
    return null;
  }
}

export function probeWebGpu(): string | null {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    if (!gl) return null;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return typeof renderer === 'string' && renderer ? renderer : null;
  } catch {
    return null;
  }
}

export function formatBytesAuto(bytes: number | null | undefined, fallback = 'Not exposed'): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return fallback;
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / (1024 ** index);
  return `${value >= 100 || index === 0 ? Math.round(value) : value.toFixed(value >= 10 ? 1 : 2)} ${units[index]}`;
}

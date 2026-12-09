import type { SleepMode, SleepTimerSnapshot } from '../types';

export function createSleepTimer(mode: SleepMode, minutes = 30, now = Date.now()): SleepTimerSnapshot {
  if (mode === 'off') return { mode, endsAt: null, remainingMs: null };
  if (mode === 'end-of-track') return { mode, endsAt: null, remainingMs: null };
  const safeMinutes = Math.min(180, Math.max(1, minutes));
  const endsAt = now + safeMinutes * 60_000;
  return { mode, endsAt, remainingMs: safeMinutes * 60_000 };
}

export function tickSleepTimer(timer: SleepTimerSnapshot, now = Date.now()): { timer: SleepTimerSnapshot; expired: boolean } {
  if (timer.mode !== 'minutes' || timer.endsAt === null) return { timer, expired: false };
  const remainingMs = Math.max(0, timer.endsAt - now);
  if (remainingMs <= 0) return { timer: { mode: 'off', endsAt: null, remainingMs: null }, expired: true };
  return { timer: { ...timer, remainingMs }, expired: false };
}

export function formatSleepCountdown(timer: SleepTimerSnapshot): string | null {
  if (timer.mode === 'end-of-track') return 'End of track';
  if (timer.mode !== 'minutes' || timer.remainingMs === null) return null;
  const totalSeconds = Math.max(0, Math.ceil(timer.remainingMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

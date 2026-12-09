import { describe, expect, it } from 'vitest';
import { createSleepTimer, formatSleepCountdown, tickSleepTimer } from './sleep';

describe('sleep timer', () => {
  const now = 1_700_000_000_000;

  it('clamps minute timers to 1..180 minutes', () => {
    const timer = createSleepTimer('minutes', 30, now);
    expect(timer.endsAt).toBe(now + 30 * 60_000);
    expect(formatSleepCountdown(timer)).toBe('30:00');
    expect(createSleepTimer('minutes', 0, now).endsAt).toBe(now + 60_000);
    expect(createSleepTimer('minutes', 999, now).endsAt).toBe(now + 180 * 60_000);
  });

  it('counts up in display and expires exactly once', () => {
    const timer = createSleepTimer('minutes', 1, now);
    const mid = tickSleepTimer(timer, now + 20_100);
    expect(mid.expired).toBe(false);
    expect(mid.timer.remainingMs).toBe(39_900);
    expect(formatSleepCountdown(mid.timer)).toBe('0:40');
    const done = tickSleepTimer(mid.timer, now + 60_000);
    expect(done.expired).toBe(true);
    expect(done.timer.mode).toBe('off');
    expect(tickSleepTimer(done.timer, now + 90_000).expired).toBe(false);
  });

  it('represents off and end-of-track states', () => {
    expect(formatSleepCountdown(createSleepTimer('off'))).toBeNull();
    expect(formatSleepCountdown(createSleepTimer('end-of-track'))).toBe('End of track');
    expect(tickSleepTimer(createSleepTimer('end-of-track'), now).expired).toBe(false);
  });
});

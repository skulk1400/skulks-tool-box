import { describe, expect, it } from 'vitest';
import {
  DAILY_TIPS,
  DEFAULT_TIPS_SETTINGS,
  computeNextTipDelivery,
  isInQuietHours,
  localDateKey,
  sanitizeTipsRuntime,
  sanitizeTipsSettings,
  scheduleReminder,
  tipForDateKey,
} from './dailyTips';

const at = (isoLocal: string) => new Date(isoLocal); // sandbox TZ is UTC; local-time logic is TZ-agnostic

describe('daily tips rotation & quiet hours', () => {
  it('covers the catalog deterministically without adjacent-day repeats and honors reminder tip pinning', () => {
    const seen = new Set<string>();
    let prev = '';
    for (let d = 1; d <= 60; d++) {
      const key = `2026-01-${String((d % 28) + 1).padStart(2, '0')}-x${d}`;
      const tip = tipForDateKey(key);
      seen.add(tip.id);
      expect(tip.id).not.toBe(prev);
      prev = tip.id;
      expect(tipForDateKey(key).id).toBe(tip.id);
    }
    expect(seen.size).toBeGreaterThanOrEqual(10);
    expect(tipForDateKey('2026-12-10', 'qr-wifi').id).toBe('qr-wifi');
    expect(DAILY_TIPS.every((t) => t.route.startsWith('/') && t.body.length < 180)).toBe(true);
  });

  it('detects overnight quiet hours (21:00–08:00) and same-day windows', () => {
    const s = DEFAULT_TIPS_SETTINGS;
    expect(isInQuietHours(at('2026-12-10T22:30:00'), s)).toBe(true);
    expect(isInQuietHours(at('2026-12-10T03:00:00'), s)).toBe(true);
    expect(isInQuietHours(at('2026-12-10T10:00:00'), s)).toBe(false);
    expect(isInQuietHours(at('2026-12-10T13:00:00'), { ...s, quietStartHour: 12, quietEndHour: 14 })).toBe(true);
  });

  it('schedules at most one tip per local day and skips days already delivered', () => {
    const now = at('2026-12-10T09:00:00');
    const next = computeNextTipDelivery({ now, settings: DEFAULT_TIPS_SETTINGS, lastDeliveredKey: null })!;
    expect(localDateKey(next.at)).toBe('2026-12-10');
    expect(next.at.getHours()).toBe(10);
    expect(next.isReminder).toBe(false);

    const afterDelivery = computeNextTipDelivery({ now, settings: DEFAULT_TIPS_SETTINGS, lastDeliveredKey: '2026-12-10' })!;
    expect(localDateKey(afterDelivery.at)).toBe('2026-12-11');

    // 22:00 is inside quiet hours -> next slot is tomorrow 10:00 (not tonight).
    const night = computeNextTipDelivery({ now: at('2026-12-10T22:00:00'), settings: DEFAULT_TIPS_SETTINGS, lastDeliveredKey: null })!;
    expect(localDateKey(night.at)).toBe('2026-12-11');
    expect(computeNextTipDelivery({ now, settings: { ...DEFAULT_TIPS_SETTINGS, enabled: false }, lastDeliveredKey: null })).toBeNull();
  });

  it('moves a delivery time inside quiet hours forward to quiet-end on the next morning, keyed to the real delivery day', () => {
    const s = { ...DEFAULT_TIPS_SETTINGS, hour: 23, minute: 0 }; // Dec 10 23:00 -> Dec 11 08:00
    const next = computeNextTipDelivery({ now: at('2026-12-10T09:00:00'), settings: s, lastDeliveredKey: null })!;
    expect(localDateKey(next.at)).toBe('2026-12-11');
    expect(next.at.getHours()).toBe(8);
    expect(next.dateKey).toBe('2026-12-11');
    expect(next.tip.id).toBe(tipForDateKey('2026-12-11').id);
    // Same-day daytime quiet window (12:00–14:00) rolls to 14:00 on the SAME date.
    const lunch = { ...DEFAULT_TIPS_SETTINGS, hour: 12, quietStartHour: 12, quietEndHour: 14 };
    const sameDay = computeNextTipDelivery({ now: at('2026-12-10T09:00:00'), settings: lunch, lastDeliveredKey: null })!;
    expect(localDateKey(sameDay.at)).toBe('2026-12-10');
    expect(sameDay.at.getHours()).toBe(14);
  });

  it('allows exactly one user-requested reminder (+2h) for the same tip, and cancels it if it lands in quiet hours', () => {
    const now = at('2026-12-10T10:05:00');
    const reminder = scheduleReminder(now, '2026-12-10', 'qr-wifi');
    const next = computeNextTipDelivery({ now, settings: DEFAULT_TIPS_SETTINGS, lastDeliveredKey: '2026-12-10', reminder })!;
    expect(next.isReminder).toBe(true);
    expect(next.tip.id).toBe('qr-wifi');
    expect(next.at.getTime() - now.getTime()).toBe(2 * 60 * 60 * 1000);

    const late = scheduleReminder(at('2026-12-10T20:30:00'), '2026-12-10', 'qr-wifi'); // 22:30 -> quiet hours
    expect(computeNextTipDelivery({ now: at('2026-12-10T20:30:00'), settings: DEFAULT_TIPS_SETTINGS, lastDeliveredKey: '2026-12-10', reminder: late })).toBeNull();
  });

  it('sanitizes persisted settings and runtime state', () => {
    expect(sanitizeTipsSettings({ enabled: 'yes', hour: 99, minute: -2 })).toEqual(DEFAULT_TIPS_SETTINGS);
    expect(sanitizeTipsRuntime({ lastDeliveredKey: 'bad', reminder: { dateKey: '2026-12-10', tipId: 'unknown', atMs: 5 } })).toEqual({ lastDeliveredKey: null, reminder: null });
    expect(sanitizeTipsRuntime({ lastDeliveredKey: '2026-12-10', reminder: { dateKey: '2026-12-10', tipId: 'qr-wifi', atMs: 123 } }).reminder?.tipId).toBe('qr-wifi');
  });
});

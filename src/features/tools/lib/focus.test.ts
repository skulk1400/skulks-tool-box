import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FOCUS_TIMER,
  createFocusTask,
  formatCountdown,
  pauseFocusTimer,
  resetFocusTimer,
  sanitizeFocusTasks,
  sanitizeFocusTimer,
  settleFocusTimer,
  setFocusDurations,
  skipFocusPhase,
  sortFocusTasks,
  startFocusTimer,
  suggestedBreakMinutes,
} from './focus';

const T0 = 1_800_000_000_000;

describe('focus timer state machine', () => {
  it('starts, pauses and resumes remaining time using epoch deadlines', () => {
    const running = startFocusTimer(DEFAULT_FOCUS_TIMER, T0);
    expect(running.status).toBe('running');
    expect(running.endsAt).toBe(T0 + 25 * 60_000);
    const mid = settleFocusTimer(running, T0 + 10 * 60_000);
    expect(mid.timer.remainingMs).toBe(15 * 60_000);
    expect(mid.justCompletedPhase).toBeNull();

    const paused = pauseFocusTimer(mid.timer, T0 + 10 * 60_000 + 30_000);
    expect(paused.status).toBe('paused');
    expect(paused.endsAt).toBeNull();
    expect(paused.remainingMs).toBe(14 * 60_000 + 30_000);
    const later = settleFocusTimer(paused, T0 + 30 * 60_000);
    expect(later.timer.remainingMs).toBe(paused.remainingMs);

    const resumed = startFocusTimer(paused, T0 + 40 * 60_000);
    expect(resumed.endsAt).toBe(T0 + 40 * 60_000 + paused.remainingMs);
  });

  it('completes a focus block across phone lock / backgrounding and hands off to break', () => {
    const running = startFocusTimer({ ...DEFAULT_FOCUS_TIMER, focusMinutes: 25 }, T0);
    const wake = settleFocusTimer(running, T0 + 31 * 60_000);
    expect(wake.justCompletedPhase).toBe('focus');
    expect(wake.timer.totalSessions).toBe(1);
    expect(wake.timer.cycleCount).toBe(1);
    expect(wake.timer.phase).toBe('break');
    expect(wake.timer.status).toBe('completed');
    expect(wake.timer.remainingMs).toBe(5 * 60_000);
    expect(wake.timer.completedAt).toBe(T0 + 25 * 60_000);

    const breakRun = startFocusTimer(wake.timer, T0 + 32 * 60_000);
    const afterBreak = settleFocusTimer(breakRun, T0 + 40 * 60_000);
    expect(afterBreak.justCompletedPhase).toBe('break');
    expect(afterBreak.timer.phase).toBe('focus');
    expect(afterBreak.timer.status).toBe('completed');
    expect(afterBreak.timer.remainingMs).toBe(25 * 60_000);
  });

  it('auto-advances from the real deadline and suggests a longer break every four blocks', () => {
    const auto = { ...DEFAULT_FOCUS_TIMER, autoAdvance: true };
    const run = startFocusTimer(auto, T0);
    const stepped = settleFocusTimer(run, T0 + 26 * 60_000);
    expect(stepped.timer.phase).toBe('break');
    expect(stepped.timer.status).toBe('running');
    expect(stepped.timer.endsAt).toBe(T0 + 30 * 60_000);
    expect(suggestedBreakMinutes({ cycleCount: 4, breakMinutes: 5 })).toBe(15);
    expect(suggestedBreakMinutes({ cycleCount: 2, breakMinutes: 5 })).toBe(5);
  });

  it('clamps durations, resets cleanly, skips phases, and sanitizes corrupted storage', () => {
    const clamped = setFocusDurations(DEFAULT_FOCUS_TIMER, 999, -3);
    expect(clamped.focusMinutes).toBe(180);
    expect(clamped.breakMinutes).toBe(1);
    expect(clamped.remainingMs).toBe(180 * 60_000);

    const skipped = skipFocusPhase({ ...DEFAULT_FOCUS_TIMER, cycleCount: 3 }, T0);
    expect(skipped.phase).toBe('break');
    expect(skipped.cycleCount).toBe(4);
    expect(skipFocusPhase(skipped, T0).cycleCount).toBe(0);

    const broken = sanitizeFocusTimer({ status: 'running', endsAt: null, focusMinutes: 'oops' });
    expect(broken.status).toBe('idle');
    expect(broken.focusMinutes).toBe(25);
    expect(sanitizeFocusTimer(null)).toEqual(DEFAULT_FOCUS_TIMER);
    expect(resetFocusTimer(clamped, 'focus').status).toBe('idle');
    expect(formatCountdown(65_000)).toBe('01:05');
    expect(formatCountdown(3_661_000)).toBe('1:01:01');
    expect(formatCountdown(-5)).toBe('00:00');
  });
});

describe('focus tasks', () => {
  it('trims, sorts active & open tasks first, and validates persisted rows', () => {
    const a = createFocusTask('  Write   report ', T0, [])!;
    const b = createFocusTask('Reply to supplier', T0 + 1000, [a])!;
    expect(a.title).toBe('Write report');
    const bDone = { ...b, done: true, completedAt: T0 + 2000 };
    expect(sortFocusTasks([bDone, a]).map((t) => t.id)).toEqual([a.id, b.id]);
    expect(sortFocusTasks([a, bDone], b.id).map((t) => t.id)).toEqual([b.id, a.id]);
    expect(createFocusTask('   ', T0, [])).toBeNull();

    const clean = sanitizeFocusTasks([a, { id: a.id, title: 'dup' }, { id: 'x', title: '' }, null, { id: 'y', title: '  ok  ', done: 1, completedAt: T0 }]);
    expect(clean).toHaveLength(2);
    expect(clean[1]).toMatchObject({ id: 'y', title: 'ok', done: true, completedAt: T0 });
  });
});

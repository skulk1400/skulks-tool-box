export type FocusPhase = 'focus' | 'break';
export type TimerStatus = 'idle' | 'running' | 'paused' | 'completed';

export interface FocusTask {
  id: string;
  title: string;
  done: boolean;
  createdAt: number;
  completedAt: number | null;
}

export interface FocusTimerState {
  phase: FocusPhase;
  status: TimerStatus;
  focusMinutes: number;
  breakMinutes: number;
  /** Epoch ms deadline when running; null otherwise. */
  endsAt: number | null;
  /** Remaining ms when paused/idle; synchronized while running. */
  remainingMs: number;
  /** Completed focus blocks in the current cycle (drives long-break suggestion). */
  cycleCount: number;
  /** Lifetime completed focus blocks on this device. */
  totalSessions: number;
  activeTaskId: string | null;
  autoAdvance: boolean;
  completedAt: number | null;
}

export const FOCUS_MIN_MINUTES = 1;
export const FOCUS_MAX_MINUTES = 180;
export const MAX_FOCUS_TASKS = 100;

export const DEFAULT_FOCUS_TIMER: FocusTimerState = {
  phase: 'focus',
  status: 'idle',
  focusMinutes: 25,
  breakMinutes: 5,
  endsAt: null,
  remainingMs: 25 * 60_000,
  cycleCount: 0,
  totalSessions: 0,
  activeTaskId: null,
  autoAdvance: false,
  completedAt: null,
};

function clampInt(value: number, min: number, max: number, fallback = min): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function phaseDurationMs(timer: Pick<FocusTimerState, 'phase' | 'focusMinutes' | 'breakMinutes'>): number {
  const minutes = timer.phase === 'focus'
    ? clampInt(timer.focusMinutes, FOCUS_MIN_MINUTES, FOCUS_MAX_MINUTES)
    : clampInt(timer.breakMinutes, FOCUS_MIN_MINUTES, 60);
  return minutes * 60_000;
}

export function remainingAt(timer: FocusTimerState, now: number): number {
  if (timer.status === 'running' && timer.endsAt !== null) {
    return Math.max(0, timer.endsAt - now);
  }
  return Math.max(0, timer.remainingMs);
}

export interface SettleResult {
  timer: FocusTimerState;
  justCompletedPhase: FocusPhase | null;
}

/**
 * Settles a persisted timer against wall-clock `now` so locking the phone or backgrounding
 * the WebView never loses elapsed time. Auto-advance applies at most one hand-off per wake.
 */
export function settleFocusTimer(raw: FocusTimerState, now: number): SettleResult {
  if (raw.status !== 'running' || raw.endsAt === null) return { timer: raw, justCompletedPhase: null };
  const remaining = raw.endsAt - now;
  if (remaining > 0) return { timer: { ...raw, remainingMs: remaining }, justCompletedPhase: null };

  const finished = raw.phase;
  if (finished === 'focus') {
    const totalSessions = raw.totalSessions + 1;
    const cycleCount = raw.cycleCount + 1;
    if (!raw.autoAdvance) {
      return {
        timer: {
          ...raw,
          phase: 'break',
          status: 'completed',
          endsAt: null,
          remainingMs: clampInt(raw.breakMinutes, FOCUS_MIN_MINUTES, 60) * 60_000,
          cycleCount,
          totalSessions,
          completedAt: raw.endsAt,
        },
        justCompletedPhase: 'focus',
      };
    }
    const breakMs = clampInt(raw.breakMinutes, FOCUS_MIN_MINUTES, 60) * 60_000;
    return {
      timer: {
        ...raw,
        phase: 'break',
        status: 'running',
        endsAt: raw.endsAt + breakMs,
        remainingMs: breakMs,
        cycleCount,
        totalSessions,
        completedAt: null,
      },
      justCompletedPhase: 'focus',
    };
  }

  const focusMs = clampInt(raw.focusMinutes, FOCUS_MIN_MINUTES, FOCUS_MAX_MINUTES) * 60_000;
  if (!raw.autoAdvance) {
    return {
      timer: {
        ...raw,
        phase: 'focus',
        status: 'completed',
        endsAt: null,
        remainingMs: focusMs,
        cycleCount: raw.cycleCount >= 4 ? 0 : raw.cycleCount,
        completedAt: raw.endsAt,
      },
      justCompletedPhase: 'break',
    };
  }
  return {
    timer: {
      ...raw,
      phase: 'focus',
      status: 'running',
      endsAt: raw.endsAt + focusMs,
      remainingMs: focusMs,
      cycleCount: raw.cycleCount >= 4 ? 0 : raw.cycleCount,
      completedAt: null,
    },
    justCompletedPhase: 'break',
  };
}

export function startFocusTimer(raw: FocusTimerState, now: number): FocusTimerState {
  const settled = settleFocusTimer(raw, now).timer;
  if (settled.status === 'running') return settled;
  const duration = settled.status === 'idle' || settled.completedAt !== null
    ? phaseDurationMs(settled)
    : Math.max(1000, settled.remainingMs);
  return {
    ...settled,
    status: 'running',
    endsAt: now + duration,
    remainingMs: duration,
    completedAt: null,
  };
}

export function pauseFocusTimer(raw: FocusTimerState, now: number): FocusTimerState {
  const { timer, justCompletedPhase } = settleFocusTimer(raw, now);
  if (justCompletedPhase || timer.status !== 'running') return timer;
  const remainingMs = Math.max(0, (timer.endsAt ?? now) - now);
  return { ...timer, status: 'paused', endsAt: null, remainingMs };
}

export function resetFocusTimer(raw: FocusTimerState, phase: FocusPhase = raw.phase): FocusTimerState {
  const next = { ...raw, phase, status: 'idle' as const, endsAt: null, completedAt: null };
  return { ...next, remainingMs: phaseDurationMs(next) };
}

export function skipFocusPhase(raw: FocusTimerState, now: number): FocusTimerState {
  if (raw.phase === 'focus') {
    const next: FocusTimerState = {
      ...raw,
      phase: 'break',
      status: raw.status === 'running' ? 'running' : 'idle',
      cycleCount: raw.cycleCount + 1,
      completedAt: null,
    };
    const ms = phaseDurationMs(next);
    return { ...next, remainingMs: ms, endsAt: next.status === 'running' ? now + ms : null };
  }
  const next: FocusTimerState = {
    ...raw,
    phase: 'focus',
    status: raw.status === 'running' ? 'running' : 'idle',
    cycleCount: raw.cycleCount >= 4 ? 0 : raw.cycleCount,
    completedAt: null,
  };
  const ms = phaseDurationMs(next);
  return { ...next, remainingMs: ms, endsAt: next.status === 'running' ? now + ms : null };
}

export function setFocusDurations(raw: FocusTimerState, focusMinutes: number, breakMinutes: number): FocusTimerState {
  const next = {
    ...raw,
    focusMinutes: clampInt(focusMinutes, FOCUS_MIN_MINUTES, FOCUS_MAX_MINUTES),
    breakMinutes: clampInt(breakMinutes, FOCUS_MIN_MINUTES, 60),
  };
  return next.status === 'idle' || next.status === 'completed'
    ? { ...next, status: 'idle' as const, remainingMs: phaseDurationMs(next), completedAt: null }
    : next;
}

export function suggestedBreakMinutes(timer: Pick<FocusTimerState, 'cycleCount' | 'breakMinutes'>): number {
  return timer.cycleCount > 0 && timer.cycleCount % 4 === 0 ? Math.max(15, timer.breakMinutes) : timer.breakMinutes;
}

export function progressFraction(timer: FocusTimerState, now: number): number {
  const total = phaseDurationMs(timer);
  if (total <= 0) return 0;
  const remaining = remainingAt(timer, now);
  return Math.min(1, Math.max(0, (total - remaining) / total));
}

export function formatCountdown(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function sanitizeFocusTimer(raw: unknown): FocusTimerState {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_FOCUS_TIMER };
  const obj = raw as Record<string, unknown>;
  const phase: FocusPhase = obj.phase === 'break' ? 'break' : 'focus';
  const status: TimerStatus = ['idle', 'running', 'paused', 'completed'].includes(String(obj.status))
    ? (obj.status as TimerStatus)
    : 'idle';
  const base: FocusTimerState = {
    ...DEFAULT_FOCUS_TIMER,
    phase,
    status,
    focusMinutes: clampInt(Number(obj.focusMinutes ?? 25), FOCUS_MIN_MINUTES, FOCUS_MAX_MINUTES, DEFAULT_FOCUS_TIMER.focusMinutes),
    breakMinutes: clampInt(Number(obj.breakMinutes ?? 5), FOCUS_MIN_MINUTES, 60, DEFAULT_FOCUS_TIMER.breakMinutes),
    endsAt: typeof obj.endsAt === 'number' && Number.isFinite(obj.endsAt) ? obj.endsAt : null,
    remainingMs: Math.max(0, Math.min(180 * 60_000, Number(obj.remainingMs) || 0)),
    cycleCount: clampInt(Number(obj.cycleCount ?? 0), 0, 4),
    totalSessions: clampInt(Number(obj.totalSessions ?? 0), 0, 1_000_000),
    activeTaskId: typeof obj.activeTaskId === 'string' ? obj.activeTaskId.slice(0, 80) : null,
    autoAdvance: Boolean(obj.autoAdvance),
    completedAt: typeof obj.completedAt === 'number' && Number.isFinite(obj.completedAt) ? obj.completedAt : null,
  };
  if (base.status === 'running' && base.endsAt === null) return resetFocusTimer(base);
  if (base.status === 'idle' || base.remainingMs === 0) {
    return base.status === 'running' ? base : { ...base, remainingMs: base.remainingMs || phaseDurationMs(base) };
  }
  return base;
}

export function createFocusTask(title: string, now: number, existing: FocusTask[]): FocusTask | null {
  const clean = title.replace(/\s+/g, ' ').trim().slice(0, 140);
  if (!clean || existing.length >= MAX_FOCUS_TASKS) return null;
  return {
    id: `ft-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    title: clean,
    done: false,
    createdAt: now,
    completedAt: null,
  };
}

export function sortFocusTasks(tasks: FocusTask[], activeTaskId: string | null = null): FocusTask[] {
  return [...tasks].sort((a, b) => {
    if (a.id === activeTaskId) return -1;
    if (b.id === activeTaskId) return 1;
    if (a.done !== b.done) return a.done ? 1 : -1;
    return a.done ? (b.completedAt ?? 0) - (a.completedAt ?? 0) : a.createdAt - b.createdAt;
  });
}

export function sanitizeFocusTasks(raw: unknown): FocusTask[] {
  if (!Array.isArray(raw)) return [];
  const out: FocusTask[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (out.length >= MAX_FOCUS_TASKS || !item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.id !== 'string' || !obj.id || seen.has(obj.id)) continue;
    if (typeof obj.title !== 'string' || !obj.title.trim()) continue;
    seen.add(obj.id);
    const done = Boolean(obj.done);
    out.push({
      id: obj.id.slice(0, 80),
      title: obj.title.replace(/\s+/g, ' ').trim().slice(0, 140),
      done,
      createdAt: Number.isFinite(Number(obj.createdAt)) ? Number(obj.createdAt) : Date.now(),
      completedAt: done && Number.isFinite(Number(obj.completedAt)) ? Number(obj.completedAt) : null,
    });
  }
  return out;
}

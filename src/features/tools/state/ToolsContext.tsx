import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { App as CapApp } from '@capacitor/app';
import { useMusicData } from '../../music/state/MusicContext';
import { isNativeDevicePluginAvailable, StbDeviceNative } from '../../phone/native/StbDevicePlugin';
import { TOOL_IDS, isToolId, type ToolId } from '../catalog';
import {
  addClip,
  enforceClipLimits,
  markClipCopied,
  sanitizeClips,
  sortClips,
  type ClipItem,
  type ClipSource,
} from '../lib/clips';
import {
  DEFAULT_FOCUS_TIMER,
  createFocusTask,
  pauseFocusTimer,
  remainingAt,
  resetFocusTimer,
  sanitizeFocusTasks,
  sanitizeFocusTimer,
  setFocusDurations,
  settleFocusTimer,
  skipFocusPhase,
  sortFocusTasks,
  startFocusTimer,
  suggestedBreakMinutes,
  type FocusPhase,
  type FocusTask,
  type FocusTimerState,
} from '../lib/focus';
import {
  EMPTY_TOOL_USAGE,
  recordToolOpen,
  sanitizeToolUsage,
  toggleToolFavorite,
  type ToolUsageState,
} from '../lib/usage';
import { usePersistentState } from '../storage/usePersistentState';

interface FocusBundle {
  timer: FocusTimerState;
  tasks: FocusTask[];
}

interface ToolsContextValue {
  ready: boolean;
  usage: ToolUsageState;
  toggleFavorite: (id: ToolId) => void;
  isFavorite: (id: ToolId) => boolean;
  markToolOpened: (id: ToolId) => void;
  resetToolUsage: () => void;

  clips: ClipItem[];
  saveClip: (text: string, options?: { note?: string; source?: ClipSource; pinned?: boolean }) => { ok: boolean; message: string };
  updateClipNote: (id: string, note: string) => void;
  toggleClipPin: (id: string) => void;
  deleteClip: (id: string) => void;
  noteClipCopied: (id: string) => void;
  clearUnpinnedClips: () => void;
  replaceClips: (next: ClipItem[]) => void;
  saveClipsNow: () => void;

  focus: FocusTimerState;
  focusTasks: FocusTask[];
  focusNowMs: number;
  focusRemainingMs: number;
  focusSuggestedBreak: number;
  startFocus: () => void;
  pauseFocus: () => void;
  resetFocus: (phase?: FocusPhase) => void;
  skipFocus: () => void;
  configureFocus: (focusMinutes: number, breakMinutes: number) => void;
  setFocusAutoAdvance: (autoAdvance: boolean) => void;
  setActiveFocusTask: (id: string | null) => void;
  addFocusTask: (title: string) => boolean;
  toggleFocusTask: (id: string) => void;
  deleteFocusTask: (id: string) => void;
  clearDoneFocusTasks: () => void;
}

const ToolsContext = createContext<ToolsContextValue | null>(null);

const USAGE_KEY = 'stb.tools.usage.v1';
const CLIPS_KEY = 'stb.tools.clips.v1';
const FOCUS_KEY = 'stb.tools.focus.v1';

function sanitizeFocusBundle(raw: unknown): FocusBundle {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const settled = settleFocusTimer(sanitizeFocusTimer(obj.timer), Date.now()).timer;
  return { timer: settled, tasks: sortFocusTasks(sanitizeFocusTasks(obj.tasks), settled.activeTaskId) };
}

export function ToolsProvider({ children }: PropsWithChildren) {
  const { notify } = useMusicData();
  const usageStore = usePersistentState<ToolUsageState>(
    USAGE_KEY,
    EMPTY_TOOL_USAGE,
    (raw) => sanitizeToolUsage(raw, TOOL_IDS),
    250,
  );
  const clipsStore = usePersistentState<ClipItem[]>(CLIPS_KEY, [], sanitizeClips, 250);
  const focusStore = usePersistentState<FocusBundle>(
    FOCUS_KEY,
    () => ({ timer: { ...DEFAULT_FOCUS_TIMER }, tasks: [] }),
    sanitizeFocusBundle,
    400,
  );

  const [focusNowMs, setFocusNowMs] = useState(() => Date.now());
  const lastCountRef = useRef<Record<string, number>>({});
  const notifiedCompletionRef = useRef<string | null>(null);
  const notifyRef = useRef(notify);
  notifyRef.current = notify;

  const usage = usageStore.value;
  const clips = clipsStore.value;
  const focusBundle = focusStore.value;
  const focus = focusBundle.timer;
  const focusTasks = focusBundle.tasks;

  const clipsRef = useRef(clips);
  clipsRef.current = clips;
  const focusBundleRef = useRef(focusBundle);
  focusBundleRef.current = focusBundle;
  const { setValue: setUsageValue } = usageStore;
  const { setValue: setClipsValue } = clipsStore;
  const { setValue: setFocusValue } = focusStore;
  const focusHydrated = focusStore.hydrated;
  const saveClipsNow = clipsStore.saveNow;

  // Keep a wall-clock tick alive whenever a session runs (even while viewing another tool).
  useEffect(() => {
    if (focus.status !== 'running') return;
    setFocusNowMs(Date.now());
    const interval = window.setInterval(() => setFocusNowMs(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [focus.status, focus.endsAt]);

  // Settle elapsed wall time on wake / route return and announce a completed phase once.
  useEffect(() => {
    if (!focusHydrated) return;
    const current = focusBundleRef.current.timer;
    if (current.status !== 'running' || current.endsAt === null || current.endsAt > focusNowMs) return;
    const { timer: settled, justCompletedPhase } = settleFocusTimer(current, focusNowMs);
    if (justCompletedPhase) {
      const completionKey = `${justCompletedPhase}:${settled.completedAt ?? focusNowMs}`;
      if (notifiedCompletionRef.current !== completionKey) {
        notifiedCompletionRef.current = completionKey;
        if (justCompletedPhase === 'focus') {
          notifyRef.current(`Focus block complete (${settled.totalSessions} total) — take a break.`, 'success');
        } else {
          notifyRef.current('Break finished — ready for the next focus block.', 'info');
        }
        playCompletionChime();
      }
    }
    setFocusValue((prev) => (prev.timer === current ? { ...prev, timer: settled } : prev));
  }, [focusHydrated, focusNowMs, focus.status, focus.endsAt, setFocusValue]);

  // Settle immediately when returning from lock screen / app switch.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') setFocusNowMs(Date.now());
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, []);

  // Android Share → STB text inbox (cold start, warm intent, and foreground resume).
  const ingestSharedText = useCallback(() => {
    if (!isNativeDevicePluginAvailable()) return;
    void StbDeviceNative.consumeSharedText().then((payload) => {
      if (!payload.available || !payload.text) return;
      const now = payload.receivedAt && payload.receivedAt > 0 ? payload.receivedAt : Date.now();
      const result = addClip(clipsRef.current, { text: payload.text, note: payload.title ?? '', source: 'android-share' }, now);
      clipsRef.current = result.clips;
      setClipsValue(result.clips);
      if (result.added) notifyRef.current('Shared text saved to Clip Inbox.', 'success');
      else if (result.mergedIntoId) notifyRef.current('Shared text was already in Clip Inbox — bumped to top.', 'info');
      else notifyRef.current('Shared text was empty — nothing saved.', 'info');
    }).catch(() => undefined);
  }, [setClipsValue]);

  useEffect(() => {
    if (!isNativeDevicePluginAvailable()) return;
    let disposed = false;
    const removers: Array<() => void> = [];
    void StbDeviceNative.addListener('sharedText', () => ingestSharedText()).then((handle) => {
      if (disposed) void handle.remove();
      else removers.push(() => void handle.remove());
    }).catch(() => undefined);
    void CapApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) ingestSharedText();
    }).then((handle) => {
      if (disposed) void handle.remove();
      else removers.push(() => void handle.remove());
    }).catch(() => undefined);
    ingestSharedText();
    return () => {
      disposed = true;
      removers.forEach((remove) => remove());
    };
  }, [ingestSharedText]);

  const toggleFavorite = useCallback((id: ToolId) => {
    setUsageValue((prev) => toggleToolFavorite(prev, id, TOOL_IDS));
  }, [setUsageValue]);

  const isFavorite = useCallback((id: ToolId) => usage.favorites.includes(id), [usage.favorites]);

  const markToolOpened = useCallback((id: ToolId) => {
    if (!isToolId(id)) return;
    const now = Date.now();
    // Count deliberate visits; ignore React StrictMode double-effects within 8s of the same tool.
    if (now - (lastCountRef.current[id] ?? 0) < 8_000) return;
    lastCountRef.current[id] = now;
    setUsageValue((prev) => recordToolOpen(prev, id, now, TOOL_IDS));
  }, [setUsageValue]);

  const resetToolUsage = useCallback(() => {
    lastCountRef.current = {};
    setUsageValue({ ...EMPTY_TOOL_USAGE });
  }, [setUsageValue]);

  const saveClip: ToolsContextValue['saveClip'] = useCallback((text, options) => {
    const result = addClip(clipsRef.current, { text, note: options?.note, source: options?.source, pinned: options?.pinned }, Date.now());
    if (!result.added && !result.mergedIntoId) return { ok: false, message: 'Type or paste something first.' };
    clipsRef.current = result.clips;
    setClipsValue(result.clips);
    return {
      ok: true,
      message: result.added ? 'Saved to Clip Inbox.' : 'Already in Clip Inbox — moved to top.',
    };
  }, [setClipsValue]);

  const updateClipNote = useCallback((id: string, note: string) => {
    setClipsValue((current) => sortClips(current.map((clip) => (
      clip.id === id ? { ...clip, note: note.trim().slice(0, 160) } : clip
    ))));
  }, [setClipsValue]);

  const toggleClipPin = useCallback((id: string) => {
    setClipsValue((current) => sortClips(current.map((clip) => (
      clip.id === id ? { ...clip, pinned: !clip.pinned } : clip
    ))));
  }, [setClipsValue]);

  const deleteClip = useCallback((id: string) => {
    setClipsValue((current) => current.filter((clip) => clip.id !== id));
  }, [setClipsValue]);

  const noteClipCopied = useCallback((id: string) => {
    setClipsValue((current) => markClipCopied(current, id, Date.now()));
  }, [setClipsValue]);

  const clearUnpinnedClips = useCallback(() => {
    setClipsValue((current) => current.filter((clip) => clip.pinned));
  }, [setClipsValue]);

  const replaceClips = useCallback((next: ClipItem[]) => {
    setClipsValue(enforceClipLimits(sanitizeClips(next)).clips);
  }, [setClipsValue]);

  const startFocus = useCallback(() => {
    setFocusValue((prev) => ({ ...prev, timer: startFocusTimer(prev.timer, Date.now()) }));
    setFocusNowMs(Date.now());
  }, [setFocusValue]);

  const pauseFocus = useCallback(() => {
    setFocusValue((prev) => ({ ...prev, timer: pauseFocusTimer(prev.timer, Date.now()) }));
  }, [setFocusValue]);

  const resetFocus = useCallback((phase?: FocusPhase) => {
    setFocusValue((prev) => ({ ...prev, timer: resetFocusTimer(prev.timer, phase) }));
  }, [setFocusValue]);

  const skipFocus = useCallback(() => {
    setFocusValue((prev) => ({ ...prev, timer: skipFocusPhase(prev.timer, Date.now()) }));
    setFocusNowMs(Date.now());
  }, [setFocusValue]);

  const configureFocus = useCallback((focusMinutes: number, breakMinutes: number) => {
    setFocusValue((prev) => {
      const suggested = prev.timer.cycleCount > 0 && prev.timer.cycleCount % 4 === 0 ? Math.max(15, breakMinutes) : breakMinutes;
      return { ...prev, timer: setFocusDurations(prev.timer, focusMinutes, suggested) };
    });
  }, [setFocusValue]);

  const setFocusAutoAdvance = useCallback((autoAdvance: boolean) => {
    setFocusValue((prev) => ({ ...prev, timer: { ...prev.timer, autoAdvance } }));
  }, [setFocusValue]);

  const setActiveFocusTask = useCallback((id: string | null) => {
    setFocusValue((prev) => ({
      timer: { ...prev.timer, activeTaskId: prev.timer.activeTaskId === id ? null : id },
      tasks: sortFocusTasks(prev.tasks, prev.timer.activeTaskId === id ? null : id),
    }));
  }, [setFocusValue]);

  const addFocusTask = useCallback((title: string) => {
    const prev = focusBundleRef.current;
    const created = createFocusTask(title, Date.now(), prev.tasks);
    if (!created) return false;
    const activeTaskId = prev.timer.activeTaskId ?? created.id;
    const next: FocusBundle = {
      timer: { ...prev.timer, activeTaskId },
      tasks: sortFocusTasks([...prev.tasks, created], activeTaskId),
    };
    focusBundleRef.current = next;
    setFocusValue(next);
    return true;
  }, [setFocusValue]);

  const toggleFocusTask = useCallback((id: string) => {
    setFocusValue((prev) => {
      const now = Date.now();
      const tasks = prev.tasks.map((task) => (
        task.id === id
          ? { ...task, done: !task.done, completedAt: !task.done ? now : null }
          : task
      ));
      const activeTaskId = prev.timer.activeTaskId === id
        ? tasks.find((task) => !task.done)?.id ?? null
        : prev.timer.activeTaskId;
      return { timer: { ...prev.timer, activeTaskId }, tasks: sortFocusTasks(tasks, activeTaskId) };
    });
  }, [setFocusValue]);

  const deleteFocusTask = useCallback((id: string) => {
    setFocusValue((prev) => ({
      timer: { ...prev.timer, activeTaskId: prev.timer.activeTaskId === id ? null : prev.timer.activeTaskId },
      tasks: prev.tasks.filter((task) => task.id !== id),
    }));
  }, [setFocusValue]);

  const clearDoneFocusTasks = useCallback(() => {
    setFocusValue((prev) => ({ ...prev, tasks: prev.tasks.filter((task) => !task.done) }));
  }, [setFocusValue]);

  const value = useMemo<ToolsContextValue>(() => ({
    ready: usageStore.hydrated && clipsStore.hydrated && focusStore.hydrated,
    usage,
    toggleFavorite,
    isFavorite,
    markToolOpened,
    resetToolUsage,
    clips,
    saveClip,
    updateClipNote,
    toggleClipPin,
    deleteClip,
    noteClipCopied,
    clearUnpinnedClips,
    replaceClips,
    saveClipsNow,
    focus,
    focusTasks,
    focusNowMs: focus.status === 'running' ? focusNowMs : Date.now(),
    focusRemainingMs: remainingAt(focus, focus.status === 'running' ? focusNowMs : Date.now()),
    focusSuggestedBreak: suggestedBreakMinutes(focus),
    startFocus,
    pauseFocus,
    resetFocus,
    skipFocus,
    configureFocus,
    setFocusAutoAdvance,
    setActiveFocusTask,
    addFocusTask,
    toggleFocusTask,
    deleteFocusTask,
    clearDoneFocusTasks,
  }), [
    usageStore.hydrated, clipsStore.hydrated, focusStore.hydrated,
    usage, toggleFavorite, isFavorite, markToolOpened, resetToolUsage,
    clips, saveClip, updateClipNote, toggleClipPin, deleteClip, noteClipCopied, clearUnpinnedClips, replaceClips, saveClipsNow,
    focus, focusTasks, focusNowMs, startFocus, pauseFocus, resetFocus, skipFocus, configureFocus, setFocusAutoAdvance,
    setActiveFocusTask, addFocusTask, toggleFocusTask, deleteFocusTask, clearDoneFocusTasks,
  ]);

  return <ToolsContext.Provider value={value}>{children}</ToolsContext.Provider>;
}

export function useTools(): ToolsContextValue {
  const ctx = useContext(ToolsContext);
  if (!ctx) throw new Error('useTools must be used inside <ToolsProvider>.');
  return ctx;
}

/** Soft two-note Web Audio chime on explicit timer completion (never autoplays on load). */
function playCompletionChime(): void {
  try {
    const AudioCtor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return;
    const ctx = new AudioCtor();
    void ctx.resume().catch(() => undefined);
    const start = ctx.currentTime + 0.02;
    [659.25, 880].forEach((freq, index) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start + index * 0.16);
      gain.gain.setValueAtTime(0.0001, start + index * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.08, start + index * 0.16 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + index * 0.16 + 0.32);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start + index * 0.16);
      osc.stop(start + index * 0.16 + 0.34);
    });
    window.setTimeout(() => void ctx.close().catch(() => undefined), 900);
  } catch {
    // Audio chime is best-effort; visual + toast feedback already fired.
  }
}

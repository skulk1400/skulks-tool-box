import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { useMusicData } from '../../music/state/MusicContext';
import { isNativeDevicePluginAvailable, StbDeviceNative } from '../../phone/native/StbDevicePlugin';
import { useTools } from '../../tools/state/ToolsContext';
import { usePersistentState } from '../../tools/storage/usePersistentState';
import {
  DEFAULT_DOWNLOADER_SETTINGS,
  catchLinksFromText,
  createTaskFromLink,
  evaluateDownloadGuards,
  sanitizeCaughtLinks,
  sanitizeDownloaderSettings,
  sanitizeTasks,
  taskFileName,
  type AutoDownloadContext,
  type CaughtLink,
  type DownloadFormatChoice,
  type DownloadTask,
  type DownloaderSettings,
  type LinkCatchSource,
} from '../lib/downloadCore';
import { isNativeDownloaderAvailable, StbDownloaderNative, type DownloadEnvReport, type NativeDownloadEvent } from '../native/StbDownloaderPlugin';
import { deleteWebMedia, fetchDirectToWebLibrary, getWebMediaUrl, webFreeBytesEstimate } from '../lib/webLibrary';

const LINKS_KEY = 'stb.dl.links.v1';
const TASKS_KEY = 'stb.dl.tasks.v1';
const SETTINGS_KEY = 'stb.dl.settings.v1';

export interface DownloaderContextValue {
  hydrated: boolean;
  links: CaughtLink[];
  tasks: DownloadTask[];
  settings: DownloaderSettings;
  env: AutoDownloadContext & { freeBytes: number | null };
  updateSettings: (patch: Partial<DownloaderSettings>) => void;
  catchText: (text: string, source?: LinkCatchSource) => number;
  removeLink: (id: string) => void;
  clearLinks: () => void;
  enqueue: (links: CaughtLink[], format: DownloadFormatChoice, mode?: 'auto' | 'manual') => void;
  setTaskFormat: (taskId: string, format: DownloadFormatChoice) => void;
  startTask: (taskId: string) => Promise<void>;
  cancelTask: (taskId: string) => Promise<void>;
  removeTask: (taskId: string) => Promise<void>;
  pickFolder: () => Promise<void>;
  resolvePlayableUrl: (task: DownloadTask) => Promise<string | null>;
  isNative: boolean;
}

const DownloaderContext = createContext<DownloaderContextValue | null>(null);

export function DownloaderProvider({ children }: { children: ReactNode }) {
  const { notify } = useMusicData();
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const { clips } = useTools();
  const linksState = usePersistentState<CaughtLink[]>(LINKS_KEY, [], sanitizeCaughtLinks, 250);
  const tasksState = usePersistentState<DownloadTask[]>(TASKS_KEY, [], sanitizeTasks, 250);
  const settingsState = usePersistentState<DownloaderSettings>(SETTINGS_KEY, DEFAULT_DOWNLOADER_SETTINGS, sanitizeDownloaderSettings, 150);
  const { value: links, setValue: setLinks, hydrated: linksHydrated } = linksState;
  const { value: tasks, setValue: setTasks, hydrated: tasksHydrated } = tasksState;
  const { value: settings, setValue: setSettings, hydrated: settingsHydrated } = settingsState;
  const hydrated = linksHydrated && tasksHydrated && settingsHydrated;

  const linksRef = useRef(links); linksRef.current = links;
  const tasksRef = useRef(tasks); tasksRef.current = tasks;
  const settingsRef = useRef(settings); settingsRef.current = settings;
  const webAbort = useRef(new Map<string, AbortController>());
  const lastClipboard = useRef('');
  const processedShares = useRef(new Set<string>());
  const [env, setEnv] = useState<DownloaderContextValue['env']>({ online: typeof navigator === 'undefined' ? true : navigator.onLine, metered: null, onWifi: null, charging: null, freeBytes: null });
  const isNative = isNativeDownloaderAvailable();

  const refreshEnv = useCallback(async (): Promise<DownloaderContextValue['env']> => {
    if (isNative) {
      try {
        const report: DownloadEnvReport = await StbDownloaderNative.getEnvironment();
        const next = { online: report.online, onWifi: report.onWifi, metered: report.metered, charging: report.charging, freeBytes: report.freeBytes };
        setEnv(next);
        return next;
      } catch { /* fall through */ }
    }
    const connection = (navigator as Navigator & { connection?: { type?: string; effectiveType?: string } }).connection;
    let charging: boolean | null = null;
    try {
      const battery = await (navigator as Navigator & { getBattery?: () => Promise<{ charging: boolean }> }).getBattery?.();
      if (battery) charging = battery.charging;
    } catch { /* unsupported */ }
    const next = {
      online: navigator.onLine,
      onWifi: connection?.type ? connection.type === 'wifi' : null,
      metered: null,
      charging,
      freeBytes: await webFreeBytesEstimate(),
    };
    setEnv(next);
    return next;
  }, [isNative]);

  const applyNativeEvent = useCallback((event: NativeDownloadEvent) => {
    setTasks((prev) => prev.map((task) => {
      if (task.id !== event.taskId) return task;
      const now = Date.now();
      if (event.phase === 'done') {
        return {
          ...task,
          status: 'done',
          progress: 1,
          receivedBytes: event.receivedBytes || task.receivedBytes,
          totalBytes: event.totalBytes || task.totalBytes,
          localRef: event.localRef ?? task.localRef,
          playbackPath: event.playbackPath ?? task.playbackPath,
          sizeBytes: event.sizeBytes ?? task.sizeBytes,
          finishedAt: now,
          updatedAt: now,
          error: null,
        };
      }
      if (event.phase === 'error') return { ...task, status: 'error', error: event.error ?? 'Download failed.', updatedAt: now };
      if (event.phase === 'cancelled') return { ...task, status: 'cancelled', updatedAt: now };
      return {
        ...task,
        status: event.phase === 'processing' ? 'processing' : 'downloading',
        receivedBytes: event.receivedBytes,
        totalBytes: event.totalBytes,
        progress: event.totalBytes > 0 ? Math.min(0.99, event.receivedBytes / event.totalBytes) : task.progress,
        updatedAt: now,
      };
    }));
  }, [setTasks]);

  const startTaskInternal = useCallback(async (task: DownloadTask, mode: 'auto' | 'manual') => {
    if (task.status === 'needs-extractor' || task.status === 'done' || task.status === 'downloading' || task.status === 'processing') return;
    const currentEnv = await refreshEnv();
    const guard = evaluateDownloadGuards(settingsRef.current, currentEnv, mode);
    if (!guard.allowed) {
      const hardFailure = !currentEnv.online || guard.reasons.some((r) => r.includes('Storage guard') || r.includes('per-file'));
      setTasks((prev) => prev.map((t) => t.id === task.id ? {
        ...t,
        status: hardFailure && mode === 'manual' ? 'error' : 'waiting-network',
        error: guard.reasons.join(' '),
        updatedAt: Date.now(),
      } : t));
      if (mode === 'manual') notifyRef.current(guard.reasons[0] ?? 'Download is waiting.', 'warning');
      return;
    }

    setTasks((prev) => prev.map((t) => t.id === task.id ? { ...t, status: 'downloading', error: null, updatedAt: Date.now() } : t));
    if (isNative) {
      try {
        const { jobId } = await StbDownloaderNative.startDownload({
          taskId: task.id,
          url: task.url,
          fileName: taskFileName(task),
          audioOnly: task.audioOnly,
          outputExt: task.outputExt,
          wifiOnly: settingsRef.current.wifiOnly,
          treeUri: settingsRef.current.destination.kind === 'saf' ? settingsRef.current.destination.treeUri : null,
          maxBytes: settingsRef.current.maxFileMb * 1024 * 1024,
        });
        setTasks((prev) => prev.map((t) => t.id === task.id ? { ...t, engineJobId: jobId } : t));
        void StbDownloaderNative.syncJobs().then((r) => r.events.forEach(applyNativeEvent)).catch(() => undefined);
      } catch (error) {
        setTasks((prev) => prev.map((t) => t.id === task.id ? { ...t, status: 'error', error: error instanceof Error ? error.message : 'Native download failed.' } : t));
      }
      return;
    }

    // Web / PWA direct download (CORS-permitting hosts only; MP4->audio remux is native-only).
    if (task.audioOnly && task.outputExt === 'm4a') {
      const message = 'Browsers cannot remux video to M4A audio. Open this link in the STB Android app for audio extraction, or choose MP4 here.';
      setTasks((prev) => prev.map((t) => t.id === task.id ? { ...t, status: 'error', error: message } : t));
      if (mode === 'manual') notifyRef.current(message, 'warning');
      return;
    }
    const controller = new AbortController();
    webAbort.current.set(task.id, controller);
    try {
      const mime = task.audioOnly ? 'audio/mpeg' : 'video/mp4';
      const size = await fetchDirectToWebLibrary(task.id, task.url, mime, {
        signal: controller.signal,
        maxBytes: settingsRef.current.maxFileMb * 1024 * 1024,
        onProgress: (received, total) => {
          setTasks((prev) => prev.map((t) => t.id === task.id ? { ...t, receivedBytes: received, totalBytes: total, progress: total > 0 ? received / total : 0 } : t));
        },
      });
      setTasks((prev) => prev.map((t) => t.id === task.id ? {
        ...t, status: 'done', progress: 1, sizeBytes: size, receivedBytes: size, totalBytes: size,
        localRef: `idb:${task.id}`, playbackPath: `idb:${task.id}`, finishedAt: Date.now(), updatedAt: Date.now(), error: null,
      } : t));
      notifyRef.current('Saved to Offline Videos (browser storage).', 'success');
    } catch (error) {
      const cancelled = error instanceof DOMException && error.name === 'AbortError';
      setTasks((prev) => prev.map((t) => t.id === task.id ? {
        ...t,
        status: cancelled ? 'cancelled' : 'error',
        error: cancelled ? null : error instanceof Error ? error.message : 'Download failed.',
      } : t));
    } finally {
      webAbort.current.delete(task.id);
    }
  }, [applyNativeEvent, isNative, refreshEnv, setTasks]);

  const enqueue = useCallback((items: CaughtLink[], format: DownloadFormatChoice, mode: 'auto' | 'manual' = 'manual') => {
    const now = Date.now();
    const existingActive = new Set(tasksRef.current.filter((t) => ['queued', 'downloading', 'processing', 'done', 'waiting-network'].includes(t.status)).map((t) => `${t.linkId}:${t.format}`));
    const fresh = items
      .filter((link) => !existingActive.has(`${link.id}:${format}`))
      .map((link, i) => createTaskFromLink(link, format, now + i));
    if (!fresh.length) {
      if (mode === 'manual') notifyRef.current('Already in the download queue for that format.', 'info');
      return;
    }
    setTasks((prev) => [...fresh, ...prev].slice(0, 200));
    fresh.forEach((task) => { if (task.status === 'queued') void startTaskInternal(task, mode); });
  }, [setTasks, startTaskInternal]);

  const catchText = useCallback((text: string, source: LinkCatchSource = 'paste'): number => {
    if (!text.trim()) return 0;
    const result = catchLinksFromText(linksRef.current, text, source, Date.now());
    if (!result.added.length) return 0;
    linksRef.current = result.links;
    setLinks(result.links);
    if (settingsRef.current.autoDownload) enqueue(result.added, settingsRef.current.defaultFormat, 'auto');
    return result.added.length;
  }, [enqueue, setLinks]);

  // Share -> STB: derive caught links from newly ingested android-share clips (explicit user action, works even if auto-capture is off).
  useEffect(() => {
    if (!hydrated) return;
    for (const clip of clips) {
      if (clip.source !== 'android-share' || processedShares.current.has(clip.id)) continue;
      processedShares.current.add(clip.id);
      if (processedShares.current.size > 120) {
        const first = processedShares.current.values().next().value;
        if (first) processedShares.current.delete(first);
      }
      if (clip.text.includes('http')) catchText(clip.text, 'share');
    }
  }, [catchText, clips, hydrated]);

  // Clipboard Catcher: Android 10+ honest capture — only when STB returns to the foreground (or user toggles ON / taps Paste).
  // Never a background timer; Android blocks background clipboard reads anyway.
  const captureForegroundClipboard = useCallback(async () => {
    if (!settingsRef.current.catcherEnabled || document.visibilityState !== 'visible') return;
    try {
      let text = '';
      if (isNativeDevicePluginAvailable()) {
        const res = await StbDeviceNative.readClipboard();
        if (res.hasText) text = res.text;
      } else if (navigator.clipboard?.readText && document.hasFocus()) {
        text = await navigator.clipboard.readText();
      }
      if (!text || text === lastClipboard.current) return;
      lastClipboard.current = text;
      if (!/https?:\/\//i.test(text)) return;
      const added = catchText(text, 'clipboard');
      if (added > 0) notifyRef.current(`Caught ${added} link${added === 1 ? '' : 's'} → Clipboard Catcher.`, 'success');
    } catch {
      // Clipboard denied/empty: stay silent; the manual Paste button always remains available.
    }
  }, [catchText]);

  useEffect(() => {
    if (!hydrated || !settings.catcherEnabled) return;
    let disposed = false;
    let remove: (() => void) | undefined;
    if (Capacitor.isNativePlatform()) {
      void CapApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) window.setTimeout(() => { if (!disposed) void captureForegroundClipboard(); }, 350);
      }).then((h) => { if (disposed) void h.remove(); else remove = () => void h.remove(); });
    }
    const onVisible = () => { if (document.visibilityState === 'visible') window.setTimeout(() => { if (!disposed) void captureForegroundClipboard(); }, 350); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      disposed = true;
      remove?.();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [captureForegroundClipboard, hydrated, settings.catcherEnabled]);

  // Native download event stream + active polling + cold-start reconciliation.
  useEffect(() => {
    if (!isNative || !hydrated) return;
    let disposed = false;
    let remove: (() => void) | undefined;
    void StbDownloaderNative.addListener('downloadEvent', (event) => {
      if (!disposed) applyNativeEvent(event);
    }).then((h) => { if (disposed) void h.remove(); else remove = () => void h.remove(); });
    void StbDownloaderNative.syncJobs().then((r) => r.events.forEach(applyNativeEvent)).catch(() => undefined);
    return () => { disposed = true; remove?.(); };
  }, [applyNativeEvent, hydrated, isNative]);

  const hasActiveNative = isNative && tasks.some((t) => t.status === 'downloading' || t.status === 'processing');
  useEffect(() => {
    if (!hasActiveNative) return;
    const timer = window.setInterval(() => {
      void StbDownloaderNative.syncJobs().then((r) => r.events.forEach(applyNativeEvent)).catch(() => undefined);
    }, 900);
    return () => window.clearInterval(timer);
  }, [applyNativeEvent, hasActiveNative]);

  // Retry auto-download tasks that were waiting for Wi-Fi / charging / connectivity.
  useEffect(() => {
    if (!hydrated || !settings.autoDownload) return;
    const timer = window.setInterval(() => {
      const waiting = tasksRef.current.filter((t) => t.status === 'waiting-network');
      if (waiting.length) waiting.slice(0, 2).forEach((task) => void startTaskInternal(task, 'auto'));
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [hydrated, settings.autoDownload, startTaskInternal]);

  const value = useMemo<DownloaderContextValue>(() => ({
    hydrated,
    links,
    tasks,
    settings,
    env,
    updateSettings: (patch) => setSettings((prev) => ({ ...prev, ...patch })),
    catchText,
    removeLink: (id) => setLinks((prev) => prev.filter((l) => l.id !== id)),
    clearLinks: () => setLinks([]),
    enqueue,
    setTaskFormat: (taskId, format) => {
      setTasks((prev) => prev.map((t) => {
        if (t.id !== taskId || ['downloading', 'processing', 'done'].includes(t.status)) return t;
        const link = linksRef.current.find((l) => l.id === t.linkId);
        const rebuilt = link ? createTaskFromLink(link, format, t.createdAt) : null;
        return rebuilt ? { ...rebuilt, id: t.id, status: t.status === 'needs-extractor' ? 'needs-extractor' : 'queued', error: rebuilt.error } : { ...t, format };
      }));
    },
    startTask: async (taskId) => {
      const task = tasksRef.current.find((t) => t.id === taskId);
      if (task) await startTaskInternal(task, 'manual');
    },
    cancelTask: async (taskId) => {
      if (isNative) await StbDownloaderNative.cancelDownload({ taskId }).catch(() => undefined);
      webAbort.current.get(taskId)?.abort();
      setTasks((prev) => prev.map((t) => t.id === taskId ? { ...t, status: 'cancelled', updatedAt: Date.now() } : t));
    },
    removeTask: async (taskId) => {
      if (isNative) {
        await StbDownloaderNative.cancelDownload({ taskId }).catch(() => undefined);
        await StbDownloaderNative.deleteDownload({ taskId }).catch(() => undefined);
      } else {
        webAbort.current.get(taskId)?.abort();
        await deleteWebMedia(taskId).catch(() => undefined);
      }
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
    },
    pickFolder: async () => {
      if (!isNative) { notifyRef.current('Folder picking uses Android’s SAF panel in the STB app; the browser saves to site storage.', 'info'); return; }
      try {
        const picked = await StbDownloaderNative.pickDestinationFolder();
        if (picked.picked) {
          setSettings((prev) => ({ ...prev, destination: { kind: 'saf', treeUri: picked.treeUri, label: picked.label } }));
          notifyRef.current(`Downloads folder: ${picked.label}. STB also keeps an offline-library copy for instant playback.`, 'success');
        }
      } catch (error) {
        notifyRef.current(error instanceof Error ? error.message : 'Folder picker unavailable.', 'error');
      }
    },
    resolvePlayableUrl: async (task) => {
      if (isNative) {
        try {
          const { path } = await StbDownloaderNative.getPlaybackPath({ taskId: task.id });
          return Capacitor.convertFileSrc(path);
        } catch { return null; }
      }
      return getWebMediaUrl(task.id);
    },
    isNative,
  }), [hydrated, links, tasks, settings, env, setSettings, catchText, setLinks, enqueue, setTasks, startTaskInternal, isNative]);

  // Keep a fresh environment snapshot when opening the app / going online.
  useEffect(() => {
    if (!hydrated) return;
    void refreshEnv();
    const onOnline = () => void refreshEnv();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [hydrated, refreshEnv]);

  return <DownloaderContext.Provider value={value}>{children}</DownloaderContext.Provider>;
}

export function useDownloader(): DownloaderContextValue {
  const ctx = useContext(DownloaderContext);
  if (!ctx) throw new Error('useDownloader must be used inside <DownloaderProvider>.');
  return ctx;
}

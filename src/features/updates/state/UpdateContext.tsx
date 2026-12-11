import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Capacitor } from '@capacitor/core';
import version from '../../../../stb.version.json';
import { usePersistentState } from '../../tools/storage/usePersistentState';
import {
  DEFAULT_UPDATE_STATE,
  UPDATE_STATE_STORAGE_KEY,
  evaluateUpdatePrompt,
  markCheckResult,
  markPrompted,
  sanitizeUpdateCheckState,
  shouldCheckForUpdate,
  snoozeUpdate,
  type UpdateCandidate,
  type UpdateCheckState,
  type UpdateEvaluation,
} from '../lib/updateCheck';
import { resolveLatestUpdate, sanitizeUpdateCandidate } from '../lib/updateService';
import { applyPwaUpdate } from '../lib/pwaUpdate';
import { isNativeDevicePluginAvailable, StbDeviceNative, type UpdateInstallProgress } from '../../phone/native/StbDevicePlugin';

const CANDIDATE_STORAGE_KEY = 'stb.updates.candidate.v1';
const SWEEP_INTERVAL_MS = 15 * 60 * 1000;

export interface UpdateContextValue {
  hydrated: boolean;
  checking: boolean;
  evaluation: UpdateEvaluation;
  candidate: UpdateCandidate | null;
  status: UpdateCheckState['lastStatus'];
  lastCheckedAt: number | null;
  detail: string;
  dialogOpen: boolean;
  bannerVisible: boolean;
  upToDateConfirmed: boolean;
  install: UpdateInstallProgress | null;
  installError: string | null;
  checkNow: () => Promise<void>;
  openDialog: () => void;
  closeDialog: () => void;
  later: () => void;
  applyUpdate: () => Promise<void>;
}

const UpdateContext = createContext<UpdateContextValue | null>(null);

export function UpdateProvider({ children }: { children: ReactNode }) {
  const sessionIdRef = useRef<string>(`launch-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
  const statePersist = usePersistentState<UpdateCheckState>(UPDATE_STATE_STORAGE_KEY, DEFAULT_UPDATE_STATE, sanitizeUpdateCheckState, 150);
  const candidatePersist = usePersistentState<UpdateCandidate | null>(CANDIDATE_STORAGE_KEY, null, sanitizeUpdateCandidate, 150);
  const { value: state, setValue: setState, hydrated: stateHydrated, saveNow: saveStateNow } = statePersist;
  const { value: candidate, setValue: setCandidate, hydrated: candidateHydrated } = candidatePersist;
  const hydrated = stateHydrated && candidateHydrated;

  const [checking, setChecking] = useState(false);
  const [detail, setDetail] = useState('Checking the STB release channel…');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [install, setInstall] = useState<UpdateInstallProgress | null>(null);
  const [installError, setInstallError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const promptedThisLaunch = useRef(false);

  const isNative = Capacitor.isNativePlatform();
  const now = Date.now();
  const evaluation = useMemo(() => evaluateUpdatePrompt({
    candidate,
    currentVersionCode: version.versionCode,
    currentVersionName: version.versionName,
    state,
    now,
    sessionId: sessionIdRef.current,
  }), [candidate, state, now]);

  const showPersistentPrompt = useCallback((evalResult: UpdateEvaluation) => {
    if (!evalResult.available || promptedThisLaunch.current) return;
    const snoozed = state.snoozedForCode === evalResult.effectiveCode && Date.now() < state.snoozedUntil;
    if (snoozed) return;
    promptedThisLaunch.current = true;
    setState((prev) => markPrompted(prev, sessionIdRef.current));
    saveStateNow();
    setDialogOpen(true);
  }, [saveStateNow, setState, state.snoozedForCode, state.snoozedUntil]);

  const checkNow = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setChecking(true);
    setInstallError(null);
    try {
      const result = await resolveLatestUpdate({ isNative });
      const checkedAt = Date.now();
      setState((prev) => markCheckResult(prev, {
        status: result.status,
        now: checkedAt,
        currentVersionCode: version.versionCode,
        candidate: result.candidate,
      }));
      if (result.candidate) setCandidate(result.candidate);
      setDetail(result.detail);
      const nextEval = evaluateUpdatePrompt({
        candidate: result.candidate ?? candidate,
        currentVersionCode: version.versionCode,
        currentVersionName: version.versionName,
        state: { ...state, lastCheckedAt: checkedAt, lastStatus: result.status },
        now: checkedAt,
        sessionId: sessionIdRef.current,
      });
      showPersistentPrompt(nextEval);
    } finally {
      inFlight.current = false;
      setChecking(false);
    }
  }, [candidate, isNative, setCandidate, setState, showPersistentPrompt, state]);

  // Launch check + 15-minute cadence sweep (actual network check throttled to 6 h / 30 min on failure).
  useEffect(() => {
    if (!hydrated) return;
    if (shouldCheckForUpdate(state, version.versionCode, Date.now())) void checkNow();
    else showPersistentPrompt(evaluation); // offline cold start still surfaces a known pending update
    const timer = window.setInterval(() => {
      if (shouldCheckForUpdate(state, version.versionCode, Date.now())) void checkNow();
    }, SWEEP_INTERVAL_MS);
    const onOnline = () => {
      if (state.lastStatus !== 'ok' && Date.now() - (state.lastCheckedAt ?? 0) > 2 * 60_000) void checkNow();
    };
    window.addEventListener('online', onOnline);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', onOnline);
    };
    // Intentionally keyed on hydration + cadence inputs; checkNow reads latest refs through state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, state.lastCheckedAt, state.lastStatus, state.lastSeenCode]);

  // Subscribe to native verified-download progress.
  useEffect(() => {
    if (!isNativeDevicePluginAvailable()) return;
    let disposed = false;
    let remove: (() => void) | undefined;
    void StbDeviceNative.addListener('updateInstallProgress', (event) => {
      if (!disposed) setInstall(event);
    }).then((handle) => {
      if (disposed) void handle.remove();
      else remove = () => void handle.remove();
    });
    return () => {
      disposed = true;
      remove?.();
    };
  }, []);

  const later = useCallback(() => {
    if (candidate) setState((prev) => snoozeUpdate(prev, candidate, Date.now()));
    saveStateNow();
    setDialogOpen(false);
  }, [candidate, saveStateNow, setState]);

  const applyUpdate = useCallback(async () => {
    setInstallError(null);
    if (!candidate) return;
    if (isNativeDevicePluginAvailable()) {
      if (!candidate.downloadUrl || !candidate.sha256) {
        setInstallError('A verified SHA-256 for this build is not available yet. Open Details → GitHub release to update from the official page.');
        return;
      }
      try {
        setInstall({ phase: 'downloading', receivedBytes: 0, totalBytes: candidate.sizeBytes ?? 0 });
        const result = await StbDeviceNative.downloadAndInstallUpdate({
          url: candidate.downloadUrl,
          sha256: candidate.sha256,
          fileName: `stb-${candidate.versionName}-code${candidate.versionCode ?? 'x'}.apk`,
          expectedBytes: candidate.sizeBytes,
        });
        if (result.needsUnknownApps) {
          setInstallError('Android Settings opened: allow “Install unknown apps” for STB, come back, and tap Update again. Your verified APK is already downloaded.');
        }
      } catch (error) {
        setInstall(null);
        setInstallError(error instanceof Error ? error.message : 'The update download failed. Your current STB version is untouched.');
      }
      return;
    }
    await applyPwaUpdate();
  }, [candidate]);

  const value = useMemo<UpdateContextValue>(() => ({
    hydrated,
    checking,
    evaluation,
    candidate,
    status: state.lastStatus,
    lastCheckedAt: state.lastCheckedAt,
    detail,
    dialogOpen,
    bannerVisible: evaluation.available && !(state.snoozedForCode === evaluation.effectiveCode && now < state.snoozedUntil),
    upToDateConfirmed: state.lastStatus === 'ok' && evaluation.reason === 'up-to-date',
    install,
    installError,
    checkNow,
    openDialog: () => setDialogOpen(true),
    closeDialog: () => setDialogOpen(false),
    later,
    applyUpdate,
  }), [hydrated, checking, evaluation, candidate, state.lastStatus, state.lastCheckedAt, state.snoozedForCode, state.snoozedUntil, now, detail, dialogOpen, install, installError, checkNow, later, applyUpdate]);

  return <UpdateContext.Provider value={value}>{children}</UpdateContext.Provider>;
}

export function useUpdates(): UpdateContextValue {
  const ctx = useContext(UpdateContext);
  if (!ctx) throw new Error('useUpdates must be used inside <UpdateProvider>.');
  return ctx;
}

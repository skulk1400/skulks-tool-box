import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { LocalNotifications, type LocalNotificationSchema } from '@capacitor/local-notifications';
import { usePersistentState } from '../../tools/storage/usePersistentState';
import { isNativeDevicePluginAvailable, StbDeviceNative } from '../../phone/native/StbDevicePlugin';
import {
  DEFAULT_TIPS_SETTINGS,
  computeNextTipDelivery,
  localDateKey,
  sanitizeTipsRuntime,
  sanitizeTipsSettings,
  scheduleReminder,
  tipForDateKey,
  type DailyTip,
  type DailyTipsSettings,
  type NextTipDelivery,
  type TipsRuntimeState,
} from '../lib/dailyTips';

const SETTINGS_KEY = 'stb.tips.settings.v1';
const RUNTIME_KEY = 'stb.tips.runtime.v1';
const WEB_SEEN_KEY = 'stb.tips.webSeen.v1';
const TIP_NOTIFICATION_ID = 7401;
const CHANNEL_ID = 'stb_daily_tips';
const ACTION_TYPE = 'STB_DAILY_TIP';

export interface TipsContextValue {
  settings: DailyTipsSettings;
  updateSettings: (patch: Partial<DailyTipsSettings>) => void;
  nextDelivery: NextTipDelivery | null;
  permission: 'granted' | 'denied' | 'prompt' | 'unsupported' | 'unknown';
  requestPermission: () => Promise<void>;
  openNotificationSettings: () => Promise<void>;
  todayTip: DailyTip;
  webTipVisible: boolean;
  dismissWebTip: () => void;
  remindWebTipLater: () => void;
  isNative: boolean;
}

const TipsContext = createContext<TipsContextValue | null>(null);

export function TipsProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const isNative = Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('LocalNotifications');
  const settingsState = usePersistentState<DailyTipsSettings>(SETTINGS_KEY, DEFAULT_TIPS_SETTINGS, sanitizeTipsSettings, 150);
  const runtimeState = usePersistentState<TipsRuntimeState>(RUNTIME_KEY, { lastDeliveredKey: null, reminder: null }, sanitizeTipsRuntime, 150);
  const webSeen = usePersistentState<{ key: string | null; remindAtMs: number | null }>(WEB_SEEN_KEY, { key: null, remindAtMs: null }, (raw) => {
    const v = (raw ?? {}) as { key?: unknown; remindAtMs?: unknown };
    return {
      key: typeof v.key === 'string' ? v.key : null,
      remindAtMs: typeof v.remindAtMs === 'number' ? v.remindAtMs : null,
    };
  }, 150);
  const { value: settings, setValue: setSettings, hydrated: settingsHydrated } = settingsState;
  const { setValue: setWebSeen } = webSeen;
  const { value: runtime, setValue: setRuntime, hydrated: runtimeHydrated } = runtimeState;
  const hydrated = settingsHydrated && runtimeHydrated && webSeen.hydrated;
  const [permission, setPermission] = useState<TipsContextValue['permission']>('unknown');
  const [clockTick, setClockTick] = useState(() => Date.now());

  const todayKey = localDateKey(new Date(clockTick));
  const todayTip = useMemo(() => tipForDateKey(todayKey), [todayKey]);
  const nextDelivery = useMemo(() => {
    if (!isNative || permission !== 'granted') return null;
    return computeNextTipDelivery({ now: new Date(clockTick), settings, lastDeliveredKey: runtime.lastDeliveredKey, reminder: runtime.reminder });
  }, [isNative, permission, clockTick, settings, runtime]);

  const refreshPermission = useCallback(async () => {
    if (!isNative) { setPermission('unsupported'); return; }
    try {
      const result = await LocalNotifications.checkPermissions();
      setPermission(result.display === 'granted' ? 'granted' : result.display === 'denied' ? 'denied' : 'prompt');
    } catch {
      setPermission('unknown');
    }
  }, [isNative]);

  const scheduleNative = useCallback(async () => {
    if (!isNative || !hydrated) return;
    try {
      await LocalNotifications.createChannel({
        id: CHANNEL_ID,
        name: 'Daily tool tips',
        description: 'At most one STB utility tip per day, silent, respecting your quiet hours.',
        importance: 2, // IMPORTANCE_LOW: no sound, no heads-up interruption
        visibility: 1,
        vibration: false,
        lights: false,
      });
      await LocalNotifications.registerActionTypes({
        types: [{
          id: ACTION_TYPE,
          actions: [
            { id: 'open', title: 'Take me there', foreground: true },
            { id: 'later', title: 'Remind me later', foreground: false },
            { id: 'settings', title: 'Notification settings', foreground: true },
          ],
        }],
      });
      const pending = await LocalNotifications.getPending();
      const mine = pending.notifications.filter((n) => n.id === TIP_NOTIFICATION_ID);
      if (mine.length) await LocalNotifications.cancel({ notifications: mine.map((n) => ({ id: n.id })) });
      if (!settings.enabled || permission !== 'granted') return;
      const next = computeNextTipDelivery({ now: new Date(), settings, lastDeliveredKey: runtime.lastDeliveredKey, reminder: runtime.reminder });
      if (!next) return;
      const notification: LocalNotificationSchema = {
        id: TIP_NOTIFICATION_ID,
        channelId: CHANNEL_ID,
        title: `STB tip · ${next.tip.title}`,
        body: next.tip.body,
        smallIcon: 'ic_stat_stb',
        actionTypeId: ACTION_TYPE,
        schedule: { at: next.at, allowWhileIdle: false },
        isExactNotification: false, // polite inexact alarm: fires when the phone next wakes; no exact-alarm permission needed
        extra: { route: next.tip.route, tipId: next.tip.id, dateKey: next.dateKey, isReminder: next.isReminder },
        ongoing: false,
        autoCancel: true,
      };
      await LocalNotifications.schedule({ notifications: [notification] });
    } catch {
      // Scheduling is best-effort; the in-app tip remains available either way.
    }
  }, [hydrated, isNative, permission, runtime.lastDeliveredKey, runtime.reminder, settings]);

  useEffect(() => { void refreshPermission(); }, [refreshPermission]);
  useEffect(() => { void scheduleNative(); }, [scheduleNative]);

  // When the app returns to the foreground, a fired notification may need marking delivered + the next day scheduled.
  useEffect(() => {
    if (!isNative || !hydrated) return;
    let disposed = false;
    let removeAction: (() => void) | undefined;
    let removeReceived: (() => void) | undefined;

    void LocalNotifications.addListener('localNotificationReceived', (notification) => {
      if (disposed || notification.id !== TIP_NOTIFICATION_ID) return;
      const extra = notification.extra as { dateKey?: string; isReminder?: boolean } | undefined;
      if (extra?.dateKey && !extra.isReminder) {
        setRuntime((prev) => ({ ...prev, lastDeliveredKey: extra.dateKey!, reminder: null }));
      }
    }).then((h) => { if (disposed) void h.remove(); else removeReceived = () => void h.remove(); });

    void LocalNotifications.addListener('localNotificationActionPerformed', async (event) => {
      if (disposed || event.notification.id !== TIP_NOTIFICATION_ID) return;
      const extra = event.notification.extra as { route?: string; tipId?: string; dateKey?: string; isReminder?: boolean } | undefined;
      const dateKey = extra?.dateKey ?? localDateKey(new Date());
      if (!extra?.isReminder) setRuntime((prev) => ({ ...prev, lastDeliveredKey: dateKey, reminder: null }));
      if (event.actionId === 'later' && extra?.tipId) {
        setRuntime((prev) => ({ ...prev, lastDeliveredKey: dateKey, reminder: scheduleReminder(new Date(), dateKey, extra.tipId!) }));
        return;
      }
      if (event.actionId === 'settings') {
        navigateRef.current('/settings?section=tips');
        if (isNativeDevicePluginAvailable()) {
          try { await StbDeviceNative.openSettings({ target: 'appNotifications' }); } catch { /* stay on STB settings */ }
        }
        return;
      }
      // 'open' or tapping the notification body ('tap')
      if (extra?.route) navigateRef.current(extra.route);
    }).then((h) => { if (disposed) void h.remove(); else removeAction = () => void h.remove(); });

    const onResume = () => {
      if (document.visibilityState !== 'visible') return;
      setClockTick(Date.now());
      void refreshPermission();
      // If the scheduled time passed while STB was killed, Android already showed it; record delivery by schedule time.
      setRuntime((prev) => {
        const next = computeNextTipDelivery({ now: new Date(Date.now() - 60_000), settings, lastDeliveredKey: prev.lastDeliveredKey, reminder: prev.reminder });
        if (!next && prev.reminder && prev.reminder.atMs < Date.now()) return { ...prev, reminder: null };
        return prev;
      });
    };
    document.addEventListener('visibilitychange', onResume);
    return () => {
      disposed = true;
      removeAction?.();
      removeReceived?.();
      document.removeEventListener('visibilitychange', onResume);
    };
  }, [hydrated, isNative, refreshPermission, setRuntime, settings]);

  // Web parity: no fake "background daily push" claim — show one dismissible in-app tip per day while STB is open.
  useEffect(() => {
    if (isNative) return;
    const timer = window.setInterval(() => setClockTick(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [isNative]);

  const requestPermission = useCallback(async () => {
    if (!isNative) return;
    try {
      const result = await LocalNotifications.requestPermissions();
      setPermission(result.display === 'granted' ? 'granted' : 'denied');
    } catch {
      setPermission('unknown');
    }
  }, [isNative]);

  const openNotificationSettings = useCallback(async () => {
    if (isNativeDevicePluginAvailable()) {
      try { await StbDeviceNative.openSettings({ target: 'appNotifications' }); return; } catch { /* fall through */ }
    }
    navigate('/settings?section=tips');
  }, [navigate]);

  const webTipVisible = !isNative
    && settings.enabled
    && webSeen.value.key !== todayKey
    && (webSeen.value.remindAtMs === null || webSeen.value.remindAtMs <= clockTick);

  const value = useMemo<TipsContextValue>(() => ({
    settings,
    updateSettings: (patch) => setSettings((prev) => ({ ...prev, ...patch })),
    nextDelivery,
    permission,
    requestPermission,
    openNotificationSettings,
    todayTip,
    webTipVisible,
    dismissWebTip: () => setWebSeen({ key: todayKey, remindAtMs: null }),
    remindWebTipLater: () => setWebSeen({ key: null, remindAtMs: Date.now() + 2 * 60 * 60 * 1000 }),
    isNative,
  }), [settings, setSettings, nextDelivery, permission, requestPermission, openNotificationSettings, todayTip, webTipVisible, isNative, setWebSeen, todayKey]);

  return <TipsContext.Provider value={value}>{children}</TipsContext.Provider>;
}

export function useTips(): TipsContextValue {
  const ctx = useContext(TipsContext);
  if (!ctx) throw new Error('useTips must be used inside <TipsProvider>.');
  return ctx;
}

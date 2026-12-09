import { createContext, useCallback, useContext, useEffect, useMemo, useState, type PropsWithChildren } from 'react';
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { readPreference, writePreference } from '../features/music/storage/preferences';

export type ThemeMode = 'dark' | 'light' | 'system';
export type ResolvedTheme = 'dark' | 'light';
export type AccentId = 'amber' | 'cyan' | 'lime';

export interface AppSettings {
  theme: ThemeMode;
  accent: AccentId;
  compactRows: boolean;
  scanMinDurationMs: number;
  scanMusicOnly: boolean;
  reduceMotion: boolean;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  theme: 'dark',
  accent: 'amber',
  compactRows: false,
  scanMinDurationMs: 30_000,
  scanMusicOnly: true,
  reduceMotion: false,
};

export const ACCENTS: Array<{ id: AccentId; name: string; description: string; swatch: string }> = [
  { id: 'amber', name: 'Foundry amber', description: 'Graphite, steel and one toolbox-yellow accent.', swatch: '#f2a900' },
  { id: 'cyan', name: 'Machined cyan', description: 'Cooler instrument-panel accent on the same neutral shell.', swatch: '#38bdf8' },
  { id: 'lime', name: 'Signal lime', description: 'Restrained workshop highlighter green.', swatch: '#a3e635' },
];

const SETTINGS_KEY = 'stb.app.settings.v1';

function sanitizeSettings(raw: AppSettings | null): AppSettings {
  if (!raw || typeof raw !== 'object') return DEFAULT_APP_SETTINGS;
  return {
    theme: raw.theme === 'light' || raw.theme === 'system' ? raw.theme : 'dark',
    accent: raw.accent === 'cyan' || raw.accent === 'lime' ? raw.accent : 'amber',
    compactRows: Boolean(raw.compactRows),
    scanMinDurationMs: [0, 15_000, 30_000, 60_000].includes(raw.scanMinDurationMs) ? raw.scanMinDurationMs : 30_000,
    scanMusicOnly: typeof raw.scanMusicOnly === 'boolean' ? raw.scanMusicOnly : true,
    reduceMotion: Boolean(raw.reduceMotion),
  };
}

interface SettingsContextValue {
  settings: AppSettings;
  resolvedTheme: ResolvedTheme;
  updateSettings: (patch: Partial<AppSettings>) => void;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

function systemTheme(): ResolvedTheme {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

export function AppSettingsProvider({ children }: PropsWithChildren) {
  const [settings, setSettings] = useState<AppSettings>(() => {
    if (typeof document !== 'undefined') {
      const initialAccent = document.documentElement.dataset.accent;
      return { ...DEFAULT_APP_SETTINGS, accent: initialAccent === 'cyan' || initialAccent === 'lime' ? initialAccent : 'amber' };
    }
    return DEFAULT_APP_SETTINGS;
  });
  const [osTheme, setOsTheme] = useState<ResolvedTheme>(systemTheme);

  useEffect(() => {
    void readPreference<AppSettings>(SETTINGS_KEY).then((saved) => {
      if (saved) setSettings(sanitizeSettings(saved));
    });
  }, []);

  useEffect(() => {
    const media = window.matchMedia?.('(prefers-color-scheme: light)');
    if (!media) return;
    const onChange = () => setOsTheme(media.matches ? 'light' : 'dark');
    media.addEventListener?.('change', onChange);
    return () => media.removeEventListener?.('change', onChange);
  }, []);

  const resolvedTheme: ResolvedTheme = settings.theme === 'system' ? osTheme : settings.theme;

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = resolvedTheme;
    root.dataset.accent = settings.accent;
    root.dataset.compact = settings.compactRows ? 'true' : 'false';
    root.dataset.reduceMotion = settings.reduceMotion ? 'true' : 'false';
    root.style.colorScheme = resolvedTheme;
    const themeMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    themeMeta?.setAttribute('content', resolvedTheme === 'dark' ? '#0d1013' : '#eef0ed');
    if (Capacitor.isNativePlatform()) {
      void SystemBars.setStyle({ style: resolvedTheme === 'dark' ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => undefined);
    }
  }, [resolvedTheme, settings.accent, settings.compactRows, settings.reduceMotion]);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = sanitizeSettings({ ...prev, ...patch });
      void writePreference(SETTINGS_KEY, next);
      return next;
    });
  }, []);

  const value = useMemo(() => ({ settings, resolvedTheme, updateSettings }), [resolvedTheme, settings, updateSettings]);
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useAppSettings(): SettingsContextValue {
  const value = useContext(SettingsContext);
  if (!value) throw new Error('useAppSettings must be used inside AppSettingsProvider.');
  return value;
}

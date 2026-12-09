import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import {
  ArrowUp,
  AudioLines,
  Download,
  Info,
  ListMusic,
  Moon,
  Music2,
  Settings,
  Smartphone,
  Sun,
  Wrench,
  X,
} from 'lucide-react';
import { StbWordmark } from '../brand/StbLogo';
import { MiniPlayer } from '../features/music/components/MiniPlayer';
import { useMusicData } from '../features/music/state/MusicContext';
import version from '../../stb.version.json';
import { useAppSettings } from './settings';

const NAV_ITEMS = [
  { to: '/music', label: 'Music', sub: 'Player, EQ & crossfade', icon: Music2, end: false },
  { to: '/phone', label: 'This Phone', sub: 'Device & storage inspector', icon: Smartphone, end: false },
  { to: '/download', label: 'Get Android APK', sub: 'GitHub Releases', icon: Download, end: true },
] as const;

const PAGE_TITLES: Array<[RegExp, { title: string; slot: string }]> = [
  [/^\/music\/player/, { title: 'Now Playing', slot: '01 · STB MUSIC' }],
  [/^\/music\/queue/, { title: 'Queue', slot: '01 · STB MUSIC' }],
  [/^\/music/, { title: 'Music', slot: '01 · STB MUSIC' }],
  [/^\/phone/, { title: 'This Phone', slot: '02 · DEVICE' }],
  [/^\/download/, { title: 'Android APK', slot: 'DISTRIBUTION' }],
  [/^\/settings/, { title: 'Settings & About', slot: 'TOOLBOX' }],
];

export function AppShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const { notice, dismissNotice } = useMusicData();
  const { resolvedTheme, updateSettings } = useAppSettings();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    setDrawerOpen(false);
    if (!location.hash) mainRef.current?.scrollTo?.({ top: 0 });
  }, [location.pathname, location.search, location.hash]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let cancelled = false;
    let remove: (() => void) | undefined;
    void CapApp.addListener('backButton', ({ canGoBack }) => {
      if (document.querySelector('[data-modal-open="true"]')) {
        window.dispatchEvent(new CustomEvent('stb:close-modal'));
        return;
      }
      if (canGoBack || window.location.pathname !== '/music') {
        window.history.back();
        return;
      }
      void CapApp.minimizeApp();
    }).then((handle) => {
      if (cancelled) void handle.remove();
      else remove = () => void handle.remove();
    });
    return () => {
      cancelled = true;
      remove?.();
    };
  }, []);

  const current = PAGE_TITLES.find(([pattern]) => pattern.test(location.pathname))?.[1] ?? PAGE_TITLES[2][1];
  const isPlayer = location.pathname === '/music/player';

  return (
    <div className={`app-shell ${isPlayer ? 'player-route' : ''}`}>
      <a className="skip-link" href="#main-content">Skip to content</a>

      <aside className="desktop-rail">
        <Link to="/" className="rail-brand" aria-label="Skulks Tool Box home"><StbWordmark /></Link>
        <span className="rail-label">TOOLS</span>
        <nav className="rail-nav" aria-label="Primary">
          {NAV_ITEMS.map(({ to, label, sub, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end} className={({ isActive }) => `rail-link ${isActive ? 'is-active' : ''}`}>
              <Icon size={19} />
              <span><strong>{label}</strong><small>{sub}</small></span>
            </NavLink>
          ))}
          <NavLink to="/music/queue" className={({ isActive }) => `rail-link rail-sublink ${isActive ? 'is-active' : ''}`}>
            <ListMusic size={17} /><span><strong>Queue</strong></span>
          </NavLink>
        </nav>
        <div className="rail-spacer" />
        <div className="rail-boundary">
          <Wrench size={15} />
          <p>Local files & device APIs only. No Spotify DRM streams.</p>
        </div>
        <nav className="rail-nav rail-bottom" aria-label="Toolbox">
          <NavLink to="/settings" className={({ isActive }) => `rail-link ${isActive ? 'is-active' : ''}`}>
            <Settings size={18} /><span><strong>Settings</strong></span>
          </NavLink>
          <Link to="/settings?section=about" className="rail-link">
            <Info size={18} /><span><strong>About STB</strong><small>v{version.versionName} · code {version.versionCode}</small></span>
          </Link>
        </nav>
      </aside>

      <div className="app-main-column">
        {!isPlayer && (
          <header className="mobile-topbar">
            <button type="button" className="mobile-brand-button" onClick={() => setDrawerOpen(true)} aria-label="Open toolbox menu">
              <StbWordmark />
            </button>
            <div className="topbar-actions">
              <button
                type="button"
                className="icon-button"
                aria-label={resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                onClick={() => updateSettings({ theme: resolvedTheme === 'dark' ? 'light' : 'dark' })}
              >
                {resolvedTheme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
              </button>
              <button type="button" className="icon-button" aria-label="Open settings" onClick={() => navigate('/settings')}>
                <Settings size={17} />
              </button>
            </div>
          </header>
        )}

        {!isPlayer && (
          <div className="desktop-breadcrumb" aria-hidden="true">
            <span>{current.slot}</span>
            <strong>{current.title}</strong>
          </div>
        )}

        <main id="main-content" ref={mainRef} className="app-content">
          <Outlet />
        </main>

        <MiniPlayer />

        {!isPlayer && (
          <nav className="mobile-tabbar" aria-label="Primary">
            {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
              <NavLink key={to} to={to} end={end} className={({ isActive }) => `tab-link ${isActive ? 'is-active' : ''}`}>
                <Icon size={20} />
                <span>{label === 'Get Android APK' ? 'APK' : label}</span>
              </NavLink>
            ))}
            <button type="button" className="tab-link" onClick={() => setDrawerOpen(true)} aria-label="More tools">
              <Wrench size={20} />
              <span>Tools</span>
            </button>
          </nav>
        )}
      </div>

      {drawerOpen && (
        <div className="drawer-backdrop" onClick={() => setDrawerOpen(false)}>
          <aside className="mobile-drawer" role="dialog" aria-modal="true" aria-label="Toolbox menu" onClick={(event) => event.stopPropagation()}>
            <div className="drawer-header">
              <StbWordmark />
              <button type="button" className="icon-button" onClick={() => setDrawerOpen(false)} aria-label="Close menu"><X size={19} /></button>
            </div>
            <nav className="drawer-nav">
              {NAV_ITEMS.map(({ to, label, sub, icon: Icon, end }) => (
                <NavLink key={to} to={to} end={end} className={({ isActive }) => `drawer-link ${isActive ? 'is-active' : ''}`}>
                  <Icon size={19} /><span><strong>{label}</strong><small>{sub}</small></span>
                </NavLink>
              ))}
              <NavLink to="/music/queue" className={({ isActive }) => `drawer-link ${isActive ? 'is-active' : ''}`}>
                <ListMusic size={19} /><span><strong>Playback queue</strong><small>Reorder & save as playlist</small></span>
              </NavLink>
              <NavLink to="/music/player" className={({ isActive }) => `drawer-link ${isActive ? 'is-active' : ''}`}>
                <AudioLines size={19} /><span><strong>Full player</strong><small>Decks, seek & transport</small></span>
              </NavLink>
            </nav>
            <div className="drawer-footer">
              <Link to="/settings" className="drawer-link"><Settings size={18} /><span><strong>Settings & About</strong><small>v{version.versionName} · {version.appId}</small></span></Link>
              <Link to="/download" className="drawer-link"><ArrowUp size={18} /><span><strong>Release channel</strong><small>GitHub Releases → Vercel</small></span></Link>
            </div>
          </aside>
        </div>
      )}

      {notice && (
        <div className={`toast toast-${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>
          <span>{notice.message}</span>
          <button type="button" className="icon-button" onClick={dismissNotice} aria-label="Dismiss notification"><X size={15} /></button>
        </div>
      )}
    </div>
  );
}

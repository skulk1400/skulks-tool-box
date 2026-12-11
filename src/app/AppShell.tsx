import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUp,
  Braces,
  ListVideo,
  Radar,
  AudioLines,
  Clipboard,
  Download,
  FileText,
  Info,
  LayoutGrid,
  ListMusic,
  Menu,
  Moon,
  MoreHorizontal,
  Music2,
  Settings,
  ShieldCheck,
  Smartphone,
  Sun,
  Timer,
  Wrench,
  X,
} from 'lucide-react';
import { StbWordmark } from '../brand/StbLogo';
import { MiniPlayer } from '../features/music/components/MiniPlayer';
import { useMusicData } from '../features/music/state/MusicContext';
import { formatCountdown } from '../features/tools/lib/focus';
import { useTools } from '../features/tools/state/ToolsContext';
import { UpdateDialog } from '../features/updates/components/UpdateDialog';
import { useUpdates } from '../features/updates/state/UpdateContext';
import { DailyTipBanner } from '../features/tips/components/DailyTipBanner';
import version from '../../stb.version.json';
import { useAppSettings } from './settings';

const NAV_ITEMS = [
  { to: '/', label: 'All Tools', sub: 'Search, favorites & bench', icon: LayoutGrid, end: true },
  { to: '/music', label: 'Music', sub: 'Player, EQ & crossfade', icon: Music2, end: false },
  { to: '/documents', label: 'Documents', sub: 'Notes, Markdown & PDF', icon: FileText, end: true },
  { to: '/convert', label: 'Quick Convert', sub: 'CSV, Base64 & images', icon: ArrowLeftRight, end: true },
  { to: '/link-scanner', label: 'Link Scanner', sub: 'Offline lookalike checks', icon: ShieldCheck, end: true },
  { to: '/focus', label: 'Focus Mode', sub: 'Tasks & lock-safe timer', icon: Timer, end: true },
  { to: '/clips', label: 'Clip Inbox', sub: 'Pinned snippets & shares', icon: Clipboard, end: true },
  { to: '/catcher', label: 'Clipboard Catcher', sub: 'Auto-save & group links', icon: Radar, end: true },
  { to: '/downloader', label: 'Bulk Downloader', sub: 'MP4 / audio queue + SAF', icon: ArrowDownToLine, end: true },
  { to: '/offline-videos', label: 'Offline Videos', sub: 'Vertical swipe, no comments', icon: ListVideo, end: true },
  { to: '/code-generator', label: 'Code Generator', sub: 'QR, barcodes & dev data', icon: Braces, end: true },
  { to: '/phone', label: 'This Phone', sub: 'Device & storage inspector', icon: Smartphone, end: true },
  { to: '/download', label: 'Get Android APK', sub: 'GitHub Releases', icon: Download, end: true },
] as const;

const MOBILE_TABS = [
  { to: '/', label: 'Tools', icon: LayoutGrid, end: true },
  { to: '/music', label: 'Music', icon: Music2, end: false },
  { to: '/focus', label: 'Focus', icon: Timer, end: true },
  { to: '/clips', label: 'Clips', icon: Clipboard, end: true },
] as const;

const PAGE_TITLES: Array<[RegExp, { title: string; slot: string }]> = [
  [/^\/$/, { title: 'Tools', slot: '00 · TOOL BENCH' }],
  [/^\/documents/, { title: 'Documents', slot: '03 · DOCUMENTS' }],
  [/^\/convert/, { title: 'Quick Convert', slot: '04 · CONVERT' }],
  [/^\/link-scanner/, { title: 'Link Scanner', slot: '05 · LINK SCANNER' }],
  [/^\/focus/, { title: 'Focus Mode', slot: '06 · FOCUS' }],
  [/^\/clips/, { title: 'Clip Inbox', slot: '07 · CLIP INBOX' }],
  [/^\/catcher/, { title: 'Clipboard Catcher', slot: '08 · LINK CATCHER' }],
  [/^\/downloader/, { title: 'Bulk Downloader', slot: '09 · DOWNLOADER' }],
  [/^\/offline-videos/, { title: 'Offline Videos', slot: '10 · OFFLINE VIDEOS' }],
  [/^\/code-generator/, { title: 'Code Generator', slot: '11 · CODE GENERATOR' }],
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
  const { focus, focusRemainingMs } = useTools();
  const { bannerVisible, candidate, openDialog } = useUpdates();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  const locationRef = useRef(location);
  locationRef.current = location;
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  useEffect(() => {
    setDrawerOpen(false);
    if (!location.hash) mainRef.current?.scrollTo?.({ top: 0 });
  }, [location.pathname, location.search, location.hash]);

  useEffect(() => {
    if (!drawerOpen) return;
    const close = () => setDrawerOpen(false);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('stb:close-modal', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('stb:close-modal', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [drawerOpen]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let cancelled = false;
    let remove: (() => void) | undefined;
    void CapApp.addListener('backButton', ({ canGoBack }) => {
      if (document.querySelector('[data-modal-open="true"]')) {
        window.dispatchEvent(new CustomEvent('stb:close-modal'));
        return;
      }
      const path = locationRef.current.pathname;
      // Tools home is the Android back root; any deep-linked tool without in-app history returns home first.
      if (path === '/') {
        void CapApp.minimizeApp();
        return;
      }
      if (canGoBack) {
        window.history.back();
        return;
      }
      navigateRef.current('/', { replace: true });
    }).then((handle) => {
      if (cancelled) void handle.remove();
      else remove = () => void handle.remove();
    });
    return () => {
      cancelled = true;
      remove?.();
    };
  }, []);

  const current = PAGE_TITLES.find(([pattern]) => pattern.test(location.pathname))?.[1] ?? PAGE_TITLES[0][1];
  const isPlayer = location.pathname === '/music/player';
  const focusLive = focus.status === 'running';

  return (
    <div className={`app-shell ${isPlayer ? 'player-route' : ''}`}>
      <a className="skip-link" href="#main-content">Skip to content</a>

      <aside className="desktop-rail">
        <Link to="/" className="rail-brand" aria-label="Skulks Tool Box home"><StbWordmark /></Link>
        <span className="rail-label">UTILITY BENCH</span>
        <nav className="rail-nav" aria-label="Primary">
          {NAV_ITEMS.map(({ to, label, sub, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end} className={({ isActive }) => `rail-link ${isActive ? 'is-active' : ''}`}>
              <Icon size={18} />
              <span><strong>{label}</strong><small>{to === '/focus' && focusLive ? `Running · ${formatCountdown(focusRemainingMs)}` : sub}</small></span>
            </NavLink>
          ))}
          <NavLink to="/music/queue" className={({ isActive }) => `rail-link rail-sublink ${isActive ? 'is-active' : ''}`}>
            <ListMusic size={16} /><span><strong>Queue</strong></span>
          </NavLink>
        </nav>
        <div className="rail-spacer" />
        <div className="rail-boundary">
          <Wrench size={15} />
          <p>Offline-first utilities. v{version.versionName} adds only self-update install &amp; reboot tip-restore permissions.</p>
        </div>
        <nav className="rail-nav rail-bottom" aria-label="Toolbox">
          {bannerVisible && candidate && (
            <button type="button" className="rail-link rail-update-button" onClick={openDialog}>
              <ArrowUp size={18} /><span><strong>Update to v{candidate.versionName}</strong><small>New version available</small></span>
            </button>
          )}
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
            <div className="topbar-left">
              <button type="button" className="icon-button topbar-menu-btn" onClick={() => setDrawerOpen(true)} aria-label="Open toolbox menu">
                <Menu size={18} />
              </button>
              <Link to="/" className="mobile-brand-button" aria-label="Skulks Tool Box tools home">
                <StbWordmark />
              </Link>
            </div>
            <div className="topbar-actions">
              {bannerVisible && candidate && (
                <button type="button" className="topbar-update-chip" onClick={openDialog} aria-label={`Update STB to version ${candidate.versionName}`}>
                  <ArrowUp size={13} /> v{candidate.versionName}
                </button>
              )}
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
          {location.pathname === '/' && <DailyTipBanner />}
          <Outlet />
        </main>

        <MiniPlayer />

        {!isPlayer && (
          <nav className="mobile-tabbar" aria-label="Primary">
            {MOBILE_TABS.map(({ to, label, icon: Icon, end }) => (
              <NavLink key={to} to={to} end={end} className={({ isActive }) => `tab-link ${isActive ? 'is-active' : ''}`}>
                <span className="tab-icon-wrap">
                  <Icon size={20} />
                  {to === '/focus' && focusLive && <span className="tab-live-dot" aria-label="Focus timer running" />}
                </span>
                <span>{to === '/focus' && focusLive ? formatCountdown(focusRemainingMs) : label}</span>
              </NavLink>
            ))}
            <button type="button" className="tab-link" onClick={() => setDrawerOpen(true)} aria-label="More tools and phone inspector">
              <MoreHorizontal size={20} />
              <span>More</span>
            </button>
          </nav>
        )}
      </div>

      {drawerOpen && (
        <div className="drawer-backdrop" data-modal-open="true" onClick={() => setDrawerOpen(false)}>
          <aside className="mobile-drawer" role="dialog" aria-modal="true" aria-label="Toolbox menu" onClick={(event) => event.stopPropagation()}>
            <div className="drawer-header">
              <StbWordmark />
              <button type="button" className="icon-button" onClick={() => setDrawerOpen(false)} aria-label="Close menu"><X size={19} /></button>
            </div>
            <nav className="drawer-nav">
              {NAV_ITEMS.map(({ to, label, sub, icon: Icon, end }) => (
                <NavLink key={to} to={to} end={end} className={({ isActive }) => `drawer-link ${isActive ? 'is-active' : ''}`}>
                  <Icon size={19} />
                  <span>
                    <strong>{label}</strong>
                    <small>{to === '/focus' && focusLive ? `Running · ${formatCountdown(focusRemainingMs)}` : sub}</small>
                  </span>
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

      <UpdateDialog />

      {notice && (
        <div className={`toast toast-${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>
          <span>{notice.message}</span>
          <button type="button" className="icon-button" onClick={dismissNotice} aria-label="Dismiss notification"><X size={15} /></button>
        </div>
      )}
    </div>
  );
}

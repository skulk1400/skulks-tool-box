import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowUpRight, Download, Search, Star, X } from 'lucide-react';
import { formatCompactCount } from '../../music/lib/format';
import { useMusicData } from '../../music/state/MusicContext';
import { isNativeAndroidTools } from '../lib/io';
import { formatCountdown } from '../lib/focus';
import type { ToolCategory } from '../lib/usage';
import { CATEGORY_LABELS, mostOpenedTools, searchCatalog, TOOL_BY_ID, TOOL_CATALOG, type ToolDefinition } from '../catalog';
import { FavoriteStarButton } from '../components/ToolBits';
import { useTools } from '../state/ToolsContext';

const CATEGORY_ORDER: Array<ToolCategory | 'all'> = ['all', 'everyday', 'files', 'media', 'dev', 'safety', 'device'];

function isCategory(value: string | null): value is ToolCategory | 'all' {
  return value !== null && Object.prototype.hasOwnProperty.call(CATEGORY_LABELS, value);
}

export function ToolsHomePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const searchRef = useRef<HTMLInputElement>(null);
  const { usage, clips, focus, focusRemainingMs } = useTools();
  const { nativeAndroid, tracks } = useMusicData();
  const native = isNativeAndroidTools();

  const query = searchParams.get('q') ?? '';
  const categoryParam = searchParams.get('cat');
  const category: ToolCategory | 'all' = isCategory(categoryParam) ? categoryParam : 'all';
  const [localQuery, setLocalQuery] = useState(query);

  useEffect(() => setLocalQuery(query), [query]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      } else if (event.key === '/' && !typing && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        searchRef.current?.focus();
      } else if (event.key === 'Enter' && document.activeElement === searchRef.current) {
        const first = searchCatalog(localQuery, category, usage)[0];
        if (first && localQuery.trim()) void navigate(first.route);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [localQuery, category, usage, navigate]);

  const results = useMemo(() => searchCatalog(localQuery, category, usage), [localQuery, category, usage]);
  const favorites = useMemo(() => usage.favorites.map((id) => TOOL_BY_ID[id as keyof typeof TOOL_BY_ID]).filter(Boolean), [usage.favorites]);
  const mostOpened = useMemo(() => mostOpenedTools(usage, 4), [usage]);

  const setFilter = (nextQuery: string, nextCategory: ToolCategory | 'all') => {
    setLocalQuery(nextQuery);
    const next = new URLSearchParams();
    if (nextQuery.trim()) next.set('q', nextQuery);
    if (nextCategory !== 'all') next.set('cat', nextCategory);
    setSearchParams(next, { replace: true });
  };

  const pinnedClips = clips.filter((clip) => clip.pinned).length;
  const openTasksNote = focus.status === 'running'
    ? `${focus.phase === 'focus' ? 'Focus' : 'Break'} · ${formatCountdown(focusRemainingMs)}`
    : focus.status === 'paused'
      ? `Paused · ${formatCountdown(focusRemainingMs)}`
      : focus.status === 'completed'
        ? 'Break ready'
        : null;

  return (
    <div className="page tools-home-page">
      <section className="tools-hero">
        <div className="tools-hero-copy">
          <span className="eyebrow">SKULK&apos;S TOOL BOX · {native ? 'ANDROID NATIVE' : 'WEB BENCH'}</span>
          <h1>Small tools. <span className="text-accent">Big momentum.</span></h1>
          <p>Everyday utilities in one offline-first space — no account, no uploads.</p>
        </div>
        <label className="search-box tools-search">
          <Search size={17} />
          <input
            ref={searchRef}
            type="search"
            value={localQuery}
            placeholder="Search tools — csv, phishing, resize, timer…"
            aria-label="Search tools"
            onChange={(event) => setFilter(event.target.value, category)}
          />
          {localQuery ? (
            <button type="button" className="search-clear" onClick={() => { setFilter('', category); searchRef.current?.focus(); }} aria-label="Clear tool search">
              <X size={15} />
            </button>
          ) : (
            <kbd className="search-kbd" aria-hidden="true">Ctrl K</kbd>
          )}
        </label>
      </section>

      <div className="tools-status-strip" aria-label="Live toolbox status">
        <Link to="/focus" className={`live-pill ${focus.status === 'running' ? 'is-live' : ''}`}>
          <span className="pill-dot" />
          <strong>{openTasksNote ?? 'Focus ready'}</strong>
          <span>{focus.totalSessions > 0 ? `${focus.totalSessions} done` : `${focus.focusMinutes}/${focus.breakMinutes} min`}</span>
        </Link>
        <Link to="/clips" className="live-pill">
          <strong>Clips</strong>
          <span>{clips.length ? `${clips.length} saved${pinnedClips ? ` · ${pinnedClips} pinned` : ''}` : 'Inbox empty'}</span>
        </Link>
        <Link to={native ? '/music' : '/download'} className="live-pill">
          <strong>Music</strong>
          <span>{native ? (tracks.length ? `${tracks.length} tracks` : 'Scan phone') : 'Get Android APK'}</span>
          {!native && <Download size={13} />}
        </Link>
      </div>

      {!localQuery.trim() && favorites.length > 0 && (
        <section className="home-rail-section" aria-labelledby="fav-tools-heading">
          <div className="section-heading-inline">
            <h2 id="fav-tools-heading"><Star size={15} className="text-accent" /> Favorites</h2>
            <span className="field-hint">{favorites.length} pinned</span>
          </div>
          <div className="quick-tool-rail">
            {favorites.map((tool) => <QuickToolChip key={tool.id} tool={tool} opens={usage.entries[tool.id]?.opens ?? 0} />)}
          </div>
        </section>
      )}

      {!localQuery.trim() && mostOpened.length > 0 && (
        <section className="home-rail-section" aria-labelledby="most-tools-heading">
          <div className="section-heading-inline">
            <h2 id="most-tools-heading">Most opened</h2>
            <span className="field-hint">On this device</span>
          </div>
          <div className="quick-tool-rail">
            {mostOpened.map((tool) => <QuickToolChip key={tool.id} tool={tool} opens={usage.entries[tool.id]?.opens ?? 0} />)}
          </div>
        </section>
      )}

      <div className="tools-filter-bar">
        <div className="segmented segmented-scroll" role="tablist" aria-label="Tool categories">
          {CATEGORY_ORDER.map((cat) => {
            const count = cat === 'all' ? TOOL_CATALOG.length : TOOL_CATALOG.filter((t) => t.category === cat).length;
            return (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={category === cat}
                className={category === cat ? 'is-active' : ''}
                onClick={() => setFilter(localQuery, cat)}
              >
                {CATEGORY_LABELS[cat]} <small>{count}</small>
              </button>
            );
          })}
        </div>
        {localQuery.trim() && <span className="field-hint">{results.length} match{results.length === 1 ? '' : 'es'}</span>}
      </div>

      {results.length ? (
        <section className="tool-launcher-grid" aria-label="Tools">
          {results.map((tool) => (
            <ToolCard
              key={tool.id}
              tool={tool}
              opens={usage.entries[tool.id]?.opens ?? 0}
              badge={toolBadge(tool.id, { native, nativeAndroid, clipsCount: clips.length, focusRunning: focus.status === 'running', focusRemainingMs })}
            />
          ))}
        </section>
      ) : (
        <div className="empty-state">
          <Search size={24} className="muted-icon" />
          <h2>No tool matches “{localQuery}”</h2>
          <p>Try “json”, “link”, “resize”, “timer”, “notes” or clear the category filter.</p>
          <div className="empty-actions">
            <button type="button" className="button button-secondary button-small" onClick={() => setFilter('', 'all')}>Show all tools</button>
          </div>
        </div>
      )}

      <details className="bench-note">
        <summary>How this bench works</summary>
        <div className="bench-note-body">
          <p><strong>Local-first:</strong> converters, notes, tasks and clips run on-device. Link Scanner inspects structure offline and never uploads or follows your link.</p>
          <p><strong>Honest ports:</strong> Clip Inbox saves on tap or Android Share → STB, never by watching your clipboard in the background. Android saves use the system file picker, so these tools add zero storage or clipboard permissions.</p>
        </div>
      </details>
    </div>
  );
}

function QuickToolChip({ tool, opens }: { tool: ToolDefinition; opens: number }) {
  const Icon = tool.icon;
  return (
    <Link to={tool.route} className="quick-tool-chip">
      <span className="quick-tool-icon"><Icon size={16} /></span>
      <span className="quick-tool-text">
        <strong>{tool.name}</strong>
        <small>{opens > 0 ? `Opened ${formatCompactCount(opens)}×` : 'Pinned'}</small>
      </span>
      <ArrowUpRight size={14} className="muted-icon" />
    </Link>
  );
}

function ToolCard({ tool, opens, badge }: { tool: ToolDefinition; opens: number; badge: string }) {
  const Icon = tool.icon;
  return (
    <Link to={tool.route} className="launcher-card">
      <div className="launcher-card-top">
        <span className="tool-icon-tile small"><Icon size={18} /></span>
        <FavoriteStarButton id={tool.id} />
      </div>
      <div className="launcher-card-copy">
        <h2>{tool.name}</h2>
        <p>{tool.summary}</p>
      </div>
      <div className="launcher-card-foot">
        <span className="card-chip">{badge}</span>
        <span className="opens-count">{opens > 0 ? `Opened ${formatCompactCount(opens)}×` : CATEGORY_LABELS[tool.category]}</span>
      </div>
    </Link>
  );
}

function toolBadge(
  id: ToolDefinition['id'],
  ctx: { native: boolean; nativeAndroid: boolean; clipsCount: number; focusRunning: boolean; focusRemainingMs: number },
): string {
  switch (id) {
    case 'focus': return ctx.focusRunning ? formatCountdown(ctx.focusRemainingMs) : 'Timer + tasks';
    case 'clips': return ctx.clipsCount ? `${ctx.clipsCount} saved` : 'Tap / Share';
    case 'music': return ctx.nativeAndroid ? 'Media3 native' : 'Web Audio';
    case 'phone': return ctx.native ? 'Native report' : 'Browser probe';
    default: return 'Local only';
  }
}

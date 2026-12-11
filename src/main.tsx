import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './app/AppShell';
import { AppSettingsProvider } from './app/settings';
import { StbWordmark } from './brand/StbLogo';
import { MusicProvider } from './features/music/state/MusicContext';
import { MusicPage } from './features/music/pages/MusicPage';
import { CollectionPage } from './features/music/pages/CollectionPage';
import { NowPlayingPage } from './features/music/pages/NowPlayingPage';
import { QueuePage } from './features/music/pages/QueuePage';
import { ThisPhonePage } from './features/phone/pages/ThisPhonePage';
import { ToolsProvider } from './features/tools/state/ToolsContext';
import { UpdateProvider } from './features/updates/state/UpdateContext';
import { TipsProvider } from './features/tips/state/TipsContext';
import { DownloaderProvider } from './features/downloader/state/DownloaderContext';
import { ToolsHomePage } from './features/tools/pages/ToolsHomePage';
import { DownloadPage } from './pages/DownloadPage';
import { SettingsPage } from './pages/SettingsPage';
import './styles.css';

const DocumentsPage = lazy(() => import('./features/tools/pages/DocumentsPage').then((m) => ({ default: m.DocumentsPage })));
const ConvertPage = lazy(() => import('./features/tools/pages/ConvertPage').then((m) => ({ default: m.ConvertPage })));
const LinkScannerPage = lazy(() => import('./features/tools/pages/LinkScannerPage').then((m) => ({ default: m.LinkScannerPage })));
const FocusPage = lazy(() => import('./features/tools/pages/FocusPage').then((m) => ({ default: m.FocusPage })));
const CatcherPage = lazy(() => import('./features/downloader/pages/CatcherPage').then((m) => ({ default: m.CatcherPage })));
const DownloaderPage = lazy(() => import('./features/downloader/pages/DownloaderPage').then((m) => ({ default: m.DownloaderPage })));
const OfflineVideosPage = lazy(() => import('./features/downloader/pages/OfflineVideosPage').then((m) => ({ default: m.OfflineVideosPage })));
const CodeGeneratorPage = lazy(() => import('./features/tools/pages/CodeGeneratorPage').then((m) => ({ default: m.CodeGeneratorPage })));
const ClipInboxPage = lazy(() => import('./features/tools/pages/ClipInboxPage').then((m) => ({ default: m.ClipInboxPage })));

function ToolChunkFallback() {
  return (
    <div className="page-loading" role="status">
      <StbWordmark />
      <p>Opening tool…</p>
    </div>
  );
}

function LazyTool({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={<ToolChunkFallback />}>{children}</Suspense>;
}

function NotFoundPage() {
  return (
    <div className="page narrow-page not-found">
      <StbWordmark />
      <span className="eyebrow">EMPTY SLOT · 404</span>
      <h1>No tool in that slot.</h1>
      <p>The route may belong to a later STB module or an old link.</p>
      <div className="button-row">
        <Link to="/" className="button button-primary">Open Tools</Link>
        <Link to="/music" className="button button-secondary">STB Music</Link>
      </div>
    </div>
  );
}

function App() {
  return (
    <StrictMode>
      <AppSettingsProvider>
        <MusicProvider>
          <BrowserRouter>
            <ToolsProvider>
              <UpdateProvider>
              <TipsProvider>
              <DownloaderProvider>
              <Routes>
                <Route element={<AppShell />}>
                  <Route index element={<ToolsHomePage />} />
                  <Route path="/tools" element={<Navigate to="/" replace />} />
                  <Route path="/documents" element={<LazyTool><DocumentsPage /></LazyTool>} />
                  <Route path="/convert" element={<LazyTool><ConvertPage /></LazyTool>} />
                  <Route path="/link-scanner" element={<LazyTool><LinkScannerPage /></LazyTool>} />
                  <Route path="/focus" element={<LazyTool><FocusPage /></LazyTool>} />
                  <Route path="/clips" element={<LazyTool><ClipInboxPage /></LazyTool>} />
                  <Route path="/catcher" element={<LazyTool><CatcherPage /></LazyTool>} />
                  <Route path="/downloader" element={<LazyTool><DownloaderPage /></LazyTool>} />
                  <Route path="/offline-videos" element={<LazyTool><OfflineVideosPage /></LazyTool>} />
                  <Route path="/code-generator" element={<LazyTool><CodeGeneratorPage /></LazyTool>} />
                  <Route path="/music" element={<MusicPage />} />
                  <Route path="/music/player" element={<NowPlayingPage />} />
                  <Route path="/music/queue" element={<QueuePage />} />
                  <Route path="/music/album/:key" element={<CollectionPage kind="album" />} />
                  <Route path="/music/artist/:key" element={<CollectionPage kind="artist" />} />
                  <Route path="/music/playlist/:key" element={<CollectionPage kind="playlist" />} />
                  <Route path="/phone" element={<ThisPhonePage />} />
                  <Route path="/download" element={<DownloadPage />} />
                  <Route path="/settings" element={<SettingsPage />} />
                  <Route path="*" element={<NotFoundPage />} />
                </Route>
              </Routes>
              </DownloaderProvider>
              </TipsProvider>
              </UpdateProvider>
            </ToolsProvider>
          </BrowserRouter>
        </MusicProvider>
      </AppSettingsProvider>
    </StrictMode>
  );
}

createRoot(document.getElementById('root')!).render(<App />);

// Only register the shell worker on production HTTPS/localhost web builds—never inside Capacitor's local origin.
if (import.meta.env.PROD && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}

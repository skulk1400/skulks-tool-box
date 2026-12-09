import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './app/AppShell';
import { AppSettingsProvider } from './app/settings';
import { MusicProvider } from './features/music/state/MusicContext';
import { MusicPage } from './features/music/pages/MusicPage';
import { CollectionPage } from './features/music/pages/CollectionPage';
import { NowPlayingPage } from './features/music/pages/NowPlayingPage';
import { QueuePage } from './features/music/pages/QueuePage';
import { ThisPhonePage } from './features/phone/pages/ThisPhonePage';
import { DownloadPage } from './pages/DownloadPage';
import { SettingsPage } from './pages/SettingsPage';
import { StbWordmark } from './brand/StbLogo';
import { Link } from 'react-router-dom';
import './styles.css';

function NotFoundPage() {
  return (
    <div className="page narrow-page not-found">
      <StbWordmark />
      <span className="eyebrow">EMPTY SLOT · 404</span>
      <h1>No tool in that slot.</h1>
      <p>The route may belong to a later STB module or an old link.</p>
      <Link to="/music" className="button button-primary">Open STB Music</Link>
    </div>
  );
}

function App() {
  return (
    <StrictMode>
      <AppSettingsProvider>
        <MusicProvider>
          <BrowserRouter>
            <Routes>
              <Route element={<AppShell />}>
                <Route index element={<Navigate to="/music" replace />} />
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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowDownToLine, Film, Music, Pause, Play, Share2, Trash2, Volume2, VolumeX } from 'lucide-react';
import { ToolHeader } from '../../tools/components/ToolBits';
import { EmptyState } from '../../../components/Controls';
import { useMusicData } from '../../music/state/MusicContext';
import { isNativeDownloaderAvailable, StbDownloaderNative } from '../native/StbDownloaderPlugin';
import { buildOfflineAudio, buildOfflineFeed, type DownloadTask } from '../lib/downloadCore';
import { MEDIA_DOMAIN_TABS, type MediaDomainTab } from '../../tools/lib/linkDomains';
import { useDownloader } from '../state/DownloaderContext';

function OfflineSlide({
  task,
  active,
  muted,
  onToggleMute,
  onDelete,
  registerVideo,
}: {
  task: DownloadTask;
  active: boolean;
  muted: boolean;
  onToggleMute: () => void;
  onDelete: () => void;
  registerVideo: (id: string, el: HTMLVideoElement | null) => void;
}) {
  const { resolvePlayableUrl } = useDownloader();
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (!active && !src) return;
    let cancelled = false;
    void resolvePlayableUrl(task).then((url) => {
      if (cancelled) return;
      if (url) setSrc(url);
      else setFailed(true);
    });
    return () => { cancelled = true; };
  }, [active, resolvePlayableUrl, src, task]);

  return (
    <section className={`reel-slide ${active ? 'is-active' : ''}`} data-task-id={task.id} aria-label={task.title}>
      {src ? (
        <video
          ref={(el) => registerVideo(task.id, el)}
          className="reel-video"
          src={src}
          playsInline
          loop
          muted={muted}
          preload="metadata"
          onPlay={() => setPaused(false)}
          onPause={() => setPaused(true)}
          onClick={(e) => {
            const video = e.currentTarget;
            if (video.paused) void video.play().catch(() => undefined);
            else video.pause();
          }}
        />
      ) : (
        <div className="reel-placeholder">
          <Film size={34} />
          <p>{failed ? 'File missing — re-download from the original link.' : 'Loading offline video…'}</p>
        </div>
      )}
      {active && paused && src && <span className="reel-paused-badge"><Play size={26} fill="currentColor" /></span>}
      <div className="reel-gradient" aria-hidden="true" />
      <div className="reel-meta">
        <span className={`reel-domain group-${task.group}`}>{task.domainLabel}</span>
        <h2>{task.title}</h2>
        <small>Offline · .{task.outputExt} · no comments, no feed tracking</small>
      </div>
      <div className="reel-rail">
        <button type="button" className="reel-rail-btn" onClick={onToggleMute} aria-label={muted ? 'Unmute' : 'Mute'}>
          {muted ? <VolumeX size={21} /> : <Volume2 size={21} />}
        </button>
        <button
          type="button"
          className="reel-rail-btn"
          aria-label="Share video"
          onClick={() => {
            if (isNativeDownloaderAvailable()) void StbDownloaderNative.shareDownload({ taskId: task.id }).catch(() => undefined);
          }}
          disabled={!isNativeDownloaderAvailable()}
          title={isNativeDownloaderAvailable() ? 'Share' : 'Sharing saved videos uses the Android app'}
        >
          <Share2 size={21} />
        </button>
        <button type="button" className="reel-rail-btn" onClick={onDelete} aria-label="Delete offline video"><Trash2 size={20} /></button>
      </div>
    </section>
  );
}

export function OfflineVideosPage() {
  const { tasks, removeTask, resolvePlayableUrl } = useDownloader();
  const { notify } = useMusicData();
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState<MediaDomainTab>('all');
  const [view, setView] = useState<'videos' | 'audio'>('videos');
  const [muted, setMuted] = useState(true);
  const [activeId, setActiveId] = useState<string | null>(null);
  const feed = useMemo(() => buildOfflineFeed(tasks, tab), [tasks, tab]);
  const audio = useMemo(() => buildOfflineAudio(tasks), [tasks]);
  const feedRef = useRef<HTMLDivElement>(null);
  const videosRef = useRef(new Map<string, HTMLVideoElement>());
  const requestedPlay = useRef<string | null>(null);

  const registerVideo = useCallback((id: string, el: HTMLVideoElement | null) => {
    if (el) videosRef.current.set(id, el);
    else videosRef.current.delete(id);
  }, []);

  // Autoplay only the snapped, centered slide; pause everything else (vertical TikTok/Reel-style, offline).
  useEffect(() => {
    const root = feedRef.current;
    if (!root || !feed.length) return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.taskId;
        if (!id) continue;
        if (entry.intersectionRatio >= 0.6) {
          setActiveId(id);
          videosRef.current.forEach((video, vid) => {
            if (vid === id) void video.play().catch(() => undefined);
            else { video.pause(); video.currentTime = 0; }
          });
        }
      }
    }, { root, threshold: [0.6] });
    root.querySelectorAll('.reel-slide').forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [feed]);

  useEffect(() => {
    videosRef.current.forEach((v) => { v.muted = muted; });
  }, [muted]);

  // Deep link ?play=<taskId> from the Downloader.
  useEffect(() => {
    const target = searchParams.get('play');
    if (!target || requestedPlay.current === target || !feed.length) return;
    const found = feed.find((t) => t.id === target);
    if (!found) return;
    requestedPlay.current = target;
    setTab('all');
    window.setTimeout(() => {
      feedRef.current?.querySelector(`[data-task-id="${CSS.escape(target)}"]`)?.scrollIntoView({ behavior: 'smooth' });
    }, 80);
  }, [feed, searchParams]);

  const [audioUrls, setAudioUrls] = useState<Record<string, string>>({});
  const loadAudio = async (task: DownloadTask) => {
    if (audioUrls[task.id]) return;
    const url = await resolvePlayableUrl(task);
    if (url) setAudioUrls((prev) => ({ ...prev, [task.id]: url }));
    else notify('Audio file is missing from offline storage.', 'warning');
  };

  return (
    <div className="page offline-videos-page">
      <ToolHeader id="offline-videos" chip={`${feed.length} video${feed.length === 1 ? '' : 's'} · ${audio.length} audio`} chipTone="accent" />

      <div className="offline-view-bar">
        <div className="segmented">
          <button type="button" className={view === 'videos' ? 'is-active' : ''} onClick={() => setView('videos')}><Film size={14} /> Videos</button>
          <button type="button" className={view === 'audio' ? 'is-active' : ''} onClick={() => setView('audio')}><Music size={14} /> Audio</button>
        </div>
        {view === 'videos' && (
          <div className="segmented-scroll">
            <div className="segmented">
              {MEDIA_DOMAIN_TABS.map((t) => (
                <button key={t.id} type="button" className={tab === t.id ? 'is-active' : ''} onClick={() => setTab(t.id)}>{t.label}</button>
              ))}
            </div>
          </div>
        )}
      </div>

      {view === 'videos' ? (
        feed.length === 0 ? (
          <EmptyState
            icon={<Film size={28} />}
            title="No offline videos here yet"
            description="Finish an MP4 download and it appears in this vertical swipe player — fully offline, no comments."
          >
            <Link to="/catcher" className="button button-primary"><ArrowDownToLine size={15} /> Catch links</Link>
          </EmptyState>
        ) : (
          <div ref={feedRef} className="reel-feed" aria-label="Offline vertical video feed">
            {feed.map((task, index) => (
              <OfflineSlide
                key={task.id}
                task={task}
                active={activeId ? activeId === task.id : index === 0}
                muted={muted}
                onToggleMute={() => setMuted((m) => !m)}
                onDelete={() => { void removeTask(task.id); notify('Removed from Offline Videos.', 'info'); }}
                registerVideo={registerVideo}
              />
            ))}
          </div>
        )
      ) : (
        audio.length === 0 ? (
          <EmptyState icon={<Music size={28} />} title="No offline audio yet" description="Choose Audio on a queued link; MP3 links stay MP3 and video links extract lossless M4A." />
        ) : (
          <div className="offline-audio-list">
            {audio.map((task) => (
              <article key={task.id} className="caught-row">
                <span className={`domain-dot group-${task.group}`} />
                <div className="caught-main">
                  <strong>{task.title}</strong>
                  <small>{task.domainLabel} · .{task.outputExt}</small>
                  {audioUrls[task.id] ? (
                    <audio controls src={audioUrls[task.id]} preload="metadata" style={{ width: '100%', marginTop: 6 }} />
                  ) : (
                    <button type="button" className="text-link" onClick={() => void loadAudio(task)}><Play size={13} /> Load & play offline</button>
                  )}
                </div>
                <div className="caught-actions">
                  {isNativeDownloaderAvailable() && (
                    <button type="button" className="icon-button" aria-label={`Share ${task.title}`} onClick={() => void StbDownloaderNative.shareDownload({ taskId: task.id })}><Share2 size={16} /></button>
                  )}
                  <button type="button" className="icon-button" aria-label={`Delete ${task.title}`} onClick={() => void removeTask(task.id)}><Trash2 size={16} /></button>
                </div>
              </article>
            ))}
          </div>
        )
      )}
      <p className="offline-hint"><Pause size={11} /> Tap a video to pause · swipe up/down for the next download</p>
    </div>
  );
}

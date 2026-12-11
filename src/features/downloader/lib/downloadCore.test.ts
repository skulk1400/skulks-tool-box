import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DOWNLOADER_SETTINGS,
  buildOfflineFeed,
  catchLinksFromText,
  caughtLinkFromUrl,
  createTaskFromLink,
  evaluateDownloadGuards,
  resolveOutputPlan,
  sanitizeDownloaderSettings,
  sanitizeTasks,
  taskFileName,
} from './downloadCore';

const NOW = Date.UTC(2026, 11, 11, 10, 0, 0);

describe('Clipboard Catcher -> deduped, domain-grouped inbox', () => {
  it('catches multiple links from chat text, groups them and dedupes tracking variants', () => {
    const text = 'A https://vm.tiktok.com/ZM8x/ and https://www.youtube.com/watch?v=abc&si=share plus https://m.youtube.com/watch?v=abc';
    const first = catchLinksFromText([], text, 'clipboard', NOW);
    expect(first.added).toHaveLength(2);
    expect(first.duplicates).toBe(1);
    expect(first.added.map((l) => l.group)).toEqual(['tiktok', 'youtube']);
    const again = catchLinksFromText(first.links, text, 'clipboard', NOW + 5000);
    expect(again.added).toHaveLength(0);
    expect(again.duplicates).toBe(3); // all three pasted URLs (both YouTube tracking variants included) are already known
    expect(again.links).toHaveLength(2);
  });

  it('honestly marks social watch pages as needing the ported extractor while direct media is queueable', () => {
    const social = caughtLinkFromUrl('https://www.tiktok.com/@creator/video/735123456', 'share', NOW)!;
    const direct = caughtLinkFromUrl('https://cdn.example.com/clips/dance.MP4?sig=1', 'paste', NOW)!;
    const socialTask = createTaskFromLink(social, 'mp4', NOW);
    const directTask = createTaskFromLink(direct, 'mp4', NOW);
    expect(socialTask.status).toBe('needs-extractor');
    expect(socialTask.error).toMatch(/Electron/);
    expect(directTask.status).toBe('queued');
    expect(directTask.outputExt).toBe('mp4');
  });

  it('never fakes MP3: real MP3 stays mp3, video sources extract lossless M4A audio', () => {
    expect(resolveOutputPlan({ extension: 'mp3', kind: 'audio' }, 'audio')).toEqual({ outputExt: 'mp3', audioOnly: true });
    expect(resolveOutputPlan({ extension: 'mp4', kind: 'video' }, 'audio')).toEqual({ outputExt: 'm4a', audioOnly: true });
    expect(resolveOutputPlan({ extension: null, kind: 'page' }, 'audio').outputExt).toBe('m4a');
    const mp3Link = caughtLinkFromUrl('https://files.example.org/Mixtape.mp3', 'manual', NOW)!;
    const t = createTaskFromLink(mp3Link, 'audio', NOW);
    expect(t.outputExt).toBe('mp3');
    expect(taskFileName(t)).toMatch(/Mixtape.*\.mp3$/);
  });
});

describe('download guards & offline feed', () => {
  it('enforces online, Wi-Fi-only, charging-only, per-file cap and free-storage guard', () => {
    const s = { ...DEFAULT_DOWNLOADER_SETTINGS, autoDownload: true, wifiOnly: true, chargingOnly: true, minFreeMb: 512, maxFileMb: 100 };
    const ok = evaluateDownloadGuards(s, { online: true, onWifi: true, metered: false, charging: true, freeBytes: 2 * 1024 ** 3, expectedBytes: 20 * 1024 ** 2 }, 'auto');
    expect(ok.allowed).toBe(true);
    expect(evaluateDownloadGuards(s, { online: false, onWifi: true, metered: false, charging: true, freeBytes: null }, 'auto').allowed).toBe(false);
    expect(evaluateDownloadGuards(s, { online: true, onWifi: false, metered: true, charging: true, freeBytes: null }, 'auto').reasons.join(' ')).toMatch(/Wi-Fi only/);
    expect(evaluateDownloadGuards(s, { online: true, onWifi: true, metered: false, charging: false, freeBytes: null }, 'auto').reasons.join(' ')).toMatch(/charging/);
    expect(evaluateDownloadGuards(s, { online: true, onWifi: true, metered: false, charging: true, freeBytes: 100 * 1024 ** 2 }, 'manual').reasons.join(' ')).toMatch(/Storage guard/);
    expect(evaluateDownloadGuards(s, { online: true, onWifi: true, metered: false, charging: true, freeBytes: 2 * 1024 ** 3, expectedBytes: 200 * 1024 ** 2 }, 'auto').reasons.join(' ')).toMatch(/per-file limit/);
    // Manual tap overrides wifi/charging waits but not offline/storage.
    const manual = evaluateDownloadGuards(s, { online: true, onWifi: false, metered: true, charging: false, freeBytes: 2 * 1024 ** 3 }, 'manual');
    expect(manual.allowed).toBe(true);
  });

  it('builds a domain-filtered vertical offline feed of finished videos only', () => {
    const mk = (id: string, group: 'tiktok' | 'youtube', audioOnly: boolean, status: 'done' | 'downloading', finishedAt: number) => ({
      ...createTaskFromLink(caughtLinkFromUrl('https://cdn.example.com/v.mp4', 'manual', NOW)!, 'mp4', NOW),
      id, group, audioOnly, status, finishedAt, localRef: '/data/lib/1.mp4',
    });
    const tasks = [
      mk('a', 'tiktok', false, 'done', 100),
      mk('b', 'youtube', false, 'done', 300),
      mk('c', 'tiktok', true, 'done', 400),
      mk('d', 'tiktok', false, 'downloading', 500),
    ];
    expect(buildOfflineFeed(tasks, 'all').map((t) => t.id)).toEqual(['b', 'a']);
    expect(buildOfflineFeed(tasks, 'tiktok').map((t) => t.id)).toEqual(['a']);
  });

  it('sanitizes persisted settings/tasks and strips active downloads back to a resumable state', () => {
    expect(sanitizeDownloaderSettings({ minFreeMb: -5, destination: { kind: 'saf', treeUri: 'file:///etc' } }).destination.kind).toBe('stb-library');
    const clean = sanitizeTasks([{ id: 'x', url: 'https://cdn.example.com/v.mp4', status: 'downloading', progress: 2 }]);
    expect(clean[0]?.progress).toBe(1);
    expect(sanitizeTasks([{ id: 'bad', url: 'javascript:alert(1)' }])).toEqual([]);
  });
});

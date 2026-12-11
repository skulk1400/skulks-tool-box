import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import version from '../../stb.version.json';

const root = resolve(__dirname, '../..');
const read = (rel: string) => readFileSync(resolve(root, rel), 'utf8');

describe('0008 release pipeline & native wiring guardrails', () => {
  it('injects fork-safe VITE_STB_GITHUB_REPO into both web and Android CI builds', () => {
    for (const wf of ['.github/workflows/web-verify.yml', '.github/workflows/android-release.yml']) {
      const text = read(wf);
      expect(text).toContain('VITE_STB_GITHUB_REPO: ${{ github.repository }}');
    }
  });

  it('accepts only the schema-valid CI-owned feed (placeholder before first release, CI-written afterwards) and never lets it run ahead of stb.version.json', () => {
    const feed = JSON.parse(read('public/releases.json')) as {
      appId: string;
      github: { configured: boolean; owner: string };
      latest: { versionCode: number; publishedAt: string | null };
    };
    expect(feed.appId).toBe('ke.skulks.toolbox');
    if (feed.github.configured) {
      // Written by scripts/release-manifest.mjs during a published Android run + [skip ci] commit.
      expect(feed.github.owner).not.toContain('YOUR_');
      expect(feed.latest.publishedAt).toBeTruthy();
    } else {
      expect(feed.github.owner).toBe('YOUR_GITHUB_USERNAME');
    }
    expect(Number.isInteger(feed.latest.versionCode)).toBe(true);
    expect(feed.latest.versionCode).toBeLessThanOrEqual(version.versionCode);
  });

  it('declares self-update + downloader native contracts, FileProvider paths and plugin registration', () => {
    const manifest = read('android/app/src/main/AndroidManifest.xml');
    expect(manifest).toContain('android.permission.REQUEST_INSTALL_PACKAGES');
    expect(manifest).toContain('android.permission.POST_NOTIFICATIONS');
    expect(manifest).not.toContain('READ_CLIPBOARD_IN_BACKGROUND');
    expect(manifest).toContain('android.permission.SCHEDULE_EXACT_ALARM" tools:node="remove"');
    expect(manifest).toContain('android.permission.USE_EXACT_ALARM" tools:node="remove"');
    const paths = read('android/app/src/main/res/xml/file_paths.xml');
    expect(paths).toContain('path="updates/"');
    expect(paths).toContain('path="library/"');
    expect(paths).toContain('path="playback/"');
    const main = read('android/app/src/main/java/ke/skulks/toolbox/MainActivity.java');
    expect(main).toContain('registerPlugin(StbDownloaderPlugin.class);');
    const engine = read('android/app/src/main/java/ke/skulks/toolbox/StbDownloaderPlugin.java');
    expect(engine).toContain('DownloadManager');
    expect(engine).not.toContain('setDestinationInExternalPublicDir'); // app-scoped staging: no broad storage permission
  });

  it('aligns service-worker shell version + precached routes with stb.version.json and main.tsx routes', () => {
    const sw = read('public/sw.js');
    expect(sw).toContain(`stb-shell-v${version.versionName}-`);
    const routes = read('src/main.tsx');
    for (const route of ['/catcher', '/downloader', '/offline-videos', '/code-generator', '/clips', '/focus']) {
      expect(sw).toContain(`'${route}'`);
      expect(routes).toContain(`path="${route}"`);
    }
    expect(version.versionName).toBe('0.2.0');
    expect(version.versionCode).toBe(3);
  });

  it('guards honest product boundaries (no fake MP3 rename, no background clipboard polling)', () => {
    const core = read('src/features/downloader/lib/downloadCore.ts');
    expect(core).toContain("return { outputExt: 'm4a', audioOnly: true };");
    expect(core).toContain('AUDIO_CONTAINER_NOTE');
    const ctx = read('src/features/downloader/state/DownloaderContext.tsx');
    expect(ctx).not.toMatch(/setInterval\([^)]*captureForegroundClipboard/);
    expect(ctx).toContain("appStateChange");
  });
});

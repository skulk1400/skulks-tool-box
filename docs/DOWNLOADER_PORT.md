# Porting your Electron downloader into STB (`0008` → `0008b`/extractor drop-in)

`stb-update-0008` ships the **complete built-in engine** for direct, permitted media links
(`.mp4`, `.webm`, `.mov`, `.mp3`, `.m4a`, CDN streams such as `googlevideo.com/videoplayback` or
signed CDN URLs), the Clipboard Catcher, domain grouping, SAF folder export, background
`DownloadManager` execution, lossless MP4→M4A audio extraction, and the Offline Videos vertical player.

TikTok / YouTube / Instagram **watch-page URLs** are intentionally marked **`needs-extractor`** instead
of pretending a generic hosted API works. They are wired to be filled by **your Electron downloader's
resolver logic**, which you asked to port rather than replace.

## What to upload (zip these files only)

From your Electron project, include **source only** — **never** `node_modules/`, `dist/`, `out/`,
cookies, `Cookies.txt`, session files, API keys, `.env`, or login tokens:

1. `package.json` — so we can see exactly which resolver libraries you use
   (e.g. `ytdl-core`, `@distube/ytdl-core`, `yt-dlp-exec`, `tiktok-scraper`, `instaloader`,
   custom `axios`/`got`/`undici` calls, or an embedded `yt-dlp`/`ffmpeg` binary path).
2. The **main-process** file(s) that turn a pasted URL into a direct stream URL / file
   (often `main.js`, `main.ts`, `electron/main.*`, `ipcMain.handle('download'…)` handlers).
3. Any `preload.*` / helper modules those handlers import for **format selection, headers,
   quality labels, filename templating, or merging audio+video**.
4. A short note of which sites currently work for you (TikTok / Reels / Shorts / YouTube MP3).

## How it plugs into STB (already prepared)

- **Shared contract:** `CaughtLink` / `DownloadTask` in `src/features/downloader/lib/downloadCore.ts`.
  `createTaskFromLink()` currently sets `status: 'needs-extractor'` when
  `link.extractorRequired && !link.direct`.
- **Domain routing:** `src/features/tools/lib/linkDomains.ts` already separates
  `tiktok`, `youtube`, `instagram`, and each other registrable domain, suffix-safely.
- **Execution hand-off:** your resolver returns `{ directUrl, title, ext, headers?, durationSec? }`.
  STB then hands `directUrl` to the existing `StbDownloaderPlugin.startDownload()` (Android) or
  `fetchDirectToWebLibrary()` (web), so **queueing, Wi-Fi/charging/storage guards, SAF export,
  cancellation, MP4→M4A audio, and Offline Videos all keep working unchanged**.
- **If your Electron app shells out to `yt-dlp`/`ffmpeg`:** Android cannot run Windows/macOS
  binaries. We will port the same extractor configuration to an Android-bundled, license-disclosed,
  SHA-256-verified component (yt-dlp via a Chaquopy/Python or native build, or your JS resolver in a
  Web Worker where pure-JS), with size/ABI/license disclosure before download — matching your
  "automatic component download, or official link fallback" requirement.

## Hard boundaries (unchanged)

- No DRM-protected content, private/login-walled videos, cookie theft, or Play Protect bypass.
- Only download media you own or have permission to save; respect each site's terms and copyright.
- Nothing is silently uploaded: resolution happens on-device or via the site's public endpoints your
  Electron code already calls.

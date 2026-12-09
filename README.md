# Skulks Tool Box (STB)

One editable **React + TypeScript + Vite + Capacitor 9** codebase for:

- **Android APK** (`ke.skulks.toolbox`, `0.1.0` / `versionCode 1`, Android 8.0+ / API 26) built from the included native project in `android/`.
- **Web app on Vercel** with SPA routing, offline shell service worker, and a **`/download`** page fed by versioned **GitHub Releases** metadata (`public/releases.json`).
- **Windows + VS Code + PowerShell workflow** with visible source files, checked-in `.vscode/tasks.json`, safe update ZIPs (`scripts/apply-update.ps1`), and repeatable APK builds (`scripts/build-apk.ps1`).

Visual system: **Foundry** — matte graphite surfaces, steel hairline dividers, a single toolbox accent (`#f2a900` default; cyan and lime alternates in Settings), no UI gradients, and a custom toolbox + 3-slot EQ mark.

## Modules

| Module | Route | What is in this build |
| --- | --- | --- |
| **01 · Music** | `/music`, `/music/player`, `/music/queue`, `/music/album/:key`, `/music/artist/:key`, `/music/playlist/:key` | Local-first player: browser file/folder import (IndexedDB) + Android MediaStore scan & SAF file/folder picking, ID3v1/v2.2–2.4 / FLAC Vorbis / MP4 `ilst` tags & artwork, search/filter/sort, albums & artists, playlists, Liked, play counts & recents, queue editor / Play next / save queue as playlist, shuffle & repeat, native gapless handoff + 0–12 s crossfade (linear / equal-power / smooth), 10-band EQ (32 Hz–16 kHz, ±12 dB) + 13 presets + preamp / auto-headroom / bass / limiter*, 0.75–1.5× speed, seek, sleep timer, session persistence, JSON backup/restore, and Android foreground `MediaSessionService` with notification, lock-screen, audio-focus and headset controls. |
| **02 · This Phone** | `/phone` | Read-only storage, Android/OEM flavor, API/security patch/build, device identity, SoC/RAM/battery/display/refresh/HDR, Camera2 specs where exposed, hardware/network features, JSON export (never IMEI, phone number, serial, ICCID or MAC), and real Android system-settings deep links with OEM fallbacks. Browser view reports only browser-exposed values. |
| **Get Android APK** | `/download` | Reads `/releases.json` with revalidation; shows version, `versionCode`, min Android, size, release notes, SHA-256 and a PowerShell hash check once a signed release is published. |
| **Settings & About** | `/settings` | Accent (amber/cyan/lime), compact density, reduced motion, Music scan filter defaults, backup/restore entry points, storage/cache maintenance, version & architecture notes. |

\* Web uses a `DynamicsCompressorNode` safety limiter; Android caps positive preamp at 0 dB and reports hardware EQ/bass capabilities honestly (`limiter: false`). **STB plays local/user-imported files only** — it never accesses Spotify’s DRM catalog and never applies EQ or crossfade to Spotify streams. `AudioBackend` and `TrackSource` stay separated so a legal service adapter can be added later.

## Quick start (Windows PowerShell, from the project root)

Prerequisites: **Node 24+**, **Git**, and (for APKs) **Android Studio** with **SDK Platform 37 + Build-Tools 37.0.0** (Android Studio’s JBR provides **JDK 21**). Full setup: [docs/WINDOWS-VSCODE.md](docs/WINDOWS-VSCODE.md).

```powershell
# 1) Unzip stb-bootstrap-0001-<timestamp>.zip, open the folder in VS Code, then in the root terminal:
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass   # only if PowerShell blocks local .ps1 scripts
npm ci
npm run dev                                                  # web app (printed local URL)
```

```powershell
# 2) Verify shared code (typecheck + ESLint zero-warning + Vitest + Vite build)
npm run verify
```

```powershell
# 3) Build an installable debug APK (writes android\local.properties if needed)
.\scripts\build-apk.ps1 -Configuration Debug -OpenFolder
# Output: artifacts\android\stb-0.1.0-debug.apk (+ .sha256 + stb-0.1.0-debug.json)
```

```powershell
# 4) Connect the /download page to your GitHub repo, then publish from GitHub Actions
node .\scripts\release-manifest.mjs --configure-only --repo YOUR_GITHUB_USERNAME/skulks-tool-box
git add public/releases.json
git commit -m "chore(release): connect GitHub Releases feed"
git push
```

See [docs/RELEASES-VERCEL.md](docs/RELEASES-VERCEL.md) for Vercel import, signing secrets, and the first release run.

## Applying a later STB update ZIP

Every update after the bootstrap arrives as a distinct `stb-update-000N-<UTC>.zip` with a SHA-256-checked `stb-update.json` manifest. Run from the project root:

```powershell
.\scripts\apply-update.ps1 -ZipPath "$HOME\Downloads\stb-update-0002-<timestamp>.zip" -Verify
```

The applier backs up touched files under `.stb\backups\<updateId>-<timestamp>\`, prints an exact `-Rollback` command, refuses traversal / reparse-point / secret / generated-output paths, runs `npm install` when dependencies changed, and records `lastUpdateId` in `stb.version.json`. Details: [docs/UPDATES.md](docs/UPDATES.md).

## Commands & VS Code tasks

`Terminal → Run Task…` in VS Code exposes all common flows (`STB: …`).

| Command | Purpose |
| --- | --- |
| `npm run dev` / `npm run preview` | Vite dev server / preview of `dist/` (`0.0.0.0`). |
| `npm run typecheck` | `tsc --noEmit` (TypeScript `~5.9.3`). |
| `npm run lint` / `npm run lint -- --max-warnings=0` | ESLint 10 flat config + react-hooks rules. |
| `npm test` / `npm run test:watch` | Vitest unit suite for format, queue, library, sleep, EQ, crossfade, ID3/FLAC/MP4 tag parsing, backup v1 restore, and release-feed resolution. |
| `npm run verify` | Typecheck + lint + tests + production web build. |
| `npm run cap:sync` | `tsc` + `vite build` + `cap sync android` (copies real `dist/` into Android assets). |
| `npm run android:debug` / `npm run android:release` | Calls `.\scripts\build-apk.ps1 -Configuration Debug|Release`. |
| `npm run android:open` | Opens `android/` in Android Studio. |
| `npm run deploy:web` | `npm run build && vercel --prod` (Git integration is recommended for automatic deploys). |
| `node scripts/release-manifest.mjs …` | Configures repo or records a real APK’s size, SHA-256 and GitHub Release URL; `--check` validates a published feed. |
| `.\scripts\new-update.ps1` | Packs git changes (or `-Files` / `-Deleted`) into a forward-slash, SHA-256-manifested update ZIP. |
| `python scripts/generate_icons.py` | Regenerates Foundry web/Android launcher & splash assets (requires Pillow). |

## Repository map

```text
stb.version.json                 App ID, versionName, versionCode, bootstrapId (+ updateSequence after updates)
capacitor.config.ts              Capacitor 9 config (webDir: dist, SystemBars CSS insets, SplashScreen, App back handler)
vite.config.ts / tsconfig.json   Vite 8 + Vitest 5 config (0.0.0.0) / strict TypeScript
eslint.config.js                 ESLint 10 flat config
vercel.json                      Vite build, SPA rewrite, immutable /assets, revalidated sw.js & releases.json, headers
public/releases.json             Versioned release feed consumed by /download (placeholder until configured & published)
public/sw.js                     Production shell cache; bypasses /releases.json, /api/* and *.apk
scripts/                         build-apk.ps1, apply-update.ps1, new-update.ps1, release-manifest.mjs, generate_icons.py
.github/workflows/               web-verify.yml (PR/push) and android-release.yml (dispatch + v* tags)
.vscode/                         tasks.json, settings.json, extensions.json
src/app/                         AppShell (rail/tabbar/drawer/mini-player/toast/back handling) & app settings provider
src/config/release.ts            ReleaseManifest DTO, normalization, fail-closed GitHub APK URL resolution
src/features/music/
  engine/                        AudioBackend contract, WebAudioBackend, NativeAndroidBackend, factory
  native/StbMusicPlugin.ts       Typed Capacitor bridge for StbMusic
  lib/                           Pure logic: queue, library, eq, crossfade, sleep, metadata, backup, import, format (+ *.test.ts)
  storage/                       IndexedDB (skulks-tool-box v1), preferences, bounded object-URL cache
  state/MusicContext.tsx         Library + player providers, 250 ms native poll, pagehide/visibility flush, artwork bridging
  components/ pages/             Foundry Music UI (library, collections, Now Playing, vertical EQ/DSP, queue editor, modals)
src/features/phone/
  native/StbDevicePlugin.ts      Typed DTOs + SettingsTarget union for StbDevice
  lib/webProbe.ts                Browser-only honest capability probe
  pages/ThisPhonePage.tsx        Report cards, JSON export, settings shortcut grid
android/
  app/build.gradle               STB namespace/version overrides, Media3 1.11.1, optional keystore.properties, R8 release
  app/proguard-rules.pro         Keeps Capacitor plugin/method annotations, STB classes, MediaSessionService
  app/src/main/AndroidManifest.xml  Media/audio/notification permissions + mediaPlayback FGS service
  app/src/main/java/ke/skulks/toolbox/
    MainActivity.java            Registers StbMusic & StbDevice before super.onCreate; EdgeToEdge after
    StbMusicPlugin.java          Engine bridge, SDK-split permissions, MediaStore scan, SAF file/tree, art cache, SAF backup
    StbDevicePlugin.java         Read-only hardware/OS/storage/battery/display/Camera2/network report + settings intents
    music/StbMusicService.java   Dual-deck Media3 MediaSessionService, crossfade/handoff, focus/noisy, persistence
    music/StbDsp.java            Log-frequency EQ interpolation, hardware Equalizer/BassBoost control, curve math
```

Regenerated files: `android/app/capacitor.build.gradle`, `android/app/src/main/assets/public/`, `android/capacitor.settings.gradle`, and `android/capacitor-cordova-android-plugins/` are produced by `cap sync` — edit source in `src/`, `capacitor.config.ts`, and STB’s own `android/` files instead.

## Verification status

Web typecheck, zero-warning ESLint, Vitest (44 tests), Vite production build, `cap sync android`, and Android `:app:assembleDebug` (badging, manifest, DEX classes, embedded bundle, `apksigner`) pass against this tree. Release compilation reached `:app:minifyReleaseWithR8` before hitting this sandbox’s 2 GB RAM ceiling — confirm one release run in CI or on your PC. PowerShell scripts are reviewed for Windows PowerShell 5.1 / 7 compatibility, but this Linux sandbox has no `pwsh`, GUI browser, Android device/emulator, or GitHub/Vercel credentials. See [docs/VERIFICATION.md](docs/VERIFICATION.md) for exact results, hashes, and the first-run checklist.

## Documentation

- [docs/WINDOWS-VSCODE.md](docs/WINDOWS-VSCODE.md) — Windows toolchain, VS Code, building & installing APKs, troubleshooting.
- [docs/RELEASES-VERCEL.md](docs/RELEASES-VERCEL.md) — GitHub Releases, signing secrets, Actions workflow, Vercel deploy & `/download`.
- [docs/UPDATES.md](docs/UPDATES.md) — Bootstrap vs update ZIPs, safety rules, apply/rollback, packing your own updates.
- [docs/MUSIC.md](docs/MUSIC.md) — Playback engines, DSP & crossfade math, import limits, persistence & backup matching.
- [docs/THIS-PHONE.md](docs/THIS-PHONE.md) — Data sources, privacy exclusions, OEM caveats, settings deep-link table.
- [docs/VERIFICATION.md](docs/VERIFICATION.md) — Executed checks and manual acceptance checklist.

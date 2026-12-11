# Verification report — `stb-update-0007` (applier hotfix & `tar` audit fix; keeps v0.1.1 / code 2)

Date: **2026-12-10 (UTC)** · Trigger: first Windows PowerShell apply of `stb-update-0006`.

- **Observed on PC:** ZIP SHA-256 matched; all 58 `0006` files applied with backup `.stb\backups\stb-update-0006-20261210-062616`; `tsc` and `eslint` passed; **105/106** Vitest tests passed. `updateTooling.test.ts` caught `package.json` = `0.1.1` vs `stb.version.json` = `0.1.0` because `apply-update.ps1` merged `lastUpdateId` / `updateSequence` into its **pre-apply** `$versionInfo` object and wrote it back over the newly applied `stb.version.json`. The preceding `-WhatIf` failure (`Could not find a part of the path …\.stb\tmp\…\.gitattributes`) came from running the **pre-`0006`** applier before `0006`’s `-WhatIf:$false` staging fix existed on disk.
- **Fix:** `apply-update.ps1` re-reads `stb.version.json` post-apply and merges only `lastUpdateId` + `updateSequence`; `package.json` adds `"overrides": { "tar": "^8.1.7" }` (`@capacitor/cli@9.1.1` only calls `tar.extract({ file, cwd })`; Node `>=24` satisfies `tar@8`’s `>=22`) clearing the high `tar <=8.0.1` advisories; `npm run verify` now passes `--max-warnings=0` to `npm run lint` like CI; `updateTooling.test.ts` adds post-apply re-read and `tar >=8.0.2` / zero-warning `verify` guardrails (**19 files / 108 tests**).
- **Sandbox result:** `npm install` → `tar@8.1.7` under `@capacitor/cli@9.1.1`, **`npm audit`: found 0 vulnerabilities**, `npx cap --version` → `9.1.1`; **`npm run verify` PASS** (`tsc --noEmit`, `eslint . --max-warnings=0`, **108/108** Vitest, `vite build` in 1.94 s). App version stays **`0.1.1` / `versionCode 2`** (native code and web runtime unchanged; `0006` debug APK audit above remains current). No `pwsh` exists in the sandbox; PC applies `0007` once (installs fixed applier + `tar` lock) then once with `-Force -Verify`.

---

# Verification report — `stb-update-0006` (v0.1.1 / code 2)

Date: **2026-12-10 (UTC)** · Same toolchain: **Node 24.23.0**, **JDK 21.0.13**, **Android SDK 37 / Build-Tools 37.0.0**, **Gradle 9.8.2 / AGP 9.4.1**, **Capacitor 9.1.1**, **TypeScript ~5.9.3**, **Vite 8.4.1**, **Vitest 5.1.2**, **ESLint 10.16.0**.

| Check | Result |
| --- | --- |
| `npx tsc --noEmit` | **PASS** (0 errors) across pure tool cores, `io.ts`, catalog, `usePersistentState`, `ToolsContext`, `ToolBits`, all 6 tool pages, shell/routes, Settings & Download. |
| `npx eslint . --max-warnings=0` | **PASS** (0 errors, 0 warnings). Control/invisible-char checks use code-point helpers instead of control-char regexes; wrapped JSON/UTF-8 errors attach `cause`; `ToolsContext.tsx` joins the existing provider+hook fast-refresh exemption; `useRecordToolOpen` lives in `hooks/useRecordToolOpen.ts`; hook deps clean. |
| `npx vitest run --reporter=dot` | **PASS — 19 test files, 106 tests** (baseline 49 + 57 new: `convert`, `linkScanner`, `focus`, `clips`, `usage`, `io`, `text`, `markdown`, workflow Node-24 major guardrail, and `updateTooling` guardrails for `-WhatIf`, `public/releases.json` protection, `.gitattributes`, and version/lockfile alignment). |
| `npx vite build` | **PASS**: `index.html` 1.39 kB; `index-Bht3u7lE.css` 93.96 kB (16.90 kB gzip); entry `index-CGsx8jdP.js` 554.13 kB (169.46 kB gzip); lazy chunks `FocusPage` 8.75 kB, `ClipInboxPage` 9.40 kB, `LinkScannerPage` 9.55 kB + `linkScanner` 19.91 kB, `DocumentsPage` 22.92 kB, `ConvertPage` 37.07 kB, plus tiny `web-*` / `pin-*` chunks. |
| `npx cap sync android` | **PASS** (`Sync finished in 0.294s`; 3 plugins: `@capacitor/app@9.0.2`, `@capacitor/preferences@9.0.2`, `@capacitor/splash-screen@9.0.2`). Post-sync telemetry write `ENOTDIR ~/.config/capacitor/sysconfig.json` is a sandbox quirk (`~/.config` is a root-owned file); `XDG_CONFIG_HOME=/var/tmp/stb-xdg` avoids it. |
| `:app:compileDebugJavaWithJavac` & `:app:assembleDebug` | **PASS** (final `BUILD SUCCESSFUL in 19s` once Gradle home + `@capacitor` were mirrored to ext4 `/var/tmp`; `-PSTB_VERSION_NAME=0.1.1 -PSTB_VERSION_CODE=2`). One Android `JSONObject` mismatch was caught by `javac` and fixed: `getLong(String, long)` → `optLong(String, long)`. Running AAPT2 directly against cold JuiceFS `~/.cache` timed out on `appcompat` PNGs; parallel-copying the warm cache to ext4 `/var/tmp/stb-gradle-home` resolved it (no memory caps committed). |
| APK badging & permissions | `ke.skulks.toolbox` `versionCode='2'` `versionName='0.1.1-debug'`, `minSdkVersion:'26'`, `targetSdkVersion:'37'`, `compileSdkVersion:'37'`. Permissions identical to `v0.1.0` (`INTERNET`, `ACCESS_NETWORK_STATE`, `READ_MEDIA_AUDIO`, `READ_EXTERNAL_STORAGE` ≤32, `POST_NOTIFICATIONS`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, `WAKE_LOCK` + Capacitor dynamic-receiver permission) — **zero new permissions**. |
| APK manifest additions | `MainActivity` adds `SEND` + `DEFAULT` + `text/plain` (`singleTask`, `onCreate`/`onNewIntent` → `StbDevicePlugin.enqueueSharedIntent`). `androidx.core.content.FileProvider` `${applicationId}.fileprovider` is `exported=false`, `grantUriPermissions=true`. |
| APK signature & contents | V2 debug cert `80c97241bcac09714d5bb4e8c3b699f92282142bba060b8acc1fa4e6d3fb0dfc` (local debug only; CI signs release with the existing `fe2fbb4a…` key). Embeds entry JS/CSS, all 5 lazy tool page chunks, `sw.js` (`stb-shell-v0.1.1-b1`) and `manifest.webmanifest` (`/clips` GET share target). DEX contains `readClipboard`, `saveFile`, `fileSaved`, `shareContent`, `openExternal`, `consumeSharedText`, `enqueueSharedIntent`, `sharedText`, and `android.settings.ZEN_MODE_SETTINGS`. |
| Debug APK artifact (ext4 build) | `app-debug.apk` · **8,463,238 bytes** · SHA-256 **`ddd2a39fabc5ae11ba463c7d077e2a00ac52c24cc55ef0cb0bd97a5a6195273e`** (embeds `index-Bht3u7lE.css` 93,967 B & `index-CGsx8jdP.js` 554,137 B) (verification build only; not shipped in the source ZIP). |
| Housekeeping | `.gitattributes` forces LF for `android/gradlew` & shell scripts; `keystore.properties.example` alias corrected to `stb`; workflows moved to verified Node-24-native action releases (`checkout@v6`, `setup-node@v6`, `setup-java@v5`, `setup-gradle@v5`, `upload-artifact@v6`); `apply-update.ps1 -WhatIf` now stages + SHA-256-verifies with `-WhatIf:$false` and exits before any backup/write; both update scripts refuse CI-owned `public/releases.json`; Download page documents new-cert Play Protect reputation prompts without advising users to disable Play Protect. `public/releases.json` untouched. |

### Manual `0006` checklist (PC browser + Android phone)

1. **Web:** `/` search (`/`), favorite/unfavorite (cap 12), open tools and confirm `Opened N×` increments once per visit; reload and confirm persistence; Settings → **Reset favorites & counts** keeps clips/documents.
2. **Documents:** new Markdown note → toolbar bold/list/code → Split & Preview → confirm `<script>` stays escaped and remote `![x](…)` never loads an image → Print / Save PDF → export `.md`/`.html` → reload (autosave).
3. **Quick Convert:** JSON ↔ CSV (semicolon + quoted commas + leading-zero IDs), Base64 UTF-8 round-trip & invalid UTF-8 error, negative BigInt base 16 ↔ 10, MiB ↔ MB, epoch seconds + `Africa/Nairobi` timestamp, image resize to WebP/JPEG (check reported actual MIME & download).
4. **Link Scanner:** try `https://example.com` (`low`), `http://paypal.com@evil.example/` (`blocked`/`high`), `http://0x7f000001/`, an `xn--` domain, and a shortener (`caution` requires the second confirm click); verify offline-only disclosure.
5. **Focus:** start 25:00 → switch to Music/home (mobile Focus tab counts down) → background phone past a boundary → confirm wall-clock settle + single chime/toast; DND button opens Android Do Not Disturb (or documented fallback).
6. **Clip Inbox & handoffs:** tap **Paste** (Android foreground), **Share → STB** plain text from browser/Notes, save dedupe merge, pin, export/import JSON, send a link clip to Link Scanner, a JSON clip to Convert, and a text clip to Documents; PWA install → Web Share Target lands on `/clips`.
7. **Android save/share:** SAF save `.md`/`.csv`/image over an existing file (truncate `"wt"` works), system share text & generated file (`FileProvider` grant), safe external open from a `low`-risk link.
8. **Release:** dry-run **Build Android APK & publish release** (`publish` unticked) after pushing `0006`, then publish `v0.1.1` (`publish` ticked, `prerelease` unticked) with the same 4 signing secrets → `git pull --ff-only origin main` picks up CI’s `public/releases.json` → install over `v0.1.0` in place (same cert, `versionCode 2 > 1`) and verify SHA-256 on `/download`.

---

# Verification report — bootstrap `stb-bootstrap-0001` (v0.1.0 / code 1)

Date: **2026-12-08 (UTC)** · Build environment: Linux x86_64 sandbox, **Node 24.23.0**, **JDK 21.0.13**, **Android SDK 37 / Build-Tools 37.0.0**, **Gradle 9.8.2 / AGP 9.4.1**, **Capacitor 9.1.1**, **Media3 1.11.1**, **TypeScript ~5.9.3**, **Vite 8.4.1**, **Vitest 5.1.2**, **ESLint 10.16.0**.

## Executed and passing

| Check | Result |
| --- | --- |
| `npm run typecheck` (`tsc --noEmit`) | **PASS** (0 errors). |
| `npm run lint` / `npx eslint . --max-warnings=0` | **PASS** (0 errors, 0 warnings). Context/entry files exempt only from `react-refresh/only-export-components`; hook deps clean. |
| `npm test` (`vitest run`) | **PASS — 9 test files, 44 tests**: `format`, `queue`, `library`, `sleep`, `eq`, `crossfade`, `metadata` (ID3v2.3 / v2.4 / v1, FLAC `STREAMINFO`+Vorbis, MP4 `mvhd`+`ilst`), `backup` (v1 round-trip, URI/`idb://` boundary, ±3 s VBR bucket-edge fallback, idempotence, hostile JSON sanitization, 12 MiB cap), `config/release` (placeholder gating, `latest/download` URL, fail-closed off-GitHub/http URL rejection, SHA-256 validation). |
| `npm run verify` | **PASS** end-to-end after final edits (`typecheck && lint && test && build:web`). |
| `vite build` (`dist/`) | **PASS**: `index.html` 1.40 kB; `assets/index-X_3JCHI-.css` **66.37 kB** (12.34 kB gzip); `assets/index-CBPvE4xu.js` **502.03 kB** (153.10 kB gzip); two tiny async `web-*.js` chunks. |
| `npx cap sync android` | **PASS** (`Copying web assets from dist`, `capacitor.config.json`, 3 plugins: `@capacitor/app@9.0.2`, `@capacitor/preferences@9.0.2`, `@capacitor/splash-screen@9.0.2`). Container emitted a post-sync `ENOTDIR` reading `/home/user/.config/capacitor/sysconfig.json` (sandbox `~/.config` layout quirk); sync itself exited `0`. |
| `:app:compileDebugJavaWithJavac` | **PASS** for `MainActivity`, `StbMusicPlugin`, `StbDevicePlugin`, `music/StbDsp`, `music/StbMusicService` (deprecation notes only, e.g. legacy pre-API 30 installer lookup / audio APIs kept for API 26–32). |
| `:app:assembleDebug` (after final `cap sync`) | **PASS** (`BUILD SUCCESSFUL`, `-PSTB_VERSION_NAME=0.1.0 -PSTB_VERSION_CODE=1`). In this 2 GB-RAM / FUSE-workspace sandbox the build was mirrored to local ext4 (`/var/tmp`, bounded `-Xmx768m` / `UseSerialGC`) and the APK copied back; source is identical. |
| APK badging (`aapt2 dump badging`) | `package: name='ke.skulks.toolbox' versionCode='1' versionName='0.1.0-debug'`, `minSdkVersion:'26'`, `targetSdkVersion:'37'`, `compileSdkVersion:'37'`, label `'Skulks Tool Box'`. (Debug buildType appends `-debug`; release is `0.1.0`.) |
| APK manifest (`aapt2 dump xmltree`) | Permissions: `INTERNET`, `ACCESS_NETWORK_STATE`, `READ_MEDIA_AUDIO`, `READ_EXTERNAL_STORAGE` (`maxSdkVersion=32`), `POST_NOTIFICATIONS`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, `WAKE_LOCK` (Media3) + Capacitor dynamic-receiver permission. No phone/contacts/SMS/camera/location permissions. `ke.skulks.toolbox.music.StbMusicService` declared with `foregroundServiceType=mediaPlayback` (`0x2`) + `MediaSessionService` / `MediaBrowserService` intents; `MainActivity` exported launcher. |
| APK signature (`apksigner verify --print-certs`) | **Verified** (V2 Android Debug certificate — appropriate for local testing only; CI enforces non-debug release signing before publishing). |
| APK contents | Embeds real `assets/public/assets/index-CBPvE4xu.js` (502,035 B), `index-X_3JCHI-.css` (66,378 B), `index.html`, `releases.json`, `manifest.webmanifest`, icons, `assets/capacitor.config.json`; DEX contains `MainActivity`, `StbMusicPlugin`, `StbDevicePlugin`, `StbMusicService`, `StbDsp`. |
| Final debug APK artifact | `stb-0.1.0-debug.apk` · **8,564,593 bytes** (~8.17 MiB) · SHA-256 **`278c361b53fb8be5ebc20519901f4b5720a7b99cf1653e98e7a2669e84007398`**. |
| `node scripts/release-manifest.mjs …` | **PASS** against the real built APK into a temp `--out`: container/DEX/manifest inspection, real size + SHA-256, tag URL generation, `--check` pass, and tag/version mismatch rejection. Real `public/releases.json` left unconfigured placeholder (`configured: false`, `publishedAt: null`). |
| JSON / YAML / source hygiene | All root/`public`/`.vscode` JSON parse; both `.github/workflows/*.yml` parse (`web-verify` job `verify`, `android-release` job `android`); 162 source files scanned — no private keys, tokens, hardcoded passwords, `android/local.properties`, keystores, or `/var/tmp` paths (the single `/home/user/` mention is the intentional troubleshooting example for a stale cross-machine `sdk.dir`). |

## Exercised partially / not executable in this sandbox

- **`:app:assembleRelease` (unsigned R8 check):** all release tasks through `processReleaseResources`, `compileReleaseJavaWithJavac`, `mergeReleaseJavaResource`, and ProGuard file merge ran; `:app:minifyReleaseWithR8` (AGP 9 R8 full-mode over Media3 + Guava) was stopped after it began page-fault thrashing against the sandbox’s **2 GB RAM / no-swap** limit. `proguard-rules.pro` was additionally hardened with explicit STB plugin keeps, `*Annotation*`/`Signature`/`Exceptions` attributes, and Guava/AndroidX compile-only annotation `-dontwarn` rules. **Confirm one signed (or `publish: false`) release run in GitHub Actions (`ubuntu-latest`) or on your Windows PC before tagging public releases.**
- **PowerShell scripts (`apply-update.ps1`, `new-update.ps1`, `build-apk.ps1`):** no `pwsh` / Windows PowerShell exists in the sandbox. They are written in pure ASCII for PS 5.1 + PS 7, avoid PS 6+-only operators, use `.NET` `ZipArchive` / `SHA256` / UTF-8-no-BOM helpers, guard optional JSON properties under `Set-StrictMode -Version 2.0`, and handle rooted paths — **run `apply-update.ps1 -WhatIf` and `build-apk.ps1` once on your Windows machine**.
- **GUI browser, WebView audio device routing, Android hardware effects, Camera2 / battery / storage values, notification media controls, SAF persistable grants:** require a real browser / Android phone. No emulator or physical device was attached here.
- **GitHub Releases & Vercel:** require your GitHub username, signing secrets, and Vercel project; no live release was created and no URL was fabricated.

## First-run acceptance checklist (Windows + Android phone)

1. **Unzip & web:** `npm ci` → `npm run verify` → `npm run dev`; open `/music`, `/phone`, `/download`, `/settings` at desktop and mobile widths; switch accent amber → cyan → lime; confirm no horizontal overflow and safe-area spacing.
2. **Web Music:** load **Demo loops** → play both tracks → enable crossfade 6 s (`equal-power`) → scrub near track end → switch EQ presets & auto-headroom → create a playlist, like a track, **Play next**, reorder queue, save queue as playlist → export backup JSON → reload → restore backup (matched refs should resolve; `idb://` demo/file blobs re-import as needed).
3. **Windows debug APK:** `.\scripts\build-apk.ps1 -Configuration Debug -OpenFolder` → `adb install -r .\artifacts\android\stb-0.1.0-debug.apk` (or sideload).
4. **Android Music:** grant **Music & audio** on **Scan device audio** (and test denying it → **Pick audio files** / **Pick folder** still works); play local MP3/FLAC/M4A; background the app & lock screen → play/pause/next/previous/seek from notification & headset; unplug wired/BT audio → pauses; open DSP panel → check reported hardware bands/range & bass boost; try 6 s crossfade vs gapless (0 s) and **Sleep → End of track**.
5. **This Phone (Android):** compare free/total storage, model/SoC/RAM/battery/display Hz/HDR & Camera2 fields against Settings → About phone; export JSON and confirm no IMEI/serial/phone/MAC; tap Wi-Fi, Bluetooth, Internet, Battery, Display, Storage, Usage access, Developer, and Install unknown apps shortcuts on your OEM skin.
6. **Release feed dry run:** `node .\scripts\release-manifest.mjs --configure-only --repo YOU/skulks-tool-box` → push → Vercel import (Node 24) → Actions → **Build Android APK & publish release** with `publish: false` first (validates R8 + signing path), then add the 4 signing secrets, bump `versionCode` for each new public build, and run with `publish: true` → verify `/download` shows size/SHA-256 and the downloaded APK hash matches.

---

## `0008` verification evidence (2026-12-11, sandbox)

- **Web/tooling gate:** `npm run verify` → `tsc --noEmit` clean, `eslint . --max-warnings=0` clean,
  Vitest **159/159 across 28 files**, Vite production build green. `npm audit` → **0 vulnerabilities**
  (new runtime deps `uqr@0.1.3` MIT, `jsbarcode@3.12.3` MIT, `@capacitor/local-notifications@9.0.0`).
- **Production route smoke (`vite preview`):** 16/16 routes + hashed entry JS/CSS + `/sw.js`
  (`stb-shell-v0.2.0-b1`) + `/releases.json` all HTTP 200, including `/catcher`, `/downloader`,
  `/offline-videos`, `/code-generator`.
- **Native debug build:** `:app:assembleDebug` **BUILD SUCCESSFUL** (AGP 9.4.1 / Gradle 9.8.2 / JDK 21 /
  SDK android-37.0), `versionCode 3`, `0.2.0-debug`, API 26–37. Debug APK 9,225,646 B, SHA-256
  `bfde24d1bf4469798f91722fb19127aed79bfef564b0c39b21ceb2851c912246` (debug cert `80c97241…`; CI signs the
  release APK with the STB RSA-4096 key for in-place upgrades — do **not** sideload the debug APK over release).
- **Merged-manifest audit (`aapt2 dump badging`):** compared with `0006`, the only new permissions are
  `REQUEST_INSTALL_PACKAGES` (verified self-update) and `RECEIVE_BOOT_COMPLETED` (reschedule tomorrow's daily
  tip after reboot). `SCHEDULE_EXACT_ALARM` / `USE_EXACT_ALARM` from the notifications library are explicitly
  removed via `tools:node="remove"`; no background-clipboard, broad-storage or exact-alarm access.
- **2 GB sandbox build recipe (important for low-RAM machines):** keep the project, `GRADLE_USER_HOME`,
  **`ANDROID_USER_HOME`** and `java.io.tmpdir` on **ext4** (AAPT2/keystore locks under JuiceFS/FUSE `~/.android`
  stall builds), and cap heaps (`-Xmx768m -XX:+UseSerialGC`, `kotlin.daemon.jvmargs=-Xmx512m`, one worker).
  CI runners (16 GB) and normal PCs do not need the SerialGC/ext4 workaround.

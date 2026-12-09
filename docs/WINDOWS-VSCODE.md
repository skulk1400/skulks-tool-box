# Windows + VS Code + PowerShell setup

All commands below run from the **project root** (the folder containing `stb.version.json` and `package.json`) in VS Code’s PowerShell terminal (`` Ctrl+` ``).

## 1. Install prerequisites

| Tool | Required version | Notes |
| --- | --- | --- |
| **Node.js** | **24+** (`.nvmrc` = `24`) | Capacitor 9 and Vite 8 require Node 24+. With nvm-windows: `nvm install 24` then `nvm use 24`. Check: `node -v`. |
| **Git for Windows** | current | Needed for `new-update.ps1` auto-diff and GitHub/Vercel flow. |
| **VS Code** | current | Accept the recommended extensions (ESLint, PowerShell, Java/Gradle optional). |
| **Android Studio** | current | Installs **Android SDK Platform 37**, **Android SDK Build-Tools 37.0.0**, **Platform-Tools**, **Command-line Tools (latest)**, and a bundled **JDK 21** (`jbr`). |
| **JDK** | **21** | `build-apk.ps1` uses `$env:JAVA_HOME`, or auto-detects `C:\Program Files\Android\Android Studio\jbr`. |

Optional but useful on Windows 10/11: enable **Developer Mode** and `git config --global core.longpaths true` if your checkout lives deep under `C:\Users\...`.

## 2. Unpack the bootstrap ZIP and open the root

```powershell
Expand-Archive -LiteralPath "$HOME\Downloads\stb-bootstrap-0001-<timestamp>.zip" -DestinationPath "$HOME\Projects"
Set-Location "$HOME\Projects\skulks-tool-box"     # or the extracted folder name; verify stb.version.json is here
code .
```

If the ZIP wrapped files in a top folder such as `skulks-tool-box\`, open that inner folder. In VS Code’s terminal:

```powershell
Test-Path .\stb.version.json                      # must print True
node -v                                           # v24.x.x
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass   # only needed if .ps1 execution is blocked
npm ci
```

## 3. Run and verify the web app

```powershell
npm run dev          # open the Local URL printed by Vite
npm run verify       # tsc --noEmit + eslint + vitest run + vite build
```

Or use `Terminal → Run Task…`:
- **STB: Web dev server**
- **STB: Verify (typecheck + lint + tests + web build)** (default test task)

## 4. Build the Android APK from VS Code

In **Android Studio → SDK Manager → SDK Platforms**, install **Android 37**; in **SDK Tools**, check **Show Package Details** and install **Android SDK Build-Tools 37.0.0**, **Android SDK Command-line Tools (latest)**, and **Android SDK Platform-Tools**.

Then from the project root:

```powershell
.\scripts\build-apk.ps1 -Configuration Debug -OpenFolder
# equivalent: npm run android:debug
```

What the script does:
1. Reads `versionName` / `versionCode` from `stb.version.json` (overridable with `-VersionName` / `-VersionCode` or `STB_VERSION_*`).
2. Checks Node ≥ 24, locates JDK 21 (`JAVA_HOME` or Android Studio `jbr`), and locates the SDK (`ANDROID_HOME`, `ANDROID_SDK_ROOT`, an existing valid `android\local.properties`, or `%LOCALAPPDATA%\Android\Sdk`).
3. Writes `android\local.properties` **only** if missing or pointing at a nonexistent SDK. This file is machine-local and gitignored.
4. Runs `npm ci` if `node_modules` is absent, then typecheck, ESLint (`--max-warnings=0`), Vitest, and `npm run build`.
5. Runs `npx cap sync android` so `android\app\src\main\assets\public\` contains the real production `dist/`.
6. Runs `gradlew.bat :app:assembleDebug -PSTB_VERSION_NAME=… -PSTB_VERSION_CODE=…`.
7. Copies the APK to `artifacts\android\stb-<version>-debug.apk`, writes `.sha256` and JSON build info, and runs `apksigner verify --print-certs` when available.

Useful switches:
- `-SkipVerify` — skip typecheck/lint/tests (still runs `npm run build`, which typechecks).
- `-SkipWebBuild` — reuse existing `dist/` (pair with `-NoSync` only if `android\app\src\main\assets\public` is already current).
- `-NoSync` — skip `cap sync android`.
- `-OpenFolder` — select the output APK in Explorer.

### Build a release APK locally

```powershell
Copy-Item .\android\keystore.properties.example .\android\keystore.properties
# Edit android\keystore.properties (gitignored). storeFile may be relative to android\ or android\app\, or absolute.
.\scripts\build-apk.ps1 -Configuration Release -OpenFolder
# signed output:   artifacts\android\stb-<version>-release.apk and stb-release.apk
# unsigned output: artifacts\android\stb-<version>-release-unsigned.apk (cannot be installed directly)
```

Keep the **same release keystore** for every public version: Android refuses in-place upgrades if `versionCode` does not increase or if the signing certificate changes. A debug-signed APK cannot overwrite a release-signed APK without uninstalling first.

## 5. Install on your Android phone

With USB debugging enabled and the phone connected:

```powershell
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" devices
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" install -r ".\artifacts\android\stb-0.1.0-debug.apk"
```

Or copy the APK to the phone (USB / Nearby Share / Drive), tap it in Files, and allow **Install unknown apps** for that file manager/browser when Android prompts. STB never changes that system setting itself; **This Phone → Settings → Install unknown apps** opens the exact screen.

### First-run Android permissions

- **Music & audio** (`READ_MEDIA_AUDIO` on Android 13+, `READ_EXTERNAL_STORAGE` on Android 8–12): requested only when you tap **Scan device audio**. Denying it still leaves **Pick audio files** / **Pick folder** (SAF) and web-imported tracks working.
- **Notifications** (`POST_NOTIFICATIONS` on Android 13+): requested for playback controls; STB requests it around playback setup rather than at cold app launch.
- **Folder access**: SAF grants persistable read access to the selected tree; rescanning MediaStore does not delete SAF or browser-imported items.

## 6. Where to edit

- UI, routes, styling: `src/` (`src/styles.css` holds the Foundry tokens; `src/main.tsx` holds routes).
- Music logic: `src/features/music/lib/` (pure, unit-tested) and `state/MusicContext.tsx`; playback engines in `engine/`.
- Native Android audio: `android/app/src/main/java/ke/skulks/toolbox/StbMusicPlugin.java` and `music/StbMusicService.java` + `music/StbDsp.java`.
- Native Android device report: `StbDevicePlugin.java` (DTOs in `src/features/phone/native/StbDevicePlugin.ts`).
- Version: `stb.version.json` (web) + CI/`-PSTB_VERSION_*` (Android).
- **Do not hand-edit** `android/app/capacitor.build.gradle`, `android/capacitor.settings.gradle`, `android/app/src/main/assets/public/`, or `android/capacitor-cordova-android-plugins/` — `cap sync` regenerates them.

After any `src/` or `public/` change that should ship in the APK, run `npm run cap:sync` (or just rerun `build-apk.ps1`, which builds and syncs).

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `File ... cannot be loaded because running scripts is disabled` | `Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass`, or invoke `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-apk.ps1 …`. |
| `Node >= 24 is required` / native `node:` or Vite errors | `nvm use 24`, restart the VS Code terminal, confirm `node -v` and `where.exe node`. |
| `Android SDK not found` | Install SDK Platform 37 in Android Studio, then `$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"` (or set it permanently in Windows Environment Variables). |
| `sdk.dir` points to another machine’s `/home/user/...` path | Delete `android\local.properties` (or let `build-apk.ps1` detect the dead path and rewrite it). Never commit `local.properties`. |
| `JDK 21 not found` | Install Android Studio (auto-detects `jbr`) or set `JAVA_HOME` to a JDK 21 root containing `bin\javac.exe`. |
| SDK licenses not accepted in a fresh CLI-only SDK | Run `sdkmanager --licenses` once in Android Studio’s SDK/cmdline-tools. |
| Gradle out-of-memory on a ≤4 GB RAM VM | Stop other heavy apps and run `cd android; .\gradlew.bat :app:assembleDebug -Dorg.gradle.workers.max=2 --no-daemon`. |
| App shows an old web bundle on Android | Run `npm run cap:sync`, then rebuild/reinstall; `cap sync` overwrites `android\app\src\main\assets\public`. |
| “App not installed” when updating | `versionCode` must be higher than the installed build **and** signed by the same key; uninstall the debug build first when switching to a release build. |
| Update ZIP refused with path error | Run from the project root (`Test-Path .\stb.version.json`), and pass the full ZIP path, e.g. `-ZipPath "$HOME\Downloads\stb-update-0002-….zip"`. See [UPDATES.md](UPDATES.md). |

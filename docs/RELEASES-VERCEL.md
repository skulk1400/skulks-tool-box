# GitHub Releases → `/download` → Vercel

STB’s web `/download` page never scrapes GitHub HTML and never invents an APK URL before a release exists. It fetches **`/releases.json`** (`Cache-Control: public, max-age=0, must-revalidate` in `vercel.json`; also bypassed by `public/sw.js`), normalizes it in `src/config/release.ts`, and only shows the primary **Download stb-release.apk** button when:

1. `github.configured` is `true` with a valid `owner` / `repo` (not `YOUR_GITHUB_USERNAME`),
2. `latest.publishedAt` is set, and
3. `resolveApkDownloadUrl` accepts an explicit `https://github.com/...` (or `*.githubusercontent.com`) `.apk` URL with no embedded credentials — or builds `releases/latest/download/<assetName>` when no explicit URL is stored. An invalid explicit URL fails closed (`null`) rather than silently rewriting to a different file.

## 1. Create the GitHub repository and connect the feed

From the project root in PowerShell:

```powershell
node .\scripts\release-manifest.mjs --configure-only --repo YOUR_GITHUB_USERNAME/skulks-tool-box
git init                      # skip if already a git repo
git add .
git commit -m "feat: Skulks Tool Box 0.1.0 bootstrap"
git branch -M main
git remote add origin "https://github.com/YOUR_GITHUB_USERNAME/skulks-tool-box.git"
git push -u origin main
```

`--configure-only` sets `github.{owner,repo,configured}` while leaving `publishedAt`, `downloadUrl`, `sha256` and `sizeBytes` empty. Until the first release is published, `/download` shows **Open GitHub Releases** and the badge **Repo set · no published APK yet** instead of a dead APK button.

## 2. Import into Vercel

1. Vercel → **Add New → Project** → import the GitHub repo.
2. Framework preset: **Vite** (`vercel.json` already sets `buildCommand: "npm run build"` and `outputDirectory: "dist"`).
3. **Settings → General → Node.js Version**: choose **24.x** (engines also declares `"node": ">=24.0.0"`).
4. Deploy. Client routes (`/music`, `/phone`, `/download`, `/music/album/...`) are rewritten to `/index.html` while real static files (`/releases.json`, `/assets/*`, `/icons/*`, `/manifest.webmanifest`, `/sw.js`) are served directly.
5. Every push to `main` redeploys. When the Android workflow commits an updated `public/releases.json` (`[skip ci]`), Vercel still deploys that commit, refreshing `/download`.

No environment variables are required for the web app itself.

## 3. Create (or reuse) an Android upload keystore

**Back up this keystore and its passwords somewhere safe.** If you lose it, existing installs cannot upgrade in place.

Use JDK 21 `keytool` (Android Studio’s `jbr\bin` works) in PowerShell:

```powershell
New-Item -ItemType Directory -Force "$HOME\.android\keys" | Out-Null
& "C:\Program Files\Android\Android Studio\jbr\bin\keytool.exe" -genkeypair -v `
  -keystore "$HOME\.android\keys\stb-release.keystore" `
  -alias stb -keyalg RSA -keysize 4096 -validity 10000
```

Create Base64 for GitHub Actions without printing passwords:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("$HOME\.android\keys\stb-release.keystore")) | Set-Clipboard
```

In **GitHub → repository → Settings → Secrets and variables → Actions → New repository secret**, add:

| Secret | Value |
| --- | --- |
| `STB_KEYSTORE_BASE64` | Clipboard Base64 of `stb-release.keystore` (single line, no `-----BEGIN` header) |
| `STB_STORE_PASSWORD` | Keystore store password |
| `STB_KEY_ALIAS` | `stb` |
| `STB_KEY_PASSWORD` | Key password |

Also check **Settings → Actions → General → Workflow permissions** → **Read and write permissions** so `GITHUB_TOKEN` can create Releases and push `public/releases.json`.

For local release builds on the same PC, copy `android\keystore.properties.example` to `android\keystore.properties` pointing at the same keystore (both files are gitignored).

## 4. Publish the first APK (recommended: dry-run first)

### Option A — GitHub Actions (manual dispatch)

1. Open **Actions → Build Android APK & publish release → Run workflow**.
2. First test the whole Android build (including R8 shrinking): set **`publish` = false**, `configuration` = `release`. This runs typecheck, zero-warning lint, Vitest, Vite build, `cap sync android`, and `:app:assembleRelease`, then uploads a workflow artifact (`stb-…-release`). If signing secrets are present it is signed; without them it is clearly named `…-release-unsigned.apk`.
3. To publish: bump `stb.version.json` when releasing a new version (`versionName` e.g. `0.1.1`, `versionCode` e.g. `2`), commit & push, then run the workflow with **`publish` = true** (blank version fields use `stb.version.json`).
4. The workflow:
   - refuses `publish: true` for `debug` builds, missing signing secrets, debug-signed certificates, unverifiable signatures, or `versionCode <=` the already-published code;
   - stages `stb-release.apk` + `stb-release.apk.sha256`;
   - runs `node scripts/release-manifest.mjs …` against the **actual built APK** (real size + SHA-256 + tag URL) and `node scripts/release-manifest.mjs --check`;
   - creates (or updates) GitHub Release **`v<versionName>`** with `stb-release.apk`, `stb-release.apk.sha256`, and `releases.json`;
   - commits `public/releases.json` to the default branch so Vercel redeploys `/download`.

**If branch protection blocks the bot push:** the Release is already live, and the run emits a warning instead of failing. Download `releases.json` from the workflow artifact (or the Release asset), copy it over `public\releases.json`, commit and push from your account (or open a PR). Vercel then picks up the feed.

### Option B — Push a version tag

```powershell
# stb.version.json must already say versionName = "0.1.0" (or the new version) and the next versionCode.
git tag v0.1.0
git push origin v0.1.0
```

Tag pushes `vX.Y.Z` / `vX.Y.Z-*` build `release`, verify the tag equals `v` + `stb.version.json.versionName`, mark `-…` tags as pre-release, and follow the same signing + manifest + commit steps. Do not reuse an old tag for a different `versionCode`.

### Option C — Local build + manual GitHub Release

```powershell
.\scripts\build-apk.ps1 -Configuration Release -VersionName 0.1.1 -VersionCode 2
# Create Release v0.1.1 on GitHub and upload artifacts\android\stb-release.apk (exact name) + notes file:
@'
- First bullet shown in /download.
- Second bullet shown in /download.
'@ | Set-Content -Encoding utf8 .\artifacts\android\notes.md

node .\scripts\release-manifest.mjs --repo YOUR_GITHUB_USERNAME/skulks-tool-box `
  --tag v0.1.1 --apk .\artifacts\android\stb-release.apk `
  --version 0.1.1 --version-code 2 --published-at (Get-Date).ToUniversalTime().ToString('o') `
  --notes-file .\artifacts\android\notes.md
node .\scripts\release-manifest.mjs --check
git add public\releases.json
git commit -m "chore(release): publish v0.1.1 feed"
git push
```

## 5. Verify what users download

On `/download`, copy the SHA-256 or run the shown PowerShell check after downloading:

```powershell
(Get-FileHash "$HOME\Downloads\stb-release.apk" -Algorithm SHA256).Hash.ToLower()
```

It must match both `public/releases.json` → `latest.sha256` and `stb-release.apk.sha256` attached to the GitHub Release.

## Release channels & caching notes

- Hashed Vite bundles under `/assets/*` are cached immutable for 1 year.
- `/sw.js` is served `no-cache, no-store, must-revalidate` and only registers in production on HTTPS or `localhost`. Bump `SHELL_CACHE` in `public/sw.js` when changing the offline shell list or app shell versioning.
- `/releases.json` and `/manifest.webmanifest` revalidate on every load (`max-age=0, must-revalidate`), and `/sw.js` network-passes `/releases.json`, `/api/*` and `*.apk` so APK downloads are never intercepted or cached by the shell worker.
- Pre-releases: marking a GitHub Release as a pre-release removes it from `releases/latest/download/...`. The manifest generator writes the **explicit tag URL** (`releases/download/<tag>/stb-release.apk`), so `/download` points at the exact recorded build; keep that in mind if you only want stable builds advertised on `/download` (run pre-releases with `publish: false` and attach/upload manually, or only set `publish: true` for builds you want advertised).

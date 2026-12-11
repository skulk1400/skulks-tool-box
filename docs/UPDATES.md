# STB Updates & Release Channel (`0008`+)

## Automatic in-app update checks
- Provider: `src/features/updates/state/UpdateContext.tsx`; dialog: `UpdateDialog.tsx`; settings card in
  **Settings → Software updates**. Pure logic in `lib/updateCheck.ts`, orchestration in `lib/updateService.ts`.
- Cadence: on **every cold launch** and then **at most every 6 hours** (15-minute sweep only evaluates the
  clock; failures retry after **30 minutes**, plus an `online` reconnect retry with a 2-minute floor).
  Upgrading `versionCode` forces an immediate revalidation and clears stale snoozes/prompts.
- Sources:
  - **Web/PWA:** same-origin `/releases.json` (Vercel) **and** GitHub `releases/latest`.
  - **Android APK:** GitHub `releases/latest` + the release's **pinned `releases.json` asset** (tag must match).
    The APK is compiled *before* CI writes `public/releases.json`, so both workflows inject
    `VITE_STB_GITHUB_REPO: ${{ github.repository }}` at build time — every fork tracks its own repo, and the
    bundled placeholder feed is never trusted as "up to date".
- Trust rules: exact `ke.skulks.toolbox` appId, strict semver + integer `versionCode` comparison, GitHub-only
  HTTPS asset URLs pinned to `/{owner}/{repo}/releases/download/{tag}/{asset}`, `versionCode` parsed only from
  the feed or `(versionCode N)` in the release body. A GitHub-only candidate without a code is labelled
  **unverified** rather than silently treated as a mandatory upgrade.
- **Offline / HTTP errors never display "up to date".** `upToDateConfirmed` requires a successful check.
  A previously discovered pending update is persisted (`stb.updates.candidate.v1`, re-sanitized) so an offline
  cold start still shows the update badge/popup.

## Persistent popup behavior
- Shows **New version available** with `vOld → vNew · code N`, top release notes, size/date/source and SHA-256
  under **Details**, and a highlighted **Update** primary button.
- **Later** snoozes for **24 hours** only (`stb.updates.state.v1`). Closing the dialog keeps the update chip in
  the top bar / desktop rail, and the popup returns on the next launch until you update or snooze.

## Android: verified in-place upgrade
1. **Update** calls `StbDevice.downloadAndInstallUpdate({url, sha256, fileName, expectedBytes})`.
2. Native downloader accepts **HTTPS on `github.com` / `*.githubusercontent.com` only** (max 6 redirects,
   re-validated per hop), enforces a 256 MiB cap, feed size match, and free-storage headroom.
3. Streams to `files/updates/<name>.apk.part` while hashing **SHA-256**, aborts+deletes on mismatch, then
   atomically renames. A previously verified APK is reused without re-downloading.
4. If "Install unknown apps" is not granted for STB, Android's
   `Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES` panel opens; after allowing it, tap **Update** again and the
   verified APK installs immediately via `FileProvider` + the system package installer.
5. Android itself enforces the **same STB signing certificate** for an in-place upgrade over `v0.1.x`.
   Keep Play Protect enabled; for a new-certificate sideload prompt use **More details → Install anyway**
   only after checking the published SHA-256.

`REQUEST_INSTALL_PACKAGES` exists solely for this user-initiated self-update flow (STB is distributed via
GitHub Releases, not Play Store). If a release lacks a SHA-256, the button becomes **Open release** instead of
installing unverified bytes.

## PWA update
`applyPwaUpdate()` calls `registration.update()`, nudges any waiting worker (`SKIP_WAITING`; `sw.js` already
uses `skipWaiting()` + `clients.claim()`), and reloads once on `controllerchange`. `sw.js` bumps its cache key
per release (`stb-shell-v<version>-bN`) and precaches every tool route + hashed entry assets.

## Manual release flow (unchanged, still required in order)
1. Apply the `stb-update-000N` ZIP on PC with `apply-update.ps1` (`-WhatIf` → `-Verify`).
2. Commit + push `main`; run **Android Release** dry run (`publish` **unticked**), then publish
   (`publish` **ticked**, `prerelease` **unticked**).
3. `git pull --ff-only` to receive the `[skip ci]` `public/releases.json` commit → Vercel redeploys `/download`.
4. On the phone: open STB → the persistent **New version available** popup upgrades in place.

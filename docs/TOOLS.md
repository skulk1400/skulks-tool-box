# Everyday utilities (`stb-update-0006`, v0.1.1 / code 2)

STB’s home route (`/`) is an offline-first utility bench inspired by desktop launchers: instant search (`/` or `Ctrl/Cmd+K`), up to **12 favorites**, honest **`Opened N×`** counts, most-opened and recent rails, category filters, and live status pills (Focus countdown, Clip count, Music playback). All processing is **local** — nothing is uploaded to a server.

## Modules & routes

| ID | Route | What it does | Caps / honest limits |
| --- | --- | --- | --- |
| `documents` | `/documents` (`?clip=<id>`) | Local Markdown / plain-text drafts with autosave, pin, search, `.txt`/`.md` import, XSS-safe preview, safe printable HTML / Save-as-PDF via print, copy/share/export. | ≤100 docs, ≤300,000 chars/doc (`stb.tools.documents.v1`). Preview never loads remote `<img>` or raw HTML; links are allowlisted (`http(s)`, `mailto:`, anchors/root-relative). |
| `convert` | `/convert` (`?tab=table\|encode\|numbers\|image&clip=<id>`) | **Table:** JSON ↔ CSV (auto `, ; \t \|` detection, strict quotes, ragged-row warnings, type inference that preserves leading zeros). **Encode:** Base64 / Hex / URL / HTML entities, case & line cleanup, SHA-256, slug/filename. **Numbers:** SI & IEC data units, signed BigInt bases 2–36, epoch s/ms + `Intl` time-zone timestamps, aspect-ratio fit & rotation. **Image:** local resize/rotate/convert PNG / JPEG / WebP with real output-MIME verification. | JSON/CSV ≤4 MB; Base 2–36 via `BigInt` (no float rounding); epoch heuristic switches s→ms at `1e11`; images ≤32 MiB, ≤8000 px/side, ≤40 MP; WebP/PNG support depends on the browser/WebView canvas encoder (actual MIME is reported, never mislabeled). |
| `link-scanner` | `/link-scanner` (`?url=`) | Offline URL risk triage: scheme allowlist, embedded userinfo/`@`, raw/hex/decimal/octal IPs, loopback/link-local/private hosts, IDN punycode (`xn--`) & mixed-script/lookalike signals, shorteners, nested redirect params (`url`, `redirect`, `next`, `u`, `target`, `dest`, …), excessive subdomains/hyphens/long URLs, control/zero-width/bidi chars, risky file extensions. | `checkedOffline: true` — **not** a live Google Safe Browsing / blocklist / HTTP fetch check. Verdicts: `blocked`, `high`, `caution`, `low`. External open requires a safe `http(s)` URL with no credentials or control/bidi chars; `low` opens directly, `caution` requires a second explicit confirmation step, `high`/`blocked` offer copy/report only. |
| `focus` | `/focus` | Pomodoro / custom Focus + short/long break timer with wall-clock `endsAt` (no drift while backgrounded), pause/reset/skip, auto-advance toggle, long break every 4 focus rounds (when long break ≥15 min), target task checklist, once-per-phase toast + short Web Audio chime, Android **Do Not Disturb** system-settings shortcut. | 1–180 min focus, 1–60 min breaks, NaN-safe defaults 25/5/15; ≤100 tasks (`stb.tools.focus.v1`). STB never claims to force-mute Android: DND opens the system panel (`android.settings.ZEN_MODE_SETTINGS` → priority → Sound). Mobile tab bar shows live `mm:ss` while running. |
| `clips` | `/clips` (PWA share target `?title=&text=&url=`) | Tap-to-paste inbox for links, JSON, code, emails, numbers and text; optional note, pin, kind filter, copy count, dedupe merge, JSON export/import/merge; handoffs to Link Scanner, Convert and Documents; Android **Share → STB** (`text/plain`) intake. | ≤20,000 chars/clip, ≤120 unpinned / ≤250 total, ≤6 MB import (`stb.tools.clips.v1`). **Clipboard is read only when you tap Paste** (or via explicit Share) — never polled in the background. |
| `music` | `/music` | Existing STB Music module, promoted into the launcher catalog with live Now Playing status. | See [MUSIC.md](MUSIC.md). Local/user-imported non-DRM audio only. |
| `phone` | `/phone` | Existing read-only This Phone report + Android settings panels. | See [THIS-PHONE.md](THIS-PHONE.md). |

Legacy `/tools` redirects to `/` (`<Navigate replace>`). Tool pages other than Home are lazy route chunks.

## Cross-tool handoffs

- **Clip → Scan:** opens `/link-scanner?url=<encoded>` (never auto-opens externally).
- **Clip → Convert:** opens `/convert?tab=<encode|table>&clip=<id>` and pre-fills the input pane once.
- **Clip → Document:** opens `/documents?clip=<id>` and creates a new local draft seeded with the clip text (`markdown` for code/text, `plain` preserved verbatim).
- **Link Scanner → Save to Clips / Convert → Save to Clips / Documents → Save to Clips:** uses `addClip` dedupe merge (updates recency rather than duplicating identical normalized text).
- **Android Share → STB:** `MainActivity.onCreate` / `onNewIntent` queues `ACTION_SEND` `text/*` (`EXTRA_TEXT` ≤20,000 chars, `EXTRA_SUBJECT` ≤160 chars) in `StbDevicePlugin`; `ToolsContext` consumes it once (`consumeSharedText`) or on the `sharedText` event and saves it to Clip Inbox (`source: 'android-share'`). `EXTRA_STREAM` URIs are never resolved here.
- **PWA Share Target:** `manifest.webmanifest` declares GET `/clips` (`title`, `text`, `url`); `/clips` combines non-empty fields into one manual review capture (never auto-opened).

## Native `StbDevice` bridge additions (zero new permissions)

Typed TS wrapper: `src/features/phone/native/StbDevicePlugin.ts` · shared native-first I/O with web fallbacks: `src/features/tools/lib/io.ts`.

| Method | Behavior & guardrails |
| --- | --- |
| `readClipboard()` | Main-thread foreground `ClipboardManager` read, coerced to text, capped at 100,000 chars (`truncated: true` when capped). `SecurityException` resolves `{ hasText: false, reason }` with a foreground hint. |
| `setClipboard({ text, label })` | Plain-text clip write (used by `copyPlainText` before `navigator.clipboard`). |
| `saveFile({ fileName, mimeType, text \| base64 })` | `ACTION_CREATE_DOCUMENT` (SAF) + `@ActivityCallback fileSaved`; writes via `ContentResolver.openOutputStream(uri, "wt")` on the single plugin executor so overwriting an existing file truncates cleanly. ≤24 MiB; sanitized filename + MIME-derived extension; cancellation resolves `{ saved: false }`. |
| `shareContent({ title, text } \| { title, fileName, mimeType, base64 })` | Text share (`ACTION_SEND text/plain`, ≤100k chars) or file share (≤16 MiB) staged in `cacheDir/shared`, pruned older than 24 h / beyond 12 recent files, served via `${applicationId}.fileprovider` with `ClipData.newRawUri` + `FLAG_GRANT_READ_URI_PERMISSION`. |
| `openExternal({ url })` | Rejects >8192 chars, control/zero-width/bidi chars, non-`http(s)` schemes, missing host, userinfo or `@` in raw authority; single-arg `java.net.URI` + `toASCIIString()` avoids double-encoding `%xx`; `CATEGORY_BROWSABLE`. |
| `consumeSharedText()` / `'sharedText'` | One-shot queued `text/*` share handoff (`≤20,000` chars, title `≤160`, `receivedAt` epoch ms). |
| `openSettings({ target: 'dnd' })` | `android.settings.ZEN_MODE_SETTINGS` → `Settings.ACTION_ZEN_MODE_PRIORITY_SETTINGS` → `Settings.ACTION_SOUND_SETTINGS`. |

No new `<uses-permission>` entries were added in `0006`.

## Persistence & usage accounting

- `usePersistentState` (`src/features/tools/storage/usePersistentState.ts`): debounced `localStorage` writes, sanitizer on read, ref-tracked hydration so an edit made before storage load is never clobbered, `pagehide`/unmount flush, and quota-error notice.
- Keys: `stb.tools.usage.v1`, `stb.tools.clips.v1`, `stb.tools.focus.v1`, `stb.tools.documents.v1`.
- `recordToolOpen` deduplicates repeat opens within **8 s**, increments integer `opens` only for known catalog IDs, and keeps `mostOpened` separate from explicit favorites.
- **Settings → Reset favorites & counts** clears usage counts/favorites/recents only — clips, notes, documents and focus tasks stay intact.
- Focus ticks on a 1 s interval while running and settles against `Date.now()`, so screen-off / background throttling cannot extend or shorten a phase; each phase boundary fires at most one notification + chime (`notifiedCompletionRef`).

---

## `0008` additions (`v0.2.0` / `versionCode 3`)

### 08 · Clipboard Catcher — `/catcher`
- Storage: `stb.dl.links.v1` (max 500 links), deduped by tracking-stripped `dedupeKey` (`linkDomains.ts`).
- ON/OFF automatic capture is **foreground-only**: when STB returns to the foreground (`appStateChange` /
  `visibilitychange`), it reads the clipboard once if the toggle is ON. **No background timer** — Android 10+
  blocks background clipboard access, and STB does not try to bypass that.
- `Share → STB` links are always routed into the Catcher (derived from `ToolsContext` android-share clips),
  alongside manual **Catch links** / **Read clipboard** taps.
- Groups: **All · TikTok · YouTube · Instagram · Other** (registrable-domain buckets, compact offline suffix
  heuristic — not the full PSL). One tap queues **MP4** or **Audio** into Bulk Downloader under the same tab.

### 09 · Bulk Downloader — `/downloader`
- Storage: `stb.dl.tasks.v1` (max 200), `stb.dl.settings.v1`.
- Per-item or bulk **MP4** / **Audio** choice before starting; destination is **STB Library** (app-private,
  instant offline playback, zero storage permissions) or any **SAF folder** (`ACTION_OPEN_DOCUMENT_TREE`,
  persisted URI grant). With SAF, STB keeps a library copy for instant playback and exports a copy to your folder.
- Android engine: system **`DownloadManager`** over HTTPS into app-scoped staging → survives screen-off /
  backgrounding, supports cancellation and cold-start reconciliation (`syncJobs`), with Wi-Fi-only,
  charging-only (automatic mode), min-free-storage and per-file-size guards. Web/PWA uses streaming
  `fetch` → IndexedDB (`stb-offline-media`) and reports CORS blocks honestly instead of failing silently.
- **Honest audio contract (`AUDIO_CONTAINER_NOTE`):** links that are already `.mp3` stay **`.mp3`**; video/MP4
  sources are **losslessly remuxed to `.m4a` (AAC)** with `MediaExtractor` + `MediaMuxer` (no re-encode,
  no fake `.mp3` rename — Android has no built-in MP3 encoder). Web audio-extraction asks for the Android app.
- Social watch pages show **`needs-extractor`** until your Electron resolver is ported — see
  [`docs/DOWNLOADER_PORT.md`](./DOWNLOADER_PORT.md). No DRM / cookie / login bypass.

### 10 · Offline Videos — `/offline-videos`
- Vertical `scroll-snap` reel feed of finished video downloads (`buildOfflineFeed`), domain-filtered;
  `IntersectionObserver` (≥60% visible) autoplays only the centered slide (starts muted for autoplay policy),
  tap toggles play/pause, swipe moves between downloads. **No comments, no recommendations.**
- **Audio tab** lists finished audio downloads with inline playback + native share/delete.
- Playback uses `Capacitor.convertFileSrc()` for library files (or an LRU-evicted ≤1 GiB cache copy for SAF),
  and IndexedDB object URLs on web.

### 11 · Code Generator — `/code-generator` (two offline packs)
- **QR & Barcodes:** Link, Wi-Fi (escaped `WIFI:` payloads), vCard 3.0 (CRLF + UTF-8-safe 75-octet folding),
  Text, Email, Phone, SMS, Geo → QR (`uqr`, MIT, ECC L/M/Q/H) or CODE128 / EAN-13 / EAN-8 / UPC-A / ITF-14 /
  CODE39 / Codabar / MSI / Pharmacode (`jsbarcode`, MIT, lazy-loaded). Pure GS1 mod-10 check digit
  validation/auto-append. Crisp **SVG** + 2× **PNG** export via SAF/browser download.
- **Dev & Data:** JSON→TS interfaces & JSON→Zod (optional keys + nullable unions across array objects),
  `CREATE TABLE`→TS + typed mock row, cURL→`fetch` (multiline, `--json`, `-G`, `-F`, `-u` redacted by default,
  `--insecure` never carried over), RFC 9562 **UUID v4 + monotonic UUID v7**, unbiased CSPRNG tokens,
  seeded mock JSON, STB/React/HTML scaffolds, and a bounded **Regex Lab** (≤200 matches, 400 ms budget,
  nested-quantifier ReDoS warning).

### Daily tool tips (`stb.tips.{settings,runtime,webSeen}.v1`)
- **≤1 tip per local day**, deterministic FNV-1a rotation over 16 real STB tips, default 10:00, quiet hours
  21:00–08:00 (delivery inside quiet hours moves to quiet-end and is keyed to the actual delivery day).
- Android: `@capacitor/local-notifications` low-importance silent channel `stb_daily_tips`, notification id
  `7401`, inexact scheduling (no `SCHEDULE_EXACT_ALARM`), reuses existing `POST_NOTIFICATIONS` permission.
  Actions: **Take me there** (deep link) · **Remind me later** (one +2 h reminder of the same tip, cancelled if
  it would land in quiet hours) · **Notification settings** (STB tips card + Android app notification panel).
- Web: honest in-app once-per-day dismissible tip card on the Tools home (no fake background push claim).

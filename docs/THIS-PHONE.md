# Module 02 — This Phone

**This Phone** (`/phone`) is a read-only inspector plus a launcher for Android’s real system-settings screens. Android does not let ordinary third-party apps toggle radios, change refresh rate, grant themselves Usage Access, or allow unknown-app installs directly — STB opens the exact settings surface (with documented fallbacks) and **never fakes** a restricted value or toggle.

## Privacy boundary

The native collector (`StbDevicePlugin.java`) and browser probe (`webProbe.ts`) **never read or export**:
- IMEI / MEID / IMSI,
- phone number / line number,
- hardware serial number (`Build.getSerial` / `SERIAL`),
- SIM ICCID or subscriber ID,
- Wi-Fi / Bluetooth MAC addresses.

JSON export contains only the DTO shown on screen (`available`, `collectedAt`, `os`, `identity`, `soc`, `memory`, `storage`, `battery`, `display`, `cameras`, `features`, `network`, `notes`). No runtime permission prompt is needed for the report: network state uses `ConnectivityManager` active-network/link capabilities without location, and Camera2 characteristics are read without opening a camera or requesting `CAMERA`.

## Android data sources & honesty rules

| Area | Source | Caveats surfaced in UI / notes |
| --- | --- | --- |
| **OS & flavor** | `Build.VERSION` (`RELEASE`, `SDK_INT`, `SECURITY_PATCH`, `BASE_OS`, `INCREMENTAL`, `CODENAME`), `Build` IDs/tags/fingerprint, `PackageManager` install source (`getInstallSourceInfo` API 30+, legacy installer on 26–29) | OEM skin version is best-effort via read-only reflective `android.os.SystemProperties`: HyperOS / MIUI, One UI (numeric build decode), ColorOS / OxygenOS / realme UI, vivo / iQOO, Honor MagicOS, Huawei EMUI/Harmony build, Pixel, near-stock OEMs; otherwise `Build.DISPLAY`. Unreadable props are omitted, not guessed. |
| **Identity** | `MANUFACTURER`, `BRAND`, `MODEL`, `DEVICE`, `PRODUCT`, `HARDWARE`, `BOARD`, supported ABIs | Device name uses exposed device/global name or model; verified-boot property is informational. Root indication is explicitly a **heuristic** (`test-keys` / common `su` paths), not Play Integrity or key attestation. |
| **SoC & CPU** | `Build.SOC_MANUFACTURER` / `SOC_MODEL` (API 31+), `/proc/cpuinfo`, sysfs `cpufreq` policy min/max/cur kHz & governors, world-readable thermal zones | Pre-API 31 devices without `/proc/cpuinfo` marketing names show `Build.HARDWARE`/`BOARD`; max frequency ≠ current boost; unreadable thermal nodes are skipped. |
| **Memory** | `ActivityManager.MemoryInfo` total/avail/threshold, `isLowRamDevice` (28+), `Debug` native/Java heap & PSS for STB’s own process | App heap numbers describe STB only, never other apps. |
| **Storage** | `StorageManager` volumes + `StatFs` total/free per volume; `android.app.usage.StorageStatsManager` (API 26+) app/cache/external bytes for STB’s package; `UUID_DEFAULT` total/free when unambiguous | Primary emulated vs removable volumes are labeled; restricted volume stats fall back to `StatFs` with `null` sub-breakdowns rather than invented numbers. |
| **Battery** | Sticky `ACTION_BATTERY_CHANGED` (level/scale/status/plugged/temperature/voltage/health/present) + `BatteryManager` charge µAh, current µA (now/average), energy nWh, capacity %, cycle count (34+) | Current sign convention differs by OEM and is labeled from raw µA; absent counters/cycles stay “Not reported”. Dock plug constant only read on API 33+. |
| **Display** | `android.hardware.display.DisplayManager` + `Display` real px, dp/density, current Hz, `supportedModes` & alternative refresh rates, HDR types & min/max/avg nits, SDR/HDR ratio (34+), wide gamut, round/cutout | Current Hz is sampled at read time (static screens can sit at a lower LTPO rate); supported modes are listed separately. |
| **Cameras** | `CameraManager` + `CameraCharacteristics`: facing, hardware level, focal lengths (mm), apertures (f/), sensor mm, pixel & active array MP, max stream MP, OIS/EIS, flash, logical & physical IDs (`getPhysicalCameraIds` 28+), zoom ratio range (30+), capability names | Many OEMs hide macro/depth/aux sensors behind vendor tags or expose a fused logical camera. Unexposed values stay `null` (“Not reported”) — never inferred from marketing names. |
| **Features & security** | `PackageManager.FEATURE_*` (NFC, BT/LE, Wi-Fi, telephony/modem count, biometrics, UWB, IR, Vulkan/OpenGL ES, fold/hinge, HR & ambient-temp sensors), JCA `Security.getProviders()` | `FEATURE_*` strings inline safely; API-gated constants stay SDK-guarded. JCA providers are those exposed to apps. |
| **Network** | `ConnectivityManager` active `NetworkCapabilities` transports + validated / not-metered flags and `LinkCapabilities` down/up Kbps | Link bandwidth is an interface estimate, not a speed test; VPN transport is distinguished when reported; Wi-Fi SSID is not read. |

## System settings deep links (`StbDevice.openSettings`)

Each target tries ordered `Intent` candidates, checks `resolveActivity` where applicable, catches `ActivityNotFoundException | SecurityException`, and falls back to the nearest working screen. If nothing resolves, the call rejects with a readable message instead of claiming success. Response: `{ opened: true, label, fallback? }`.

| `SettingsTarget` | Primary intent | Fallback chain |
| --- | --- | --- |
| `home` | `ACTION_SETTINGS` | — |
| `about` | `ACTION_DEVICE_INFO_SETTINGS` | `ACTION_SETTINGS` |
| `appDetails` | `ACTION_APPLICATION_DETAILS_SETTINGS` (`package:ke.skulks.toolbox`) | `ACTION_APPLICATION_SETTINGS` → `ACTION_SETTINGS` |
| `appNotifications` | `ACTION_APP_NOTIFICATION_SETTINGS` (`EXTRA_APP_PACKAGE`) | `appDetails` |
| `storage`, `internalStorage` | `ACTION_INTERNAL_STORAGE_SETTINGS` | `ACTION_MEMORY_CARD_SETTINGS` → `ACTION_SETTINGS` |
| `display` | `ACTION_DISPLAY_SETTINGS` | `ACTION_SETTINGS` |
| `nightDisplay` | `ACTION_NIGHT_DISPLAY_SETTINGS` | `ACTION_DISPLAY_SETTINGS` |
| `sound` | `ACTION_SOUND_SETTINGS` | `ACTION_SETTINGS` |
| `battery` | `Intent.ACTION_POWER_USAGE_SUMMARY` / battery settings | `ACTION_BATTERY_SAVER_SETTINGS` → `ACTION_SETTINGS` |
| `batterySaver` | `ACTION_BATTERY_SAVER_SETTINGS` | `ACTION_SETTINGS` |
| `usageAccess` | `ACTION_USAGE_ACCESS_SETTINGS` | `appDetails` → `ACTION_SETTINGS` |
| `wifi` | `ACTION_WIFI_SETTINGS` | `Settings.Panel.ACTION_WIFI` (29+) → `ACTION_WIRELESS_SETTINGS` |
| `bluetooth` | `ACTION_BLUETOOTH_SETTINGS` | `ACTION_WIRELESS_SETTINGS` → `ACTION_SETTINGS` |
| `networkInternet` | `Settings.Panel.ACTION_INTERNET_CONNECTIVITY` (29+) | `ACTION_WIRELESS_SETTINGS` → `ACTION_WIFI_SETTINGS` → `ACTION_SETTINGS` |
| `dataUsage` | `ACTION_DATA_USAGE_SETTINGS` | `ACTION_WIRELESS_SETTINGS` → `ACTION_SETTINGS` |
| `airplaneMode` | `ACTION_AIRPLANE_MODE_SETTINGS` | `ACTION_WIRELESS_SETTINGS` → `ACTION_SETTINGS` |
| `nfc` | `ACTION_NFC_SETTINGS` | `ACTION_WIRELESS_SETTINGS` → `ACTION_SETTINGS` |
| `cast` | `ACTION_CAST_SETTINGS` | `ACTION_DISPLAY_SETTINGS` → `ACTION_SETTINGS` |
| `location` | `ACTION_LOCATION_SOURCE_SETTINGS` | `ACTION_SECURITY_SETTINGS` → `ACTION_SETTINGS` |
| `security` | `ACTION_SECURITY_SETTINGS` | `ACTION_SETTINGS` |
| `biometric` | Biometric / fingerprint settings where supported | `ACTION_SECURITY_SETTINGS` → `ACTION_SETTINGS` |
| `privacy` | `ACTION_PRIVACY_SETTINGS` | `ACTION_SECURITY_SETTINGS` → `ACTION_SETTINGS` |
| `accessibility` | `ACTION_ACCESSIBILITY_SETTINGS` | `ACTION_SETTINGS` |
| `date` | `ACTION_DATE_SETTINGS` | `ACTION_SETTINGS` |
| `language` | `ACTION_LOCALE_SETTINGS` | `ACTION_INPUT_METHOD_SETTINGS` → `ACTION_SETTINGS` |
| `developer` | `ACTION_APPLICATION_DEVELOPMENT_SETTINGS` | `ACTION_DEVICE_INFO_SETTINGS` (tap Build number 7× if hidden) → `ACTION_SETTINGS` |
| `unknownSources` | `ACTION_MANAGE_UNKNOWN_APP_SOURCES` (`package:ke.skulks.toolbox`) | App/security settings → `ACTION_SETTINGS` |

Android has no `Settings.ACTION_STORAGE_SETTINGS` or `Settings.ACTION_NETWORK_INTERNET_SETTINGS`, and `Settings.Panel` has no `ACTION_BLUETOOTH` — STB uses the real API-checked constants above (see `StbDevicePlugin.java` for the exact ordered candidate list per target).

## Browser view (`/phone` on Vercel / desktop)

Browsers expose far less hardware detail. `webProbe.ts` reports only standard browser-exposed values without extra permissions — viewport/screen CSS px & DPR, gamut / dynamic-range media queries, `navigator.hardwareConcurrency`, coarse `navigator.deviceMemory` where present, `navigator.storage.estimate()` **origin** quota/usage (not whole-disk free space), online state / `NetworkInformation` hints where exposed, and low-entropy UA / UA-CH platform hints — and marks the rest “Not exposed to web”. It never presents origin storage quota as phone storage or UA strings as SoC specs.

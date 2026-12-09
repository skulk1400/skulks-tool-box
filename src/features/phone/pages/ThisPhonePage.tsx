import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Aperture,
  BatteryCharging,
  Bluetooth,
  Camera,
  Cpu,
  Download,
  ExternalLink,
  FileJson,
  Fingerprint,
  Gauge,
  HardDrive,
  Info,
  MemoryStick,
  MonitorSmartphone,
  Moon,
  Nfc,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Smartphone,
  Volume2,
  Wifi,
} from 'lucide-react';
import { EmptyState } from '../../../components/Controls';
import { useMusicData } from '../../music/state/MusicContext';
import { formatTime } from '../../music/lib/format';
import {
  StbDeviceNative,
  isNativeDevicePluginAvailable,
  type AndroidDeviceReport,
  type CameraLensReport,
  type SettingsTarget,
  type StorageVolumeReport,
} from '../native/StbDevicePlugin';
import {
  estimateWebRefreshRate,
  estimateWebStorage,
  formatBytesAuto,
  probeWebGpu,
  readWebBattery,
  type WebBatterySample,
  type WebRefreshRateSample,
  type WebStorageEstimate,
} from '../lib/webProbe';

function yesNo(value: boolean | null | undefined): string {
  return value === true ? 'Yes' : value === false ? 'No' : 'Not exposed';
}

function pct(used: number, total: number): number {
  return total > 0 ? Math.min(100, Math.max(0, (used / total) * 100)) : 0;
}

function StorageCard({ volume }: { volume: StorageVolumeReport }) {
  const percent = pct(volume.usedBytes, volume.totalBytes);
  return (
    <article className="storage-card">
      <div className="storage-card-head">
        <span className="spec-icon"><HardDrive size={18} /></span>
        <div><strong>{volume.label}</strong><small>{volume.kind} · {volume.removable ? 'removable' : volume.emulated ? 'emulated shared' : 'built-in'}</small></div>
        <strong className="storage-free">{formatBytesAuto(volume.freeBytes)} free</strong>
      </div>
      <div className="meter-track" role="meter" aria-label={`${volume.label} used`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)}>
        <span className={percent > 90 ? 'is-hot' : ''} style={{ width: `${percent}%` }} />
      </div>
      <div className="storage-numbers">
        <span>Used <strong>{formatBytesAuto(volume.usedBytes)}</strong> ({percent.toFixed(1)}%)</span>
        <span>Total <strong>{formatBytesAuto(volume.totalBytes)}</strong></span>
      </div>
      {(typeof volume.appBytes === 'number' || typeof volume.cacheBytes === 'number') && (
        <small className="field-hint">STB app data: {formatBytesAuto(volume.appBytes, '—')} · cache: {formatBytesAuto(volume.cacheBytes, '—')}</small>
      )}
    </article>
  );
}

function FocalSummary(camera: CameraLensReport): string {
  if (!camera.focalLengthsMm.length) return 'Focal length not reported';
  return camera.focalLengthsMm.map((mm) => `${Number(mm.toFixed(2))} mm`).join(' / ');
}

const SETTINGS_GROUPS: Array<{ title: string; items: Array<{ target: SettingsTarget; label: string; hint: string; icon: typeof Wifi }> }> = [
  {
    title: 'Network & connections',
    items: [
      { target: 'networkInternet', label: 'Network & internet', hint: 'Wi-Fi, mobile & SIM', icon: Wifi },
      { target: 'bluetooth', label: 'Bluetooth', hint: 'Pairing & connected devices', icon: Bluetooth },
      { target: 'dataUsage', label: 'Data usage', hint: 'Per-app mobile data', icon: Gauge },
      { target: 'airplaneMode', label: 'Airplane mode', hint: 'Wireless radios', icon: Smartphone },
      { target: 'nfc', label: 'NFC & payments', hint: 'If supported by device', icon: Nfc },
      { target: 'cast', label: 'Cast screen', hint: 'Where OEM exposes it', icon: MonitorSmartphone },
    ],
  },
  {
    title: 'Display, sound & battery',
    items: [
      { target: 'display', label: 'Display', hint: 'Brightness, timeout, refresh rate', icon: MonitorSmartphone },
      { target: 'nightDisplay', label: 'Night Light / Eye comfort', hint: 'Color temperature', icon: Moon },
      { target: 'sound', label: 'Sound & vibration', hint: 'Volumes, ringtone, Dolby/FX', icon: Volume2 },
      { target: 'battery', label: 'Battery', hint: 'Usage & OEM health page', icon: BatteryCharging },
      { target: 'batterySaver', label: 'Battery saver', hint: 'System power saving', icon: BatteryCharging },
    ],
  },
  {
    title: 'Storage, apps & privacy',
    items: [
      { target: 'storage', label: 'Device storage', hint: 'System storage manager', icon: HardDrive },
      { target: 'internalStorage', label: 'Free up space', hint: 'Memory / storage cleanup', icon: HardDrive },
      { target: 'appDetails', label: 'STB app settings', hint: 'Permissions, data, battery', icon: Settings2 },
      { target: 'appNotifications', label: 'STB notifications', hint: 'Media playback alerts', icon: Info },
      { target: 'unknownSources', label: 'Install unknown apps', hint: 'Per-app APK install permission', icon: ShieldCheck },
      { target: 'privacy', label: 'Privacy dashboard', hint: 'Permission manager', icon: ShieldCheck },
    ],
  },
  {
    title: 'Security & system',
    items: [
      { target: 'security', label: 'Security', hint: 'Screen lock & updates', icon: ShieldCheck },
      { target: 'biometric', label: 'Biometrics / fingerprint', hint: 'Enrolled unlock methods', icon: Fingerprint },
      { target: 'location', label: 'Location', hint: 'GPS & scanning', icon: Info },
      { target: 'accessibility', label: 'Accessibility', hint: 'Display & interaction aids', icon: Info },
      { target: 'date', label: 'Date & time', hint: 'Timezone & 24-hour clock', icon: Info },
      { target: 'language', label: 'System languages', hint: 'Locale & input', icon: Info },
      { target: 'about', label: 'About phone', hint: 'OEM build & regulatory info', icon: Smartphone },
      { target: 'developer', label: 'Developer options', hint: 'After OEM build-number unlock', icon: Cpu },
    ],
  },
];

function WebPhoneView() {
  const [storage, setStorage] = useState<WebStorageEstimate | null>(null);
  const [rate, setRate] = useState<WebRefreshRateSample | null>(null);
  const [battery, setBattery] = useState<WebBatterySample | null>(null);
  const [gpu, setGpu] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { effectiveType?: string; downlink?: number; rtt?: number; saveData?: boolean; type?: string };
    userAgentData?: { platform?: string; mobile?: boolean; brands?: Array<{ brand: string; version: string }> };
  };

  const probe = useCallback(async () => {
    setProbing(true);
    const [s, r, b] = await Promise.all([estimateWebStorage(), estimateWebRefreshRate(1100), readWebBattery()]);
    setStorage(s);
    setRate(r);
    setBattery(b);
    setGpu(probeWebGpu());
    setProbing(false);
  }, []);

  useEffect(() => { void probe(); }, [probe]);

  const used = storage?.usageBytes ?? null;
  const quota = storage?.quotaBytes ?? null;
  const quotaPercent = used !== null && quota ? pct(used, quota) : 0;

  return (
    <div className="view-stack">
      <div className="inline-alert alert-info">
        <strong>Browser sandbox view.</strong> A web page cannot read Android build/security patch, SoC model, battery health, camera sensor characteristics or real phone partitions. Everything below is only what this browser exposes.
        <div className="button-row" style={{ marginTop: 10 }}>
          <Link to="/download" className="button button-primary button-small"><Download size={14} /> Get Android APK for full report</Link>
          <button type="button" className="button button-ghost button-small" onClick={() => void probe()} disabled={probing}><RefreshCw size={14} /> Re-probe browser</button>
        </div>
      </div>

      <section className="tool-card">
        <div className="card-header"><span className="eyebrow"><HardDrive size={13} /> BROWSER ORIGIN QUOTA</span><h2>STB web storage (not phone disk)</h2></div>
        <div className="storage-card">
          <div className="storage-card-head">
            <div><strong>{formatBytesAuto(used)} used by this site</strong><small>IndexedDB audio, artwork & Cache Storage · persisted: {yesNo(storage?.persisted)}</small></div>
            <strong className="storage-free">Quota {formatBytesAuto(quota)}</strong>
          </div>
          <div className="meter-track"><span style={{ width: `${Math.max(quota && used ? 1 : 0, Math.min(100, quotaPercent))}%` }} /></div>
          <small className="field-hint">Browser quota is an eviction allowance for this origin—not total device capacity.</small>
        </div>
      </section>

      <div className="spec-card-grid">
        <section className="tool-card">
          <div className="card-header"><span className="eyebrow"><Cpu size={13} /> RUNTIME</span><h2>CPU, memory & GPU</h2></div>
          <dl className="spec-list">
            <div><dt>Logical cores</dt><dd>{navigator.hardwareConcurrency || 'Not exposed'}</dd></div>
            <div><dt>Approx. RAM (browser cap)</dt><dd>{nav.deviceMemory ? `≥ ${nav.deviceMemory} GiB (coarse hint)` : 'Not exposed by this browser'}</dd></div>
            <div><dt>JS heap limit</dt><dd>{formatBytesAuto((performance as Performance & { memory?: { jsHeapSizeLimit?: number } }).memory?.jsHeapSizeLimit)}</dd></div>
            <div><dt>WebGL renderer</dt><dd>{gpu ?? 'Not exposed / blocked'}</dd></div>
          </dl>
        </section>

        <section className="tool-card">
          <div className="card-header"><span className="eyebrow"><MonitorSmartphone size={13} /> VIEWPORT & PANEL</span><h2>Display</h2></div>
          <dl className="spec-list">
            <div><dt>Screen</dt><dd>{screen.width} × {screen.height} px @ {window.devicePixelRatio}× DPR</dd></div>
            <div><dt>Available area</dt><dd>{screen.availWidth} × {screen.availHeight} px</dd></div>
            <div><dt>Color depth / gamut</dt><dd>{screen.colorDepth}-bit · {matchMedia('(color-gamut: p3)').matches ? 'Display-P3+' : 'sRGB'} · {matchMedia('(dynamic-range: high)').matches ? 'HDR reported' : 'SDR reported'}</dd></div>
            <div><dt>Frame cadence</dt><dd>{rate?.fps ? `~${rate.fps} Hz (${rate.samples} frames)` : probing ? 'Measuring…' : 'Unavailable'}</dd></div>
          </dl>
          {rate?.note && <small className="field-hint">{rate.note}</small>}
        </section>

        <section className="tool-card">
          <div className="card-header"><span className="eyebrow"><BatteryCharging size={13} /> POWER</span><h2>Battery</h2></div>
          {battery ? (
            <dl className="spec-list">
              <div><dt>Level</dt><dd>{battery.levelPercent}%</dd></div>
              <div><dt>Charging</dt><dd>{battery.charging ? 'Yes' : 'No / on battery'}</dd></div>
              <div><dt>Time to full / empty</dt><dd>{battery.chargingTimeSeconds ? formatTime(battery.chargingTimeSeconds * 1000) : battery.dischargingTimeSeconds ? formatTime(battery.dischargingTimeSeconds * 1000) : 'Not estimated'}</dd></div>
            </dl>
          ) : <p className="muted-callout">Battery Status API is not exposed here (removed in several browsers for privacy).</p>}
        </section>

        <section className="tool-card">
          <div className="card-header"><span className="eyebrow"><Wifi size={13} /> CLIENT</span><h2>Platform & connection</h2></div>
          <dl className="spec-list">
            <div><dt>UA-CH platform</dt><dd>{nav.userAgentData?.platform ?? navigator.platform ?? 'Unknown'}</dd></div>
            <div><dt>Mobile hint</dt><dd>{typeof nav.userAgentData?.mobile === 'boolean' ? yesNo(nav.userAgentData.mobile) : 'Not exposed'}</dd></div>
            <div><dt>Online</dt><dd>{navigator.onLine ? 'Yes' : 'Offline'} · {nav.connection?.effectiveType ?? nav.connection?.type ?? 'type hidden'}</dd></div>
            <div><dt>Downlink / RTT / data saver</dt><dd>{nav.connection?.downlink ? `${nav.connection.downlink} Mb/s` : '—'} · {nav.connection?.rtt ? `${nav.connection.rtt} ms` : '—'} · {yesNo(nav.connection?.saveData)}</dd></div>
            <div><dt>Language / timezone</dt><dd>{navigator.language} · {Intl.DateTimeFormat().resolvedOptions().timeZone}</dd></div>
          </dl>
        </section>
      </div>
    </div>
  );
}

export function ThisPhonePage() {
  const native = isNativeDevicePluginAvailable();
  const { notify } = useMusicData();
  const [report, setReport] = useState<AndroidDeviceReport | null>(null);
  const [loading, setLoading] = useState(native);
  const [error, setError] = useState<string | null>(null);
  const [settingsFilter, setSettingsFilter] = useState('');

  const refresh = useCallback(async () => {
    if (!native) return;
    setLoading(true);
    setError(null);
    try {
      setReport(await StbDeviceNative.getDeviceReport());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Native device report failed.');
    } finally {
      setLoading(false);
    }
  }, [native]);

  useEffect(() => {
    if (!native) return;
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, 30_000);
    return () => window.clearInterval(timer);
  }, [native, refresh]);

  const openSettings = async (target: SettingsTarget, label: string) => {
    if (!native) {
      notify(`“${label}” deep links work in the Android APK; browsers cannot open Android system settings.`, 'info');
      return;
    }
    try {
      const result = await StbDeviceNative.openSettings({ target });
      notify(result.fallback ? `${label} is not exposed by this OEM build; opened ${result.label} instead.` : `Opened ${result.label}.`, result.fallback ? 'warning' : 'success');
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : `Could not open ${label}.`, 'error');
    }
  };

  const exportReport = () => {
    if (!report) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `stb-device-report-${report.identity.model.replace(/[^a-z0-9_-]+/gi, '-')}-${new Date().toISOString().slice(0, 10)}.json`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    notify('Device report exported as JSON (no IMEI, phone number or serial collected).', 'success');
  };

  const filteredGroups = useMemo(() => {
    const q = settingsFilter.trim().toLowerCase();
    if (!q) return SETTINGS_GROUPS;
    return SETTINGS_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter((item) => `${item.label} ${item.hint} ${group.title}`.toLowerCase().includes(q)),
    })).filter((group) => group.items.length > 0);
  }, [settingsFilter]);

  return (
    <div className="page phone-page">
      <header className="page-header split">
        <div>
          <span className="module-kicker"><Smartphone size={14} /> MODULE 02 · THIS PHONE</span>
          <h1>{native && report ? report.identity.marketingName || `${report.identity.manufacturer} ${report.identity.model}` : 'This Phone'}</h1>
          <p>
            {native
              ? 'Read-only hardware & OS inspection plus exact system settings shortcuts. Restricted values are never simulated.'
              : 'Browser-visible diagnostics now; full Android hardware, storage and settings deep links in the STB APK.'}
          </p>
        </div>
        <div className="button-row">
          {native && <button type="button" className="button button-secondary" onClick={() => void refresh()} disabled={loading}><RefreshCw size={16} className={loading ? 'spin-slow' : ''} /> Refresh</button>}
          {native && report && <button type="button" className="button button-ghost" onClick={exportReport}><FileJson size={16} /> Export JSON</button>}
        </div>
      </header>

      {!native && <WebPhoneView />}
      {error && <div className="inline-alert alert-error" role="alert">{error}</div>}
      {native && loading && !report && <div className="page-loading">Reading Android device characteristics…</div>}

      {native && report && (
        <div className="view-stack">
          <section className="phone-summary-strip">
            <div><span>Android</span><strong>{report.os.release} <small>API {report.os.sdkInt}</small></strong><em>{report.os.flavor}</em></div>
            <div><span>Security patch</span><strong>{report.os.securityPatch ?? 'Not reported'}</strong><em>Verified boot: {report.features.verifiedBoot ?? 'unknown'}</em></div>
            <div><span>SoC</span><strong>{report.soc.socModel ?? report.soc.hardware}</strong><em>{report.soc.cpuCoreCount} cores · {report.soc.socManufacturer ?? 'vendor hidden'}</em></div>
            <div><span>RAM</span><strong>{formatBytesAuto(report.memory.availableRamBytes)} free</strong><em>of {formatBytesAuto(report.memory.totalRamBytes)}</em></div>
          </section>

          <section className="tool-card">
            <div className="card-header split">
              <div><span className="eyebrow"><HardDrive size={13} /> CAPACITY</span><h2>Storage volumes</h2></div>
              <button type="button" className="button button-ghost button-small" onClick={() => void openSettings('storage', 'Device storage')}>Manage storage <ExternalLink size={13} /></button>
            </div>
            <div className="storage-grid">
              {report.storage.volumes.map((volume) => <StorageCard key={volume.id} volume={volume} />)}
            </div>
            <small className="field-hint">{report.storage.note}</small>
          </section>

          <div className="spec-card-grid">
            <section className="tool-card">
              <div className="card-header"><span className="eyebrow"><Smartphone size={13} /> BUILD & FLAVOR</span><h2>Android & identity</h2></div>
              <dl className="spec-list">
                <div><dt>OS flavor / skin</dt><dd>{report.os.flavor}{report.os.oemHints.length ? ` · ${report.os.oemHints.join(', ')}` : ''}</dd></div>
                <div><dt>Android / API</dt><dd>{report.os.release} (SDK {report.os.sdkInt}) · {report.os.codename}</dd></div>
                <div><dt>Security patch</dt><dd>{report.os.securityPatch ?? 'Not exposed'}</dd></div>
                <div><dt>Build ID / incremental</dt><dd className="mono">{report.os.buildId} · {report.os.incremental}</dd></div>
                <div><dt>Build type / tags</dt><dd>{report.os.buildType} · {report.os.tags}</dd></div>
                {report.os.baseOs && <div><dt>Base OS</dt><dd>{report.os.baseOs}</dd></div>}
                <div><dt>Manufacturer / brand</dt><dd>{report.identity.manufacturer} / {report.identity.brand}</dd></div>
                <div><dt>Model / device name</dt><dd>{report.identity.model}{report.identity.deviceName ? ` · “${report.identity.deviceName}”` : ''}</dd></div>
                <div><dt>Codename / product</dt><dd className="mono">{report.identity.device} / {report.identity.product}</dd></div>
                <div><dt>ABIs</dt><dd>{report.identity.supportedAbis.join(', ')}</dd></div>
                <div><dt>Installer</dt><dd>{report.os.installer ?? 'Unknown / sideloaded'}</dd></div>
                <div><dt>Root indicator</dt><dd>{report.os.isRootHint ? 'su/test-key hint seen (not proof)' : 'No basic test-key/su hint'}</dd></div>
              </dl>
              <small className="field-hint">{report.os.rootHintNote}</small>
            </section>

            <section className="tool-card">
              <div className="card-header"><span className="eyebrow"><Cpu size={13} /> SILICON</span><h2>SoC & RAM</h2></div>
              <dl className="spec-list">
                <div><dt>SoC vendor / model</dt><dd>{[report.soc.socManufacturer, report.soc.socModel].filter(Boolean).join(' · ') || 'Not exposed before Android 12 or by this build'}</dd></div>
                <div><dt>Hardware / board</dt><dd className="mono">{report.soc.hardware} / {report.soc.board}</dd></div>
                <div><dt>Online CPUs</dt><dd>{report.soc.cpuCoreCount}</dd></div>
                {report.soc.processorDescription && <div><dt>CPU description</dt><dd>{report.soc.processorDescription}</dd></div>}
                {report.soc.maxFrequenciesKHz.some((value) => value) && (
                  <div><dt>Max freq per CPU</dt><dd className="wrap-anywhere">{report.soc.maxFrequenciesKHz.map((khz, i) => khz ? `C${i}:${(khz / 1e6).toFixed(2)}G` : null).filter(Boolean).join(' · ')}</dd></div>
                )}
                <div><dt>Total / available RAM</dt><dd>{formatBytesAuto(report.memory.totalRamBytes)} / {formatBytesAuto(report.memory.availableRamBytes)}</dd></div>
                <div><dt>Low-RAM threshold</dt><dd>{formatBytesAuto(report.memory.lowMemoryThresholdBytes)}</dd></div>
                <div><dt>Low-RAM device flag</dt><dd>{yesNo(report.memory.isLowRamDevice)}</dd></div>
                <div><dt>App heap class</dt><dd>{report.memory.activityMemoryClassMb} MB (large: {report.memory.largeMemoryClassMb} MB)</dd></div>
                <div><dt>STB native heap</dt><dd>{formatBytesAuto(report.memory.nativeHeapAllocatedBytes)} / {formatBytesAuto(report.memory.nativeHeapSizeBytes)}</dd></div>
              </dl>
              <small className="field-hint">{report.soc.note}</small>
            </section>

            <section className="tool-card">
              <div className="card-header split">
                <div><span className="eyebrow"><BatteryCharging size={13} /> POWER</span><h2>Battery</h2></div>
                {report.battery.levelPercent !== null && <strong className="big-readout small">{report.battery.levelPercent}%</strong>}
              </div>
              {report.battery.present ? (
                <dl className="spec-list">
                  <div><dt>Status / source</dt><dd>{report.battery.status} · {report.battery.plugged}</dd></div>
                  <div><dt>Health</dt><dd>{report.battery.health}{report.battery.designCapacityPercent !== null ? ` · ~${report.battery.designCapacityPercent}% design estimate` : ''}</dd></div>
                  <div><dt>Temperature / voltage</dt><dd>{report.battery.temperatureC !== null ? `${report.battery.temperatureC.toFixed(1)} °C` : '—'} · {report.battery.voltageV !== null ? `${report.battery.voltageV.toFixed(3)} V` : '—'}</dd></div>
                  <div><dt>Chemistry</dt><dd>{report.battery.technology ?? 'Not reported'}</dd></div>
                  <div><dt>Instant current</dt><dd>{report.battery.currentNowUa !== null ? `${(report.battery.currentNowUa / 1000).toFixed(0)} mA` : 'Not exposed'}</dd></div>
                  <div><dt>Charge / energy counter</dt><dd>{report.battery.chargeCounterUah !== null ? `${(report.battery.chargeCounterUah / 1000).toFixed(0)} mAh` : '—'} · {report.battery.energyCounterNwh !== null ? `${(report.battery.energyCounterNwh / 1e6).toFixed(2)} Wh` : '—'}</dd></div>
                  {report.battery.cycleCount !== null && <div><dt>Cycle count</dt><dd>{report.battery.cycleCount}</dd></div>}
                </dl>
              ) : <p className="muted-callout">No battery broadcast reported on this device/emulator.</p>}
              <small className="field-hint">{report.battery.chargingStatusNote}</small>
            </section>

            <section className="tool-card">
              <div className="card-header split">
                <div><span className="eyebrow"><MonitorSmartphone size={13} /> PANEL</span><h2>Display</h2></div>
                <strong className="big-readout small">{report.display.currentRefreshRateHz.toFixed(0)} Hz</strong>
              </div>
              <dl className="spec-list">
                <div><dt>Resolution</dt><dd>{report.display.widthPx} × {report.display.heightPx} px</dd></div>
                <div><dt>Density / logical size</dt><dd>{report.display.densityDpi} dpi ({report.display.density.toFixed(2)}×) · {report.display.widthDp} × {report.display.heightDp} dp</dd></div>
                <div><dt>Supported refresh rates</dt><dd>{[...new Set(report.display.modes.map((mode) => Math.round(mode.refreshRateHz)))].sort((a, b) => a - b).map((hz) => `${hz} Hz`).join(' · ') || 'Only current mode exposed'}</dd></div>
                <div><dt>App frame rate window</dt><dd>{report.display.minRefreshRateHz !== null ? `${report.display.minRefreshRateHz.toFixed(0)}–${report.display.maxRefreshRateHz?.toFixed(0)} Hz` : 'System managed'}</dd></div>
                <div><dt>Modes</dt><dd>{report.display.modes.map((mode) => `${mode.widthPx}×${mode.heightPx}@${Math.round(mode.refreshRateHz)}`).join(', ')}</dd></div>
                <div><dt>HDR formats</dt><dd>{report.display.hdrTypes.length ? report.display.hdrTypes.join(', ') : 'None / SDR only'}</dd></div>
                <div><dt>Luminance range</dt><dd>{report.display.minLuminanceNits !== null ? `${report.display.minLuminanceNits.toFixed(3)}–${report.display.maxLuminanceNits?.toFixed(0)} nits` : 'Not reported'}</dd></div>
                <div><dt>HDR/SDR ratio</dt><dd>{report.display.hdrSdrRatio !== null ? `${report.display.hdrSdrRatio.toFixed(2)}×` : 'Not exposed (API < 34 or unsupported)'}</dd></div>
                <div><dt>Wide gamut / cutout / round</dt><dd>{yesNo(report.display.wideColorGamut)} / {yesNo(report.display.cutout)} / {yesNo(report.display.round)}</dd></div>
              </dl>
              <small className="field-hint">{report.display.userRefreshRateNote}</small>
            </section>
          </div>

          <section className="tool-card">
            <div className="card-header split">
              <div><span className="eyebrow"><Camera size={13} /> OPTICS · {report.cameras.logicalCount} LOGICAL CAMERA{report.cameras.logicalCount === 1 ? '' : 'S'}</span><h2>Camera lenses & sensors</h2></div>
              <Aperture size={20} className="muted-icon" />
            </div>
            {report.cameras.lenses.length ? (
              <div className="camera-grid">
                {report.cameras.lenses.map((camera) => (
                  <article key={camera.id} className="camera-card">
                    <div className="camera-head">
                      <span className="camera-facing">{camera.facing}</span>
                      <strong>Camera {camera.id}</strong>
                      <small>{camera.hardwareLevel}</small>
                    </div>
                    <dl className="spec-list compact">
                      <div><dt>Focal length(s)</dt><dd>{FocalSummary(camera)}</dd></div>
                      <div><dt>Aperture(s)</dt><dd>{camera.apertures.length ? camera.apertures.map((f) => `ƒ/${f.toFixed(1)}`).join(' / ') : 'Not reported'}</dd></div>
                      <div><dt>Active array</dt><dd>{camera.pixelArrayWidth && camera.pixelArrayHeight ? `${camera.pixelArrayWidth}×${camera.pixelArrayHeight} (${camera.activeArrayMegapixels?.toFixed(1) ?? '?'} MP)` : 'Not reported'}</dd></div>
                      <div><dt>Max output stream</dt><dd>{camera.maxResolutionMp ? `${camera.maxResolutionMp.toFixed(1)} MP` : 'Not reported'}</dd></div>
                      <div><dt>Sensor size</dt><dd>{camera.sensorWidthMm && camera.sensorHeightMm ? `${camera.sensorWidthMm.toFixed(2)} × ${camera.sensorHeightMm.toFixed(2)} mm` : 'Not reported'}</dd></div>
                      <div><dt>OIS / EIS / flash</dt><dd>{yesNo(camera.opticalStabilization)} / {yesNo(camera.digitalStabilization)} / {yesNo(camera.flash)}</dd></div>
                      {camera.zoomRatioRange && <div><dt>In-sensor zoom range</dt><dd>{camera.zoomRatioRange.min.toFixed(1)}× – {camera.zoomRatioRange.max.toFixed(1)}×</dd></div>}
                      {camera.physicalCameraIds.length > 0 && <div><dt>Physical sub-cameras</dt><dd>{camera.physicalCameraIds.join(', ')}</dd></div>}
                    </dl>
                    {camera.capabilities.length > 0 && <div className="tag-row">{camera.capabilities.slice(0, 8).map((cap) => <span key={cap}>{cap}</span>)}</div>}
                  </article>
                ))}
              </div>
            ) : <p className="muted-callout">No camera devices exposed by CameraManager.</p>}
            <small className="field-hint">{report.cameras.note}</small>
          </section>

          <section className="tool-card">
            <div className="card-header"><span className="eyebrow"><MemoryStick size={13} /> RADIO, SENSORS & SECURITY</span><h2>Hardware features</h2></div>
            <div className="feature-chip-grid">
              {([
                ['Telephony', report.features.telephony], ['Wi-Fi', report.features.wifi], ['Wi-Fi 5 GHz', report.features.wifi5Ghz],
                ['Wi-Fi 6 GHz', report.features.wifi6Ghz], ['Bluetooth', report.features.bluetooth], ['BLE', report.features.bluetoothLe],
                ['NFC', report.features.nfc], ['UWB', report.features.uwb], ['Fingerprint HW', report.features.fingerprint],
                ['Face HW', report.features.faceAuth], ['Iris HW', report.features.irisAuth], ['StrongBox', report.features.strongboxKeystore],
                ['Hardware Keystore', report.features.hardwareKeystore], ['Gyroscope', report.features.gyroscope],
                ['Accelerometer', report.features.accelerometer], ['Barometer', report.features.barometer],
                ['Step counter', report.features.stepCounter], ['Heart rate sensor', report.features.heartRate],
                ['Pro audio', report.features.audioPro], ['Low-latency audio', report.features.audioLowLatency],
                ['MIDI', report.features.midi], ['USB host', report.features.usbHost],
              ] as Array<[string, boolean]>).map(([label, supported]) => (
                <span key={label} className={`feature-chip ${supported ? 'yes' : 'no'}`}>{supported ? '●' : '○'} {label}</span>
              ))}
            </div>
            <dl className="spec-list" style={{ marginTop: 14 }}>
              <div><dt>SIM slots / active</dt><dd>{report.features.simCount !== null ? `${report.features.simCount} (TelephonyManager)` : report.features.telephony ? 'Not exposed' : 'No telephony feature'}</dd></div>
              <div><dt>Network</dt><dd>{report.features.network.connected ? report.features.network.transports.join(' + ') || 'Connected' : 'Offline'}{report.features.network.validated ? ' · validated' : ''} · {report.features.network.metered ? 'metered' : 'unmetered/unknown'}</dd></div>
              <div><dt>Link capacity</dt><dd>{report.features.network.linkDownstreamKbps ? `↓ ${(report.features.network.linkDownstreamKbps / 1000).toFixed(0)} Mb/s` : '—'} / {report.features.network.linkUpstreamKbps ? `↑ ${(report.features.network.linkUpstreamKbps / 1000).toFixed(0)} Mb/s` : '—'}</dd></div>
              <div><dt>Security provider</dt><dd>{report.features.securityProvider ?? 'Unknown'}</dd></div>
              <div><dt>Fold / windowing</dt><dd>{report.features.foldPostures.length ? report.features.foldPostures.join(', ') : 'No fold feature flags'} · freeform {yesNo(report.features.freeformWindows)} · PiP {yesNo(report.features.pictureInPicture)}</dd></div>
            </dl>
            <small className="field-hint">{report.features.network.note}</small>
          </section>

          {report.notes.length > 0 && (
            <details className="capability-details tool-card">
              <summary><Info size={14} /> Collection boundaries & privacy</summary>
              <ul>{report.notes.map((note) => <li key={note}>{note}</li>)}</ul>
            </details>
          )}
        </div>
      )}

      <section className="settings-launcher">
        <div className="section-heading-inline split">
          <div><span className="eyebrow">EXACT SYSTEM SHORTCUTS</span><h2>Change allowed settings in Android</h2></div>
          <input className="compact-input" value={settingsFilter} onChange={(event) => setSettingsFilter(event.target.value)} placeholder="Filter settings…" aria-label="Filter system settings shortcuts" />
        </div>
        <p className="field-hint">
          Modern Android restricts direct changes to Wi-Fi, mobile data, airplane mode, refresh rate, location, Bluetooth discovery and security toggles from third-party apps. STB opens the exact system panel rather than pretending a toggle succeeded. STB’s own theme, accent, audio scan filters and DSP live in <Link to="/settings">STB Settings</Link>.
        </p>
        {filteredGroups.length ? filteredGroups.map((group) => (
          <div key={group.title} className="settings-group">
            <h3>{group.title}</h3>
            <div className="settings-grid">
              {group.items.map(({ target, label, hint, icon: Icon }) => (
                <button key={target} type="button" className="settings-tile" onClick={() => void openSettings(target, label)}>
                  <Icon size={18} />
                  <span><strong>{label}</strong><small>{hint}</small></span>
                  <ExternalLink size={13} />
                </button>
              ))}
            </div>
          </div>
        )) : (
          <EmptyState title="No matching system panel" description="Try “battery”, “display”, “storage” or “wifi”." />
        )}
      </section>
    </div>
  );
}

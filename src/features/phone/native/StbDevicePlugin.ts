import { registerPlugin } from '@capacitor/core';
import { Capacitor } from '@capacitor/core';

export interface StorageVolumeReport {
  id: string;
  label: string;
  kind: 'internal' | 'shared' | 'removable' | 'app';
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
  appBytes?: number;
  cacheBytes?: number;
  removable: boolean;
  emulated: boolean;
}

export interface BatteryReport {
  present: boolean;
  levelPercent: number | null;
  scale: number | null;
  status: 'charging' | 'discharging' | 'full' | 'not-charging' | 'unknown';
  plugged: 'ac' | 'usb' | 'wireless' | 'dock' | 'none' | 'unknown';
  health: 'good' | 'overheat' | 'dead' | 'over-voltage' | 'failure' | 'cold' | 'unknown';
  technology: string | null;
  temperatureC: number | null;
  voltageV: number | null;
  designCapacityPercent: number | null;
  chargeCounterUah: number | null;
  energyCounterNwh: number | null;
  currentNowUa: number | null;
  cycleCount: number | null;
  chargingStatusNote: string;
}

export interface DisplayModeReport {
  id: number;
  widthPx: number;
  heightPx: number;
  refreshRateHz: number;
}

export interface DisplayReport {
  name: string;
  widthPx: number;
  heightPx: number;
  densityDpi: number;
  density: number;
  scaledDensity: number;
  widthDp: number;
  heightDp: number;
  currentRefreshRateHz: number;
  minRefreshRateHz: number | null;
  maxRefreshRateHz: number | null;
  modes: DisplayModeReport[];
  hdrTypes: string[];
  maxLuminanceNits: number | null;
  minLuminanceNits: number | null;
  hdrSdrRatio: number | null;
  wideColorGamut: boolean;
  cutout: boolean;
  round: boolean;
  userRefreshRateNote: string;
}

export interface CameraLensReport {
  id: string;
  facing: 'rear' | 'front' | 'external' | 'unknown';
  hardwareLevel: string;
  focalLengthsMm: number[];
  apertures: number[];
  sensorWidthMm: number | null;
  sensorHeightMm: number | null;
  pixelArrayWidth: number | null;
  pixelArrayHeight: number | null;
  activeArrayMegapixels: number | null;
  maxResolutionMp: number | null;
  opticalStabilization: boolean | null;
  digitalStabilization: boolean | null;
  flash: boolean;
  logicalMultiCamera: boolean;
  physicalCameraIds: string[];
  zoomRatioRange: { min: number; max: number } | null;
  capabilities: string[];
}

export interface AndroidDeviceReport {
  available: true;
  collectedAt: number;
  os: {
    flavor: string;
    release: string;
    sdkInt: number;
    codename: string;
    incremental: string;
    securityPatch: string | null;
    baseOs: string | null;
    previewSdkInt: number;
    fingerprint: string;
    buildId: string;
    buildType: string;
    tags: string;
    bootloader: string;
    radio: string | null;
    firstInstallSource: string | null;
    installer: string | null;
    isRootHint: boolean;
    rootHintNote: string;
    oemHints: string[];
  };
  identity: {
    manufacturer: string;
    brand: string;
    model: string;
    device: string;
    product: string;
    board: string;
    hardware: string;
    deviceName: string | null;
    marketingName: string | null;
    supportedAbis: string[];
    supported64BitAbis: string[];
    supported32BitAbis: string[];
  };
  soc: {
    socManufacturer: string | null;
    socModel: string | null;
    hardware: string;
    board: string;
    cpuCoreCount: number;
    processorDescription: string | null;
    cpuGovernors: string[];
    maxFrequenciesKHz: Array<number | null>;
    thermalZones: Array<{ type: string; temperatureC: number | null }>;
    note: string;
  };
  memory: {
    totalRamBytes: number;
    availableRamBytes: number;
    lowMemoryThresholdBytes: number;
    isLowRamDevice: boolean;
    maxAppHeapBytes: number;
    nativeHeapAllocatedBytes: number;
    nativeHeapSizeBytes: number;
    activityMemoryClassMb: number;
    largeMemoryClassMb: number;
  };
  storage: {
    volumes: StorageVolumeReport[];
    appDataBytes: number | null;
    appCacheBytes: number | null;
    appExternalBytes: number | null;
    note: string;
  };
  battery: BatteryReport;
  display: DisplayReport;
  cameras: {
    lenses: CameraLensReport[];
    logicalCount: number;
    note: string;
  };
  features: {
    telephony: boolean;
    simCount: number | null;
    wifi: boolean;
    wifi5Ghz: boolean;
    wifi6Ghz: boolean;
    wifiDirect: boolean;
    bluetooth: boolean;
    bluetoothLe: boolean;
    nfc: boolean;
    uwb: boolean;
    fingerprint: boolean;
    faceAuth: boolean;
    irisAuth: boolean;
    strongboxKeystore: boolean;
    hardwareKeystore: boolean;
    gyroscope: boolean;
    accelerometer: boolean;
    barometer: boolean;
    stepCounter: boolean;
    heartRate: boolean;
    ambientTemperature: boolean;
    microphone: boolean;
    usbHost: boolean;
    usbAccessory: boolean;
    audioLowLatency: boolean;
    audioPro: boolean;
    midi: boolean;
    vrHighPerformance: boolean;
    foldPostures: string[];
    freeformWindows: boolean;
    pictureInPicture: boolean;
    appWidgets: boolean;
    verifiedBoot: string | null;
    securityProvider: string | null;
    network: {
      connected: boolean;
      validated: boolean;
      transports: string[];
      linkDownstreamKbps: number | null;
      linkUpstreamKbps: number | null;
      metered: boolean;
      note: string;
    };
  };
  notes: string[];
}

export type SettingsTarget =
  | 'home'
  | 'about'
  | 'appDetails'
  | 'appNotifications'
  | 'storage'
  | 'internalStorage'
  | 'display'
  | 'nightDisplay'
  | 'sound'
  | 'dnd'
  | 'battery'
  | 'batterySaver'
  | 'usageAccess'
  | 'wifi'
  | 'bluetooth'
  | 'networkInternet'
  | 'dataUsage'
  | 'airplaneMode'
  | 'nfc'
  | 'cast'
  | 'location'
  | 'security'
  | 'biometric'
  | 'privacy'
  | 'accessibility'
  | 'date'
  | 'language'
  | 'developer'
  | 'unknownSources';

export interface NativeSavePayload {
  fileName: string;
  mimeType: string;
  text?: string;
  base64?: string;
}

export interface NativeSharePayload {
  title?: string;
  text?: string;
  fileName?: string;
  mimeType?: string;
  base64?: string;
}

export interface SharedTextPayload {
  available: boolean;
  text?: string;
  title?: string;
  receivedAt?: number;
}

export interface UpdateInstallProgress {
  phase: 'downloading' | 'verifying' | 'cached' | 'needs-permission' | 'installing';
  receivedBytes: number;
  totalBytes: number;
  sha256?: string;
}

export interface UpdateInstallResult {
  started: boolean;
  needsUnknownApps?: boolean;
  verifiedSha256?: string;
  reusedVerifiedDownload?: boolean;
}

export interface StbDeviceNativePlugin {
  getDeviceReport(): Promise<AndroidDeviceReport>;
  openSettings(options: { target: SettingsTarget }): Promise<{ opened: boolean; label: string; fallback?: boolean }>;
  setClipboard(options: { text: string; label?: string }): Promise<{ copied: boolean }>;
  readClipboard(): Promise<{ hasText: boolean; text: string; truncated?: boolean; reason?: string }>;
  saveFile(options: NativeSavePayload): Promise<{ saved: boolean; uri?: string; bytes?: number }>;
  shareContent(options: NativeSharePayload): Promise<{ shared: boolean }>;
  openExternal(options: { url: string }): Promise<{ opened: boolean }>;
  consumeSharedText(): Promise<SharedTextPayload>;
  downloadAndInstallUpdate(options: { url: string; sha256: string; fileName: string; expectedBytes?: number | null }): Promise<UpdateInstallResult>;
  addListener(eventName: 'sharedText', listener: (event: { available: boolean; receivedAt?: number }) => void): Promise<{ remove: () => Promise<void> }>;
  addListener(eventName: 'updateInstallProgress', listener: (event: UpdateInstallProgress) => void): Promise<{ remove: () => Promise<void> }>;
}

export const StbDeviceNative = registerPlugin<StbDeviceNativePlugin>('StbDevice');

export function isNativeDevicePluginAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('StbDevice');
}

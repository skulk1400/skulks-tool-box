import { Capacitor, registerPlugin } from '@capacitor/core';

export interface DownloadEnvReport {
  online: boolean;
  onWifi: boolean | null;
  metered: boolean | null;
  charging: boolean | null;
  freeBytes: number;
}

export interface DestinationChoice {
  kind: 'stb-library' | 'saf';
  treeUri: string | null;
  label: string;
}

export interface NativeDownloadEvent {
  taskId: string;
  phase: 'downloading' | 'processing' | 'done' | 'error' | 'cancelled';
  receivedBytes: number;
  totalBytes: number;
  localRef?: string | null;
  playbackPath?: string | null;
  sizeBytes?: number;
  error?: string | null;
}

export interface StartNativeDownloadInput {
  taskId: string;
  url: string;
  fileName: string;
  audioOnly: boolean;
  outputExt: string;
  wifiOnly: boolean;
  treeUri: string | null;
  maxBytes: number;
}

export interface StbDownloaderNativePlugin {
  getEnvironment(): Promise<DownloadEnvReport>;
  pickDestinationFolder(): Promise<DestinationChoice & { picked: boolean }>;
  startDownload(input: StartNativeDownloadInput): Promise<{ jobId: string }>;
  cancelDownload(input: { taskId: string }): Promise<{ cancelled: boolean }>;
  syncJobs(): Promise<{ events: NativeDownloadEvent[] }>;
  getPlaybackPath(input: { taskId: string }): Promise<{ path: string; fileUri: string }>;
  deleteDownload(input: { taskId: string }): Promise<{ deleted: boolean }>;
  shareDownload(input: { taskId: string }): Promise<{ shared: boolean }>;
  addListener(eventName: 'downloadEvent', listener: (event: NativeDownloadEvent) => void): Promise<{ remove: () => Promise<void> }>;
}

export const StbDownloaderNative = registerPlugin<StbDownloaderNativePlugin>('StbDownloader');

export function isNativeDownloaderAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('StbDownloader');
}

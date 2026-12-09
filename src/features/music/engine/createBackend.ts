import { Capacitor } from '@capacitor/core';
import type { AudioBackend } from './AudioBackend';
import { NativeAndroidBackend } from './NativeAndroidBackend';
import { WebAudioBackend } from './WebAudioBackend';

export function isAndroidNativeMusicAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('StbMusic');
}

export function createMusicBackend(): AudioBackend {
  return isAndroidNativeMusicAvailable() ? new NativeAndroidBackend() : new WebAudioBackend();
}

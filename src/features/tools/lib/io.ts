import { isNativeDevicePluginAvailable, StbDeviceNative } from '../../phone/native/StbDevicePlugin';
import { bytesToBase64, hasControlOrInvisibleChars, sanitizeFileName } from './text';

export type IoResultStatus = 'done' | 'cancelled' | 'unavailable';

export interface IoResult {
  status: IoResultStatus;
  message: string;
}

export function isNativeAndroidTools(): boolean {
  return isNativeDevicePluginAvailable();
}

export async function copyPlainText(text: string, label = 'STB'): Promise<IoResult> {
  if (!text) return { status: 'unavailable', message: 'Nothing to copy yet.' };
  if (isNativeAndroidTools()) {
    try {
      const result = await StbDeviceNative.setClipboard({ text, label });
      return result.copied
        ? { status: 'done', message: 'Copied to clipboard.' }
        : { status: 'unavailable', message: 'Android clipboard was unavailable.' };
    } catch {
      // fall through to WebView clipboard API
    }
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return { status: 'done', message: 'Copied to clipboard.' };
    }
  } catch {
    // fall through to selection copy
  }
  if (typeof document !== 'undefined') {
    const area = document.createElement('textarea');
    area.value = text;
    area.readOnly = true;
    area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
    document.body.appendChild(area);
    area.select();
    area.setSelectionRange(0, area.value.length);
    let ok: boolean;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    area.remove();
    if (ok) return { status: 'done', message: 'Copied to clipboard.' };
  }
  return { status: 'unavailable', message: 'Clipboard copy was blocked — select the output and copy manually.' };
}

export interface ReadClipboardResult {
  ok: boolean;
  text: string;
  message: string;
  truncated?: boolean;
}

/** Explicit tap-only clipboard paste. Never call from timers, mount effects or background listeners. */
export async function pasteFromClipboard(): Promise<ReadClipboardResult> {
  if (isNativeAndroidTools()) {
    try {
      const result = await StbDeviceNative.readClipboard();
      if (!result.hasText) {
        return { ok: false, text: '', message: result.reason ?? 'Clipboard is empty or has no plain text.' };
      }
      return {
        ok: true,
        text: result.text,
        truncated: result.truncated,
        message: result.truncated ? 'Pasted (trimmed at 100k characters).' : 'Pasted from clipboard.',
      };
    } catch {
      // fall through to WebView Clipboard API
    }
  }
  if (!navigator.clipboard?.readText) {
    return { ok: false, text: '', message: 'This browser blocks programmatic paste — press Ctrl+V / long-press → Paste in the box.' };
  }
  try {
    const text = await navigator.clipboard.readText();
    if (!text) return { ok: false, text: '', message: 'Clipboard has no plain text.' };
    const truncated = text.length > 300_000;
    return { ok: true, text: truncated ? text.slice(0, 300_000) : text, truncated, message: truncated ? 'Pasted (trimmed at 300k characters).' : 'Pasted.' };
  } catch {
    return { ok: false, text: '', message: 'Browser denied clipboard read — press Ctrl+V / long-press → Paste inside the box.' };
  }
}

function downloadBlobInBrowser(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  return bytesToBase64(new Uint8Array(buffer));
}

export async function saveTextFile(text: string, fileName: string, mimeType = 'text/plain'): Promise<IoResult> {
  const safeName = sanitizeFileName(fileName, 'stb-export.txt');
  if (!text.length) return { status: 'unavailable', message: 'Output is empty — nothing to save.' };
  if (isNativeAndroidTools()) {
    try {
      const result = await StbDeviceNative.saveFile({ fileName: safeName, mimeType, text });
      return result.saved
        ? { status: 'done', message: `Saved ${safeName}.` }
        : { status: 'cancelled', message: 'Save cancelled.' };
    } catch (error) {
      return { status: 'unavailable', message: error instanceof Error ? error.message : 'Could not open Android save dialog.' };
    }
  }
  downloadBlobInBrowser(new Blob([text], { type: `${mimeType};charset=utf-8` }), safeName);
  return { status: 'done', message: `Download started: ${safeName}` };
}

export async function saveBinaryFile(blob: Blob, fileName: string): Promise<IoResult> {
  const safeName = sanitizeFileName(fileName, 'stb-export.bin');
  if (!blob.size) return { status: 'unavailable', message: 'Output is empty — nothing to save.' };
  if (isNativeAndroidTools()) {
    if (blob.size > 24 * 1024 * 1024) return { status: 'unavailable', message: 'Android save supports up to 24 MiB per file.' };
    try {
      const base64 = await blobToBase64(blob);
      const result = await StbDeviceNative.saveFile({ fileName: safeName, mimeType: blob.type || 'application/octet-stream', base64 });
      return result.saved
        ? { status: 'done', message: `Saved ${safeName}.` }
        : { status: 'cancelled', message: 'Save cancelled.' };
    } catch (error) {
      return { status: 'unavailable', message: error instanceof Error ? error.message : 'Could not save on Android.' };
    }
  }
  downloadBlobInBrowser(blob, safeName);
  return { status: 'done', message: `Download started: ${safeName}` };
}

export async function sharePayload(input: { title?: string; text?: string; blob?: Blob; fileName?: string }): Promise<IoResult> {
  const title = input.title ?? 'Skulks Tool Box';
  if (isNativeAndroidTools()) {
    try {
      if (input.blob && input.fileName) {
        if (input.blob.size > 16 * 1024 * 1024) return { status: 'unavailable', message: 'Android share supports files up to 16 MiB — use Save instead.' };
        const base64 = await blobToBase64(input.blob);
        await StbDeviceNative.shareContent({ title, fileName: sanitizeFileName(input.fileName), mimeType: input.blob.type, base64 });
      } else {
        if (!input.text) return { status: 'unavailable', message: 'Nothing to share yet.' };
        await StbDeviceNative.shareContent({ title, text: input.text });
      }
      return { status: 'done', message: 'Share sheet opened.' };
    } catch (error) {
      return { status: 'unavailable', message: error instanceof Error ? error.message : 'Android share was unavailable.' };
    }
  }

  if (typeof navigator !== 'undefined' && navigator.share) {
    try {
      if (input.blob && input.fileName && typeof File === 'function') {
        const file = new File([input.blob as BlobPart], sanitizeFileName(input.fileName), { type: input.blob.type });
        if (!navigator.canShare || navigator.canShare({ files: [file] })) {
          await navigator.share({ title, text: input.text, files: [file] });
          return { status: 'done', message: 'Shared.' };
        }
      } else if (input.text) {
        await navigator.share({ title, text: input.text });
        return { status: 'done', message: 'Shared.' };
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return { status: 'cancelled', message: 'Share dismissed.' };
    }
  }

  if (input.blob && input.fileName) {
    const saved = await saveBinaryFile(input.blob, input.fileName);
    return { ...saved, message: `${saved.message} (system file share is unavailable in this browser).` };
  }
  if (input.text) {
    const copied = await copyPlainText(input.text, title);
    return { ...copied, message: `${copied.message} (Web Share is unavailable here).` };
  }
  return { status: 'unavailable', message: 'Sharing is unavailable in this browser.' };
}

export function isSafeExternalHttpUrl(raw: string): boolean {
  if (!raw || raw.length > 8192 || hasControlOrInvisibleChars(raw)) return false;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    if (!parsed.hostname || parsed.username || parsed.password) return false;
    return true;
  } catch {
    return false;
  }
}

export async function openExternalHttpUrl(raw: string): Promise<IoResult> {
  if (!isSafeExternalHttpUrl(raw)) {
    return { status: 'unavailable', message: 'Only clean http(s) URLs without embedded @ credentials or invisible characters open directly.' };
  }
  const url = new URL(raw.trim()).href;
  if (isNativeAndroidTools()) {
    try {
      await StbDeviceNative.openExternal({ url });
      return { status: 'done', message: 'Opened in browser.' };
    } catch (error) {
      return { status: 'unavailable', message: error instanceof Error ? error.message : 'Could not open browser.' };
    }
  }
  const opened = window.open(url, '_blank', 'noopener,noreferrer');
  return opened
    ? { status: 'done', message: 'Opened in a new tab.' }
    : { status: 'unavailable', message: 'Pop-up blocked — long-press Copy and open in your browser.' };
}

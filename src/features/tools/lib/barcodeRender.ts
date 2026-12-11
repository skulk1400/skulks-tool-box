import type { BarcodeFormat } from './codePayloads';
import { normalizeBarcodeValue } from './codePayloads';

export interface BarcodeSvgResult { svg: string; displayValue: string; appendedCheckDigit: boolean; format: BarcodeFormat }

/** Lazy-loads MIT jsbarcode only when the Code Generator barcode tab is used (fully offline after bundling). */
export async function renderBarcodeSvg(
  format: BarcodeFormat,
  rawValue: string,
  options: { lineColor?: string; background?: string; showText?: boolean; height?: number } = {},
): Promise<BarcodeSvgResult> {
  const normalized = normalizeBarcodeValue(format, rawValue);
  const { default: JsBarcode } = await import('jsbarcode');
  const svgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  try {
    JsBarcode(svgEl, normalized.value, {
      format,
      lineColor: options.lineColor ?? '#111418',
      background: options.background ?? '#ffffff',
      width: 2,
      height: Math.max(50, Math.min(240, options.height ?? 110)),
      margin: 16,
      displayValue: options.showText ?? true,
      font: 'monospace',
      fontSize: 18,
      textMargin: 6,
      flat: format === 'EAN13' || format === 'EAN8' || format === 'UPC',
    });
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : 'This value cannot be encoded in the selected symbology.', { cause: error });
  }
  svgEl.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const svg = new XMLSerializer().serializeToString(svgEl);
  return { svg, displayValue: normalized.displayValue, appendedCheckDigit: normalized.appendedCheckDigit, format };
}

/** Rasterizes any self-contained SVG string to a PNG Blob via an offscreen canvas (no network). */
export async function svgToPngBlob(svgMarkup: string, scale = 2): Promise<Blob> {
  const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);
  try {
    const img = new Image();
    img.decoding = 'sync';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Could not rasterize the generated code.'));
      img.src = url;
    });
    const width = img.naturalWidth || 640;
    const height = img.naturalHeight || 640;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is unavailable on this device.');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('PNG export failed.'))), 'image/png');
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.onerror = () => reject(new Error('Could not read the exported image.'));
    reader.readAsDataURL(blob);
  });
}

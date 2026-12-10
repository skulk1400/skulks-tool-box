import { fitWithin, rotatedDimensions } from './transform';

export type ImageOutputFormat = 'png' | 'jpeg' | 'webp';

export const MAX_IMAGE_INPUT_BYTES = 32 * 1024 * 1024;
export const MAX_IMAGE_EDGE = 8000;

export function mimeForImageFormat(format: ImageOutputFormat): string {
  return format === 'png' ? 'image/png' : format === 'webp' ? 'image/webp' : 'image/jpeg';
}

export function extensionForImageFormat(format: ImageOutputFormat): string {
  return format === 'jpeg' ? 'jpg' : format;
}

export interface LoadedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  close: () => void;
}

export async function loadImageFile(file: File): Promise<LoadedImage> {
  if (file.size > MAX_IMAGE_INPUT_BYTES) throw new Error('Choose an image under 32 MB.');
  if (!file.type.startsWith('image/') && !/\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name)) {
    throw new Error('Choose an image file (PNG, JPEG, WebP, GIF, BMP or AVIF if your browser supports it).');
  }
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      if (!bitmap.width || !bitmap.height) {
        bitmap.close();
        throw new Error('Empty image dimensions.');
      }
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch (error) {
      if (error instanceof Error && error.message === 'Empty image dimensions.') throw error;
      // Fall back to HTMLImageElement below (some WebViews lack createImageBitmap support for certain formats).
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('This browser could not decode that image format.'));
      img.src = url;
    });
    const width = img.naturalWidth;
    const height = img.naturalHeight;
    if (!width || !height) throw new Error('Empty image dimensions.');
    return { source: img, width, height, close: () => URL.revokeObjectURL(url) };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error instanceof Error ? error : new Error('Could not load image.');
  }
}

export interface ImageConvertOptions {
  format: ImageOutputFormat;
  quality: number; // 0.1 .. 1 (ignored by lossless PNG)
  maxWidth: number;
  maxHeight: number;
  rotation: 0 | 90 | 180 | 270;
  background: string; // used when flattening alpha for JPEG
  exactWidth?: number;
  exactHeight?: number;
}

export interface ImageConvertResult {
  blob: Blob;
  width: number;
  height: number;
  format: ImageOutputFormat;
  requestedFormat: ImageOutputFormat;
  mimeType: string;
  downscaled: boolean;
}

function canvasToBlob(canvas: HTMLCanvasElement | OffscreenCanvas, mime: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    if ('convertToBlob' in canvas && typeof canvas.convertToBlob === 'function') {
      void canvas.convertToBlob({ type: mime, quality }).then(resolve, reject);
      return;
    }
    (canvas as HTMLCanvasElement).toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Could not encode the output image.'));
    }, mime, quality);
  });
}

export async function convertImage(loaded: LoadedImage, options: ImageConvertOptions): Promise<ImageConvertResult> {
  const rotated = rotatedDimensions(loaded.width, loaded.height, options.rotation);
  let target: { width: number; height: number };
  let downscaled: boolean;
  if (options.exactWidth && options.exactWidth > 0 || options.exactHeight && options.exactHeight > 0) {
    const ew = options.exactWidth && options.exactWidth > 0 ? Math.round(options.exactWidth) : Math.round(rotated.width * ((options.exactHeight ?? rotated.height) / rotated.height));
    const eh = options.exactHeight && options.exactHeight > 0 ? Math.round(options.exactHeight) : Math.round(rotated.height * ((options.exactWidth ?? rotated.width) / rotated.width));
    target = { width: Math.min(MAX_IMAGE_EDGE, Math.max(1, ew)), height: Math.min(MAX_IMAGE_EDGE, Math.max(1, eh)) };
    downscaled = target.width < rotated.width || target.height < rotated.height;
  } else {
    const fitted = fitWithin(rotated.width, rotated.height, Math.min(MAX_IMAGE_EDGE, options.maxWidth || MAX_IMAGE_EDGE), Math.min(MAX_IMAGE_EDGE, options.maxHeight || MAX_IMAGE_EDGE));
    target = { width: fitted.width, height: fitted.height };
    downscaled = fitted.scale < 1;
  }

  if (target.width * target.height > 40_000_000) {
    throw new Error('Output exceeds 40 megapixels — lower max width/height to keep memory safe on this device.');
  }

  let canvas: HTMLCanvasElement | OffscreenCanvas;
  if (typeof OffscreenCanvas === 'function') {
    canvas = new OffscreenCanvas(target.width, target.height);
  } else {
    const el = document.createElement('canvas');
    el.width = target.width;
    el.height = target.height;
    canvas = el;
  }
  const ctx = canvas.getContext('2d', { alpha: options.format !== 'jpeg' }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new Error('2D canvas is unavailable in this browser.');

  if (options.format === 'jpeg') {
    ctx.fillStyle = options.background || '#ffffff';
    ctx.fillRect(0, 0, target.width, target.height);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.save();
  ctx.translate(target.width / 2, target.height / 2);
  const radians = (options.rotation * Math.PI) / 180;
  ctx.rotate(radians);
  const drawW = options.rotation === 90 || options.rotation === 270 ? target.height : target.width;
  const drawH = options.rotation === 90 || options.rotation === 270 ? target.width : target.height;
  ctx.drawImage(loaded.source, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();

  const requestedFormat = options.format;
  const quality = Math.min(1, Math.max(0.1, options.quality));
  let mime = mimeForImageFormat(requestedFormat);
  const blob = await canvasToBlob(canvas, mime, requestedFormat === 'png' ? undefined : quality);
  // Some older WebViews silently return PNG when asked for WebP — report actual bytes honestly.
  let actualFormat = requestedFormat;
  if (blob.type && blob.type !== mime) {
    mime = blob.type;
    actualFormat = mime === 'image/webp' ? 'webp' : mime === 'image/jpeg' ? 'jpeg' : 'png';
  }
  return { blob, width: target.width, height: target.height, format: actualFormat, requestedFormat, mimeType: mime, downscaled };
}

export async function decodeBlobDimensions(blob: Blob): Promise<{ width: number; height: number }> {
  const file = new File([blob as BlobPart], 'preview', { type: blob.type });
  const loaded = await loadImageFile(file);
  const size = { width: loaded.width, height: loaded.height };
  loaded.close();
  return size;
}

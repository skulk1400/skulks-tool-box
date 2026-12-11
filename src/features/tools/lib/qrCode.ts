import { encode } from 'uqr';

export type QrEcc = 'L' | 'M' | 'Q' | 'H';

export interface QrMatrix { size: number; version: number; ecc: QrEcc; data: boolean[][] }

export interface QrStyle {
  dark?: string;
  light?: string;
  /** Quiet-zone modules on each side (ISO recommends >= 4). */
  marginModules?: number;
  /** Pixel size of the exported SVG viewBox; modules stay crisp vector rects. */
  pixelSize?: number;
}

export function buildQrMatrix(payload: string, ecc: QrEcc = 'M'): QrMatrix {
  if (!payload.length) throw new Error('Nothing to encode.');
  if (new TextEncoder().encode(payload).length > 2900) {
    throw new Error('QR payload is too long (max ~2.9 KB bytes; shorten the text or vCard).');
  }
  try {
    const qr = encode(payload, { ecc, border: 0, boostEcc: false, minVersion: 1, maxVersion: 40 });
    return { size: qr.size, version: qr.version, ecc, data: qr.data };
  } catch (error) {
    throw new Error('This payload does not fit in a QR code at the chosen error-correction level.', { cause: error });
  }
}

function assertHex(color: string, fallback: string): string {
  return /^#[0-9a-fA-F]{6}$/.test(color) ? color : fallback;
}

/** Renders merged horizontal runs per row for a compact, crisp, dependency-free SVG. */
export function qrMatrixToSvg(matrix: QrMatrix, style: QrStyle = {}): string {
  const margin = Math.max(2, Math.min(12, Math.floor(style.marginModules ?? 4)));
  const dark = assertHex(style.dark ?? '#111418', '#111418');
  const light = assertHex(style.light ?? '#ffffff', '#ffffff');
  const px = Math.max(128, Math.min(2048, Math.floor(style.pixelSize ?? 640)));
  const total = matrix.size + margin * 2;
  const scale = px / total;
  const paths: string[] = [];
  for (let y = 0; y < matrix.size; y++) {
    const row = matrix.data[y] ?? [];
    let x = 0;
    while (x < matrix.size) {
      if (!row[x]) { x++; continue; }
      const start = x;
      while (x < matrix.size && row[x]) x++;
      const rx = ((start + margin) * scale).toFixed(3);
      const ry = ((y + margin) * scale).toFixed(3);
      const rw = ((x - start) * scale).toFixed(3);
      paths.push(`M${rx} ${ry}h${rw}v${scale.toFixed(3)}h-${rw}z`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${px} ${px}" shape-rendering="crispEdges" role="img" aria-label="QR code (version ${matrix.version}, ECC ${matrix.ecc})"><rect width="${px}" height="${px}" fill="${light}"/><path fill="${dark}" d="${paths.join('')}"/></svg>`;
}

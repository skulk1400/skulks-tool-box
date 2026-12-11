import { describe, expect, it } from 'vitest';
import {
  BARCODE_FORMATS,
  buildQrPayload,
  buildVCardPayload,
  buildWifiPayload,
  foldVCardLine,
  gtinCheckDigit,
  normalizeBarcodeValue,
} from './codePayloads';
import { buildQrMatrix, qrMatrixToSvg } from './qrCode';

describe('QR payloads: Wi-Fi, vCard, URL, contact & geo', () => {
  it('escapes special characters in Wi-Fi SSIDs/passwords and handles open/hidden networks', () => {
    expect(buildWifiPayload('Home;Net"5G', 'p:a,s\\s', 'WPA', true)).toBe('WIFI:T:WPA;S:Home\\;Net\\"5G;P:p\\:a\\,s\\\\s;H:true;;');
    expect(buildWifiPayload('Cafe', '', 'nopass')).toBe('WIFI:T:nopass;S:Cafe;;');
    expect(() => buildWifiPayload('', 'x')).toThrow(/SSID/);
    expect(() => buildWifiPayload('Net', 'abc', 'WEP')).toThrow(/WEP/);
  });

  it('builds RFC 2426 vCard 3.0 with CRLF, escaped text and UTF-8-safe 75-octet line folding', () => {
    const note = 'Nairobi; Kiambu, KE — ' + 'm'.repeat(120);
    const card = buildVCardPayload({ firstName: 'Amina', lastName: 'Otieno', org: 'STB;Labs', phone: '+254712345678', email: 'a@b.co', note });
    expect(card.startsWith('BEGIN:VCARD\r\nVERSION:3.0\r\n')).toBe(true);
    expect(card).toContain('N:Otieno;Amina;;;\r\n');
    expect(card).toContain('ORG:STB\\;Labs\r\n');
    expect(card).toContain('NOTE:Nairobi\\; Kiambu\\, KE');
    expect(card.endsWith('\r\nEND:VCARD\r\n')).toBe(true);
    for (const line of card.split('\r\n')) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    }
    expect(foldVCardLine('FN:Short')).toBe('FN:Short');
    const emojiLine = `NOTE:${'😀'.repeat(40)}`;
    const folded = foldVCardLine(emojiLine);
    expect(folded.replace(/\r\n /g, '')).toBe(emojiLine);
  });

  it('normalizes URLs, builds mailto/tel/SMSTO/geo and rejects invalid values', () => {
    expect(buildQrPayload({ kind: 'url', text: 'skulks-tool-box.vercel.app/download' })).toBe('https://skulks-tool-box.vercel.app/download');
    expect(() => buildQrPayload({ kind: 'url', text: 'javascript:alert(1)' })).toThrow(/http\(s\)/);
    expect(buildQrPayload({ kind: 'email', email: 'hi@stb.app', subject: 'Hello STB', body: 'Line 1\nLine 2' })).toBe('mailto:hi@stb.app?subject=Hello%20STB&body=Line%201%0ALine%202');
    expect(buildQrPayload({ kind: 'tel', phone: '+254 (712) 345-678' })).toBe('tel:+254712345678');
    expect(buildQrPayload({ kind: 'sms', phone: '0712345678', body: 'Hi' })).toBe('SMSTO:0712345678:Hi');
    expect(buildQrPayload({ kind: 'geo', lat: '-1.1466', lon: '36.9609' })).toBe('geo:-1.1466,36.9609');
    expect(() => buildQrPayload({ kind: 'geo', lat: '95', lon: '36' })).toThrow(/Latitude/);
  });
});

describe('QR matrix & SVG rendering (uqr offline core)', () => {
  it('encodes a standards-shaped QR with three finder patterns and a 4-module quiet zone in SVG', () => {
    const m = buildQrMatrix('https://github.com/skulk1400/skulks-tool-box/releases/latest', 'M');
    expect(m.size).toBe(17 + 4 * (m.version - 1) + 4); // 21 + 4*(v-1)
    const checkFinder = (ox: number, oy: number) => {
      for (let y = 0; y < 7; y++) {
        for (let x = 0; x < 7; x++) {
          const ring = x === 0 || y === 0 || x === 6 || y === 6;
          const core = x >= 2 && x <= 4 && y >= 2 && y <= 4;
          expect(m.data[oy + y]?.[ox + x]).toBe(ring || core);
        }
      }
    };
    checkFinder(0, 0);
    checkFinder(m.size - 7, 0);
    checkFinder(0, m.size - 7);
    const svg = qrMatrixToSvg(m, { pixelSize: 640 });
    expect(svg).toContain('shape-rendering="crispEdges"');
    expect(svg).toContain('<path fill="#111418" d="M');
    expect(svg).not.toContain('NaN');
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="640"')).toBe(true);
  });

  it('enforces byte-size limits and falls back to safe colors on hostile style input', () => {
    expect(() => buildQrMatrix('x'.repeat(4000), 'H')).toThrow(/too long|does not fit/);
    const m = buildQrMatrix('STB');
    const svg = qrMatrixToSvg(m, { dark: 'url(javascript:bad)', light: '" onload="x' });
    expect(svg).toContain('fill="#111418"');
    expect(svg).toContain('fill="#ffffff"');
  });
});

describe('Barcode validation & GS1 modulo-10 check digits', () => {
  it('computes published GS1 check digits and appends/validates them', () => {
    // Published examples: 400638133393 -> 1, 03600029145 -> 2, 96385074 -> 4
    expect(gtinCheckDigit('400638133393')).toBe(1);
    expect(gtinCheckDigit('03600029145')).toBe(2);
    expect(gtinCheckDigit('9638507')).toBe(4);
    expect(normalizeBarcodeValue('EAN13', '400638133393')).toEqual({ value: '4006381333931', appendedCheckDigit: true, displayValue: '4006381333931' });
    expect(normalizeBarcodeValue('EAN13', '4006381333931').appendedCheckDigit).toBe(false);
    expect(() => normalizeBarcodeValue('EAN13', '4006381333932')).toThrow(/check digit should be 1/);
    expect(normalizeBarcodeValue('UPC', '036000291452').value).toBe('036000291452');
    expect(normalizeBarcodeValue('ITF14', '1001234500001').value).toBe('10012345000017');
  });

  it('validates CODE128 / CODE39 / Codabar / Pharmacode character sets', () => {
    expect(normalizeBarcodeValue('CODE128', 'STB-Clip-0008').value).toBe('STB-Clip-0008');
    expect(() => normalizeBarcodeValue('CODE128', 'emoji😀')).toThrow(/ASCII/);
    expect(normalizeBarcodeValue('CODE39', 'stb-39 ok').value).toBe('STB-39 OK');
    expect(() => normalizeBarcodeValue('CODE39', 'lower_underscore')).toThrow(/Code 39/);
    expect(normalizeBarcodeValue('pharmacode', '12345').value).toBe('12345');
    expect(() => normalizeBarcodeValue('pharmacode', '2')).toThrow(/3 to 131070/);
    expect(BARCODE_FORMATS.length).toBeGreaterThanOrEqual(8);
  });
});

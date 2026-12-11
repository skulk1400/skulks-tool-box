/** Offline QR/barcode payload builders, validators and EAN/UPC check digits (no network). */

export type QrPayloadKind = 'url' | 'text' | 'wifi' | 'vcard' | 'email' | 'tel' | 'sms' | 'geo';

export interface QrPayloadInput {
  kind: QrPayloadKind;
  text?: string;
  ssid?: string;
  password?: string;
  security?: 'WPA' | 'WEP' | 'nopass';
  hidden?: boolean;
  firstName?: string;
  lastName?: string;
  org?: string;
  title?: string;
  phone?: string;
  email?: string;
  website?: string;
  address?: string;
  note?: string;
  subject?: string;
  body?: string;
  lat?: string;
  lon?: string;
}

function escapeWifi(value: string): string {
  return value.replace(/([\\;,:"'])/g, '\\$1');
}

function escapeVCardText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,');
}

/** RFC 2426 line folding at 75 octets (folds on UTF-8 code-point boundaries). */
export function foldVCardLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = '';
  let bytes = 0;
  const limitFor = (index: number) => (index === 0 ? 75 : 74); // continuation lines start with one space
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    const limit = limitFor(parts.length);
    if (bytes + size > limit && current) {
      parts.push(current);
      current = '';
      bytes = 0;
    }
    current += ch;
    bytes += size;
  }
  if (current) parts.push(current);
  return parts.join('\r\n ');
}

export function buildWifiPayload(ssid: string, password = '', security: 'WPA' | 'WEP' | 'nopass' = 'WPA', hidden = false): string {
  if (!ssid.trim()) throw new Error('Enter the Wi-Fi network name (SSID).');
  if (security === 'nopass') return `WIFI:T:nopass;S:${escapeWifi(ssid)};${hidden ? 'H:true;' : ''};`;
  if (!password) throw new Error('Enter the Wi-Fi password, or choose “Open network”.');
  if (security === 'WEP' && !/^(?:[0-9a-fA-F]{10}|[0-9a-fA-F]{26}|[0-9a-fA-F]{32}|.{5}|.{13}|.{16})$/.test(password)) {
    throw new Error('WEP keys must be 5/13/16 characters or 10/26/32 hex digits.');
  }
  return `WIFI:T:${security};S:${escapeWifi(ssid)};P:${escapeWifi(password)};${hidden ? 'H:true;' : ''};`;
}

export function buildVCardPayload(input: Omit<QrPayloadInput, 'kind'>): string {
  const first = input.firstName?.trim() ?? '';
  const last = input.lastName?.trim() ?? '';
  if (!first && !last && !input.org?.trim()) throw new Error('Add at least a name or organization for the contact card.');
  const full = [first, last].filter(Boolean).join(' ') || input.org?.trim() || '';
  const lines = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `N:${escapeVCardText(last)};${escapeVCardText(first)};;;`,
    `FN:${escapeVCardText(full)}`,
  ];
  if (input.org?.trim()) lines.push(`ORG:${escapeVCardText(input.org.trim())}`);
  if (input.title?.trim()) lines.push(`TITLE:${escapeVCardText(input.title.trim())}`);
  if (input.phone?.trim()) lines.push(`TEL;TYPE=CELL:${escapeVCardText(input.phone.trim())}`);
  if (input.email?.trim()) lines.push(`EMAIL;TYPE=INTERNET:${escapeVCardText(input.email.trim())}`);
  if (input.website?.trim()) lines.push(`URL:${escapeVCardText(input.website.trim())}`);
  if (input.address?.trim()) lines.push(`ADR;TYPE=HOME:;;${escapeVCardText(input.address.trim())};;;;`);
  if (input.note?.trim()) lines.push(`NOTE:${escapeVCardText(input.note.trim())}`);
  lines.push('END:VCARD');
  return `${lines.map(foldVCardLine).join('\r\n')}\r\n`;
}

export function buildQrPayload(input: QrPayloadInput): string {
  switch (input.kind) {
    case 'text': {
      const text = input.text ?? '';
      if (!text.trim()) throw new Error('Type the text to encode.');
      return text;
    }
    case 'url': {
      const raw = (input.text ?? '').trim();
      if (!raw) throw new Error('Paste or type a link.');
      const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
      const url = new URL(withScheme);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Link QR codes accept http(s) URLs only.');
      if (!url.hostname.includes('.') && url.hostname !== 'localhost') throw new Error('That host name looks incomplete.');
      return url.toString();
    }
    case 'wifi':
      return buildWifiPayload(input.ssid ?? '', input.password ?? '', input.security ?? 'WPA', input.hidden ?? false);
    case 'vcard':
      return buildVCardPayload(input);
    case 'email': {
      const to = (input.email ?? '').trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new Error('Enter a valid email address.');
      const params = new URLSearchParams();
      if (input.subject?.trim()) params.set('subject', input.subject.trim());
      if (input.body?.trim()) params.set('body', input.body);
      const query = params.toString().replace(/\+/g, '%20');
      return `mailto:${to}${query ? `?${query}` : ''}`;
    }
    case 'tel': {
      const phone = (input.phone ?? '').replace(/[\s()-]/g, '');
      if (!/^\+?[0-9]{5,15}$/.test(phone)) throw new Error('Enter a phone number (5–15 digits, optional +).');
      return `tel:${phone}`;
    }
    case 'sms': {
      const phone = (input.phone ?? '').replace(/[\s()-]/g, '');
      if (!/^\+?[0-9]{5,15}$/.test(phone)) throw new Error('Enter an SMS recipient number.');
      const body = input.body ?? '';
      return `SMSTO:${phone}:${body}`;
    }
    case 'geo': {
      const lat = Number(input.lat);
      const lon = Number(input.lon);
      if (!Number.isFinite(lat) || lat < -90 || lat > 90) throw new Error('Latitude must be between -90 and 90.');
      if (!Number.isFinite(lon) || lon < -180 || lon > 180) throw new Error('Longitude must be between -180 and 180.');
      return `geo:${lat},${lon}`;
    }
  }
}

// ---------------------------------------------------------------------------
// Linear barcodes: validation + ISO/IEC 7064 / GS1 modulo-10 check digits
// ---------------------------------------------------------------------------

export type BarcodeFormat = 'CODE128' | 'EAN13' | 'EAN8' | 'UPC' | 'CODE39' | 'ITF14' | 'MSI' | 'pharmacode' | 'codabar';

export const BARCODE_FORMATS: ReadonlyArray<{ id: BarcodeFormat; label: string; hint: string }> = [
  { id: 'CODE128', label: 'Code 128', hint: 'Any ASCII text / SKU / asset tag' },
  { id: 'EAN13', label: 'EAN-13', hint: '12–13 digits (retail products)' },
  { id: 'EAN8', label: 'EAN-8', hint: '7–8 digits (small packs)' },
  { id: 'UPC', label: 'UPC-A', hint: '11–12 digits (US retail)' },
  { id: 'CODE39', label: 'Code 39', hint: 'A–Z, 0–9, space and -.$/+%' },
  { id: 'ITF14', label: 'ITF-14', hint: '13–14 digits (cartons)' },
  { id: 'codabar', label: 'Codabar', hint: 'Digits + A/B/C/D guards (labs, libraries)' },
  { id: 'MSI', label: 'MSI', hint: 'Digits only' },
  { id: 'pharmacode', label: 'Pharmacode', hint: 'Integer 3–131070' },
];

/** GS1 modulo-10 check digit for the body (without the existing check digit). */
export function gtinCheckDigit(bodyDigits: string): number {
  if (!/^\d+$/.test(bodyDigits) || bodyDigits.length === 0) throw new Error('Check digit input must be digits only.');
  let sum = 0;
  // Weight 3 for the rightmost body digit, alternating 1,3,1,… moving left.
  for (let i = 0; i < bodyDigits.length; i++) {
    const digit = bodyDigits.charCodeAt(bodyDigits.length - 1 - i) - 48;
    sum += digit * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

export interface NormalizedBarcode { value: string; appendedCheckDigit: boolean; displayValue: string }

export function normalizeBarcodeValue(format: BarcodeFormat, raw: string): NormalizedBarcode {
  const value = raw.trim();
  if (!value) throw new Error('Enter the numbers or text to encode.');
  const digitsOnly = (expectedBody: number, label: string): NormalizedBarcode => {
    if (!/^\d+$/.test(value)) throw new Error(`${label} accepts digits only.`);
    if (value.length === expectedBody) {
      const full = `${value}${gtinCheckDigit(value)}`;
      return { value: full, appendedCheckDigit: true, displayValue: full };
    }
    if (value.length === expectedBody + 1) {
      const expected = gtinCheckDigit(value.slice(0, -1));
      if (Number(value.at(-1)) !== expected) {
        throw new Error(`${label} check digit should be ${expected} (full code ${value.slice(0, -1)}${expected}).`);
      }
      return { value, appendedCheckDigit: false, displayValue: value };
    }
    throw new Error(`${label} needs ${expectedBody} digits (check digit added automatically) or ${expectedBody + 1} digits.`);
  };

  switch (format) {
    case 'EAN13': return digitsOnly(12, 'EAN-13');
    case 'EAN8': return digitsOnly(7, 'EAN-8');
    case 'UPC': return digitsOnly(11, 'UPC-A');
    case 'ITF14': return digitsOnly(13, 'ITF-14');
    case 'CODE128': {
      if (value.length > 80) throw new Error('Code 128 supports up to 80 characters here.');
      for (let i = 0; i < value.length; i++) {
        const c = value.charCodeAt(i);
        if (c < 0x20 || c > 0x7e) throw new Error('Code 128 accepts printable ASCII (letters, digits, punctuation).');
      }
      return { value, appendedCheckDigit: false, displayValue: value };
    }
    case 'CODE39': {
      const upper = value.toUpperCase();
      if (!/^[0-9A-Z .$/+%-]+$/.test(upper) || upper.length > 43) {
        throw new Error('Code 39 accepts A–Z, 0–9, space and - . $ / + % (max 43 characters).');
      }
      return { value: upper, appendedCheckDigit: false, displayValue: upper };
    }
    case 'codabar': {
      const upper = value.toUpperCase();
      if (!/^[0-9-$:/.+ABCD]+$/.test(upper)) throw new Error('Codabar accepts digits, -$:/.+ and A/B/C/D start/stop guards.');
      return { value: upper, appendedCheckDigit: false, displayValue: upper };
    }
    case 'MSI': {
      if (!/^\d{1,24}$/.test(value)) throw new Error('MSI accepts 1–24 digits.');
      return { value, appendedCheckDigit: false, displayValue: value };
    }
    case 'pharmacode': {
      const n = Number(value);
      if (!/^\d+$/.test(value) || !Number.isInteger(n) || n < 3 || n > 131070) {
        throw new Error('Pharmacode must be a whole number from 3 to 131070.');
      }
      return { value: String(n), appendedCheckDigit: false, displayValue: String(n) };
    }
  }
}

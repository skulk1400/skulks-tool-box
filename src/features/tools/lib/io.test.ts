import { describe, expect, it } from 'vitest';
import { isSafeExternalHttpUrl } from './io';

describe('external URL safety gate', () => {
  it('accepts clean http/https URLs including encoded paths', () => {
    expect(isSafeExternalHttpUrl('https://example.com/a%20b?q=1')).toBe(true);
    expect(isSafeExternalHttpUrl('http://192.168.1.1:8080/')).toBe(true);
  });

  it('rejects non-web schemes, embedded @ userinfo, invisible controls and garbage', () => {
    expect(isSafeExternalHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeExternalHttpUrl('data:text/html,hi')).toBe(false);
    expect(isSafeExternalHttpUrl('https://good.example@evil.example/')).toBe(false);
    expect(isSafeExternalHttpUrl('https://user:pass@example.com/')).toBe(false);
    expect(isSafeExternalHttpUrl('https://exa\u200bmple.com')).toBe(false);
    expect(isSafeExternalHttpUrl('https://exa\u202emple.com')).toBe(false);
    expect(isSafeExternalHttpUrl('')).toBe(false);
    expect(isSafeExternalHttpUrl('not a url')).toBe(false);
  });
});

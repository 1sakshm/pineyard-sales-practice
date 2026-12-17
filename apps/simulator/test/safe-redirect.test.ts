import { describe, expect, it } from 'vitest';
import { redirectFromSearch, safeRedirectPath } from '@/lib/safe-redirect';

describe('safeRedirectPath (S1)', () => {
  it.each([
    ['/', '/'],
    ['/history', '/history'],
    ['/a/b?x=1#top', '/a/b?x=1#top'],
    ['/?workspace=ws_1', '/?workspace=ws_1'],
  ])('keeps the same-origin path %s', (input, expected) => {
    expect(safeRedirectPath(input)).toBe(expected);
  });

  it.each([
    ["javascript:fetch('https://atk.example/?t='+1)"],
    ['JaVaScRiPt:alert(1)'],
    ['data:text/html,<script>alert(1)</script>'],
    ['https://evil.example/session-expired'],
    ['http://evil.example'],
    ['//evil.example'],
    ['///evil.example'],
    ['/\\evil.example'],
    ['\\\\evil.example'],
    ['/\t/evil.example'],
    ['/\n/evil.example'],
    [' /x'],
    ['/.//evil.example'],
    ['/%0a/evil'],
    ['/%2f/evil'],
    ['/%2F%2Fevil'],
    ['/%5cevil'],
    ['/%09/evil'],
    ['/%E0%A4%A'],
    ['evil.example'],
    [''],
    ['/' + 'a'.repeat(3000)],
  ])('rejects %j', (input) => {
    const out = safeRedirectPath(input);
    expect(out).toBe('/');
  });

  it('never returns anything protocol-relative or with a scheme', () => {
    const hostile = ['/./', '/.//', '/..//', '/%2F%2Fevil', '/a/..//evil', '/ /evil', '/ x'];
    for (const h of hostile) {
      const out = safeRedirectPath(h);
      expect(out.startsWith('/')).toBe(true);
      expect(out.startsWith('//')).toBe(false);
      expect(new URL(out, 'https://practice.test').origin).toBe('https://practice.test');
    }
  });

  it('does not send a signed-in person back to an auth page', () => {
    expect(safeRedirectPath('/sign-in')).toBe('/');
    expect(safeRedirectPath('/sign-up/verify')).toBe('/');
    expect(safeRedirectPath('/sso-callback?x=1')).toBe('/');
    expect(safeRedirectPath('/sign-inside')).toBe('/sign-inside');
  });

  it('uses the fallback for null, undefined and non-strings', () => {
    expect(safeRedirectPath(null)).toBe('/');
    expect(safeRedirectPath(undefined)).toBe('/');
    expect(safeRedirectPath(42 as unknown as string, '/home')).toBe('/home');
  });

  it('reads redirect_url from search params', () => {
    expect(redirectFromSearch(new URLSearchParams('redirect_url=%2Fhistory'))).toBe('/history');
    expect(redirectFromSearch(new URLSearchParams('redirect_url=javascript%3Aalert(1)'))).toBe('/');
    expect(redirectFromSearch(null)).toBe('/');
  });
});

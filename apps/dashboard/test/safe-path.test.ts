import { describe, expect, it } from 'vitest';
import { isUsableId, pathSegment, safeInternalPath } from '@/lib/safe-path';

/**
 * Values from somewhere this app does not control: `?redirect_url=` on the
 * sign-in page, a notification's `href`, an id in a link. Each must stay on
 * this site and inside its own path segment.
 */
describe('safeInternalPath', () => {
  it('keeps an in-app path, with its query and hash', () => {
    expect(safeInternalPath('/campaigns/c1?tab=analytics#x')).toBe('/campaigns/c1?tab=analytics#x');
  });

  it('refuses everything that would leave the site', () => {
    for (const value of [
      'https://evil.tld',
      '//evil.tld',
      '/\\evil.tld',
      '/\t/evil.tld',
      '/\n/evil.tld',
      'javascript:alert(1)',
      'evil.tld',
      '',
      null,
      undefined,
    ]) {
      expect(safeInternalPath(value as string | null | undefined)).toBe('/');
    }
  });

  it('uses the given fallback', () => {
    expect(safeInternalPath('https://evil.tld', '')).toBe('');
  });
});

describe('path segments', () => {
  it('refuses dot segments in every spelling', () => {
    for (const value of ['', '.', '..', '%2e', '%2E%2e', '.%2E']) expect(isUsableId(value)).toBe(false);
    expect(() => pathSegment('..')).toThrow();
  });

  it('encodes an ordinary id', () => {
    expect(pathSegment('a/b c')).toBe('a%2Fb%20c');
  });
});

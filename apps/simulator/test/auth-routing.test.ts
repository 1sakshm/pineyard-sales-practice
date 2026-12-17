import { describe, expect, it } from 'vitest';
import { authRedirect, isPublicPath } from '@/lib/auth-routing';

const out = (signedIn: boolean, pathname: string, search = '') => authRedirect({ signedIn, pathname, search });

describe('authRedirect (middleware decision)', () => {
  it('lets signed-out visitors reach the auth pages', () => {
    expect(out(false, '/sign-in')).toBeNull();
    expect(out(false, '/sign-up')).toBeNull();
    expect(out(false, '/sso-callback', '?x=1')).toBeNull();
    expect(isPublicPath('/sign-in/factor-one')).toBe(true);
    expect(isPublicPath('/sign-inx')).toBe(false);
  });

  it('sends a signed-out visit to /sign-in with the full path and query (B3)', () => {
    expect(out(false, '/')).toBe('/sign-in');
    const to = out(false, '/history', '?workspace=ws_1&tab=calls')!;
    expect(to.startsWith('/sign-in?')).toBe(true);
    expect(new URLSearchParams(to.split('?')[1]).get('redirect_url')).toBe('/history?workspace=ws_1&tab=calls');
  });

  it('sends an invite ticket to /sign-up with the whole query string (B3)', () => {
    expect(out(false, '/', '?__clerk_ticket=tkt_1&__clerk_status=sign_up')).toBe(
      '/sign-up?__clerk_ticket=tkt_1&__clerk_status=sign_up',
    );
    expect(out(false, '/sign-in', '?__clerk_ticket=tkt_1')).toBe('/sign-up?__clerk_ticket=tkt_1');
    // Already on sign-up: no loop.
    expect(out(false, '/sign-up', '?__clerk_ticket=tkt_1')).toBeNull();
  });

  it('bounces a signed-in visitor off entry pages to a SAFE destination only (S1)', () => {
    expect(out(true, '/sign-in')).toBe('/');
    expect(out(true, '/sign-in', '?redirect_url=%2Fhistory')).toBe('/history');
    expect(out(true, '/sign-in', '?redirect_url=javascript%3Aalert(1)')).toBe('/');
    expect(out(true, '/sign-in', '?redirect_url=https%3A%2F%2Fevil.example')).toBe('/');
    expect(out(true, '/sign-up', '?redirect_url=%2F%2Fevil.example')).toBe('/');
  });

  it('leaves signed-in visits to app pages alone', () => {
    expect(out(true, '/')).toBeNull();
    expect(out(true, '/sso-callback')).toBeNull();
  });
});

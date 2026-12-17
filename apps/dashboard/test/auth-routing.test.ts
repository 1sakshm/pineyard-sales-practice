import { describe, expect, it } from 'vitest';
import { authRedirect, isPublicPath } from '@/lib/auth-routing';

const out = (signedIn: boolean, pathname: string, search = '', production = true) =>
  authRedirect({ signedIn, pathname, search, production });

describe('authRedirect (middleware decision)', () => {
  it('lets signed-out visitors reach the auth pages', () => {
    expect(out(false, '/sign-in')).toBeNull();
    expect(out(false, '/sign-up')).toBeNull();
    expect(out(false, '/sso-callback', '?x=1')).toBeNull();
    expect(isPublicPath('/sign-in/factor-one', true)).toBe(true);
    expect(isPublicPath('/sign-inx', true)).toBe(false);
  });

  it('keeps the design labs public outside production only', () => {
    expect(out(false, '/labs/kit', '', false)).toBeNull();
    expect(out(false, '/labs/kit', '', true)).toBe(`/sign-in?${new URLSearchParams({ redirect_url: '/labs/kit' })}`);
  });

  it('never redirects the API proxy, signed in or out', () => {
    expect(out(false, '/backend-api/api/me')).toBeNull();
    expect(out(true, '/backend-api/api/me')).toBeNull();
  });

  it('sends a signed-out visit to /sign-in with the full path and query', () => {
    expect(out(false, '/')).toBe('/sign-in');
    const to = out(false, '/sales-practice/ws_1/calls', '?agent=a1&page=2')!;
    expect(to.startsWith('/sign-in?')).toBe(true);
    expect(new URLSearchParams(to.split('?')[1]).get('redirect_url')).toBe('/sales-practice/ws_1/calls?agent=a1&page=2');
  });

  it('sends a lead invitation ticket to /sign-up with the whole query string (B3)', () => {
    expect(out(false, '/', '?__clerk_ticket=tkt_1&__clerk_status=sign_up')).toBe(
      '/sign-up?__clerk_ticket=tkt_1&__clerk_status=sign_up',
    );
    expect(out(false, '/sign-in', '?__clerk_ticket=tkt_1')).toBe('/sign-up?__clerk_ticket=tkt_1');
    expect(out(false, '/sales-practice', '?__clerk_ticket=tkt_1&__clerk_status=sign_in')).toBe(
      '/sign-up?__clerk_ticket=tkt_1&__clerk_status=sign_in',
    );
    // Already on sign-up, or finishing an OAuth hand-off: no loop.
    expect(out(false, '/sign-up', '?__clerk_ticket=tkt_1')).toBeNull();
    expect(out(false, '/sso-callback', '?__clerk_ticket=tkt_1')).toBeNull();
  });

  it('bounces a signed-in visitor off entry pages to a SAFE destination only', () => {
    expect(out(true, '/sign-in')).toBe('/');
    expect(out(true, '/sign-in', '?redirect_url=%2Fsales-practice')).toBe('/sales-practice');
    expect(out(true, '/sign-in', '?redirect_url=javascript%3Aalert(1)')).toBe('/');
    expect(out(true, '/sign-in', '?redirect_url=https%3A%2F%2Fevil.example')).toBe('/');
    expect(out(true, '/sign-up', '?redirect_url=%2F%2Fevil.example')).toBe('/');
  });

  it('leaves signed-in visits to app pages alone', () => {
    expect(out(true, '/')).toBeNull();
    expect(out(true, '/sso-callback')).toBeNull();
  });
});

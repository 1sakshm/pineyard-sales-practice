import { describe, expect, it } from 'vitest';
import nextConfig, { clerkFrontendApiOrigin, contentSecurityPolicy, securityHeaders } from '@/next.config';

const pk = (host: string, kind: 'test' | 'live' = 'live') =>
  `pk_${kind}_${Buffer.from(`${host}$`).toString('base64')}`;

const PROD = {
  NODE_ENV: 'production',
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: pk('clerk.practice.pineyard.example'),
  NEXT_PUBLIC_API_URL: 'https://api.pineyard.example/',
};

function directive(csp: string, name: string): string[] {
  const part = csp.split(';').map((s) => s.trim()).find((s) => s.startsWith(`${name} `) || s === name);
  return part ? part.split(/\s+/).slice(1) : [];
}

describe('security headers (S13)', () => {
  it('derives the Clerk Frontend API origin from the publishable key', () => {
    expect(clerkFrontendApiOrigin(pk('clerk.practice.pineyard.example'))).toBe('https://clerk.practice.pineyard.example');
    expect(clerkFrontendApiOrigin(pk('my-app-12.clerk.accounts.dev', 'test'))).toBe('https://my-app-12.clerk.accounts.dev');
    expect(clerkFrontendApiOrigin(undefined)).toBeNull();
    expect(clerkFrontendApiOrigin('nonsense')).toBeNull();
    expect(clerkFrontendApiOrigin(`pk_live_${Buffer.from('evil.com/x"; script-src *$').toString('base64')}`)).toBeNull();
  });

  it('forbids framing and limits scripts and connections in production', () => {
    const csp = contentSecurityPolicy(PROD);
    expect(directive(csp, 'frame-ancestors')).toEqual(["'none'"]);
    expect(directive(csp, 'object-src')).toEqual(["'none'"]);
    expect(directive(csp, 'base-uri')).toEqual(["'self'"]);

    const scripts = directive(csp, 'script-src');
    expect(scripts).toContain("'self'");
    expect(scripts).toContain('https://clerk.practice.pineyard.example');
    expect(scripts).toContain('https://c.daily.co');
    expect(scripts).not.toContain("'unsafe-eval'");
    expect(scripts).not.toContain('https:');
    expect(scripts).not.toContain('*');

    const connect = directive(csp, 'connect-src');
    expect(connect).toContain('https://api.pineyard.example');
    expect(connect).toContain('https://clerk.practice.pineyard.example');
    expect(connect).toContain('wss://*.daily.co');
    // daily-js fallback domains, for networks that block daily.co.
    expect(scripts).toContain('https://c.dailywebrtc.com');
    expect(connect).toContain('wss://*.dailywebrtc.net');
    expect(connect).not.toContain('ws:');
    expect(connect).not.toContain('https:');
    expect(csp).toContain('upgrade-insecure-requests');
    expect(csp).not.toMatch(/vocobase/i);
  });

  it("allows Clerk Protect's challenge hosts, as Clerk's CSP guide lists them", () => {
    // Without these the browser blocks Protect's loader, and a sign-up Clerk
    // wants to challenge can never finish. connect-src needs `:*` because
    // Protect serves on ports other than 443.
    const csp = contentSecurityPolicy(PROD);
    expect(directive(csp, 'script-src')).toContain('https://*.protect.clerk.com');
    expect(directive(csp, 'frame-src')).toContain('https://*.protect.clerk.com');
    expect(directive(csp, 'connect-src')).toContain('https://*.protect.clerk.com:*');
    expect(directive(csp, 'frame-src')).toContain('https://challenges.cloudflare.com');
  });

  it('allows dev tooling only outside production', () => {
    const csp = contentSecurityPolicy({ ...PROD, NODE_ENV: 'development', NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: pk('x.clerk.accounts.dev', 'test') });
    expect(directive(csp, 'script-src')).toContain("'unsafe-eval'");
    expect(directive(csp, 'script-src')).toContain('https://*.clerk.accounts.dev');
    expect(directive(csp, 'connect-src')).toContain('ws:');
    expect(csp).not.toContain('upgrade-insecure-requests');
  });

  it('sends the microphone, referrer, framing and sniffing headers', () => {
    const headers = Object.fromEntries(securityHeaders(PROD).map((h) => [h.key, h.value]));
    expect(headers['Permissions-Policy']).toContain('microphone=(self)');
    expect(headers['Permissions-Policy']).toContain('camera=()');
    expect(headers['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['X-Frame-Options']).toBe('DENY');
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['Strict-Transport-Security']).toMatch(/max-age=\d+/);
    expect(headers['Content-Security-Policy']).toBeTruthy();
  });

  it('can ship the policy report-only, and skips HSTS in dev', () => {
    const headers = Object.fromEntries(
      securityHeaders({ ...PROD, NODE_ENV: 'development', CSP_REPORT_ONLY: 'true' }).map((h) => [h.key, h.value]),
    );
    expect(headers['Content-Security-Policy-Report-Only']).toBeTruthy();
    expect(headers['Content-Security-Policy']).toBeUndefined();
    expect(headers['Strict-Transport-Security']).toBeUndefined();
  });

  it('applies the headers to every route', async () => {
    const rules = await nextConfig.headers!();
    expect(rules).toHaveLength(1);
    expect(rules[0]!.source).toBe('/:path*');
    expect(rules[0]!.headers.map((h) => h.key)).toContain('X-Frame-Options');
  });
});

import type { NextConfig } from 'next';

/**
 * Security headers (S13). This app holds a Clerk session that can mint tokens
 * for the whole backend, asks for the microphone, and its main button starts a
 * billed, recorded call — so it is never framed, the microphone is this origin's
 * only, and scripts/connections are limited to the services a practice call
 * actually uses:
 *
 *   Clerk   — its Frontend API (derived from the publishable key, or the proxy
 *             URL), which serves clerk-js and answers its requests; img.clerk.com
 *             for avatars; Cloudflare Turnstile for the sign-up bot check.
 *   Daily   — the Pipecat Daily transport loads its call machine from
 *             https://c.daily.co (or its dailywebrtc.com/.net fallbacks) and
 *             signals over *.daily.co / *.pluot.blue. Media itself is WebRTC,
 *             which CSP does not govern.
 *   Backend — NEXT_PUBLIC_API_URL (fetch and the tab-close beacon).
 *
 * `script-src` keeps 'unsafe-inline' because Next's App Router inlines its
 * bootstrap scripts and this app renders without per-request nonces. The CSP
 * still blocks every third-party script and every connection to an origin not
 * listed, which is what an injected script would need to exfiltrate a token.
 * The real fix for the redirect finding (S1) is `lib/safe-redirect.ts`.
 *
 * Escape hatch: CSP_REPORT_ONLY=true sends the policy as report-only, for a
 * deploy that needs to check a new third party without breaking calls.
 */

type Env = Record<string, string | undefined>;

/** `pk_test_<base64("my-app.clerk.accounts.dev$")>` → `https://my-app.clerk.accounts.dev`. */
export function clerkFrontendApiOrigin(publishableKey: string | undefined): string | null {
  if (!publishableKey) return null;
  const match = /^pk_(test|live)_(.+)$/.exec(publishableKey.trim());
  if (!match) return null;
  let decoded: string;
  try {
    decoded = Buffer.from(match[2]!, 'base64').toString('utf8');
  } catch {
    return null;
  }
  const host = decoded.replace(/\$$/, '').trim();
  if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host)) return null;
  return `https://${host}`;
}

function originOf(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null;
  } catch {
    return null;
  }
}

export function contentSecurityPolicy(env: Env): string {
  const dev = env.NODE_ENV !== 'production';
  const clerk = clerkFrontendApiOrigin(env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);
  const clerkProxy = originOf(env.NEXT_PUBLIC_CLERK_PROXY_URL);
  const clerkJs = originOf(env.NEXT_PUBLIC_CLERK_JS_URL);
  const api = originOf(env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001');
  const isTestKey = (env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ?? '').startsWith('pk_test_');

  const clerkOrigins = [clerk, clerkProxy, clerkJs, isTestKey ? 'https://*.clerk.accounts.dev' : null].filter(
    (v): v is string => Boolean(v),
  );
  const turnstile = 'https://challenges.cloudflare.com';
  // Clerk Protect's challenge loader and endpoints (Clerk's CSP guide). The
  // connect-src form needs `:*`: Protect serves on ports other than 443.
  const clerkProtect = 'https://*.protect.clerk.com';
  // daily-js falls back to dailywebrtc.com / dailywebrtc.net when daily.co is
  // blocked on a network, for both the call-machine bundle and signalling.
  const dailyScripts = ['https://c.daily.co', 'https://c.dailywebrtc.com', 'https://c.dailywebrtc.net'];
  const daily = [
    'https://*.daily.co',
    'wss://*.daily.co',
    'https://*.dailywebrtc.com',
    'wss://*.dailywebrtc.com',
    'https://*.dailywebrtc.net',
    'wss://*.dailywebrtc.net',
    'https://*.pluot.blue',
    'wss://*.pluot.blue',
  ];

  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    'base-uri': ["'self'"],
    'object-src': ["'none'"],
    'frame-ancestors': ["'none'"],
    'form-action': ["'self'"],
    'script-src': [
      "'self'",
      "'unsafe-inline'",
      "'wasm-unsafe-eval'",
      ...(dev ? ["'unsafe-eval'"] : []),
      ...clerkOrigins,
      turnstile,
      clerkProtect,
      ...dailyScripts,
    ],
    'connect-src': [
      "'self'",
      ...(api ? [api] : []),
      ...clerkOrigins,
      'https://clerk-telemetry.com',
      'https://*.clerk-telemetry.com',
      `${clerkProtect}:*`,
      ...daily,
      ...(dev ? ['ws:', 'wss:'] : []),
    ],
    'img-src': ["'self'", 'data:', 'blob:', 'https://img.clerk.com'],
    'style-src': ["'self'", "'unsafe-inline'"],
    'font-src': ["'self'", 'data:'],
    'media-src': ["'self'", 'blob:'],
    'worker-src': ["'self'", 'blob:'],
    'frame-src': [turnstile, clerkProtect, ...clerkOrigins],
  };
  const policy = Object.entries(directives).map(([k, v]) => `${k} ${Array.from(new Set(v)).join(' ')}`);
  if (!dev) policy.push('upgrade-insecure-requests');
  return policy.join('; ');
}

export function securityHeaders(env: Env): Array<{ key: string; value: string }> {
  const prod = env.NODE_ENV === 'production';
  const reportOnly = env.CSP_REPORT_ONLY === 'true';
  return [
    {
      key: reportOnly ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy',
      value: contentSecurityPolicy(env),
    },
    // For browsers that predate frame-ancestors.
    { key: 'X-Frame-Options', value: 'DENY' },
    {
      key: 'Permissions-Policy',
      value: 'microphone=(self), camera=(), geolocation=(), display-capture=(), payment=(), usb=()',
    },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
    ...(prod ? [{ key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' }] : []),
  ];
}

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders(process.env) }];
  },
};

export default nextConfig;

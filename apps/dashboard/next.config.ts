import type { NextConfig } from "next";

/**
 * Optionally serve the API from this app's own origin.
 *
 * `BACKEND_PROXY_ORIGIN` is **unset by default and the whole feature is inert
 * without it**, so the ordinary deployment is unchanged: the browser calls the
 * backend directly at `NEXT_PUBLIC_API_URL` and the backend's `CORS_ORIGIN`
 * decides whether it may.
 *
 * Set it, together with `NEXT_PUBLIC_API_URL=/backend-api`, and every API call
 * becomes same-origin — Next forwards it server-side. That exists for a
 * deployment whose hostname is not in the backend's `CORS_ORIGIN` and cannot be
 * added to it: a preview build, a fork, or a second front end pointed at the
 * same API. Without it such a deployment fails every request at the preflight
 * and reports it as "could not reach the API", which describes nothing that
 * actually happened.
 *
 * This is sound here only because **auth is a Bearer token rather than a
 * cookie** (`lib/api.ts`). The browser attaches the token itself and the proxy
 * forwards the header untouched, so there is no cookie domain to get wrong and
 * no credentialed-CORS rule to satisfy. If this app ever moves to cookie auth,
 * this proxy needs revisiting before it is trusted again.
 *
 * The recording stream goes through it too, which is the case worth checking
 * when changing this: it is the one route that serves a large body with `Range`
 * requests, and Next's rewrite passes both through.
 */
const backendProxyOrigin = process.env.BACKEND_PROXY_ORIGIN;

/**
 * Headers on every page. Deliberately not a full Content-Security-Policy:
 * Clerk, the Daily/Pipecat test call and the orb's WebGL each need their own
 * sources, and a policy that is wrong blanks a page in production. What is here
 * is what has no such cost:
 *
 * - `frame-ancestors 'none'` + `X-Frame-Options: DENY` â€” no other site may
 *   frame this app. Without them a page can sit under a decoy and borrow a
 *   real admin's click on Remove member, Leave workspace or Save.
 * - `nosniff` â€” a response is read as the type it says it is.
 * - `Referrer-Policy: strict-origin-when-cross-origin` â€” another site learns
 *   our origin at most, never a path or query (which can carry a phone search).
 * - `Permissions-Policy` â€” the microphone is for this origin's test call only;
 *   camera and geolocation are never used.
 */
const SECURITY_HEADERS = [
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), geolocation=(), microphone=(self)' },
];

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: '/:path*', headers: SECURITY_HEADERS }];
  },

  async rewrites() {
    if (!backendProxyOrigin) return [];

    return [
      {
        // No `/api` in the destination: every caller in `lib/api.ts` already
        // passes a path beginning `/api/...`, so adding one here produced
        // `/api/api/...` upstream and a 404 that read as "could not load your
        // account" — a fact about the account, which it was not.
        source: '/backend-api/:path*',
        destination: `${backendProxyOrigin.replace(/\/+$/, '')}/:path*`,
      },
    ];
  },
};

export default nextConfig;

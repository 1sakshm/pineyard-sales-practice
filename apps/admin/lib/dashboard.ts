import 'server-only';

import { API_BASE } from '@/lib/session';

/**
 * Where the customer dashboard lives, for "Open in dashboard" links.
 *
 * `DASHBOARD_URL` when it is set. Otherwise, for a local backend only, the
 * dashboard's own dev port — guessing a production host from the API's would
 * send staff to a page that may not be the one they think. With neither, the
 * link is not drawn and the section says why.
 *
 * Server-side, like `API_URL`: nothing here needs to be in the bundle.
 */
export function dashboardOrigin(): string | null {
  const configured = process.env.DASHBOARD_URL?.trim();
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      return null;
    }
  }

  try {
    const api = new URL(API_BASE);
    if (/^(localhost|127\.0\.0\.1)$/i.test(api.hostname)) return 'http://localhost:3002';
  } catch {
    // An unparseable API_URL is the environment badge's to report.
  }
  return null;
}

/** The lead dashboard for one workspace's Sales Practice. Opening it needs a
 *  super admin sign-in on the dashboard; the staff token grants nothing there. */
export function practiceDashboardUrl(workspaceId: string): string | null {
  const origin = dashboardOrigin();
  return origin ? `${origin}/sales-practice/${encodeURIComponent(workspaceId)}` : null;
}

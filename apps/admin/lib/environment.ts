import 'server-only';

import { API_BASE } from '@/lib/session';

/**
 * Which backend this console is pointed at.
 *
 * Read on the server from `API_URL` and rendered into the shell on every page.
 * This app and the customer dashboard are two front ends over the same kind of
 * API, and this one writes to every account on the platform — the reader has to
 * be able to tell, without checking, whether the balances in front of them are
 * real.
 *
 * The tier is inferred from the origin rather than configured separately: a
 * second environment variable can be wrong while `API_URL` is right, and a
 * badge that says STAGING over a production host is worse than no badge.
 */
export type EnvironmentTier = 'local' | 'staging' | 'production';

export interface Environment {
  tier: EnvironmentTier;
  /** Host and port, which is what identifies the backend to a reader. The
   *  scheme is dropped as noise; the port is not, because two local backends on
   *  different ports is the normal way to be looking at the wrong one. */
  host: string;
  /** The full origin, for the title attribute — a long host is truncated in the
   *  badge and the reader may need the rest of it. */
  origin: string;
  label: string;
}

const LOCAL = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|.*\.local)$/i;
const STAGING = /(^|[.-])(staging|stage|dev|test|preview|sandbox)([.-]|$)/i;

export function environment(): Environment {
  let host: string;
  try {
    host = new URL(API_BASE).host;
  } catch {
    // An unparseable API_URL is itself worth showing. Treating it as production
    // is the fail-closed answer: the loudest badge over a value nobody can
    // resolve is the one that gets looked at.
    return { tier: 'production', host: API_BASE, origin: API_BASE, label: 'Unknown' };
  }

  const hostname = host.replace(/:\d+$/, '');
  // The staging tokens are matched against everything but the final label: a
  // TLD is a registry's name, not a deployment's, and `api.pineyard-voice.dev` is a
  // production host that would otherwise wear the STAGING badge — the exact
  // lie this module exists to prevent. A bare single-label host (`dev`) is
  // still matched whole.
  const labels = hostname.includes('.')
    ? hostname.slice(0, hostname.lastIndexOf('.'))
    : hostname;
  const tier: EnvironmentTier = LOCAL.test(hostname)
    ? 'local'
    : STAGING.test(labels)
      ? 'staging'
      : 'production';

  return {
    tier,
    host,
    origin: API_BASE,
    label: { local: 'Local', staging: 'Staging', production: 'Production' }[tier],
  };
}

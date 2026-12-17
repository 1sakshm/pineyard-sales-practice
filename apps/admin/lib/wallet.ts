import 'server-only';

import { staffFetch } from '@/lib/staff';
import { UnauthorizedError } from '@/lib/api';
import type { Wallet } from '@/lib/types';

/**
 * The wallet, tolerated as unreadable.
 *
 * For the banner and the balance tile only. A supplier that does not answer,
 * or an API that does not serve the route yet, is `null` here — the page
 * beneath still renders. A rejected token is the one failure that is not
 * tolerated, because `staffFetch` turns it into the login screen.
 */
export async function readWalletOrNull(): Promise<Wallet | null> {
  try {
    return await staffFetch<Wallet>('/api/admin/wallet');
  } catch (err) {
    if (err instanceof UnauthorizedError) throw err;
    // `staffFetch` answers a rejected token with `redirect()`, which works by
    // throwing. Swallowing that would leave the reader on a console whose
    // every other read is about to fail the same way.
    if (
      typeof (err as { digest?: unknown }).digest === 'string' &&
      (err as { digest: string }).digest.startsWith('NEXT_REDIRECT')
    ) {
      throw err;
    }
    console.error('[wallet] could not read the supplier balance:', err);
    return null;
  }
}

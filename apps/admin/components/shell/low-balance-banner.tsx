import Link from 'next/link';
import { rupees } from '@/lib/format';
import type { Wallet } from '@/lib/types';

/**
 * The one thing the console says on every page.
 *
 * Every campaign on the platform halts on CREDIT_EXHAUSTED when the supplier
 * wallet reaches zero, and nothing on any other page hints that it is
 * approaching. Rendered only when the API says `low`; a wallet that could not
 * be read renders nothing, because a banner about a balance we do not know is
 * a guess, and the page beneath it still has to work.
 */
export function LowBalanceBanner({ wallet }: { wallet: Wallet | null }) {
  if (!wallet?.low) return null;

  return (
    <div
      role="alert"
      className="mb-5 flex flex-wrap items-center justify-between gap-3 border border-[var(--danger)]/40 bg-[var(--surface)] px-4 py-2.5 text-[13px]"
    >
      <p>
        <span className="font-semibold text-[var(--danger)]">
          Platform wallet is critically low.
        </span>{' '}
        {rupees(wallet.balance_inr)} remains, under the {rupees(wallet.threshold_inr)} floor. Every
        campaign halts when it reaches zero.
      </p>
      <Link
        href="/wallet"
        className="font-medium text-[var(--accent)] underline-offset-2 hover:underline"
      >
        Add money
      </Link>
    </div>
  );
}

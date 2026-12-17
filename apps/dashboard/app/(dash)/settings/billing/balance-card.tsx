'use client';

import { Loader2 } from 'lucide-react';
import { formatCredits } from '@/lib/credits';
import { Button } from '@/components/ui/primitives';

/**
 * The workspace owner's credit balance, and how to get more of it.
 *
 * **There is no purchase control here, and none is coming this wave.** Credits
 * enter the system only through an Pineyard staff grant. A disabled "Buy credits"
 * button would promise a capability that does not exist — the rule the agents
 * surface set for editing controls, and it matters more here, where the thing
 * being promised is a way to spend money.
 *
 * The balance is labelled as the **owner's** for the same reason the rent
 * dialog labels it: an ADMIN who is not the owner would otherwise read it as
 * their own, and act on a number that is not theirs to spend.
 */

export function BalanceCard({
  balance,
  loading,
  error,
  onRetry,
}: {
  /** Null while loading, and null when the request failed — `error` tells the
   *  two apart. Never rendered as zero: a zero balance blocks renting, and
   *  showing one we did not read would be a claim we cannot make. */
  balance: string | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  /**
   * Where "contact us" goes. Configured rather than hardcoded, so a deployment
   * points it at whoever actually reads it — and when it is unset the card
   * names the team in words instead of rendering a `mailto:` to nowhere. No
   * fallback address is invented here: a link to a mailbox that does not exist
   * is worse than a sentence, on the panel somebody reads when they are stuck.
   */
  const supportEmail = process.env.NEXT_PUBLIC_SUPPORT_EMAIL;

  return (
    <section
      aria-labelledby="balance-heading"
      className="rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-4"
    >
      <h2
        id="balance-heading"
        className="text-[11.5px] font-medium uppercase tracking-[0.06em] text-[var(--text-faint)]"
      >
        Credit balance
      </h2>

      {loading ? (
        <p className="mt-2 flex items-center gap-2 text-[13px] text-[var(--text-muted)]">
          <Loader2 size={14} className="animate-spin" /> Loading balance…
        </p>
      ) : error ? (
        <div className="mt-2">
          <p className="text-[13.5px] font-medium">Could not load the balance</p>
          <p className="mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">{error}</p>
          <Button className="mt-3" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : balance === null ? (
        /* Settled, no error, and still no balance — the request was superseded
           by a workspace switch, or answered a shape we did not read. The one
           thing this card must not do is fill the gap with a zero: "0 credits"
           is a specific claim about somebody's account, and it is the claim
           most likely to send them looking for money that never left. */
        <p className="mt-2 text-[13px] text-[var(--text-muted)]">
          The balance is not available right now.
        </p>
      ) : (
        <>
          <p className="mt-1.5 flex items-baseline gap-1.5">
            <span className="text-[28px] font-semibold tabular-nums tracking-[-0.02em]">
              {formatCredits(balance)}
            </span>
            <span className="text-[13px] text-[var(--text-muted)]">credits</span>
          </p>
          <p className="mt-1 max-w-[54ch] text-[13px] text-[var(--text-muted)]">
            This is the <strong className="font-medium text-[var(--text)]">workspace
            owner’s</strong> balance. Every rental and renewal in this workspace is
            charged to it.
          </p>
          <p className="mt-3 text-[13px] text-[var(--text-muted)]">
            {supportEmail ? (
              <>
                Need more credits?{' '}
                <a
                  href={`mailto:${supportEmail}?subject=${encodeURIComponent('Credit top-up request')}`}
                  className="font-medium text-[var(--accent)] underline underline-offset-2"
                >
                  Contact the Pineyard team
                </a>{' '}
                and we will add them to the account.
              </>
            ) : (
              'Need more credits? Contact the Pineyard team and we will add them to the account.'
            )}
          </p>
        </>
      )}
    </section>
  );
}

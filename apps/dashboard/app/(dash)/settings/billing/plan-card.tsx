'use client';

import { Loader2 } from 'lucide-react';
import { formatCredits } from '@/lib/credits';
import { Button } from '@/components/ui/primitives';
import type { WorkspacePlan } from '@/lib/types';

/**
 * The rate this workspace's calls are priced at.
 *
 * Read-only, and read-only for a reason: a plan is sold by the Pineyard team, not
 * chosen here. There is no picker and no upgrade button, not even a disabled
 * one — the rule the balance card and the agents surface already set, that a
 * greyed-out control promises a capability that does not exist.
 *
 * Three rules about the copy, each of which is a claim rather than a style
 * choice:
 *
 * - **A rate is never labelled special.** The backend does not say whether a
 *   rate came from this account's own price or from the list price, and this
 *   card must not invent the distinction. It is their rate. A "discounted"
 *   badge invites the question of what everybody else pays, which is not
 *   theirs to learn here.
 * - **The card states the billing increment in words**, because a rate per
 *   minute does not describe the bill on its own: at a 60-second increment a
 *   47-second call costs a full minute, and a customer who can see only the
 *   rate cannot reconcile that against their own history. One sentence, never
 *   a table or a worked example — they need to know the rule applies, and the
 *   history is where they see it applied.
 * - **A tier that is no longer offered is listed, and says so.** A plan card
 *   that quietly loses a line is how somebody discovers a change by not
 *   noticing it.
 */

/**
 * How an increment reads to a person.
 *
 * Per-second billing gets a sentence of its own rather than "1-second steps",
 * which describes the same arithmetic and sounds like a restriction somebody
 * imposed. It is the absence of rounding, and that is what to say.
 */
function incrementSentence(secs: number): string {
  return secs <= 1
    ? 'Calls are billed per second, with no rounding.'
    : `Calls are billed in ${secs}-second steps — a call is rounded up to the next step.`;
}

export function PlanCard({
  plan,
  loading,
  error,
  onRetry,
}: {
  /** Null while loading, and null when the request failed — `error` tells the
   *  two apart. A rate is never invented to fill the gap. */
  plan: WorkspacePlan | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  return (
    <section
      aria-labelledby="plan-heading"
      className="rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-4"
    >
      <h2
        id="plan-heading"
        className="text-[11.5px] font-medium uppercase tracking-[0.06em] text-[var(--text-faint)]"
      >
        Your plan
      </h2>

      {loading ? (
        <p className="mt-2 flex items-center gap-2 text-[13px] text-[var(--text-muted)]">
          <Loader2 size={14} className="animate-spin" /> Loading your plan…
        </p>
      ) : error ? (
        <div className="mt-2">
          <p className="text-[13.5px] font-medium">Could not load your plan</p>
          <p className="mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">{error}</p>
          <Button className="mt-3" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : plan === null || plan.tiers.length === 0 ? (
        /* Settled and empty. Deliberately not "you are on the free plan" or a
           zero rate — nobody here knows what this account was sold, and a
           guess about somebody's pricing is the guess that ends in a dispute. */
        <p className="mt-2 max-w-[54ch] text-[13px] text-[var(--text-muted)]">
          No plan is set up on this account yet. Contact the Pineyard team and they
          will put one in place.
        </p>
      ) : (
        <>
          <ul className="mt-2.5 flex flex-col gap-2">
            {plan.tiers.map((tier) => (
              <li
                key={tier.slug}
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-[var(--border)] pb-2 last:border-b-0 last:pb-0"
              >
                <span className="flex flex-wrap items-baseline gap-2">
                  <span className="text-[13.5px] font-medium">{tier.name}</span>
                  {tier.status === 'removed' ? (
                    /* Words, not a colour: status never rides on colour alone
                       on this dashboard. */
                    <span className="text-[12px] text-[var(--text-faint)]">
                      No longer offered
                    </span>
                  ) : null}
                </span>

                {tier.rate_credits_per_min === null ? (
                  /* Never "0". A zero rate is a specific claim — that calling
                     on this tier is free — and it is the claim most likely to
                     end in an argument about an invoice. */
                  <span className="text-[13px] text-[var(--text-muted)]">Not set</span>
                ) : (
                  <span className="text-[13px] tabular-nums">
                    <span className="font-medium">
                      {formatCredits(tier.rate_credits_per_min)}
                    </span>{' '}
                    <span className="text-[var(--text-muted)]">credits per minute</span>
                  </span>
                )}
              </li>
            ))}
          </ul>

          <p className="mt-3 max-w-[54ch] text-[13px] text-[var(--text-muted)]">
            {plan.metered
              ? 'Calls are charged per minute against the balance above.'
              : 'Calling is not billed yet — nothing is charged per minute today. These are the rates that will apply when it is.'}
          </p>

          {/* One sentence, and only one, even when the account holds several
              tiers on the same increment — repeating it per row would make the
              rule look like a per-tier setting. Tiers on different increments
              each get their own line, because then it is. */}
          {plan.metered
            ? [...new Set(plan.tiers.map((tier) => tier.billing_increment_secs))].map((secs) => (
                <p
                  key={secs}
                  className="mt-1 max-w-[54ch] text-[13px] text-[var(--text-muted)]"
                >
                  {incrementSentence(secs)}
                </p>
              ))
            : null}
        </>
      )}
    </section>
  );
}

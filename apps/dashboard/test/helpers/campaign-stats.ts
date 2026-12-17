import { DISPOSITION_TIERS } from '@/lib/campaigns/presentation';
import type { CampaignContactStatus, CampaignStats } from '@/lib/types';

/**
 * A `GET /campaigns/:id/stats` payload, in the shape the route actually
 * sends.
 *
 * Every test that stubs `/stats` used to write its own, and the ones that
 * only cared about a header or a tab route wrote the smallest object that
 * compiled — `{ total: 0, byStatus: {}, dispositions: {} }` past an untyped
 * `Promise.resolve`. That is a payload the endpoint cannot produce: it seeds
 * all seven statuses from `CONTACT_STATUSES` and all nine dispositions before
 * it reads a row. The panels below the header index `byStatus` directly,
 * exactly as the field's docstring says they may, so those fixtures were the
 * one thing standing between an honest reader and a crash — and they failed
 * only in whichever file happened to render the Overview, which is how one of
 * them survived a green suite.
 *
 * Typed, so the compiler asks the question instead: a field added to
 * `CampaignStats` is a build error here, once, rather than four wire stubs
 * that quietly omit it and one component that trips over the omission months
 * later.
 *
 * The defaults are an **empty campaign** — nothing dialed, nothing spent,
 * every count nought — because that is what a test which does not care about
 * the numbers is entitled to assume it has. Anything a test does care about
 * it passes in, and the spread is shallow on purpose: an override of
 * `byStatus` or `dispositions` replaces the block rather than merging into
 * it, so a fixture saying "forty failed" is never also saying whatever the
 * default said about the other six.
 */
export function campaignStats(over: Partial<CampaignStats> = {}): CampaignStats {
  return {
    total: 0,
    byStatus: { ...NO_CONTACTS },
    dispositions: zeroedDispositions(),
    settledUnknown: 0,
    callbacksPending: 0,
    avgDuration: null,
    totalCredits: '0',
    dialer: {
      enabled: true,
      inFlight: 0,
      campaignConcurrency: 1,
      accountInFlight: 0,
      accountConcurrency: 10,
      spendCredits: '0',
      window: { state: 'open' },
    },
    ...over,
  };
}

/**
 * The seven, at nought.
 *
 * An object literal rather than a loop over the union's members, because a
 * union has none at runtime — and because this way an eighth status added to
 * `CampaignContactStatus` is a compile error in this file, which is the whole
 * point of routing the fixtures through here.
 */
const NO_CONTACTS: Record<CampaignContactStatus, number> = {
  PENDING: 0,
  QUEUED: 0,
  CALLING: 0,
  COMPLETED: 0,
  FAILED: 0,
  SKIPPED: 0,
  EXCLUDED: 0,
};

/** The nine, at nought, off the same list the panels order by — so a tenth
 *  canonical outcome arrives in the fixtures the moment it is named, and no
 *  test is pinned to a copy of the vocabulary. */
function zeroedDispositions(): Record<string, number> {
  return Object.fromEntries(Object.values(DISPOSITION_TIERS).flat().map((key) => [key, 0]));
}

import {
  loadCallFacts,
  loadLeadContacts,
  rollupLeads,
  type InsightCampaign,
  type Tier,
} from '../../lib/campaignInsights/core.js';

/**
 * What the Leads page stores for one campaign contact: the rollup's own reading
 * of the lead, minus anything that depends on the campaign's current tiers.
 *
 * The rollup keeps only a lead's best tier, and only for an answer already in
 * the tiers it is handed; the stored row keeps every answer instead, so the
 * read path can rank them against whatever the tiers are when it is read.
 */
export interface LeadSummaryRow {
  campaignContactId: string;
  campaignId: string;
  /** The contact the row was read under; see `CampaignLeadSummary.contactId`. */
  contactId: string;
  phone: string;
  name: string | null;
  business: string | null;
  city: string | null;
  category: string | null;
  volume: string | null;
  placed: number;
  inboundCalls: number;
  reached: boolean;
  lastPlacedAt: Date | null;
  lastInboundAt: Date | null;
  /** The later of the two: what the worked tabs sort by. */
  lastCallAt: Date | null;
  enrolledAt: Date;
  longestReachedSecs: number | null;
  importedHistory: boolean;
  /** Folded bucket answers of reached dials and settled inbound calls, sorted. */
  answers: string[];
  /**
   * The five text fields, lower-cased here rather than by Postgres: `lower()`
   * folds by the database's locale (ASCII only under `C`), and the search box
   * has always folded as JS does.
   */
  searchText: string[];
}

/**
 * Summaries of these campaign contacts, read with the same loaders and rollup
 * the campaign Analytics tab uses. A contact outside `campaigns` (or whose
 * campaign has left their workspace) yields no row.
 *
 * `tiers` only steer which call the rollup calls representative, which a
 * summary does not keep; they are passed because `rollupLeads` needs them.
 */
export async function summariseLeads(
  campaigns: readonly InsightCampaign[],
  tiers: ReadonlyMap<string, Tier[]>,
  contactIds: readonly string[],
): Promise<LeadSummaryRow[]> {
  const scope = { contactIds };
  const [facts, contacts] = await Promise.all([loadCallFacts(campaigns, scope), loadLeadContacts(campaigns, scope)]);

  // A fact's `tier` is the folded answer of a reached dial or a settled
  // inbound call under its campaign's bucket key — the calls tiers are built from.
  const answers = new Map<string, Set<string>>();
  const answer = (lead: string | null, folded: string | null) => {
    if (!lead || !folded) return;
    const set = answers.get(lead) ?? new Set<string>();
    set.add(folded);
    answers.set(lead, set);
  };
  for (const a of facts.attempts) answer(a.campaignContactId, a.tier);
  for (const i of facts.inbound) answer(i.campaignContactId, i.tier);

  return rollupLeads(campaigns, contacts, facts, tiers).map((lead) => ({
    campaignContactId: lead.id,
    campaignId: lead.campaignId,
    contactId: lead.contactId,
    phone: lead.phone,
    name: lead.fields.name,
    business: lead.fields.business,
    city: lead.fields.city,
    category: lead.fields.category,
    volume: lead.fields.volume,
    placed: lead.placed,
    inboundCalls: lead.inboundCalls,
    reached: lead.reached,
    lastPlacedAt: lead.lastPlacedAt,
    lastInboundAt: lead.lastInboundAt,
    lastCallAt: later(lead.lastPlacedAt, lead.lastInboundAt),
    enrolledAt: lead.enrolledAt,
    longestReachedSecs: lead.longestReachedSecs,
    importedHistory: lead.importedHistory,
    answers: [...(answers.get(lead.id) ?? [])].sort(),
    searchText: [lead.fields.name, lead.fields.business, lead.fields.city, lead.fields.category, lead.fields.volume]
      .filter((v): v is string => !!v)
      .map((v) => v.toLowerCase()),
  }));
}

function later(a: Date | null, b: Date | null): Date | null {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}

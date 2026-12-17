import type { CallLogDetail, InsightTier, LeadDetail, LeadRow, LeadTab, WhatsappStatus } from '@/lib/types';

/**
 * The Leads page's small readings of its payload, kept out of the components
 * so each rule is written once and tested through the page.
 *
 * Every field on these payloads is optional — the dashboard deploys ahead of
 * the backend — so each reader here takes the absent case as a real case and
 * answers it, rather than letting a `.map` on `undefined` blank the page.
 */

/** Tier tabs are keyed `t:<folded tier>`; the other tabs are lead states. */
export const TIER_TAB_PREFIX = 't:';

export function isTierTab(key: string): boolean {
  return key.startsWith(TIER_TAB_PREFIX);
}

/** A tier's own key, whichever spelling it arrived in. */
export function tierKey(key: string): string {
  return isTierTab(key) ? key.slice(TIER_TAB_PREFIX.length) : key;
}

/**
 * A tab's DOM id, from its bucket key.
 *
 * A key is the folded tier name — `t:not interested` — and an id with a space
 * in it is a list of two ids to `aria-labelledby`, so the panel would name no
 * tab at all. Every character outside `[A-Za-z0-9-]` is escaped as `_<hex>_`,
 * the underscore included, so two different keys can never share an id. The
 * key itself is what goes to the URL and the API; this is only for the DOM.
 */
export function leadTabId(key: string): string {
  return `lead-tab-${key.replace(/[^A-Za-z0-9-]/g, (c) => `_${c.codePointAt(0)!.toString(16)}_`)}`;
}

/**
 * The tiers the tab row names, in the server's order, keyed the way
 * `tierColors` and `TierBadge` expect. Passing the same list to both is what
 * keeps a tab's underline and a row's badge the same colour.
 */
export function tiersOf(tabs: readonly LeadTab[]): Pick<InsightTier, 'key'>[] {
  return tabs.filter((tab) => isTierTab(tab.key)).map((tab) => ({ key: tierKey(tab.key) }));
}

/** "completed ×2, no_answer ×3" — the platform's own words, counted. */
export function statusMixText(mix: LeadDetail['statusMix']): string | null {
  const parts = (mix ?? []).filter((entry) => entry.count > 0);
  if (parts.length === 0) return null;
  return parts.map((entry) => `${entry.label} ×${entry.count}`).join(', ');
}

export function creditsText(credits: number | null | undefined): string | null {
  if (credits === null || credits === undefined || !Number.isFinite(credits)) return null;
  return `${credits.toLocaleString('en-IN', { maximumFractionDigits: 2 })} credits`;
}

const WHATSAPP_WORD: Record<WhatsappStatus, string> = {
  sent: 'Sent',
  skipped: 'Skipped',
  failed: 'Failed',
};

export function whatsappWord(status: WhatsappStatus): string {
  return WHATSAPP_WORD[status] ?? status;
}

/** "27 Sep, 18:12" in the reader's zone. An unparseable stamp is dropped
 *  rather than printed as "Invalid Date". */
export function shortStamp(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (!Number.isFinite(at.getTime())) return null;
  return at.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function shortDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (!Number.isFinite(at.getTime())) return null;
  return at.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** "Sent 27 Sep, 18:12", or the word alone when the time is unreadable. */
export function whatsappLine(message: { status: WhatsappStatus; at?: string | null } | null | undefined) {
  if (!message) return null;
  const when = shortStamp(message.at);
  return when ? `${whatsappWord(message.status)} ${when}` : whatsappWord(message.status);
}

/**
 * The lead's latest WhatsApp outcome: the newest message the detail lists,
 * else the one the row already carried.
 */
export function latestWhatsapp(row: LeadRow, detail: LeadDetail | null) {
  const messages = [...(detail?.whatsapp ?? [])].sort(
    (a, b) => new Date(b.at).getTime() - new Date(a.at).getTime(),
  );
  return messages[0] ?? row.whatsapp ?? null;
}

/**
 * Whether a lead ever had somebody on the line: a bucket, or a call with
 * length to it. A never-reached lead's representative call is its latest
 * dial, which has no conversation in it, and drawing it as "no transcript
 * was recorded" would read as a missing recording rather than as a lead
 * nobody picked up for.
 */
export function wasReached(row: LeadRow, call: CallLogDetail | null | undefined): boolean {
  if (row.tier) return true;
  if ((row.longestCallSecs ?? 0) > 0) return true;
  if (!call) return false;
  if (call.summary?.text) return true;
  if (call.recordingAvailable) return true;
  return call.transcript?.kind === 'turns' && call.transcript.turns.length > 0;
}

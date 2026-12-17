import { reasonSentence } from '@/lib/lead-intake/reasons';
import type { LeadDelivery, SkipRule } from '@/lib/types';

/**
 * What became of one delivery, as a sentence: added, already there, held back
 * by a rule, refused — only the parts that happened, in the order a person
 * asks. A request refused whole has no counts, and reads as its reason.
 *
 * The log does not record which rule skipped a lead, so a rule is named only
 * when the campaign has exactly one: with more, naming any would be a guess.
 */

const OP_WORDS: Record<SkipRule['op'], string> = {
  equals: 'equals',
  notEquals: 'does not equal',
  isEmpty: 'is empty',
  isNotEmpty: 'is not empty',
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function ruleWords(rule: SkipRule): string {
  const needsValue = rule.op === 'equals' || rule.op === 'notEquals';
  return `${rule.path} ${OP_WORDS[rule.op]}${needsValue ? ` "${rule.value ?? ''}"` : ''}`;
}

export function deliverySummary(delivery: LeadDelivery, skipRules: readonly SkipRule[]): string {
  const parts: string[] = [];
  if (delivery.added > 0) parts.push(`Added ${plural(delivery.added, 'lead', 'leads')}`);
  if (delivery.duplicates > 0) parts.push(`${delivery.duplicates} already on the campaign`);
  if (delivery.skipped > 0) {
    parts.push(
      skipRules.length === 1
        ? `${delivery.skipped} skipped — ${ruleWords(skipRules[0])}`
        : `${delivery.skipped} skipped by a rule`,
    );
  }
  if (delivery.invalid > 0) parts.push(`${delivery.invalid} invalid`);

  if (parts.length > 0) return parts.join(' · ');
  return delivery.firstReason ? reasonSentence(delivery.firstReason) : 'Nothing in it to add';
}

/** The bare counts, for a hover: the sentence above leaves the zeros out. */
export function deliveryCounts(delivery: LeadDelivery): string {
  return (
    `${plural(delivery.leads, 'lead', 'leads')}: ${delivery.added} added, ` +
    `${plural(delivery.duplicates, 'duplicate', 'duplicates')}, ${delivery.skipped} skipped, ` +
    `${delivery.invalid} invalid`
  );
}

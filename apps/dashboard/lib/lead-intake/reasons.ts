/**
 * Plain-English one-liners for the codes lead intake reports — per lead on a
 * preview, and as the first reason on a delivery.
 *
 * Keyed on `string` rather than on the code union, because a delivery's
 * `firstReason` is open: the backend may add a code before this dashboard
 * knows it, and an unknown code must still read as a sentence rather than
 * print its token.
 */
const SENTENCES: Record<string, string> = {
  INVALID_PHONE: 'The phone number is not a number we can call.',
  INVALID_FIELDS:
    'This entry was not a lead object, or its name, email or tags were not in a shape we accept.',
  INVALID_METADATA: 'One of the extra values was too long or not plain text.',
  RESERVED_METADATA_KEY: 'An extra value used a name starting with pineyard_, which is reserved.',
  PHONE_NOT_FOUND: 'None of the phone fields had a value.',
  SKIPPED_BY_RULE: 'A skip rule matched, so this lead was not added.',
  NO_LEADS: 'The payload had no list of leads where the mapping expected one.',
  CAMPAIGN_INBOUND_ONLY: 'This campaign only answers calls, so it cannot take leads.',
  CAMPAIGN_CONTACTS_LOCKED: 'This campaign was stopped, so it no longer takes leads.',
  LEAD_MAPPING_INVALID:
    'The saved custom format is no longer valid. Open Custom, check the fields and save it again.',
  TOO_MANY_LEADS: 'The request carried more than 1,000 leads. Send them in smaller batches.',
  VALIDATION_ERROR: 'The request body could not be read in the standard format.',
  UNSUPPORTED_BODY: 'The request had no readable JSON or form fields.',
  INTERNAL_ERROR: 'Something went wrong on our side. The sender can send it again.',
};

const FALLBACK = 'This lead could not be added.';

export function reasonSentence(code: string): string {
  return Object.hasOwn(SENTENCES, code) ? SENTENCES[code] : FALLBACK;
}

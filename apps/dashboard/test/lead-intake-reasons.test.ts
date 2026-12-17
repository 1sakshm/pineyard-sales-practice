import { describe, expect, it } from 'vitest';
import { reasonSentence } from '@/lib/lead-intake/reasons';
import type { LeadRejectionReason } from '@/lib/types';

/**
 * Every code lead intake can report reads as a sentence, and a code this
 * dashboard has never heard of reads as a generic one rather than its token.
 */
const KNOWN: (
  | LeadRejectionReason
  | 'NO_LEADS'
  | 'CAMPAIGN_INBOUND_ONLY'
  | 'CAMPAIGN_CONTACTS_LOCKED'
  | 'LEAD_MAPPING_INVALID'
  | 'TOO_MANY_LEADS'
  | 'VALIDATION_ERROR'
  | 'UNSUPPORTED_BODY'
  | 'INTERNAL_ERROR'
)[] = [
  'INVALID_PHONE',
  'INVALID_FIELDS',
  'INVALID_METADATA',
  'RESERVED_METADATA_KEY',
  'PHONE_NOT_FOUND',
  'SKIPPED_BY_RULE',
  'NO_LEADS',
  'CAMPAIGN_INBOUND_ONLY',
  'CAMPAIGN_CONTACTS_LOCKED',
  'LEAD_MAPPING_INVALID',
  'TOO_MANY_LEADS',
  'VALIDATION_ERROR',
  'UNSUPPORTED_BODY',
  'INTERNAL_ERROR',
];

describe('reasonSentence', () => {
  const fallback = reasonSentence('SOMETHING_NEW');

  it.each(KNOWN)('has its own sentence for %s', (code) => {
    const sentence = reasonSentence(code);
    expect(sentence).not.toBe(fallback);
    expect(sentence).not.toContain(code);
    expect(sentence).toMatch(/^[A-Z].*\.$/);
  });

  it('gives every known code a different sentence', () => {
    expect(new Set(KNOWN.map(reasonSentence)).size).toBe(KNOWN.length);
  });

  it('tells the reader how to fix a saved format that no longer reads', () => {
    expect(reasonSentence('LEAD_MAPPING_INVALID')).toBe(
      'The saved custom format is no longer valid. Open Custom, check the fields and save it again.',
    );
  });

  // On a mapped campaign the backend reports INVALID_FIELDS for a list entry
  // that is not an object at all, so the sentence has to cover both doors.
  it('says INVALID_FIELDS may be an entry that is not a lead object', () => {
    const sentence = reasonSentence('INVALID_FIELDS');
    expect(sentence).toMatch(/not a lead object/i);
    expect(sentence).toMatch(/name, email or tags/);
  });

  it('falls back to a generic sentence for an unknown code', () => {
    expect(fallback).toBe('This lead could not be added.');
    expect(reasonSentence('')).toBe(fallback);
  });

  it('does not read inherited object keys as codes', () => {
    expect(reasonSentence('toString')).toBe(fallback);
    expect(reasonSentence('constructor')).toBe(fallback);
  });
});

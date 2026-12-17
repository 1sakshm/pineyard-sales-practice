import { describe, expect, it } from 'vitest';
import {
  CANONICAL_DISPOSITIONS,
  DISPOSITION_TIERS,
  NO_OUTCOME_SENTENCE,
  answeredByLabel,
  answeredByPhrase,
  campaignStatusMeta,
  contactStatusMeta,
  dispositionLabel,
  dispositionTier,
  dispositionTone,
  durationLabel,
  humaniseEnum,
} from '@/lib/campaigns/presentation';

/**
 * The two vocabularies, and the words that stand for the things we do not
 * know.
 *
 * Every claim here is one somebody acts on: a contact reported as "Failed"
 * when the campaign skipped it is a person the operator goes looking for, and
 * a duration of `0s` printed for a call nobody measured is a measurement that
 * was never taken.
 */

describe('contact status', () => {
  it('names the queue position, not the enum', () => {
    expect(contactStatusMeta('PENDING').label).toBe('Waiting');
    expect(contactStatusMeta('QUEUED').label).toBe('Dialing');
    expect(contactStatusMeta('COMPLETED').label).toBe('Completed');
    expect(contactStatusMeta('FAILED').label).toBe('Failed');
  });

  it('keeps SKIPPED and EXCLUDED apart', () => {
    // One is something the campaign did; the other is something the operator
    // did. Collapsing them would tell somebody they removed a contact they
    // never touched.
    expect(contactStatusMeta('SKIPPED').label).toBe('Skipped');
    expect(contactStatusMeta('EXCLUDED').label).toBe('Removed');
  });

  it('tones a skipped or removed contact faintly, and a failed one as danger', () => {
    expect(contactStatusMeta('SKIPPED').tone).toBe('faint');
    expect(contactStatusMeta('EXCLUDED').tone).toBe('faint');
    expect(contactStatusMeta('FAILED').tone).toBe('danger');
    expect(contactStatusMeta('QUEUED').tone).toBe('accent');
    expect(contactStatusMeta('PENDING').tone).toBe('neutral');
  });

  it('humanises a status it does not know, in neutral tone', () => {
    // The enum grows without this dashboard deploying. An unknown value that
    // rendered as nothing, or as an error, would misreport a real contact.
    expect(contactStatusMeta('SOME_NEW_STATE')).toEqual({
      label: 'Some new state',
      tone: 'neutral',
    });
  });
});

describe('campaign status', () => {
  it('says what CREDIT_EXHAUSTED means in words the reader can act on', () => {
    expect(campaignStatusMeta('CREDIT_EXHAUSTED')).toEqual({
      label: 'Out of credits',
      tone: 'danger',
    });
  });

  it('keeps STOPPED reading as stopped', () => {
    expect(campaignStatusMeta('STOPPED').label).toBe('Stopped');
  });

  it('covers the rest of the lifecycle', () => {
    expect(campaignStatusMeta('DRAFT').label).toBe('Draft');
    expect(campaignStatusMeta('SCHEDULED').label).toBe('Scheduled');
    expect(campaignStatusMeta('RUNNING').tone).toBe('accent');
    expect(campaignStatusMeta('PAUSED').tone).toBe('warning');
    expect(campaignStatusMeta('COMPLETED').tone).toBe('success');
  });
});

describe('dispositions', () => {
  it('labels all nine', () => {
    expect(CANONICAL_DISPOSITIONS).toHaveLength(9);
    expect(CANONICAL_DISPOSITIONS.map(dispositionLabel)).toEqual([
      'Conversation',
      'Transferred',
      'Voicemail',
      'Hung up before speaking',
      'No answer',
      'Busy',
      'Canceled',
      'Blocked',
      'Call failed',
    ]);
  });

  it('sorts every canonical outcome into exactly one tier', () => {
    const tiered = Object.values(DISPOSITION_TIERS).flat();

    expect(tiered).toHaveLength(CANONICAL_DISPOSITIONS.length);
    expect([...tiered].sort()).toEqual([...CANONICAL_DISPOSITIONS].sort());
  });

  /**
   * The reached tier pinned BY NAME, which is the drift protection.
   *
   * The backend restates this list as `REACHED_DISPOSITIONS` — one is a Prisma
   * `where`, this one groups a payload already sent, so there is no module both
   * can import. Each side pins it in its own suite instead
   * (`analytics-service.test.ts` there); without this a tier edited on one side
   * draws a percentage the bar beside it contradicts, and nothing fails.
   */
  it('pins the reached tier the backend restates', () => {
    expect([...DISPOSITION_TIERS.reached]).toEqual(['completed', 'transferred']);
  });

  it('counts only a conversation or a transfer as reaching a person', () => {
    expect(dispositionTier('completed')).toBe('reached');
    expect(dispositionTier('transferred')).toBe('reached');
    // A voicemail is a call that connected and reached nobody. Counting it as
    // reached would score a campaign that spoke to no one as the healthiest.
    expect(dispositionTier('voicemail')).toBe('no-conversation');
    expect(dispositionTier('user_hangup_no_speech')).toBe('no-conversation');
    expect(dispositionTier('no_answer')).toBe('no-conversation');
    expect(dispositionTier('busy')).toBe('no-conversation');
    expect(dispositionTier('canceled')).toBe('blocked');
    expect(dispositionTier('blocked')).toBe('blocked');
    expect(dispositionTier('failed')).toBe('blocked');
  });

  it('places an outcome it does not recognise in no tier at all', () => {
    // Guessing would move a real count into a bucket it does not belong in,
    // and every rate computed off that tier would be wrong.
    expect(dispositionTier('carrier_new_thing')).toBeNull();
    expect(dispositionLabel('carrier_new_thing')).toBe('Carrier new thing');
    expect(dispositionTone('carrier_new_thing')).toBe('neutral');
  });

  it('tones the tiers apart', () => {
    expect(dispositionTone('completed')).toBe('success');
    expect(dispositionTone('no_answer')).toBe('warning');
    expect(dispositionTone('blocked')).toBe('danger');
  });

  it('has a sentence for the contact with no outcome, not an empty badge', () => {
    expect(NO_OUTCOME_SENTENCE).toBe('No call outcome yet');
  });
});

describe('who answered', () => {
  it('reports an absent value as unreported, never as nobody', () => {
    expect(answeredByLabel(null)).toBe('Not reported');
    expect(answeredByPhrase(null)).toBe('Answerer not reported');
  });

  it('keeps "we could not tell" apart from "nobody picked up"', () => {
    // The platform reports both, and they are different facts: one is about
    // the call, the other is about our detection of it.
    expect(answeredByLabel('unknown')).toBe('Could not tell');
    expect(answeredByLabel('not_answered')).toBe('Nobody answered');
    expect(answeredByPhrase('unknown')).toBe('We could not tell who answered');
    expect(answeredByPhrase('not_answered')).toBe('Nobody answered');
  });

  it('names a person and a machine', () => {
    expect(answeredByLabel('human')).toBe('A person');
    expect(answeredByLabel('machine')).toBe('A machine');
    expect(answeredByPhrase('human')).toBe('Answered by a person');
    expect(answeredByPhrase('machine')).toBe('Answered by a machine');
  });

  it('humanises a value it does not know rather than dropping it', () => {
    expect(answeredByLabel('fax_machine')).toBe('Fax machine');
    expect(answeredByPhrase('fax_machine')).toBe('Answered by fax machine');
  });
});

describe('duration', () => {
  it('renders zero as a measurement and null as an absence', () => {
    // A call of unknown length is not a call of no length, and an operator
    // reads the difference as whether the platform reported anything at all.
    expect(durationLabel(0)).toBe('0:00');
    expect(durationLabel(null)).toBe('Not recorded');
  });

  it('formats through the calls surface’s own formatter', () => {
    // One formatter for one value, so 0:45 on this page is not 45s on the
    // calls page with a reader wondering whether it is the same call.
    expect(durationLabel(45)).toBe('0:45');
    expect(durationLabel(134)).toBe('2:14');
    expect(durationLabel(3725)).toBe('1:02:05');
  });

  it('treats an unreadable number as unrecorded', () => {
    expect(durationLabel(Number.NaN)).toBe('Not recorded');
    expect(durationLabel(-1)).toBe('Not recorded');
  });
});

describe('humaniseEnum', () => {
  it('turns wire values into sentence case without inventing words', () => {
    expect(humaniseEnum('user_hangup_no_speech')).toBe('User hangup no speech');
    expect(humaniseEnum('CREDIT_EXHAUSTED')).toBe('Credit exhausted');
    expect(humaniseEnum('  spaced   out  ')).toBe('Spaced out');
    expect(humaniseEnum('')).toBe('');
  });
});

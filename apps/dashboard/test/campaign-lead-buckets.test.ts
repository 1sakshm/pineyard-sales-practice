import { describe, expect, it } from 'vitest';
import {
  MAX_BUCKET_NAME_CHARS,
  MAX_WON_BUCKETS,
  addWonBucket,
  bucketChips,
  extractionKeyNames,
  extractionKeys,
  pinnedValuesFor,
  removeWonBucket,
  toggleWonBucket,
  unpinnedWonBuckets,
} from '@/lib/campaigns/lead-buckets';

/**
 * The lead-bucket settings, and the chip row they produce.
 *
 * The key half is chosen from what the agent extracts, so it can be offered as
 * a list. The won half is free text — a bucket is whatever a language model
 * actually wrote in reply, and an agent that pins its answers is free not to —
 * so the rules here are the ones the backend states, restated so a mistake is
 * caught before a round trip rather than after one.
 */

describe('extractionKeyNames', () => {
  it('reads the key names out of an agent’s stored config', () => {
    expect(
      extractionKeyNames({
        extraction_config: { keys: [{ name: 'lead_stage' }, { name: 'budget' }] },
      }),
    ).toEqual(['lead_stage', 'budget']);
  });

  /** A snapshot of an upstream record. A shape this app cannot read is no keys
   *  rather than a crashed settings page. */
  it('reads an unusable config as no keys at all', () => {
    expect(extractionKeyNames(null)).toEqual([]);
    expect(extractionKeyNames({})).toEqual([]);
    expect(extractionKeyNames({ extraction_config: { keys: 'nope' } })).toEqual([]);
    expect(extractionKeyNames({ extraction_config: { keys: [{ name: 5 }, {}] } })).toEqual([]);
  });

  /** The platform's own reserved key and Pineyard's callback key are machinery, not
   *  a dimension anybody sorts leads by. */
  it('leaves the callback keys out of the list', () => {
    expect(
      extractionKeyNames({
        extraction_config: {
          keys: [{ name: 'callback_at' }, { name: 'callback_requested_at' }, { name: 'budget' }],
        },
      }),
    ).toEqual(['budget']);
  });

  /** The five keys a campaign goal manages are bookkeeping about the
   *  machinery, not about the person, and the backend refuses every one of
   *  them as a `leadBucketKey` — so none is offered. */
  it('leaves the goal verdict keys out of the list', () => {
    for (const key of [
      'goal_achieved',
      'goal_missing',
      'next_action',
      'next_action_reason',
      'memory',
    ]) {
      expect(
        extractionKeyNames({ extraction_config: { keys: [{ name: key }, { name: 'budget' }] } }),
      ).toEqual(['budget']);
    }
  });

  /** `do_not_call` and `call_summary` were the goal keys of an earlier design.
   *  The backend no longer reserves them, so an agent that declares one for
   *  its own reasons gets to sort leads by it. */
  it('offers the retired bookkeeping keys like any other', () => {
    expect(
      extractionKeyNames({
        extraction_config: { keys: [{ name: 'do_not_call' }, { name: 'call_summary' }] },
      }),
    ).toEqual(['do_not_call', 'call_summary']);
  });
});

describe('addWonBucket', () => {
  it('adds a trimmed name', () => {
    expect(addWonBucket([], '  Hot  ')).toEqual({ buckets: ['Hot'], error: null });
  });

  it('refuses a blank name without saying anything alarming', () => {
    expect(addWonBucket(['Hot'], '   ')).toEqual({ buckets: ['Hot'], error: null });
  });

  /**
   * The readout collapses `Hot` and `hot` into one bucket, so a list naming
   * both promises a distinction the count does not honour. Refused here rather
   * than deduped, so the operator learns the two are the same thing.
   */
  it('refuses a name that repeats one already there, ignoring case', () => {
    expect(addWonBucket(['Hot'], 'hot')).toEqual({
      buckets: ['Hot'],
      error: '“hot” is already a won bucket. Names are matched without regard to case, spacing or a final “lead”.',
    });
  });

  it('refuses more than the readout can carry', () => {
    const full = Array.from({ length: MAX_WON_BUCKETS }, (_, i) => `b${i}`);

    expect(addWonBucket(full, 'one more')).toEqual({
      buckets: full,
      error: `That is the most won buckets a campaign can name (${MAX_WON_BUCKETS}).`,
    });
  });

  it('refuses a name longer than an answer', () => {
    const long = 'x'.repeat(MAX_BUCKET_NAME_CHARS + 1);

    expect(addWonBucket([], long).error)
      .toBe(`Keep a bucket name under ${MAX_BUCKET_NAME_CHARS} characters.`);
  });
});

describe('removeWonBucket', () => {
  it('removes exactly the name given', () => {
    expect(removeWonBucket(['Hot', 'Warm'], 'Hot')).toEqual(['Warm']);
  });

  it('leaves a list that does not carry the name alone', () => {
    expect(removeWonBucket(['Hot'], 'Cold')).toEqual(['Hot']);
  });
});

describe('bucketChips', () => {
  const buckets = {
    key: 'lead_stage',
    buckets: [
      { name: 'Hot', count: 4 },
      { name: 'Cold', count: 2 },
    ],
    truncated: false,
    bucketed: 6,
    won: 4,
  };

  it('marks the buckets the campaign counts as won', () => {
    expect(bucketChips(buckets, ['hot'])).toEqual([
      { name: 'Hot', count: 4, won: true },
      { name: 'Cold', count: 2, won: false },
    ]);
  });

  /** Matched without regard to case, in both directions — the readout already
   *  collapsed the spellings, and the setting must agree with it. */
  it('matches a won bucket whatever its spelling', () => {
    expect(bucketChips(buckets, ['HOT'])[0]!.won).toBe(true);
  });

  /**
   * The fold has to be the backend's, character for character.
   *
   * The readout collapses `NOT INTERESTED` and `not_interested` into one chip
   * — a model writing the same answer both ways is what produced two chips on
   * the September Touchbase rows in the first place — and the chip is named
   * with whichever spelling most of the calls used. A setting matched on case
   * alone would then fail to recognise its own bucket whenever that spelling
   * was not the one the operator typed, and the won border would land on the
   * wrong chip or on none.
   */
  it('matches a won bucket across the separators the backend folds', () => {
    const sorted = {
      key: 'lead_stage',
      buckets: [{ name: 'NOT INTERESTED', count: 90 }],
      truncated: false,
      bucketed: 90,
      won: 90,
    };

    for (const spelling of ['not_interested', 'not-interested', 'Not  Interested']) {
      expect(bucketChips(sorted, [spelling])[0]!.won).toBe(true);
    }
  });

  /** `HOT` in one campaign and `HOT Lead` in another were two tabs on the Leads
   *  page; the backend now folds a trailing lead/leads away, so the won
   *  border has to land on the chip whichever of the two the operator typed. */
  it('matches a won bucket with or without a trailing "lead"', () => {
    const sorted = {
      key: 'lead_stage',
      buckets: [{ name: 'HOT Lead', count: 57 }],
      truncated: false,
      bucketed: 57,
      won: 57,
    };

    for (const spelling of ['HOT', 'hot leads', 'Hot_Lead']) {
      expect(bucketChips(sorted, [spelling])[0]!.won).toBe(true);
    }
    expect(bucketChips(sorted, ['hotlead'])[0]!.won).toBe(false);
  });

  /** And no further. A fold that merged two answers a model meant differently
   *  would be worse than the split, because nothing on the page would show it
   *  had happened. */
  it('keeps answers that differ in more than their joining apart', () => {
    const sorted = {
      key: 'lead_stage',
      buckets: [{ name: 'not interested yet', count: 3 }],
      truncated: false,
      bucketed: 3,
      won: 0,
    };

    expect(bucketChips(sorted, ['not interested'])[0]!.won).toBe(false);
  });

  /** An older backend sends none, and a campaign may simply not bucket. Both
   *  are an empty row rather than an invented one. */
  it('is empty when there is nothing to draw', () => {
    expect(bucketChips(undefined, [])).toEqual([]);
    expect(bucketChips({ key: null, buckets: [], truncated: false, bucketed: 0, won: 0 }, []))
      .toEqual([]);
  });
});

describe('extractionKeys', () => {
  const config = (keys: unknown) => ({ extraction_config: { keys } });

  it('keeps the answers a key is pinned to, in the agent’s own order', () => {
    const keys = extractionKeys(
      config([{ name: 'lead_stage', values: ['Hot', 'Warm', 'Cold'] }]),
    );

    expect(keys).toEqual([{ name: 'lead_stage', values: ['Hot', 'Warm', 'Cold'] }]);
  });

  it('reports a key that pins nothing as pinning nothing', () => {
    expect(extractionKeys(config([{ name: 'budget' }]))).toEqual([
      { name: 'budget', values: [] },
    ]);
  });

  /** A cached snapshot of an upstream record, so a shape this app cannot read
   *  is no answers rather than a crashed settings page. */
  it('survives a values field that is not a list of strings', () => {
    expect(extractionKeys(config([{ name: 'budget', values: 'Hot' }]))).toEqual([
      { name: 'budget', values: [] },
    ]);
    expect(extractionKeys(config([{ name: 'budget', values: [1, 'Hot', null, ''] }]))).toEqual([
      { name: 'budget', values: ['Hot'] },
    ]);
  });

  it('hides the platform’s own keys, exactly as the name list does', () => {
    const keys = extractionKeys(
      config([{ name: 'goal_achieved' }, { name: 'callback_at' }, { name: 'lead_stage' }]),
    );

    expect(keys.map((key) => key.name)).toEqual(['lead_stage']);
  });

  /** One parser and one reserved-key filter. Two would eventually disagree
   *  about which keys are offerable, and the disagreement would be a key the
   *  picker offers and the API refuses. */
  it('agrees with extractionKeyNames', () => {
    const raw = config([{ name: 'goal_achieved' }, { name: 'lead_stage', values: ['Hot'] }]);

    expect(extractionKeys(raw).map((key) => key.name)).toEqual(extractionKeyNames(raw));
  });
});

describe('pinnedValuesFor', () => {
  const keys = [
    { name: 'lead_stage', values: ['Hot', 'Cold'] },
    { name: 'budget', values: [] },
  ];

  it('answers with the selected key’s pinned answers', () => {
    expect(pinnedValuesFor(keys, 'lead_stage')).toEqual(['Hot', 'Cold']);
  });

  /** None is what puts the control back to free text, so a key that pins
   *  nothing and a key that is not there must answer the same way. */
  it('answers with none for a key that pins nothing, is unknown, or is unset', () => {
    expect(pinnedValuesFor(keys, 'budget')).toEqual([]);
    expect(pinnedValuesFor(keys, 'gone')).toEqual([]);
    expect(pinnedValuesFor(keys, '')).toEqual([]);
  });
});

describe('unpinnedWonBuckets', () => {
  it('names a stored bucket the key no longer pins', () => {
    expect(unpinnedWonBuckets(['Hot', 'Qualified'], ['Hot', 'Cold'])).toEqual(['Qualified']);
  });

  /** The backend folds case at read time, so `hot` and `Hot` are one bucket
   *  and neither is stray beside the other. */
  it('matches the pinned list without regard to case', () => {
    expect(unpinnedWonBuckets(['hot'], ['Hot'])).toEqual([]);
  });
});

describe('toggleWonBucket', () => {
  it('adds an answer that is not held, and removes one that is', () => {
    expect(toggleWonBucket([], 'Hot')).toEqual(['Hot']);
    expect(toggleWonBucket(['Hot', 'Warm'], 'Hot')).toEqual(['Warm']);
  });

  it('removes a stored spelling that differs only in case', () => {
    expect(toggleWonBucket(['hot'], 'Hot')).toEqual([]);
  });
});

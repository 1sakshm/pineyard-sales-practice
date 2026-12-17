import { describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import {
  guessDisqualified,
  guessLeadFields,
  insightConfigSchema,
  readInsightConfig,
  resolveBucketOrder,
  resolveDisqualified,
  themePattern,
} from '../src/lib/insightConfig.js';

describe('insightConfigSchema', () => {
  it('accepts a full config and trims labels and keywords', () => {
    const parsed = insightConfigSchema.parse({
      themes: [{ id: 'bulk', label: ' Bulk order ', keywords: [' Distributor ', 'bulk order'], action: true }],
      fields: { business: 'business_name', city: null },
      bucketOrder: ['HOT', 'Warm'],
      disqualifiedBuckets: ['not_interested'],
      uploadWindow: { startHour: 9, endHour: 11 },
      dailySummary: { enabled: true, hour: 20 },
    });

    expect(parsed.themes?.[0]).toEqual({ id: 'bulk', label: 'Bulk order', keywords: ['distributor', 'bulk order'], action: true });
    // Bucket names are stored folded, so every reader compares like with like.
    expect(parsed.bucketOrder).toEqual(['hot', 'warm']);
    expect(parsed.disqualifiedBuckets).toEqual(['not interested']);
  });

  it('re-folds a stored list on read and keeps each bucket once', () => {
    // Saved before a trailing "lead" folded away: two entries that now name one bucket.
    const parsed = readInsightConfig({ bucketOrder: ['hot', 'hot lead', 'warm leads', 'warm'], disqualifiedBuckets: ['not interested lead'] });

    expect(parsed.bucketOrder).toEqual(['hot', 'warm']);
    expect(parsed.disqualifiedBuckets).toEqual(['not interested']);
  });

  it('refuses an upload window that ends before it starts', () => {
    expect(() => insightConfigSchema.parse({ uploadWindow: { startHour: 11, endHour: 9 } })).toThrow();
  });

  it('refuses a theme with no keywords', () => {
    expect(() => insightConfigSchema.parse({ themes: [{ id: 'x', label: 'X', keywords: [], action: false }] })).toThrow();
  });

  it('refuses duplicate theme ids', () => {
    const theme = { id: 'x', label: 'X', keywords: ['a'], action: false };
    expect(() => insightConfigSchema.parse({ themes: [theme, theme] })).toThrow();
  });
});

describe('readInsightConfig', () => {
  it('treats null and junk as all defaults instead of throwing', () => {
    expect(readInsightConfig(null)).toEqual({});
    expect(readInsightConfig('nonsense')).toEqual({});
    expect(readInsightConfig({ uploadWindow: { startHour: 99 } })).toEqual({});
  });
});

describe('guessLeadFields', () => {
  it('maps the variable names a campaign actually sends', () => {
    const guess = guessLeadFields([
      'contact_name', 'contact_name_hi', 'business_name', 'business_name_hi',
      'business_category_selected', 'daily_volume_bucket', 'customer_city', 'customer_city_hi', 'product_page',
    ]);

    expect(guess).toEqual({
      name: 'contact_name',
      business: 'business_name',
      city: 'customer_city',
      category: 'business_category_selected',
      volume: 'daily_volume_bucket',
    });
  });

  it('never uses one key for two fields and leaves unknowns null', () => {
    expect(guessLeadFields(['shop_type', 'shop_type_2'])).toEqual({ name: null, business: 'shop_type_2', city: null, category: 'shop_type', volume: null });
    expect(guessLeadFields([])).toEqual({ name: null, business: null, city: null, category: null, volume: null });
  });

  it('never takes a business name for the person\'s name, whatever order the keys arrive in', () => {
    // A mapped CSV column comes first in the key list, so `business_name` is
    // routinely seen before `contact_name` — and it ends in `_name`.
    expect(guessLeadFields(['business_name', 'contact_name', 'city'])).toMatchObject({
      name: 'contact_name',
      business: 'business_name',
    });
    expect(guessLeadFields(['shop_name'])).toMatchObject({ name: null, business: 'shop_name' });
  });
});

describe('resolveBucketOrder', () => {
  it('uses the configured order, then won buckets, then the rest by count', () => {
    const observed = [
      { folded: 'cold', count: 811 },
      { folded: 'not interested', count: 251 },
      { folded: 'warm', count: 645 },
      { folded: 'hot', count: 353 },
    ];

    expect(resolveBucketOrder({}, ['HOT', 'WARM'], observed)).toEqual(['hot', 'warm', 'cold', 'not interested']);
    expect(resolveBucketOrder({ bucketOrder: ['warm'] }, ['HOT', 'WARM'], observed)).toEqual(['warm', 'hot', 'cold', 'not interested']);
  });
});

describe('resolveDisqualified', () => {
  it('guesses not-interested style buckets when unset', () => {
    expect(resolveDisqualified({}, ['hot', 'not interested', 'dnc', 'cold'])).toEqual(['not interested', 'dnc']);
    expect(resolveDisqualified({ disqualifiedBuckets: ['cold'] }, ['hot', 'not interested'])).toEqual(['cold']);
  });

  it('is the shared guess whenever nothing is stored', () => {
    const observed = ['hot', 'not interested', 'do not call', 'rejected', 'disqualified', 'cold', 'dncx'];

    expect(guessDisqualified(observed)).toEqual(['not interested', 'do not call', 'rejected', 'disqualified']);
    expect(resolveDisqualified({}, observed)).toEqual(guessDisqualified(observed));
    // `[]` is a choice, and beats the guess.
    expect(resolveDisqualified({ disqualifiedBuckets: [] }, observed)).toEqual([]);
  });
});

describe('themePattern', () => {
  /** Asked of Postgres itself: the pattern is only ever applied there, with `~*`. */
  async function matches(text: string, keywords: string[]): Promise<boolean> {
    const [row] = await prisma.$queryRaw<{ m: boolean }[]>`SELECT ${text} ~* ${themePattern(keywords)} AS m`;
    return row.m;
  }

  it('escapes every metacharacter, so a keyword is text and never a pattern', () => {
    const pattern = themePattern(['rate list', 'c.o.d', 'a+b (x)']);
    expect(pattern).toContain('rate\\s+list');
    expect(pattern).toContain('c\\.o\\.d');
    expect(pattern).toContain('a\\+b\\s+\\(x\\)');
  });

  it('matches a plain word anywhere, whole, in any case, across any whitespace', async () => {
    expect(await matches('Bhai RATE   list bhej do', ['rate list'])).toBe(true);
    expect(await matches('rate list', ['rate list'])).toBe(true);
    expect(await matches('the dealer, please', ['dealer'])).toBe(true);
  });

  it('never matches inside a longer word', async () => {
    expect(await matches('distributorship bhi chahiye', ['distributor'])).toBe(false);
    expect(await matches('predealer', ['dealer'])).toBe(false);
    expect(await matches('dealer_ship', ['dealer'])).toBe(false);
  });

  it('matches a keyword that starts or ends with punctuation', async () => {
    expect(await matches('sirf c.o.d. chalega', ['c.o.d.'])).toBe(true);
    expect(await matches('c.o.d.', ['c.o.d.'])).toBe(true);
    expect(await matches('hum #1 hain', ['#1'])).toBe(true);
    expect(await matches('rate ₹500 per carton', ['₹500'])).toBe(true);
    // Still whole: a longer number is not the keyword.
    expect(await matches('rate ₹5000 per carton', ['₹500'])).toBe(false);
    expect(await matches('hum #12 hain', ['#1'])).toBe(false);
  });

  it('matches a Devanagari keyword as a whole word, never inside a longer one', async () => {
    // The test database is en_US.utf8, whose classes know Devanagari letters
    // and vowel signs but not the virama — hence the explicit mark ranges.
    expect(await matches('हाँ पक्का ऑर्डर', ['पक्का'])).toBe(true);
    expect(await matches('पक्का', ['पक्का'])).toBe(true);
    expect(await matches('माल पका है', ['पक'])).toBe(false);
    expect(await matches('हाँ पक्का ऑर्डर', ['पक'])).toBe(false);
    expect(await matches('हाँ पक्का। ठीक', ['पक्का'])).toBe(true);
  });
});

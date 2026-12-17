import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AccountTiers, TierRow } from '@/lib/types';

/**
 * The account's tier assignments.
 *
 * One form, one Save, whole-set replace — so the assertions worth having are
 * that the request carries the intended *set*, that a blank rate means the
 * list price rather than free, and that the two "no assignment" states are
 * told apart: falling back to a default, and falling back to nothing.
 */

const setAccountTiers = vi.fn();

vi.mock('@/app/(console)/accounts/[id]/actions', () => ({
  setAccountTiers: (...args: unknown[]) => setAccountTiers(...args),
  adjustCredits: vi.fn(),
}));

const { TiersForm } = await import('@/app/(console)/accounts/[id]/tiers-form');

afterEach(() => {
  cleanup();
  setAccountTiers.mockReset();
});

const tier = (over: Partial<TierRow> = {}): TierRow => ({
  id: 't1',
  slug: 'va-1',
  name: 'VA 1',
  status: 'ACTIVE',
  default_price_credits_per_min: '1',
  billing_increment_secs: null,
  is_default: false,
  account_count: 0,
  last_synced_at: null,
  ...over,
});

const PRO = tier({ id: 't2', slug: 'va-1-pro', name: 'VA 1 Pro', default_price_credits_per_min: '2' });
const RETIRED = tier({ id: 't3', slug: 'va-old', name: 'VA Old', status: 'REMOVED' });

const empty: AccountTiers = { tiers: [], default_tier: null };

const withDefault: AccountTiers = {
  tiers: [],
  default_tier: {
    id: 't1',
    slug: 'va-1',
    name: 'VA 1',
    rate_credits_per_min: '1',
    billing_increment_secs: null,
  },
};

const held: AccountTiers = {
  tiers: [
    {
      tier_id: 't1',
      slug: 'va-1',
      name: 'VA 1',
      status: 'ACTIVE',
      price_credits_per_min: '0.75',
      default_price_credits_per_min: '1',
      rate_credits_per_min: '0.75',
      billing_increment_secs: null,
      default_billing_increment_secs: null,
      increment_secs: 1,
    },
  ],
  default_tier: null,
};

const save = () => screen.getByRole('button', { name: /save tiers/i });

describe('TiersForm', () => {
  it('names the tier an unassigned account falls back to', () => {
    render(<TiersForm accountId="a1" current={withDefault} catalogue={[tier(), PRO]} />);

    // Named in the sentence, not merely present in the picker below it.
    expect(screen.getByText(/falls back to the default/i).textContent).toMatch(/VA 1/);
  });

  /**
   * Not a cosmetic gap. With no assignment and no default, the voice picker
   * offers this account nothing tiered at all — which is invisible from the
   * customer's side, so it is said here.
   */
  it('warns when an unassigned account has no default to fall back to', () => {
    render(<TiersForm accountId="a1" current={empty} catalogue={[tier(), PRO]} />);

    expect(screen.getByText(/no tiered voices at all/i)).toBeTruthy();
  });

  it('sends the whole set, with a blank rate meaning the list price', async () => {
    setAccountTiers.mockResolvedValue({ ok: true, message: 'Saved.' });
    render(<TiersForm accountId="a1" current={held} catalogue={[tier(), PRO]} />);

    fireEvent.change(screen.getByLabelText(/add a tier/i), { target: { value: 't2' } });
    fireEvent.click(save());

    await waitFor(() =>
      expect(setAccountTiers).toHaveBeenCalledWith('a1', [
        { tierId: 't1', priceCreditsPerMin: '0.75', billingIncrementSecs: null },
        { tierId: 't2', priceCreditsPerMin: null, billingIncrementSecs: null },
      ]),
    );
  });

  it('removes a row from the set rather than sending a delete', async () => {
    setAccountTiers.mockResolvedValue({ ok: true, message: 'Saved.' });
    render(<TiersForm accountId="a1" current={held} catalogue={[tier(), PRO]} />);

    fireEvent.click(screen.getByRole('button', { name: /remove/i }));
    fireEvent.click(save());

    await waitFor(() => expect(setAccountTiers).toHaveBeenCalledWith('a1', []));
  });

  it('does not offer a retired tier, which the API would refuse', () => {
    render(<TiersForm accountId="a1" current={empty} catalogue={[tier(), RETIRED]} />);

    const options = Array.from(screen.getByLabelText(/add a tier/i).querySelectorAll('option')).map(
      (option) => option.textContent,
    );

    expect(options).toContain('VA 1');
    expect(options).not.toContain('VA Old');
  });

  it('still shows a retired tier the account already holds', () => {
    render(
      <TiersForm
        accountId="a1"
        current={{
          tiers: [
            {
              tier_id: 't3',
              slug: 'va-old',
              name: 'VA Old',
              status: 'REMOVED',
              price_credits_per_min: null,
              default_price_credits_per_min: '1',
              rate_credits_per_min: '1',
              billing_increment_secs: null,
              default_billing_increment_secs: null,
              increment_secs: 1,
            },
          ],
          default_tier: null,
        }}
        catalogue={[tier(), RETIRED]}
      />,
    );

    expect(screen.getByText('VA Old')).toBeTruthy();
    expect(screen.getByText(/no longer offered/i)).toBeTruthy();
  });

  it('refuses a malformed rate before sending anything', async () => {
    render(<TiersForm accountId="a1" current={held} catalogue={[tier(), PRO]} />);

    fireEvent.change(screen.getByLabelText(/rate for VA 1/i), { target: { value: '-2' } });
    fireEvent.click(save());

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(setAccountTiers).not.toHaveBeenCalled();
  });

  it('says a blank rate is the list price, not free', () => {
    render(<TiersForm accountId="a1" current={held} catalogue={[tier(), PRO]} />);

    expect(screen.getByLabelText(/rate for VA 1/i).getAttribute('placeholder')).toMatch(
      /list price/i,
    );
  });

  it('reports a refusal rather than appearing to have saved', async () => {
    setAccountTiers.mockResolvedValue({ ok: false, message: 'The tiers were not saved.' });
    render(<TiersForm accountId="a1" current={held} catalogue={[tier(), PRO]} />);

    fireEvent.click(save());

    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/not saved/i));
  });

  it('cannot add the same tier twice', () => {
    render(<TiersForm accountId="a1" current={held} catalogue={[tier(), PRO]} />);

    const options = Array.from(screen.getByLabelText(/add a tier/i).querySelectorAll('option')).map(
      (option) => option.getAttribute('value'),
    );

    expect(options).not.toContain('t1');
    expect(options).toContain('t2');
  });
});

/**
 * The increment override column.
 *
 * Same empty-means-default convention as the rate beside it, and the same
 * reason it has to be visible on every row: an empty box in a billing column
 * is exactly where "free" or "off" gets assumed. The placeholder names the
 * tier default the blank falls back to.
 */
describe('the billing increment override', () => {
  const pulsed: AccountTiers = {
    tiers: [
      {
        tier_id: 't1',
        slug: 'va-1',
        name: 'VA 1',
        status: 'ACTIVE',
        price_credits_per_min: null,
        default_price_credits_per_min: '1',
        rate_credits_per_min: '1',
        billing_increment_secs: null,
        default_billing_increment_secs: 30,
        increment_secs: 30,
      },
    ],
    default_tier: null,
  };

  const increment = () => screen.getByLabelText(/increment for VA 1/i);

  it("names the tier default a blank falls back to", () => {
    render(<TiersForm accountId="a1" current={pulsed} catalogue={[tier({ billing_increment_secs: 30 })]} />);

    expect((increment() as HTMLInputElement).placeholder).toMatch(/tier default.*30/i);
  });

  it('names per second as the fallback when the tier sets no increment', () => {
    const unpulsed: AccountTiers = {
      ...pulsed,
      tiers: [{ ...pulsed.tiers[0]!, default_billing_increment_secs: null, increment_secs: 1 }],
    };

    // The catalogue deliberately disagrees: the assignment's null is a real
    // answer — the tier bills per second — and must win over the catalogue's
    // 60, because the assignment is what the account is actually billed on.
    render(
      <TiersForm accountId="a1" current={unpulsed} catalogue={[tier({ billing_increment_secs: 60 })]} />,
    );

    expect((increment() as HTMLInputElement).placeholder).toMatch(/per second/i);
    expect((increment() as HTMLInputElement).placeholder).not.toMatch(/60/);
  });

  it('sends a blank increment as null, meaning the tier default', async () => {
    setAccountTiers.mockResolvedValue({ ok: true, message: 'done' });
    render(<TiersForm accountId="a1" current={pulsed} catalogue={[tier({ billing_increment_secs: 30 })]} />);

    fireEvent.click(screen.getByRole('button', { name: /save tiers/i }));

    await waitFor(() =>
      expect(setAccountTiers).toHaveBeenCalledWith('a1', [
        { tierId: 't1', priceCreditsPerMin: null, billingIncrementSecs: null },
      ]),
    );
  });

  it('sends an override as a number', async () => {
    setAccountTiers.mockResolvedValue({ ok: true, message: 'done' });
    render(<TiersForm accountId="a1" current={pulsed} catalogue={[tier({ billing_increment_secs: 30 })]} />);

    fireEvent.change(increment(), { target: { value: '15' } });
    fireEvent.click(screen.getByRole('button', { name: /save tiers/i }));

    await waitFor(() =>
      expect(setAccountTiers).toHaveBeenCalledWith('a1', [
        { tierId: 't1', priceCreditsPerMin: null, billingIncrementSecs: 15 },
      ]),
    );
  });

  /**
   * A deliberate 1 is per-second billing on a tier that pulses — a real
   * concession, and it must reach the API as 1 rather than being mistaken for
   * an empty field.
   */
  it('sends a deliberate 1 rather than treating it as blank', async () => {
    setAccountTiers.mockResolvedValue({ ok: true, message: 'done' });
    render(<TiersForm accountId="a1" current={pulsed} catalogue={[tier({ billing_increment_secs: 30 })]} />);

    fireEvent.change(increment(), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: /save tiers/i }));

    await waitFor(() =>
      expect(setAccountTiers).toHaveBeenCalledWith('a1', [
        { tierId: 't1', priceCreditsPerMin: null, billingIncrementSecs: 1 },
      ]),
    );
  });

  it.each(['0', '601', '1.5', 'abc'])('refuses %s before sending anything', async (bad) => {
    render(<TiersForm accountId="a1" current={pulsed} catalogue={[tier({ billing_increment_secs: 30 })]} />);

    fireEvent.change(increment(), { target: { value: bad } });
    fireEvent.click(screen.getByRole('button', { name: /save tiers/i }));

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(setAccountTiers).not.toHaveBeenCalled();
  });

  it('names the default tier increment when the account holds nothing', () => {
    const fallback: AccountTiers = {
      tiers: [],
      default_tier: {
        id: 't1',
        slug: 'va-1',
        name: 'VA 1',
        rate_credits_per_min: '1',
        billing_increment_secs: 30,
      },
    };

    render(<TiersForm accountId="a1" current={fallback} catalogue={[]} />);

    expect(screen.getByText(/30-second steps/i)).toBeTruthy();
  });
});

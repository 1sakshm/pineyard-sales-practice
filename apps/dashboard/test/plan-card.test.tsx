import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

/**
 * The plan card.
 *
 * The assertions worth having are about what the card claims. A rate is the
 * customer's rate and never labelled as a special one; an unpriced tier is not
 * printed as free; and the card says minutes are not billed yet, because they
 * are not and a rate under a "Billing" heading reads as a charge otherwise.
 */

const { PlanCard } = await import('@/app/(dash)/settings/billing/plan-card');

afterEach(cleanup);

const TIER = {
  slug: 'va-1',
  name: 'VA 1',
  status: 'active' as const,
  rate_credits_per_min: '1.5',
  billing_increment_secs: 1,
};

const props = {
  plan: null,
  loading: false,
  error: null,
  onRetry: vi.fn(),
};

describe('PlanCard', () => {
  it('names each tier and the rate it is charged at', () => {
    render(<PlanCard {...props} plan={{ tiers: [TIER], metered: false }} />);

    expect(screen.getByText('VA 1')).toBeTruthy();
    expect(screen.getByText(/1\.5/)).toBeTruthy();
  });

  /**
   * The rule most easily lost in a copy edit, so it is asserted directly. A
   * per-account price is simply their rate — a "special" or "discounted"
   * badge invites the question of what everybody else pays.
   */
  it('never calls a rate custom, special or discounted', () => {
    const { container } = render(
      <PlanCard {...props} plan={{ tiers: [TIER], metered: false }} />,
    );

    expect(container.textContent).not.toMatch(/custom|special|discount|standard rate|list price/i);
  });

  it('says that calling is not billed yet', () => {
    render(<PlanCard {...props} plan={{ tiers: [TIER], metered: false }} />);

    expect(screen.getByText(/not billed|no charge|nothing is charged/i)).toBeTruthy();
  });

  it('renders an unpriced tier as "Not set", never as zero', () => {
    render(
      <PlanCard
        {...props}
        plan={{ tiers: [{ ...TIER, rate_credits_per_min: null }], metered: false }}
      />,
    );

    expect(screen.getByText('Not set')).toBeTruthy();
    expect(screen.queryByText(/(^|\s)0(\s|$)/)).toBeNull();
  });

  it('renders a deliberate zero as a rate', () => {
    render(
      <PlanCard
        {...props}
        plan={{ tiers: [{ ...TIER, rate_credits_per_min: '0' }], metered: false }}
      />,
    );

    expect(screen.queryByText('Not set')).toBeNull();
  });

  it('says when a tier is no longer offered rather than dropping the line', () => {
    render(
      <PlanCard
        {...props}
        plan={{ tiers: [{ ...TIER, status: 'removed' as const }], metered: false }}
      />,
    );

    expect(screen.getByText('VA 1')).toBeTruthy();
    expect(screen.getByText(/no longer offered/i)).toBeTruthy();
  });

  it('distinguishes loading from empty from failed', () => {
    const { rerender, container } = render(<PlanCard {...props} loading />);
    expect(container.textContent).toMatch(/loading/i);

    rerender(<PlanCard {...props} plan={{ tiers: [], metered: false }} />);
    expect(container.textContent).toMatch(/no plan|not set up|contact/i);
    expect(container.textContent).not.toMatch(/could not/i);

    rerender(<PlanCard {...props} error="Could not load the plan." />);
    expect(container.textContent).toMatch(/could not load/i);
    expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy();
  });

  it('offers a retry that calls back', () => {
    const onRetry = vi.fn();
    render(<PlanCard {...props} error="Could not load the plan." onRetry={onRetry} />);

    screen.getByRole('button', { name: /try again/i }).click();

    expect(onRetry).toHaveBeenCalled();
  });

  it('never renders a rate it was not given', () => {
    const { container } = render(<PlanCard {...props} error="Could not load the plan." />);

    expect(container.textContent).not.toMatch(/credits? (a|per) minute/i);
  });
});

/**
 * The billing increment, stated in plain words.
 *
 * A rate per minute does not describe the bill on its own: at a 60-second
 * increment a 47-second call costs a full minute. The customer needs to know
 * the rule applies — the history is where they see it applied — so this is one
 * sentence and never a table or a worked example.
 */
describe('PlanCard — the billing increment', () => {
  const metered = (secs: number) => ({
    tiers: [{ ...TIER, billing_increment_secs: secs }],
    metered: true,
  });

  it('says calls are billed in steps when the account pulses', () => {
    render(<PlanCard {...props} plan={metered(30)} />);

    expect(screen.getByText(/30-second steps/i)).toBeTruthy();
  });

  it('says calls are billed per second when the increment is one', () => {
    render(<PlanCard {...props} plan={metered(1)} />);

    expect(screen.getByText(/per second/i)).toBeTruthy();
    expect(screen.queryByText(/steps/i)).toBeNull();
  });

  /** Nothing to say about a plan that failed to load. Inventing a default
   *  would tell the customer how they are billed on no evidence at all. */
  it('says nothing about increments when the plan could not be loaded', () => {
    const { container } = render(<PlanCard {...props} plan={null} error="Network error" />);

    expect(container.textContent).not.toMatch(/per second|steps/i);
  });

  it('says nothing about increments when the account has no plan', () => {
    const { container } = render(<PlanCard {...props} plan={{ tiers: [], metered: true }} />);

    expect(container.textContent).not.toMatch(/per second|steps/i);
  });
});

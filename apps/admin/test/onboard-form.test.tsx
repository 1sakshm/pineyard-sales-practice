import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

/**
 * The form that turns an email address into a customer who can dial.
 *
 * What is worth testing here is the review step and the browser-side
 * validation: the backend does the whole thing in one transaction, so there is
 * no partial state for this component to represent — but there is a decision
 * for the operator to check before they make it.
 */

const onboardCustomer = vi.fn();
const refresh = vi.fn();

vi.mock('@/app/(console)/accounts/onboard/actions', () => ({
  onboardCustomer: (...args: unknown[]) => onboardCustomer(...args),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const { OnboardForm } = await import('@/app/(console)/accounts/onboard/onboard-form');

afterEach(() => {
  cleanup();
  onboardCustomer.mockReset();
  refresh.mockReset();
});

const AGENTS = [
  { id: 'agent-1', name: 'Receptionist', status: 'active' },
  { id: 'agent-2', name: 'Closer', status: 'active' },
];
const NUMBERS = [
  { id: 'did-1', did: '+911111111111', monthly_price_credits: '500', status: 'UNASSIGNED' },
];
const TIERS = [{ id: 'tier-1', name: 'Standard', rate: '3' }];

function form(overrides: Partial<Parameters<typeof OnboardForm>[0]> = {}) {
  return render(
    <OnboardForm agents={AGENTS} numbers={NUMBERS} tiers={TIERS} {...overrides} />,
  );
}

const review = () => screen.getByRole('button', { name: /^review$/i });

function fill({ email = 'ops@moomba.test', workspace = 'Moomba Foods', amount = '500' } = {}) {
  fireEvent.change(screen.getByLabelText(/customer email/i), { target: { value: email } });
  fireEvent.change(screen.getByLabelText(/workspace name/i), { target: { value: workspace } });
  fireEvent.change(screen.getByLabelText(/opening credit/i), { target: { value: amount } });
}

const result = {
  account: {
    id: 'acc-1',
    email: 'ops@moomba.test',
    created: true,
    clerk_user_created: true,
  },
  workspace: { id: 'ws-1', name: 'Moomba Foods', slug: 'moomba-foods' },
  assigned: { agents: 1, phone_numbers: 1, tier: 'Standard', credits: '500' },
};

describe('OnboardForm — before the request', () => {
  it('refuses an address that is not one, without calling the API', () => {
    form();
    fill({ email: 'not-an-address' });
    fireEvent.click(review());

    expect(screen.getByRole('alert')).toHaveTextContent(/email address/i);
    expect(onboardCustomer).not.toHaveBeenCalled();
  });

  it('refuses a blank workspace name', () => {
    form();
    fill({ workspace: '   ' });
    fireEvent.click(review());

    expect(screen.getByRole('alert')).toHaveTextContent(/workspace a name/i);
    expect(onboardCustomer).not.toHaveBeenCalled();
  });

  it('refuses a zero opening credit — a customer with no balance cannot call', () => {
    form();
    fill({ amount: '0' });
    fireEvent.click(review());

    expect(screen.getByRole('alert')).toHaveTextContent(/greater than zero/i);
    expect(onboardCustomer).not.toHaveBeenCalled();
  });

  it('refuses an amount that is not a number, before the round trip', () => {
    form();
    fill({ amount: '1.5.2' });
    fireEvent.click(review());

    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(onboardCustomer).not.toHaveBeenCalled();
  });
});

describe('OnboardForm — the review step', () => {
  it('states what will be created before anything is', () => {
    form();
    fill();
    fireEvent.click(screen.getByLabelText(/Receptionist/));
    fireEvent.click(review());

    expect(screen.getByText(/confirm this onboarding/i)).toBeInTheDocument();
    expect(screen.getByText('ops@moomba.test')).toBeInTheDocument();
    expect(screen.getByText('Receptionist')).toBeInTheDocument();
    // Still nothing sent: the review step is a step, not a submit.
    expect(onboardCustomer).not.toHaveBeenCalled();
  });

  it('warns that assigning a number starts a billing cycle', () => {
    form();
    fill();
    fireEvent.click(screen.getByLabelText(/\+911111111111/));
    fireEvent.click(review());

    expect(screen.getByText(/starts its billing cycle/i)).toBeInTheDocument();
  });

  it('says nothing about billing when no number was picked', () => {
    form();
    fill();
    fireEvent.click(review());

    expect(screen.queryByText(/starts its billing cycle/i)).not.toBeInTheDocument();
  });

  it('goes back without sending anything', () => {
    form();
    fill();
    fireEvent.click(review());
    fireEvent.click(screen.getByRole('button', { name: /^back$/i }));

    expect(screen.getByLabelText(/customer email/i)).toHaveValue('ops@moomba.test');
    expect(onboardCustomer).not.toHaveBeenCalled();
  });
});

describe('OnboardForm — the request', () => {
  it('sends exactly what the review step described', async () => {
    onboardCustomer.mockResolvedValue({ ok: true, result });
    form();
    fill();
    fireEvent.click(screen.getByLabelText(/Receptionist/));
    fireEvent.click(screen.getByLabelText(/\+911111111111/));
    fireEvent.change(screen.getByLabelText(/tier/i), { target: { value: 'tier-1' } });
    fireEvent.click(review());
    fireEvent.click(screen.getByRole('button', { name: /onboard customer/i }));

    await waitFor(() => expect(onboardCustomer).toHaveBeenCalledTimes(1));
    expect(onboardCustomer).toHaveBeenCalledWith({
      email: 'ops@moomba.test',
      workspaceName: 'Moomba Foods',
      agentIds: ['agent-1'],
      phoneNumberIds: ['did-1'],
      credits: '500',
      tierId: 'tier-1',
    });
  });

  it('sends a null tier when none was chosen', async () => {
    onboardCustomer.mockResolvedValue({ ok: true, result });
    form();
    fill();
    fireEvent.click(review());
    fireEvent.click(screen.getByRole('button', { name: /onboard customer/i }));

    await waitFor(() => expect(onboardCustomer).toHaveBeenCalledTimes(1));
    expect(onboardCustomer.mock.calls[0]![0]).toMatchObject({ tierId: null });
  });

  it('shows what was created, with the way into it', async () => {
    onboardCustomer.mockResolvedValue({ ok: true, result });
    form();
    fill();
    fireEvent.click(review());
    fireEvent.click(screen.getByRole('button', { name: /onboard customer/i }));

    await waitFor(() => expect(screen.getByRole('status')).toBeInTheDocument());
    expect(screen.getByRole('status')).toHaveTextContent(/Moomba Foods is ready/i);
    expect(screen.getByRole('link', { name: /ops@moomba.test/ })).toHaveAttribute(
      'href',
      '/accounts/acc-1',
    );
    expect(screen.getByRole('link', { name: /moomba-foods/ })).toHaveAttribute(
      'href',
      '/workspaces/ws-1',
    );
  });

  it('says a brand-new sign-in identity was never emailed to anybody', async () => {
    onboardCustomer.mockResolvedValue({ ok: true, result });
    form();
    fill();
    fireEvent.click(review());
    fireEvent.click(screen.getByRole('button', { name: /onboard customer/i }));

    await waitFor(() =>
      expect(screen.getByText(/nothing was emailed to them/i)).toBeInTheDocument(),
    );
  });

  it('reports a refusal and returns to the form with the values intact', async () => {
    onboardCustomer.mockResolvedValue({
      ok: false,
      message: 'One of those agents is not in the unassigned pool.',
    });
    form();
    fill();
    fireEvent.click(review());
    fireEvent.click(screen.getByRole('button', { name: /onboard customer/i }));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(/unassigned pool/i),
    );
    // Nothing was created, so the operator's typing must survive.
    expect(screen.getByLabelText(/customer email/i)).toHaveValue('ops@moomba.test');
  });

  /**
   * The backend's refusal says "refresh the pool and try again", so the form
   * must actually refresh it — and once the refreshed pool arrives without the
   * agent somebody else took, that agent must leave the selection, or the retry
   * re-sends exactly the id that was just refused.
   */
  it('refreshes the pool on a refusal and drops a selection the pool no longer holds', async () => {
    onboardCustomer.mockResolvedValue({
      ok: false,
      message:
        'Agent Receptionist is not in the unassigned pool. Nothing was created — refresh the pool and try again.',
    });
    const { rerender } = form();
    fill();
    fireEvent.click(screen.getByLabelText(/Receptionist/));
    fireEvent.click(screen.getByLabelText(/Closer/));
    fireEvent.click(review());
    fireEvent.click(screen.getByRole('button', { name: /onboard customer/i }));

    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(onboardCustomer.mock.calls[0]![0]).toMatchObject({ agentIds: ['agent-1', 'agent-2'] });

    // The refreshed pool arrives: Receptionist has been taken by somebody else.
    rerender(<OnboardForm agents={[AGENTS[1]!]} numbers={NUMBERS} tiers={TIERS} />);
    expect(screen.getByText('1 of 1 selected')).toBeInTheDocument();

    onboardCustomer.mockResolvedValue({ ok: true, result });
    fireEvent.click(review());
    fireEvent.click(screen.getByRole('button', { name: /onboard customer/i }));

    await waitFor(() => expect(onboardCustomer).toHaveBeenCalledTimes(2));
    expect(onboardCustomer.mock.calls[1]![0]).toMatchObject({ agentIds: ['agent-2'] });
  });
});

describe('OnboardForm — empty pools', () => {
  it('says why a picker is empty rather than showing an empty box', () => {
    form({ agents: [], numbers: [] });

    expect(screen.getByText(/no agent is unassigned/i)).toBeInTheDocument();
    expect(screen.getByText(/no number is free/i)).toBeInTheDocument();
  });

  it('says how many of how many are selected', () => {
    form();
    fireEvent.click(screen.getByLabelText(/Receptionist/));

    expect(screen.getByText('1 of 2 selected')).toBeInTheDocument();
  });
});

describe('the number picker', () => {
  it('marks a reserved number as internal', () => {
    form({
      numbers: [
        {
          id: 'did-1',
          did: '+911111111111',
          monthly_price_credits: '500',
          status: 'UNASSIGNED',
          reserved: true,
        },
        { id: 'did-2', did: '+912222222222', monthly_price_credits: '500', status: 'UNASSIGNED' },
      ],
    });
    expect(screen.getByText('500/mo · Internal')).toBeInTheDocument();
    expect(screen.getAllByText('500/mo')).toHaveLength(1);
  });
});

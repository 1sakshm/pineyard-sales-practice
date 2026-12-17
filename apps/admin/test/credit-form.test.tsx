import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { CreditForm } from '@/app/(console)/accounts/[id]/credit-form';

const adjustCredits = vi.fn();

vi.mock('@/app/(console)/accounts/[id]/actions', () => ({
  adjustCredits: (...args: unknown[]) => adjustCredits(...args),
}));

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

function fill(amount: string, note: string) {
  fireEvent.change(screen.getByLabelText('Amount'), { target: { value: amount } });
  fireEvent.change(screen.getByLabelText('Note'), { target: { value: note } });
  fireEvent.click(screen.getByRole('button', { name: 'Review' }));
}

beforeEach(() => {
  vi.clearAllMocks();
  adjustCredits.mockResolvedValue({ ok: true, message: 'Balance is now 1225.5 credits.' });
});

describe('the credit adjustment form', () => {
  it('states the balance before and after before anything is applied', () => {
    render(<CreditForm accountId="acc_1" balance="1200" />);
    fill('25.5', 'launch goodwill');

    expect(screen.getByText('Confirm this adjustment')).toBeInTheDocument();
    expect(screen.getByText('Balance before').nextSibling).toHaveTextContent('1,200');
    expect(screen.getByText('Balance after').nextSibling).toHaveTextContent('1,225.5');
    expect(screen.getByText('Grant')).toBeInTheDocument();
    // Nothing has been sent: the review step is a step, not a formality.
    expect(adjustCredits).not.toHaveBeenCalled();
  });

  it('calls a deduction a deduction', () => {
    render(<CreditForm accountId="acc_1" balance="1200" />);
    fill('-200', 'billing correction');

    expect(screen.getByText('Deduct')).toBeInTheDocument();
    expect(screen.getByText('Balance after').nextSibling).toHaveTextContent('1,000');
  });

  it('applies only on the second, explicit action', async () => {
    render(<CreditForm accountId="acc_1" balance="1200" />);
    fill('25.5', 'launch goodwill');

    fireEvent.click(screen.getByRole('button', { name: 'Apply adjustment' }));

    expect(adjustCredits).toHaveBeenCalledWith('acc_1', {
      amount: '25.5',
      note: 'launch goodwill',
    });
    expect(await screen.findByText('Balance is now 1225.5 credits.')).toBeInTheDocument();
  });

  it('lets the reader step back out of the confirmation', () => {
    render(<CreditForm accountId="acc_1" balance="1200" />);
    fill('25.5', 'launch goodwill');

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));

    expect(screen.getByRole('button', { name: 'Review' })).toBeInTheDocument();
    expect(adjustCredits).not.toHaveBeenCalled();
  });

  it('refuses an adjustment with no note', () => {
    render(<CreditForm accountId="acc_1" balance="1200" />);
    fill('25', '   ');

    expect(screen.getByRole('alert')).toHaveTextContent('A note is required');
    expect(screen.queryByText('Confirm this adjustment')).not.toBeInTheDocument();
  });

  it.each(['0', 'ten', '1e3', '0.00001', ''])('refuses an amount of %j', (amount) => {
    render(<CreditForm accountId="acc_1" balance="1200" />);
    fill(amount, 'why not');

    expect(screen.getByRole('alert')).toHaveTextContent('non-zero amount');
    expect(screen.queryByText('Confirm this adjustment')).not.toBeInTheDocument();
  });

  // The backend refuses this too, with a 422. Catching it here means the
  // reader learns it before agreeing to the change rather than after.
  it('refuses a deduction larger than the balance, naming the balance', () => {
    render(<CreditForm accountId="acc_1" balance="10" />);
    fill('-10.0001', 'one unit too far');

    expect(screen.getByRole('alert')).toHaveTextContent('more than the balance of 10');
    expect(adjustCredits).not.toHaveBeenCalled();
  });

  it('reports a rejected adjustment instead of appearing to have worked', async () => {
    adjustCredits.mockResolvedValue({ ok: false, message: 'That deduction is larger than the balance of 10.' });
    render(<CreditForm accountId="acc_1" balance="1200" />);
    fill('-5', 'race with another operator');

    fireEvent.click(screen.getByRole('button', { name: 'Apply adjustment' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('larger than the balance');
    expect(refresh).not.toHaveBeenCalled();
  });
});

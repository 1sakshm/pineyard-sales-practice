import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const assignPhoneNumber = vi.fn();
const searchWorkspaces = vi.fn();
const refresh = vi.fn();

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
vi.mock('@/app/(console)/phone-numbers/actions', () => ({
  assignPhoneNumber: (...args: unknown[]) => assignPhoneNumber(...args),
}));
vi.mock('@/app/(console)/workspaces/[id]/actions', () => ({
  searchWorkspaces: (...args: unknown[]) => searchWorkspaces(...args),
}));

const { AssignCell } = await import('@/app/(console)/phone-numbers/assign-cell');

const WORKSPACES = [
  { id: 'w1', name: 'Acme', slug: 'acme', deleted_at: null },
  { id: 'w2', name: 'Globex', slug: 'globex', deleted_at: null },
  { id: 'w3', name: 'Gone Co', slug: 'gone', deleted_at: '2026-01-01T00:00:00Z' },
];

afterEach(() => {
  cleanup();
  assignPhoneNumber.mockReset();
  searchWorkspaces.mockReset();
  refresh.mockReset();
});

async function openAndPick(name: string) {
  searchWorkspaces.mockResolvedValue({ ok: true, workspaces: WORKSPACES, total: 3 });
  fireEvent.click(screen.getByRole('button', { name: 'Assign' }));
  const dialog = await screen.findByRole('dialog');
  await within(dialog).findByText(name);
  fireEvent.click(within(dialog).getByRole('radio', { name: new RegExp(name) }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Review' }));
  return dialog;
}

describe('AssignCell', () => {
  it('assigns a pool number without force, stating the billing', async () => {
    assignPhoneNumber.mockResolvedValue({ ok: true, message: 'Number assigned.' });
    render(
      <AssignCell didId="d1" did="+911" priceCredits="1500" holder={null} releasedUpstream={false} />,
    );

    const dialog = await openAndPick('Globex');
    expect(dialog.textContent).toMatch(
      /\+911 will be added to Globex\. No charge today; the owner is billed 1,500 credits from .+ each month\./,
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Assign number' }));

    await waitFor(() => expect(within(dialog).getByRole('status').textContent).toMatch(/Globex/));
    expect(assignPhoneNumber).toHaveBeenCalledWith('d1', 'w2', false);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(refresh).toHaveBeenCalled();
  });

  it('makes deleted workspaces and the current holder unselectable', async () => {
    render(
      <AssignCell
        didId="d1"
        did="+911"
        priceCredits="1"
        holder={{ id: 'w1', name: 'Acme' }}
        releasedUpstream={false}
      />,
    );
    searchWorkspaces.mockResolvedValue({ ok: true, workspaces: WORKSPACES, total: 3 });
    fireEvent.click(screen.getByRole('button', { name: 'Assign' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('Gone Co');
    expect(within(dialog).getByRole('radio', { name: /Gone Co/ })).toBeDisabled();
    expect(within(dialog).getByRole('radio', { name: /Acme/ })).toBeDisabled();
    expect(within(dialog).getByText('Already holds this number.')).toBeInTheDocument();
  });

  it('takes a rented number only after the tick, then sends force', async () => {
    assignPhoneNumber.mockResolvedValue({ ok: true, message: 'Number assigned.' });
    render(
      <AssignCell
        didId="d1"
        did="+911"
        priceCredits="1"
        holder={{ id: 'w1', name: 'Acme' }}
        releasedUpstream={false}
      />,
    );

    const dialog = await openAndPick('Globex');
    expect(dialog.textContent).toMatch(/taken from that workspace: they lose it, with no refund/);

    const confirm = within(dialog).getByRole('button', { name: 'Assign number' });
    expect(confirm).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(confirm);
    expect(assignPhoneNumber).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Take it from Acme' }));
    fireEvent.click(confirm);
    await waitFor(() => expect(assignPhoneNumber).toHaveBeenCalledWith('d1', 'w2', true));
  });

  it("shows the backend's refusal in the dialog", async () => {
    assignPhoneNumber.mockResolvedValue({ ok: false, message: 'That number changed hands.' });
    render(
      <AssignCell didId="d1" did="+911" priceCredits="1" holder={null} releasedUpstream={false} />,
    );
    const dialog = await openAndPick('Globex');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Assign number' }));
    expect(await within(dialog).findByText('That number changed hands.')).toBeInTheDocument();
  });

  it('offers no Assign for a carrier-released number', () => {
    render(
      <AssignCell didId="d1" did="+911" priceCredits="1" holder={null} releasedUpstream />,
    );
    expect(screen.queryByRole('button', { name: 'Assign' })).not.toBeInTheDocument();
  });

  it('unassigns a rented number with force after confirming', async () => {
    assignPhoneNumber.mockResolvedValue({ ok: true, message: 'Number taken back.' });
    render(
      <AssignCell
        didId="d1"
        did="+911"
        priceCredits="1"
        holder={{ id: 'w1', name: 'Acme' }}
        releasedUpstream={false}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Unassign' }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog.textContent).toMatch(/Acme loses this number now, with no refund/);
    fireEvent.click(screen.getByRole('button', { name: 'Take it back' }));
    await waitFor(() => expect(assignPhoneNumber).toHaveBeenCalledWith('d1', null, true));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });
});

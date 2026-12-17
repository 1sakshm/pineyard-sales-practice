import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

/**
 * Moving a whole book of business between accounts.
 *
 * The preview is the only protection this operation has — there is no undo —
 * so most of what is checked here is that the sentence on screen cannot come
 * to describe a different pair from the one the button will act on.
 */

const previewTransfer = vi.fn();
const commitTransfer = vi.fn();
const refresh = vi.fn();

vi.mock('@/app/(console)/accounts/transfer/actions', () => ({
  previewTransfer: (...args: unknown[]) => previewTransfer(...args),
  commitTransfer: (...args: unknown[]) => commitTransfer(...args),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const { TransferForm } = await import('@/app/(console)/accounts/transfer/transfer-form');

afterEach(() => {
  cleanup();
  previewTransfer.mockReset();
  commitTransfer.mockReset();
  refresh.mockReset();
});

const ACCOUNTS = [
  { id: 'acc-1', email: 'old@moomba.test' },
  { id: 'acc-2', email: 'new@moomba.test' },
  { id: 'acc-3', email: 'third@moomba.test' },
];

const PLAN = {
  source: { id: 'acc-1', email: 'old@moomba.test' },
  destination: { id: 'acc-2', email: 'new@moomba.test' },
  workspaces: [{ id: 'ws-1', name: 'Moomba Foods', slug: 'moomba-foods' }],
  counts: {
    workspaces: 1,
    agents: 2,
    phone_numbers: 1,
    campaigns: 3,
    contacts: 400,
    members: 4,
  },
  credits: '1200',
  tiers_moving: ['Standard'],
  tiers_staying: [],
};

function form(total = ACCOUNTS.length) {
  return render(<TransferForm accounts={ACCOUNTS} total={total} />);
}

function pickPair(source = 'acc-1', destination = 'acc-2') {
  fireEvent.change(screen.getByLabelText(/transfer from/i), { target: { value: source } });
  fireEvent.change(screen.getByLabelText(/transfer to/i), { target: { value: destination } });
}

const previewButton = () => screen.getByRole('button', { name: /preview transfer/i });
const transferButton = () => screen.getByRole('button', { name: /transfer everything/i });

describe('TransferForm — picking the pair', () => {
  it('refuses two accounts that are the same, without asking the API', () => {
    form();
    pickPair('acc-1', 'acc-1');
    fireEvent.click(previewButton());

    expect(screen.getByRole('alert')).toHaveTextContent(/different accounts/i);
    expect(previewTransfer).not.toHaveBeenCalled();
  });

  it('refuses an incomplete pair', () => {
    form();
    fireEvent.change(screen.getByLabelText(/transfer from/i), { target: { value: 'acc-1' } });
    fireEvent.click(previewButton());

    expect(screen.getByRole('alert')).toHaveTextContent(/both accounts/i);
    expect(previewTransfer).not.toHaveBeenCalled();
  });

  it('says when the picker is not showing every account', () => {
    form(140);
    expect(screen.getByText(/Newest 3 of 140 accounts/i)).toBeInTheDocument();
  });

  it('says nothing about truncation when it is showing everything', () => {
    form();
    expect(screen.queryByText(/Newest/i)).not.toBeInTheDocument();
  });
});

describe('TransferForm — the preview', () => {
  it('states what would move, and moves nothing', async () => {
    previewTransfer.mockResolvedValue({ ok: true, plan: PLAN });
    form();
    pickPair();
    fireEvent.click(previewButton());

    await waitFor(() => expect(screen.getByText(/what this transfer moves/i)).toBeVisible());
    expect(previewTransfer).toHaveBeenCalledWith('acc-1', 'acc-2');
    expect(commitTransfer).not.toHaveBeenCalled();
  });

  it('names the three things that do NOT move', async () => {
    previewTransfer.mockResolvedValue({ ok: true, plan: PLAN });
    form();
    pickPair();
    fireEvent.click(previewButton());

    await waitFor(() => expect(screen.getByText(/other members stay/i)).toBeInTheDocument());
    expect(screen.getByText(/the ledger does not move/i)).toBeInTheDocument();
    expect(screen.getByText(/call-line allotment does not move/i)).toBeInTheDocument();
  });

  it('warns that running campaigns will start billing the destination', async () => {
    previewTransfer.mockResolvedValue({ ok: true, plan: PLAN });
    form();
    pickPair();
    fireEvent.click(previewButton());

    await waitFor(() =>
      expect(screen.getByText(/charged to new@moomba.test/i)).toBeInTheDocument(),
    );
  });

  /**
   * The backend moves credits and writes the two ledger rows only when the
   * balance is above zero. A preview promising rows that will never be written
   * sends somebody to /billing looking for them afterwards.
   */
  it('says the ledger records the movement when there is a balance', async () => {
    previewTransfer.mockResolvedValue({ ok: true, plan: { ...PLAN, credits: '1700' } });
    form();
    pickPair();
    fireEvent.click(previewButton());

    await waitFor(() =>
      expect(screen.getByText(/one row on each account records the credits moving/i)).toBeInTheDocument(),
    );
    expect(screen.queryByText(/no credits move/i)).not.toBeInTheDocument();
  });

  it('says no credits move and no ledger rows are written for a zero balance', async () => {
    previewTransfer.mockResolvedValue({ ok: true, plan: { ...PLAN, credits: '0' } });
    form();
    pickPair();
    fireEvent.click(previewButton());

    await waitFor(() => expect(screen.getByText(/no credits move/i)).toBeInTheDocument());
    expect(screen.getByText(/no ledger rows? (is|are) written/i)).toBeInTheDocument();
    expect(
      screen.queryByText(/one row on each account records the credits moving/i),
    ).not.toBeInTheDocument();
  });

  it('names the tiers that will be left behind', async () => {
    previewTransfer.mockResolvedValue({
      ok: true,
      plan: { ...PLAN, tiers_moving: [], tiers_staying: ['Premium'] },
    });
    form();
    pickPair();
    fireEvent.click(previewButton());

    await waitFor(() => expect(screen.getByText(/Premium stays behind/i)).toBeInTheDocument());
  });

  /**
   * The one that matters. A preview fetched for one pair sitting above a
   * confirm button pointed at another is exactly how an irreversible write
   * lands on the wrong account.
   */
  it('clears the preview when either account is changed', async () => {
    previewTransfer.mockResolvedValue({ ok: true, plan: PLAN });
    form();
    pickPair();
    fireEvent.click(previewButton());
    await waitFor(() => expect(screen.getByText(/what this transfer moves/i)).toBeVisible());

    fireEvent.change(screen.getByLabelText(/transfer to/i), { target: { value: 'acc-3' } });

    expect(screen.queryByText(/what this transfer moves/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /transfer everything/i })).not.toBeInTheDocument();
  });

  it('reports a refusal from the API', async () => {
    previewTransfer.mockResolvedValue({
      ok: false,
      message: 'That account owns no workspaces, so there is nothing to transfer.',
    });
    form();
    pickPair();
    fireEvent.click(previewButton());

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(/no workspaces/i),
    );
    expect(screen.queryByText(/what this transfer moves/i)).not.toBeInTheDocument();
  });
});

describe('TransferForm — confirming', () => {
  async function toPreview() {
    previewTransfer.mockResolvedValue({ ok: true, plan: PLAN });
    form();
    pickPair();
    fireEvent.click(previewButton());
    await waitFor(() => expect(screen.getByText(/what this transfer moves/i)).toBeVisible());
  }

  it('does nothing until the checkbox is ticked', async () => {
    await toPreview();

    expect(transferButton()).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(transferButton());

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(commitTransfer).not.toHaveBeenCalled();
  });

  it('opens the confirm dialog once the consequence is acknowledged', async () => {
    await toPreview();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(transferButton());

    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    // Still nothing sent: the dialog wants the address typed.
    expect(commitTransfer).not.toHaveBeenCalled();
  });

  it('transfers once the source address is typed', async () => {
    commitTransfer.mockResolvedValue({ ok: true, plan: PLAN });
    await toPreview();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(transferButton());

    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'old@moomba.test' },
    });
    fireEvent.click(
      screen.getAllByRole('button', { name: /transfer everything/i }).at(-1)!,
    );

    await waitFor(() => expect(commitTransfer).toHaveBeenCalledWith('acc-1', 'acc-2'));
  });

  it('reports what moved, and that the source still exists', async () => {
    commitTransfer.mockResolvedValue({ ok: true, plan: PLAN });
    await toPreview();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(transferButton());
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'old@moomba.test' },
    });
    fireEvent.click(
      screen.getAllByRole('button', { name: /transfer everything/i }).at(-1)!,
    );

    await waitFor(() => expect(screen.getByRole('status')).toBeInTheDocument());
    expect(screen.getByRole('status')).toHaveTextContent(/Transferred 1 workspace/i);
    expect(screen.getByText(/still exists and can still sign in/i)).toBeInTheDocument();
  });

  /**
   * A refused commit means the preview on screen is stale — the backend just
   * said the account no longer looks like that. Leaving the summary, the ticked
   * box and a live "Transfer everything" above the error is an invitation to
   * click again against a description that is no longer true.
   */
  it('clears the preview when the commit is refused, and keeps the error', async () => {
    commitTransfer.mockResolvedValue({
      ok: false,
      message: 'The balance changed while this was running. Nothing was transferred.',
    });
    await toPreview();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(transferButton());
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'old@moomba.test' },
    });
    fireEvent.click(
      screen.getAllByRole('button', { name: /transfer everything/i }).at(-1)!,
    );

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(/nothing was transferred/i),
    );
    expect(screen.queryByText(/what this transfer moves/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /transfer everything/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    // The pair is still picked, so a fresh preview is one click away.
    expect(screen.getByLabelText(/transfer from/i)).toHaveValue('acc-1');
  });
});

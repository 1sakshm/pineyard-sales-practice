import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

/**
 * Moving one campaign into another workspace.
 *
 * The preview is the whole protection — there is no undo — so what is checked
 * here is that the number the operator agreed to is the number that gets sent,
 * that the two facts people are surprised by afterwards are on screen before
 * the button exists, that a refused move does not look like a move, and that a
 * deleted workspace is visible and unpickable rather than absent.
 */

const searchWorkspaces = vi.fn();
const previewCampaignTransfer = vi.fn();
const moveCampaign = vi.fn();
const refresh = vi.fn();

vi.mock('@/app/(console)/workspaces/[id]/actions', () => ({
  searchWorkspaces: (...args: unknown[]) => searchWorkspaces(...args),
  previewCampaignTransfer: (...args: unknown[]) => previewCampaignTransfer(...args),
  moveCampaign: (...args: unknown[]) => moveCampaign(...args),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const { MoveCampaign } = await import('@/app/(console)/workspaces/[id]/move-campaign');

afterEach(() => {
  cleanup();
  searchWorkspaces.mockReset();
  previewCampaignTransfer.mockReset();
  moveCampaign.mockReset();
  refresh.mockReset();
});

const CAMPAIGN = {
  id: 'camp-1',
  name: 'Diwali outreach',
  status: 'PAUSED',
  created_at: '2026-08-01T00:00:00.000Z',
};

const SOURCE_ID = 'ws-src';

const WORKSPACES = [
  { id: 'ws-src', name: 'Moomba Foods', slug: 'moomba-foods', deleted_at: null },
  { id: 'ws-tgt', name: 'Moomba Retail', slug: 'moomba-retail', deleted_at: null },
  { id: 'ws-alt', name: 'Moomba Wholesale', slug: 'moomba-wholesale', deleted_at: null },
  { id: 'ws-gone', name: 'Old client', slug: 'old-client', deleted_at: '2026-08-30T09:00:00.000Z' },
];

/**
 * Every count is a different number, so an assertion naming one of them cannot
 * be satisfied by any of the others — `contacts` is 400 and nothing else is.
 */
const PLAN = {
  campaign: { id: 'camp-1', name: 'Diwali outreach', status: 'PAUSED' },
  source: { id: 'ws-src', name: 'Moomba Foods' },
  target: { id: 'ws-tgt', name: 'Moomba Retail' },
  counts: {
    contacts: 400,
    contactsExisting: 120,
    contactsCreated: 280,
    doNotCall: 17,
    attemptsStaying: 1203,
  },
  detaching: { agentName: 'Sales bot', phoneNumbers: ['+911111', '+912222'] },
};

function listing(workspaces = WORKSPACES, total = workspaces.length) {
  return { ok: true, workspaces, total };
}

async function openDialog() {
  searchWorkspaces.mockResolvedValue(listing());
  render(<MoveCampaign campaign={CAMPAIGN} sourceWorkspaceId={SOURCE_ID} />);
  fireEvent.click(screen.getByRole('button', { name: /^move$/i }));
  await waitFor(() => expect(screen.getByRole('radio', { name: /Moomba Retail/ })).toBeEnabled());
}

async function toPreview() {
  await openDialog();
  previewCampaignTransfer.mockResolvedValue({ ok: true, plan: PLAN });
  fireEvent.click(screen.getByRole('radio', { name: /Moomba Retail/ }));
  fireEvent.click(screen.getByRole('button', { name: /preview move/i }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /move campaign/i })).toBeInTheDocument(),
  );
}

describe('MoveCampaign — the picker', () => {
  it('lists workspaces without being searched first', async () => {
    await openDialog();

    expect(searchWorkspaces).toHaveBeenCalledWith('');
    expect(screen.getByRole('radio', { name: /Moomba Retail/ })).toBeInTheDocument();
  });

  it('searches by what was typed', async () => {
    await openDialog();
    fireEvent.change(screen.getByLabelText(/find the target workspace/i), {
      target: { value: 'retail' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^search$/i }));

    await waitFor(() => expect(searchWorkspaces).toHaveBeenCalledWith('retail'));
  });

  /**
   * A deleted workspace that simply stopped appearing would be
   * indistinguishable from one that never existed, and staff use this console
   * to answer exactly that question.
   */
  it('shows a deleted workspace, says when it went, and will not let it be chosen', async () => {
    await openDialog();

    previewCampaignTransfer.mockResolvedValue({ ok: false, message: 'Never asked.' });

    const deleted = screen.getByRole('radio', { name: /Old client/ });
    expect(deleted).toBeDisabled();
    expect(screen.getByText(/Nothing can be moved into it/i)).toBeInTheDocument();

    fireEvent.click(deleted);
    fireEvent.click(screen.getByRole('button', { name: /preview move/i }));

    expect(screen.getByRole('button', { name: /preview move/i })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(previewCampaignTransfer).not.toHaveBeenCalled();
  });

  it('will not move a campaign into the workspace it is already in', async () => {
    await openDialog();

    previewCampaignTransfer.mockResolvedValue({ ok: false, message: 'Never asked.' });

    expect(screen.getByRole('radio', { name: /Moomba Foods/ })).toBeDisabled();
    expect(screen.getByText(/already here/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: /Moomba Foods/ }));
    fireEvent.click(screen.getByRole('button', { name: /preview move/i }));

    expect(previewCampaignTransfer).not.toHaveBeenCalled();
  });

  it('previews nothing until a workspace is chosen', async () => {
    await openDialog();

    expect(screen.getByRole('button', { name: /preview move/i })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: /preview move/i }));

    expect(previewCampaignTransfer).not.toHaveBeenCalled();
  });

  it('says when the picker is not showing every workspace', async () => {
    searchWorkspaces.mockResolvedValue(listing(WORKSPACES, 340));
    render(<MoveCampaign campaign={CAMPAIGN} sourceWorkspaceId={SOURCE_ID} />);
    fireEvent.click(screen.getByRole('button', { name: /^move$/i }));

    await waitFor(() =>
      expect(screen.getByText(/Showing 4 of 340 workspaces/i)).toBeInTheDocument(),
    );
  });

  it('says nothing about truncation when it is showing everything', async () => {
    await openDialog();
    expect(screen.queryByText(/Showing 4 of/i)).not.toBeInTheDocument();
  });
});

describe('MoveCampaign — the preview', () => {
  /** The first of the two facts people are surprised by afterwards. */
  it('states that the call history and its billing stay with the source', async () => {
    await toPreview();

    expect(
      screen.getByText(/1203 calls and their billing history stay with Moomba Foods/i),
    ).toBeVisible();
  });

  /** The second. A campaign that arrives with no agent and no number cannot
   *  dial, and nothing else on the target's screen will say why. */
  it('states that the agent and the numbers are removed, and who has to fix it', async () => {
    await toPreview();

    expect(screen.getByText(/2 phone numbers are removed/i)).toBeVisible();
    expect(
      screen.getByText(
        /Someone in Moomba Retail must set an agent and a number before this campaign can run/i,
      ),
    ).toBeVisible();
  });

  it('will not offer the move until both facts are on screen', async () => {
    await openDialog();

    expect(screen.queryByRole('button', { name: /move campaign/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/billing history stay with/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/phone numbers are removed/i)).not.toBeInTheDocument();
  });

  /**
   * The target's own record of a person is not the source's to overwrite, and
   * an operator agreeing to a merge should know which half is which.
   */
  it('separates the records the target already holds from the ones it gains', async () => {
    await toPreview();

    expect(screen.getByText(/already has 120 of these phone numbers/i)).toBeInTheDocument();
    expect(screen.getByText(/reused exactly as they are/i)).toBeInTheDocument();
    expect(screen.getByText(/280 are created there/i)).toBeInTheDocument();
  });

  it('names the do-not-call list that travels with it', async () => {
    await toPreview();
    expect(screen.getByText(/do-not-call list of 17 numbers/i)).toBeInTheDocument();
  });

  it('reports a refusal to describe the move, and offers no confirm', async () => {
    await openDialog();
    previewCampaignTransfer.mockResolvedValue({
      ok: false,
      message: 'This campaign is running or scheduled to start. Stop it before moving it.',
    });
    fireEvent.click(screen.getByRole('radio', { name: /Moomba Retail/ }));
    fireEvent.click(screen.getByRole('button', { name: /preview move/i }));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(/Stop it before moving it/i),
    );
    expect(screen.queryByRole('button', { name: /move campaign/i })).not.toBeInTheDocument();
  });

  it('refreshes nothing when the dialog is abandoned', async () => {
    await toPreview();
    fireEvent.click(screen.getByRole('button', { name: /back/i }));
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(moveCampaign).not.toHaveBeenCalled();
    // Nothing changed, so re-fetching the page would only make the console look
    // busy at the moment the operator decided against doing anything.
    expect(refresh).not.toHaveBeenCalled();
  });

  it('goes back to the picker with nothing agreed to', async () => {
    await toPreview();

    fireEvent.click(screen.getByRole('button', { name: /back/i }));

    expect(screen.queryByRole('button', { name: /move campaign/i })).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Moomba Retail/ })).toBeInTheDocument();
    expect(moveCampaign).not.toHaveBeenCalled();
  });

  /** A refusal about one target says nothing about the next one, and an error
   *  left above a freshly chosen workspace reads as though it did. */
  it('clears a stale refusal when a different workspace is chosen', async () => {
    await openDialog();
    previewCampaignTransfer.mockResolvedValue({
      ok: false,
      message: 'This campaign is running or scheduled to start. Stop it before moving it.',
    });
    fireEvent.click(screen.getByRole('radio', { name: /Moomba Retail/ }));
    fireEvent.click(screen.getByRole('button', { name: /preview move/i }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('radio', { name: /Moomba Wholesale/ }));

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('MoveCampaign — confirming', () => {
  /**
   * The one that matters. `expectedContactCount` is the drift check: it has to
   * be the figure the operator read, not one derived at the moment of the
   * click. Here the campaign's contact count changes after the preview — any
   * implementation that re-read it would send 900.
   */
  it('sends the previewed contact count, not a fresher one', async () => {
    await toPreview();
    moveCampaign.mockResolvedValue({ ok: true, message: 'Moved.' });

    previewCampaignTransfer.mockResolvedValue({
      ok: true,
      plan: { ...PLAN, counts: { ...PLAN.counts, contacts: 900, contactsCreated: 780 } },
    });

    fireEvent.click(screen.getByRole('button', { name: /move campaign/i }));

    await waitFor(() =>
      expect(moveCampaign).toHaveBeenCalledWith('camp-1', 'ws-tgt', 400, 'ws-src'),
    );
    expect(previewCampaignTransfer).toHaveBeenCalledTimes(1);
  });

  it('reports where the campaign went, and what stayed', async () => {
    await toPreview();
    moveCampaign.mockResolvedValue({
      ok: true,
      message: '“Diwali outreach” is now in Moomba Retail, paused.',
    });

    fireEvent.click(screen.getByRole('button', { name: /move campaign/i }));

    await waitFor(() => expect(screen.getByRole('status')).toBeInTheDocument());
    expect(screen.getByRole('status')).toHaveTextContent(/now in Moomba Retail/i);
    expect(screen.getByText(/stayed here, where they were dialled/i)).toBeInTheDocument();
    // The row this dialog lives in is about to be removed, so the page is
    // refreshed only once the receipt has been read.
    expect(refresh).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /close/i }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  /**
   * A drift refusal means the campaign is no longer the thing that was
   * reviewed. Leaving the sentences and a live "Move campaign" above the error
   * is an invitation to click again against a description that is not true.
   */
  it('surfaces a concurrent-modification refusal and does not close as if it worked', async () => {
    await toPreview();
    moveCampaign.mockResolvedValue({
      ok: false,
      message:
        'This campaign had 400 contacts when the preview was taken and has 402 now. Nothing was moved — review it again.',
    });

    fireEvent.click(screen.getByRole('button', { name: /move campaign/i }));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(/has 402 now/i),
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/Nothing was moved/i);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
    // Back to the picker: the next move can only follow a fresh preview.
    expect(screen.queryByRole('button', { name: /move campaign/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/billing history stay with/i)).not.toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  /**
   * The target can be deleted between the search and the confirm. The backend
   * refuses it; the picker then has to stop showing it as a live choice, or the
   * operator's obvious next move is to press the same two buttons again.
   */
  it('re-reads the picker after a refusal and drops a target that has since been deleted', async () => {
    await toPreview();
    moveCampaign.mockResolvedValue({
      ok: false,
      message: 'The target workspace has been deleted. Nothing can be moved into it.',
    });
    searchWorkspaces.mockResolvedValue(
      listing([
        WORKSPACES[0],
        { ...WORKSPACES[1], deleted_at: '2026-09-11T10:00:00.000Z' },
        WORKSPACES[2],
      ]),
    );

    fireEvent.click(screen.getByRole('button', { name: /move campaign/i }));

    await waitFor(() =>
      expect(screen.getByRole('radio', { name: /Moomba Retail/ })).toBeDisabled(),
    );
    expect(screen.getByRole('radio', { name: /Moomba Retail/ })).not.toBeChecked();
    expect(screen.getByRole('button', { name: /preview move/i })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/has been deleted/i);
  });
});

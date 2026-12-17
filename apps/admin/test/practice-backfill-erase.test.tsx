import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

/**
 * The two staff operations that had a backend route and no console caller:
 * the scoring-rules re-score backfill (per workspace and platform-wide, run
 * again while calls remain) and the S21 erase of a removed sales agent.
 */

const rescoreBackfillPractice = vi.fn();
const erasePracticeAgent = vi.fn();

vi.mock('@/app/(console)/workspaces/[id]/practice-actions', () => ({
  rescoreBackfillPractice: (...args: unknown[]) => rescoreBackfillPractice(...args),
  erasePracticeAgent: (...args: unknown[]) => erasePracticeAgent(...args),
}));

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const { PracticeBackfillControl } = await import('@/app/(console)/workspaces/[id]/practice-backfill');
const { PracticeEraseAgent, ERASE_WORD } = await import('@/app/(console)/workspaces/[id]/practice-erase');

afterEach(() => {
  cleanup();
  rescoreBackfillPractice.mockReset();
  erasePracticeAgent.mockReset();
  refresh.mockReset();
});

describe('PracticeBackfillControl', () => {
  it('confirms, runs for the workspace, and offers to run again while calls remain', async () => {
    rescoreBackfillPractice.mockResolvedValue({
      ok: true,
      result: { rescored: 2000, skipped: 0, remaining: 300 },
      message: '2000 calls re-scored. 300 calls still on the old rules. Run it again to continue.',
    });
    render(<PracticeBackfillControl workspaceId="ws_1" />);

    fireEvent.click(screen.getByLabelText(/Also move personas/));
    fireEvent.click(screen.getByRole('button', { name: 'Re-score old calls' }));
    const dialog = screen.getByRole('alertdialog');
    expect(rescoreBackfillPractice).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Re-score' }));

    await waitFor(() =>
      expect(rescoreBackfillPractice).toHaveBeenCalledWith('ws_1', { upgradePersonas: true }),
    );
    expect((await screen.findByRole('status')).textContent).toMatch(/300 calls still on the old rules/);
    expect(screen.getByRole('button', { name: 'Run again: 300 left' })).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it('runs platform-wide with a null workspace, and says when one is already running', async () => {
    rescoreBackfillPractice.mockResolvedValue({
      ok: false,
      running: true,
      message: 'A re-score is already running. Try again in a minute.',
    });
    render(<PracticeBackfillControl workspaceId={null} />);
    expect(screen.getByText(/across every workspace/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Re-score old calls' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Re-score' }));

    await waitFor(() =>
      expect(rescoreBackfillPractice).toHaveBeenCalledWith(null, { upgradePersonas: false }),
    );
    expect((await screen.findByRole('alert')).textContent).toMatch(/already running/);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

describe('PracticeEraseAgent', () => {
  it('asks for an id before opening the dialog', () => {
    render(<PracticeEraseAgent workspaceId="ws_1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Erase…' }));
    expect(screen.getByRole('alert').textContent).toMatch(/Enter the sales agent/);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('needs the typed word, then erases and reports what went', async () => {
    erasePracticeAgent.mockResolvedValue({
      ok: true,
      sessions: 2,
      message: 'The agent’s data was erased. Transcripts were deleted from 2 calls; the scores stay.',
    });
    render(<PracticeEraseAgent workspaceId="ws_1" />);
    fireEvent.change(screen.getByLabelText(/Erase a removed sales agent/), { target: { value: ' ag_7 ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Erase…' }));

    const dialog = screen.getByRole('alertdialog');
    expect(dialog.textContent).toMatch(/ag_7/);
    const confirm = within(dialog).getByRole('button', { name: 'Erase' }) as HTMLButtonElement;
    fireEvent.click(confirm);
    expect(erasePracticeAgent).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: ERASE_WORD } });
    fireEvent.click(confirm);
    await waitFor(() => expect(erasePracticeAgent).toHaveBeenCalledWith('ws_1', 'ag_7'));
    expect((await screen.findByRole('status')).textContent).toMatch(/2 calls/);
  });

  it('shows the 409 sentence for an agent still on a team, in the dialog', async () => {
    erasePracticeAgent.mockResolvedValue({
      ok: false,
      message: 'Remove this agent before erasing their data.',
    });
    render(<PracticeEraseAgent workspaceId="ws_1" />);
    fireEvent.change(screen.getByLabelText(/Erase a removed sales agent/), { target: { value: 'ag_7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Erase…' }));
    const dialog = screen.getByRole('alertdialog');
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: ERASE_WORD } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Erase' }));

    await waitFor(() =>
      expect(screen.getByRole('alertdialog').textContent).toMatch(
        /Remove this agent before erasing their data\./,
      ),
    );
  });
});

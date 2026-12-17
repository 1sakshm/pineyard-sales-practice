import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SuperAdminForm } from '@/app/(console)/accounts/[id]/super-admin-form';

const setSuperAdmin = vi.fn();

vi.mock('@/app/(console)/accounts/[id]/actions', () => ({
  setSuperAdmin: (...args: unknown[]) => setSuperAdmin(...args),
}));

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

beforeEach(() => {
  vi.clearAllMocks();
  setSuperAdmin.mockResolvedValue({ ok: true, message: 'Super admin granted.' });
});

/**
 * Granting is the widest single permission the console hands out, so it is
 * the typed-word case; revoking is the safe direction and takes a click. Both
 * state what they do before the click, and neither sends anything until it.
 */
describe('the super admin section', () => {
  it('grant requires typing the email and states the consequence', async () => {
    render(<SuperAdminForm accountId="acc-1" email="alice@pineyard.test" enabled={false} />);
    expect(screen.getByText('This account has the same access as any customer.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Grant super admin' }));

    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('every workspace on the platform');
    expect(dialog).toHaveTextContent('recorded under Super admin activity');

    // Inert until the email is typed — `aria-disabled`, so it stays reachable.
    const confirm = screen.getByRole('button', { name: 'Grant' });
    expect(confirm.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(confirm);
    expect(setSuperAdmin).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'alice@pineyard.test' } });
    expect(confirm.getAttribute('aria-disabled')).toBe('false');
    fireEvent.click(confirm);

    // The typed text goes to the action, not the prop it was checked against:
    // the server re-reads the account and compares it there too.
    await waitFor(() => expect(setSuperAdmin).toHaveBeenCalledWith('acc-1', true, 'alice@pineyard.test'));
    expect(await screen.findByText('Super admin granted.')).toBeInTheDocument();
    // The decision is made; the dialog that asked for it is gone.
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
  });

  /**
   * A *different* email, not an empty field. Typing something is the easy half;
   * the gate only means anything if typing the wrong account's address gets no
   * further than typing nothing — which is the case that catches a dialog
   * opened from the wrong row.
   */
  it('will not grant on somebody else’s email', async () => {
    render(<SuperAdminForm accountId="acc-1" email="alice@pineyard.test" enabled={false} />);

    fireEvent.click(screen.getByRole('button', { name: 'Grant super admin' }));

    const confirm = screen.getByRole('button', { name: 'Grant' });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'bob@pineyard.test' } });
    expect(confirm.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(confirm);

    await waitFor(() => expect(setSuperAdmin).not.toHaveBeenCalled());
    // Still open, still asking: nothing was sent and nothing reads as done.
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });

  /**
   * An email is the same mailbox whatever its case, and the address staff read
   * off this page is the one they type back into it. A confirm button that
   * stays inert on `Alice@Pineyard.test` explains nothing and reads as broken.
   */
  it('accepts the email in any case', async () => {
    render(<SuperAdminForm accountId="acc-1" email="alice@pineyard.test" enabled={false} />);

    fireEvent.click(screen.getByRole('button', { name: 'Grant super admin' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Alice@Pineyard.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Grant' }));

    // Verbatim, as typed. The case is folded where the comparison happens.
    await waitFor(() =>
      expect(setSuperAdmin).toHaveBeenCalledWith('acc-1', true, 'Alice@Pineyard.test'),
    );
  });

  it('says when the flag was granted, and nothing when the API cannot say', () => {
    const granted = '2026-09-10T08:30:00.000Z';
    const { unmount } = render(
      <SuperAdminForm accountId="acc-1" email="alice@pineyard.test" enabled grantedAt={granted} />,
    );
    // Asserted against the instant, not against `date(granted)`: calling the
    // same function the component calls moves both sides of the comparison
    // together, so a `date()` that rendered the wrong day would keep this
    // green. The runner's locale decides the punctuation and the clock, so
    // what is pinned is 08:30 UTC on the 10th — 14:00 in this stack's own
    // zone, which is what an unpinned formatter would print here.
    const shown = screen.getByText(/^Granted /).textContent ?? '';
    expect(shown).toMatch(/(^|\D)(08):30(\D|$)/);
    expect(shown).toContain('2026');
    expect(shown).toMatch(/Sep/);
    unmount();

    // A flag set outside the console has no grant row, so there is no date
    // to claim — and a made-up one would be worse than none.
    render(<SuperAdminForm accountId="acc-1" email="alice@pineyard.test" enabled grantedAt={null} />);
    expect(screen.queryByText(/^Granted /)).not.toBeInTheDocument();
  });

  it('revoke confirms without a word', async () => {
    setSuperAdmin.mockResolvedValue({ ok: true, message: 'Super admin revoked.' });
    render(<SuperAdminForm accountId="acc-1" email="alice@pineyard.test" enabled />);
    expect(screen.getByText('super admin')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    expect(setSuperAdmin).not.toHaveBeenCalled();

    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('will lose access to every workspace it is not a member of');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Revoke super admin' }));

    await waitFor(() => expect(setSuperAdmin).toHaveBeenCalledWith('acc-1', false, ''));
    expect(await screen.findByText('Super admin revoked.')).toBeInTheDocument();
  });

  it('reports a refused change instead of appearing to have worked', async () => {
    setSuperAdmin.mockResolvedValue({ ok: false, message: 'The change was not applied.' });
    render(<SuperAdminForm accountId="acc-1" email="alice@pineyard.test" enabled />);

    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    fireEvent.click(screen.getByRole('button', { name: 'Revoke super admin' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('The change was not applied.');
    // The dialog stays open with the reason; nothing pretends to have changed.
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();

    // Cancelling closes the dialog but does not erase the reason: the section
    // still says the change was refused, next to a flag that did not move.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('The change was not applied.');
  });

  it('does not leave the dialog stuck when the action throws', async () => {
    setSuperAdmin.mockRejectedValue(new Error('network'));
    render(<SuperAdminForm accountId="acc-1" email="alice@pineyard.test" enabled />);

    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    fireEvent.click(screen.getByRole('button', { name: 'Revoke super admin' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/not applied/);
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    // `busy` was released, so Cancel is a way out rather than a dead button.
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
    expect(refresh).not.toHaveBeenCalled();
  });
});

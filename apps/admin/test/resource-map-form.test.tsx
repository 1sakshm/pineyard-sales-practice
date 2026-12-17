import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

/**
 * Mapping a resource that has no mapping row yet.
 *
 * This form is the whole point of the resources page: the listing shows
 * mappings rather than candidates, and a tool connection is born unmapped —
 * which is why customers have been told no integrations are available.
 */

const setResourceWorkspace = vi.fn();
const refresh = vi.fn();

vi.mock('@/app/(console)/resources/actions', () => ({
  setResourceWorkspace: (...args: unknown[]) => setResourceWorkspace(...args),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const { MapForm } = await import('@/app/(console)/resources/map-form');

afterEach(() => {
  cleanup();
  setResourceWorkspace.mockReset();
  refresh.mockReset();
});

const WORKSPACES = [
  { id: 'ws-1', name: 'Acme' },
  { id: 'ws-2', name: 'Globex' },
];

const map = () => screen.getByRole('button', { name: /^map$/i });

describe('MapForm', () => {
  it('defaults to CONNECTION, the kind a workspace can never map for itself', () => {
    render(<MapForm workspaces={WORKSPACES} />);

    expect((screen.getByLabelText(/kind/i) as HTMLSelectElement).value).toBe('CONNECTION');
  });

  it('maps a kind, an id and a workspace in one request', async () => {
    setResourceWorkspace.mockResolvedValue({ ok: true, message: 'Mapped to the workspace.' });
    render(<MapForm workspaces={WORKSPACES} />);

    fireEvent.change(screen.getByLabelText(/resource id/i), { target: { value: 'conn_1' } });
    fireEvent.change(screen.getByLabelText(/^workspace$/i), { target: { value: 'ws-2' } });
    fireEvent.click(map());

    await waitFor(() =>
      expect(setResourceWorkspace).toHaveBeenCalledWith('CONNECTION', 'conn_1', 'ws-2'),
    );
  });

  it('trims the id, so a pasted value with whitespace maps the right resource', async () => {
    setResourceWorkspace.mockResolvedValue({ ok: true, message: 'ok' });
    render(<MapForm workspaces={WORKSPACES} />);

    fireEvent.change(screen.getByLabelText(/resource id/i), { target: { value: '  conn_1 ' } });
    fireEvent.change(screen.getByLabelText(/^workspace$/i), { target: { value: 'ws-1' } });
    fireEvent.click(map());

    await waitFor(() =>
      expect(setResourceWorkspace).toHaveBeenCalledWith('CONNECTION', 'conn_1', 'ws-1'),
    );
  });

  it('refuses an empty id rather than sending one', async () => {
    render(<MapForm workspaces={WORKSPACES} />);

    fireEvent.change(screen.getByLabelText(/^workspace$/i), { target: { value: 'ws-1' } });
    fireEvent.click(map());

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(setResourceWorkspace).not.toHaveBeenCalled();
  });

  it('refuses without a workspace, so a mapping cannot land nowhere', async () => {
    render(<MapForm workspaces={WORKSPACES} />);

    fireEvent.change(screen.getByLabelText(/resource id/i), { target: { value: 'conn_1' } });
    fireEvent.click(map());

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(setResourceWorkspace).not.toHaveBeenCalled();
  });

  it('reports a refusal rather than clearing the field as though it worked', async () => {
    setResourceWorkspace.mockResolvedValue({ ok: false, message: 'The mapping did not change.' });
    render(<MapForm workspaces={WORKSPACES} />);

    const id = screen.getByLabelText(/resource id/i) as HTMLInputElement;
    fireEvent.change(id, { target: { value: 'conn_1' } });
    fireEvent.change(screen.getByLabelText(/^workspace$/i), { target: { value: 'ws-1' } });
    fireEvent.click(map());

    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/did not change/i));
    // The value stays, so the operator can correct it rather than retype it.
    expect(id.value).toBe('conn_1');
    expect(refresh).not.toHaveBeenCalled();
  });

  it('says why a connection has to be mapped here at all', () => {
    render(<MapForm workspaces={WORKSPACES} />);

    expect(screen.getByText(/invisible to everyone until it is mapped/i)).toBeTruthy();
  });
});

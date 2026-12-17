import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

let isVisiting = true;
const switchWorkspace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({
    isVisiting,
    switchWorkspace,
    workspaces: [
      { id: 'ws-shared', name: 'Shared with me', isOwner: false },
      { id: 'ws-own', name: 'Mine', isOwner: true },
    ],
    activeWorkspace: { id: 'ws-foreign', name: 'Acme Dental' },
  }),
}));

const { VisitingBanner } = await import('@/components/shell/visiting-banner');

afterEach(() => {
  cleanup();
  switchWorkspace.mockClear();
});

describe('the visiting banner', () => {
  it('names the workspace and offers a way back to the first own workspace', () => {
    isVisiting = true;
    render(<VisitingBanner />);
    expect(screen.getByRole('status').textContent).toContain('Acme Dental');
    fireEvent.click(screen.getByRole('button', { name: 'Back to my workspaces' }));
    expect(switchWorkspace).toHaveBeenCalledWith('ws-own');
  });

  /**
   * `truncate` on the paragraph clipped the whole line to one row, and the
   * half that goes first is the half that matters: "Every change you make
   * here is recorded." A banner that stops warning at narrow widths is a
   * banner that is not doing its job on a laptop with a panel open.
   */
  it("clips the customer's name, never the warning", () => {
    isVisiting = true;
    render(<VisitingBanner />);

    const sentence = screen.getByRole('status').querySelector('p');
    expect(sentence?.className).not.toContain('truncate');
    expect(sentence?.textContent).toContain('Every change you make here is recorded.');
    // A long name is what has to give, and it is the part that can.
    expect(screen.getByText('Acme Dental').className).toContain('truncate');
  });

  it('renders nothing at home', () => {
    isVisiting = false;
    const { container } = render(<VisitingBanner />);
    expect(container.firstChild).toBeNull();
  });
});

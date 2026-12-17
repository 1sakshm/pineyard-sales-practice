import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { stubReactAria } from './helpers/time-field';

/**
 * The dash layout mounts the toast region: once, for every page under it.
 *
 * A second region would show every toast twice; none would swallow every
 * outcome the pages now report through it.
 */

vi.mock('@/components/shell/sidebar', () => ({ Sidebar: () => <nav aria-label="Sidebar" /> }));
vi.mock('@/components/shell/notification-bell', () => ({ NotificationBell: () => null }));
// The visiting banner reads the app router, and the mobile nav the pathname;
// jsdom has no provider for either.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => '/campaigns',
}));
vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({
    loading: false,
    error: null,
    activeWorkspace: { id: 'ws_1', name: 'Ours', role: 'ADMIN', isOwner: true },
  }),
}));

const { default: DashLayout } = await import('@/app/(dash)/layout');
const { toast } = await import('@/components/ui/toast');
const { toast: heroToast } = await import('@heroui/react');

beforeAll(stubReactAria);
afterEach(() => {
  cleanup();
  heroToast.clear();
});

const regions = () => document.querySelectorAll('[data-slot="toast-region"]');

describe('the dash layout', () => {
  it('mounts one toast region, and keeps it at one across re-renders', async () => {
    const { rerender } = render(
      <DashLayout>
        <p>A page</p>
      </DashLayout>,
    );
    // The region is only in the document while it has something to show.
    await act(async () => {
      toast.success('Hello');
    });
    expect(regions()).toHaveLength(1);
    // One region, so one copy of the toast.
    expect(screen.getAllByText('Hello')).toHaveLength(1);

    rerender(
      <DashLayout>
        <p>Another page</p>
      </DashLayout>,
    );
    expect(regions()).toHaveLength(1);
    expect(screen.getAllByText('Hello')).toHaveLength(1);
  });

  it('shows what the helper raises, in that region, as a live alert', async () => {
    render(
      <DashLayout>
        <p>A page</p>
      </DashLayout>,
    );

    await act(async () => {
      toast.success('Campaign started', 'Dialing begins in a moment.');
      toast.danger('Start refused', 'No number to dial from.');
    });

    const started = screen.getByText('Campaign started');
    expect(started.closest('[data-slot="toast-region"]')).toBe(regions()[0]);
    expect(started.closest('[role="alertdialog"]')).toBeTruthy();
    expect(started.closest('[data-slot="toast"]')?.className).toContain('toast--success');
    expect(screen.getByText('Dialing begins in a moment.')).toBeTruthy();
    expect(screen.getByText('Start refused').closest('[data-slot="toast"]')?.className).toContain(
      'toast--danger',
    );
  });
});

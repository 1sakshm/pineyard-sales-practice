import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';

/**
 * The five operational-surface labs.
 *
 * Each renders the REAL page against the lab's fixture router. The claims
 * pinned here are the ones the labs exist to make: every page shows Current
 * and Proposed frames with a decision list, and the buttons that would start
 * a campaign or spend credits send nothing — not to the backend, and not
 * even to the fixture router.
 */

// React Aria measures overlays and toasts and escapes ids with CSS.escape;
// jsdom has none of these (matchMedia is stubbed in test/setup.ts).
beforeAll(() => {
  if (!globalThis.CSS) {
    globalThis.CSS = {
      escape: (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`),
    } as unknown as typeof CSS;
  }
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

// Stable identities on purpose: `useApi()` memoises on `getToken`, and a
// fresh function per render would re-run every page's load effect forever.
const auth = { isLoaded: true, isSignedIn: true, getToken: async () => 'token' };
const clerk = { signOut: vi.fn() };
vi.mock('@clerk/nextjs', () => ({
  useAuth: () => auth,
  useClerk: () => clerk,
}));

// The app-router Link needs Next's client runtime; the labs only need an
// anchor whose click reaches the frame's capture handler.
vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: ReactNode;
    scroll?: boolean;
    prefetch?: boolean;
    className?: string;
  }) => {
    const { scroll: _scroll, prefetch: _prefetch, ...anchor } = rest;
    void _scroll;
    void _prefetch;
    return (
      <a href={href} onClick={(e) => e.preventDefault()} {...anchor}>
        {children}
      </a>
    );
  },
}));

const { labRequests } = await import('@/components/labs/surfaces/ops-fixtures');
const { default: CampaignsLab } = await import('@/app/labs/surfaces/campaigns/page');
const { default: CampaignLab } = await import('@/app/labs/surfaces/campaign/page');
const { default: BillingLab } = await import('@/app/labs/surfaces/billing/page');
const { default: MembersLab } = await import('@/app/labs/surfaces/members/page');
const { default: NumbersLab } = await import('@/app/labs/surfaces/numbers/page');

/**
 * The real `fetch`, replaced by a spy. While a lab is mounted its own router
 * sits in front of this and nothing reaches it; a read that was already in
 * flight when a test unmounts can land here afterwards, which is why the
 * assertions are about *mutations* — the only requests a button could send.
 */
const backend = vi.fn(async (_input: unknown, init?: RequestInit) => ({
  ok: false,
  status: 404,
  json: async () => ({ success: false, error: { code: 'NOT_FOUND', message: `test fetch: ${init?.method ?? 'GET'}` } }),
}));

beforeEach(() => {
  backend.mockClear();
  labRequests.length = 0;
  globalThis.fetch = backend as unknown as typeof fetch;
});

afterEach(async () => {
  // Let in-flight fixture reads settle before the lab router is removed.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 120));
  });
  cleanup();
});

/** Every request that would have changed something, wherever it landed. */
function mutations() {
  const reached = backend.mock.calls
    .map(([, init]) => (init?.method ?? 'GET').toUpperCase())
    .filter((method) => method !== 'GET');
  return [...labRequests.filter((r) => r.method !== 'GET'), ...reached];
}

const FIND = { timeout: 8000 };

function frames(kind: 'Current' | 'Proposed'): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-lab-frame]')).filter((el) =>
    (el.getAttribute('data-lab-frame') ?? '').startsWith(kind),
  );
}

function frame(label: RegExp): HTMLElement {
  const match = Array.from(document.querySelectorAll<HTMLElement>('[data-lab-frame]')).find((el) =>
    label.test(el.getAttribute('data-lab-frame') ?? ''),
  );
  if (!match) throw new Error(`no frame matching ${label}`);
  return match;
}

function expectDecisionList() {
  const list = document.querySelector('dl[data-lab-decisions]');
  expect(list).not.toBeNull();
  const terms = Array.from(list!.querySelectorAll('dt')).map((dt) => dt.textContent);
  expect(terms).toEqual(['Components used', 'What changes', 'What stays']);
  expect(list!.querySelectorAll('dd').length).toBeGreaterThanOrEqual(3);
}

describe('campaigns list lab', () => {
  it('renders Current and Proposed frames from the shipped list, with a decision list', async () => {
    render(<CampaignsLab />);

    // The shipped page painted its fixture rows in the first Current frame.
    const current = frame(/^Current — six campaigns/);
    expect(await within(current).findByText('September recall', {}, FIND)).toBeTruthy();
    expect(within(current).getByText('Q4 whitening offer')).toBeTruthy();

    // The shipped pager, at page 2 of the 28-row workspace.
    const paged = frame(/^Current — the pager/);
    expect(await within(paged).findByText('28 campaigns · page 2 of 2', {}, FIND)).toBeTruthy();

    // The empty state, unchanged.
    const empty = frame(/^Current — empty state/);
    expect(await within(empty).findByText('No stopped campaigns', {}, FIND)).toBeTruthy();

    // MEMBER copy and no "New campaign" link.
    const member = frame(/MEMBER/);
    expect(await within(member).findByText(/Only admins can make changes/, {}, FIND)).toBeTruthy();
    expect(within(member).queryByText('New campaign')).toBeNull();

    expect(frames('Current').length).toBeGreaterThanOrEqual(3);
    expect(frames('Proposed').length).toBeGreaterThanOrEqual(1);
    expectDecisionList();
  }, 30000);

  it('pages the Proposed table with HeroUI Pagination', async () => {
    render(<CampaignsLab />);
    const proposed = frame(/^Proposed/);
    const nav = await within(proposed).findByRole('navigation', { name: 'Campaign pages' }, FIND);
    expect(within(proposed).getByText('September recall')).toBeTruthy();

    await act(async () => {
      fireEvent.click(within(nav).getByRole('button', { name: 'Page 2' }));
    });
    expect(within(nav).getByRole('button', { name: 'Page 2' }).getAttribute('aria-current')).toBe('page');
    expect(within(proposed).queryByText('September recall')).toBeNull();
    expect(mutations()).toEqual([]);
  }, 30000);
});

describe('campaign detail lab', () => {
  it('renders every tab as a Current frame and the three Proposed frames', async () => {
    render(<CampaignLab />);

    const overview = frame(/^Current — Overview \(running/);
    // The goal verdict card and the live count are the shipped Overview tab.
    expect(await within(overview).findByText(/finished the conversation/, {}, FIND)).toBeTruthy();
    expect(within(overview).getByText(/against what its prompt asks for/)).toBeTruthy();

    const settings = frame(/^Current — Settings/);
    expect(await within(settings).findByText('Dialing window', {}, FIND)).toBeTruthy();

    expect(frames('Current').length).toBeGreaterThanOrEqual(6);
    expect(frames('Proposed').length).toBe(3);

    // The proposed controls are on the page.
    const schedule = frame(/^Proposed — Schedule dialog/);
    expect(within(schedule).getByTestId('schedule-date')).toBeTruthy();
    expect(within(schedule).getByTestId('schedule-time')).toBeTruthy();
    const window = frame(/^Proposed — Settings/);
    expect(within(window).getByRole('combobox', { name: 'Timezone' })).toBeTruthy();
    expect(within(window).getByTestId('window-summary').textContent).toContain('09:00–18:00');

    expectDecisionList();
  }, 30000);

  it('swallows Start and Pause: no request leaves the frame', async () => {
    render(<CampaignLab />);

    const draft = frame(/^Current — Overview of a draft/);
    const start = await within(draft).findByRole('button', { name: 'Start' }, FIND);
    await act(async () => {
      fireEvent.click(start);
    });
    expect(within(draft).getByTestId('lab-swallowed').textContent).toContain('“Start”');

    const running = frame(/^Proposed — lifecycle feedback/);
    const pause = await within(running).findByRole('button', { name: 'Pause' }, FIND);
    await act(async () => {
      fireEvent.click(pause);
    });
    expect(within(running).getByTestId('lab-swallowed').textContent).toContain('“Pause”');
    // The proposed feedback: a toast, not a request.
    expect(await screen.findByText('Campaign paused', {}, FIND)).toBeTruthy();

    expect(mutations()).toEqual([]);
  }, 30000);
});

describe('billing lab', () => {
  it('renders ADMIN and MEMBER, Current and Proposed, with a decision list', async () => {
    render(<BillingLab />);

    const admin = frame(/^Current — ADMIN/);
    expect(await within(admin).findByText('Showing 1–25 of 30', {}, FIND)).toBeTruthy();

    const member = frame(/^Current — MEMBER/);
    expect(await within(member).findByText(/Billing is managed by workspace admins/, {}, FIND)).toBeTruthy();
    expect(within(member.querySelector('main')!).queryByRole('button')).toBeNull();

    const proposed = frame(/^Proposed — ADMIN/);
    expect(within(proposed).getByRole('navigation', { name: 'Transaction pages' })).toBeTruthy();
    expect(within(proposed).getByTestId('history-from')).toBeTruthy();
    expect(within(proposed).getByText('Showing 1–25 of 30')).toBeTruthy();

    const proposedMember = frame(/^Proposed — MEMBER/);
    expect(await within(proposedMember).findByText(/Billing is managed by workspace admins/, {}, FIND)).toBeTruthy();
    expect(within(proposedMember.querySelector('main')!).queryByRole('navigation')).toBeNull();

    expect(frames('Current').length).toBe(2);
    expect(frames('Proposed').length).toBe(2);
    expectDecisionList();
    expect(mutations()).toEqual([]);
  }, 30000);
});

describe('members lab', () => {
  it('renders ADMIN and MEMBER frames and swallows Send invite into a toast', async () => {
    render(<MembersLab />);

    const admin = frame(/^Current — ADMIN/);
    expect(await within(admin).findByText('Priya Shah', {}, FIND)).toBeTruthy();
    expect(within(admin).getByRole('button', { name: 'Send invite' })).toBeTruthy();

    const member = frame(/^Current — MEMBER/);
    expect(await within(member).findByText('Priya Shah', {}, FIND)).toBeTruthy();
    expect(within(member).queryByRole('button', { name: 'Send invite' })).toBeNull();
    expect(within(member).queryByRole('combobox')).toBeNull();

    const proposed = frame(/^Proposed — ADMIN/);
    // By placeholder: every frame renders the page's `invite-email` id, so a
    // label lookup would resolve to the first frame's input.
    const email = await within(proposed).findByPlaceholderText('teammate@company.com', {}, FIND);
    fireEvent.change(email, { target: { value: 'new@acmedental.example' } });
    await act(async () => {
      fireEvent.click(within(proposed).getByRole('button', { name: 'Send invite' }));
    });
    expect(await screen.findByText('Invited new@acmedental.example', {}, FIND)).toBeTruthy();
    expect(within(proposed).queryByRole('status')).toBeNull();

    expect(frames('Current').length).toBe(2);
    expect(frames('Proposed').length).toBe(2);
    expectDecisionList();
    expect(mutations()).toEqual([]);
  }, 30000);
});

describe('phone numbers lab', () => {
  it('opens the shipped dialogs and swallows Rent and Release', async () => {
    render(<NumbersLab />);

    const owned = frame(/^Current — Your numbers, ADMIN/);
    const release = (await within(owned).findAllByRole('button', { name: 'Release' }, FIND))[0];
    await act(async () => {
      fireEvent.click(release);
    });
    const releaseDialog = within(owned).getByRole('dialog');
    expect(releaseDialog.textContent).toContain('The current month is not refunded.');
    await act(async () => {
      fireEvent.click(within(releaseDialog).getByRole('button', { name: 'Release number' }));
    });
    expect(within(owned).getByTestId('lab-swallowed').textContent).toContain('“Release number”');

    const pool = frame(/^Current — Get a number/);
    const rent = (await within(pool).findAllByRole('button', { name: 'Rent' }, FIND))[0];
    await act(async () => {
      fireEvent.click(rent);
    });
    const rentDialog = within(pool).getByRole('dialog');
    expect(rentDialog.textContent).toContain('Owner’s balance');
    await act(async () => {
      fireEvent.click(within(rentDialog).getByRole('button', { name: 'Rent number' }));
    });
    expect(within(pool).getByTestId('lab-swallowed').textContent).toContain('“Rent number”');

    const member = frame(/MEMBER/);
    expect(await within(member).findByText('+14155550100', {}, FIND)).toBeTruthy();
    expect(within(member).queryByRole('button', { name: 'Release' })).toBeNull();

    // Proposed: the same dialog, then a toast.
    const proposed = frame(/^Proposed — release feedback/);
    const release2 = (await within(proposed).findAllByRole('button', { name: 'Release' }, FIND))[0];
    await act(async () => {
      fireEvent.click(release2);
    });
    await act(async () => {
      fireEvent.click(within(proposed).getByRole('button', { name: 'Release number' }));
    });
    expect(await screen.findByText(/was released back to the pool/, {}, FIND)).toBeTruthy();

    expect(frames('Current').length).toBe(3);
    expect(frames('Proposed').length).toBe(2);
    expectDecisionList();
    expect(mutations()).toEqual([]);
  }, 30000);
});


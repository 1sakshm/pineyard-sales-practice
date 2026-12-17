import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

/**
 * The phone numbers surface, which spends the workspace owner's credits.
 *
 * The claims worth pinning here are the ones manual QA does not reach: what
 * the page does when *billing alone* fails, what the retry renders before its
 * response lands, and whether a failed action leaves the reader looking at the
 * stale row that caused the failure. Each of those shipped wrong, and each is
 * invisible unless a request is held open on purpose.
 */

async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const activeWorkspace = {
  current: { id: 'ws-1', name: 'Workspace One', role: 'ADMIN' as 'ADMIN' | 'MEMBER' },
};

/** Queued per path fragment, so a test can fail billing while the lists work. */
const handlers: Array<(path: string) => Promise<unknown> | undefined> = [];
const apiCalls: string[] = [];

vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ getToken: async () => 'token' }),
}));

vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({ activeWorkspace: activeWorkspace.current }),
}));

/** The tab lives in the URL, so tests set it the way a reader arriving on the
 *  link would rather than by clicking through it. */
const searchParams = { current: '' };

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(searchParams.current),
}));

vi.mock('next/link', () => ({
  default: ({ children, ...rest }: { children: React.ReactNode }) => <a {...rest}>{children}</a>,
}));

/** Every request with its method and body, for the bulk routes, whose
 *  meaning is in the body. */
const apiRequests: Array<{ path: string; method: string; body: unknown }> = [];

const stableApi = async (path: string, init: { method?: string; body?: unknown } = {}) => {
  apiCalls.push(path);
  apiRequests.push({ path, method: init.method ?? 'GET', body: init.body });
  for (const handler of handlers) {
    const result = handler(path);
    if (result) return result;
  }
  throw new Error(`unexpected call: ${path}`);
};

/** The outcome of a rent or release is reported through the shared toast
 *  region, so the tests assert on what was said rather than on the DOM. */
const toastCalls = { success: vi.fn(), danger: vi.fn() };

vi.mock('@/components/ui/toast', () => ({
  toast: {
    success: (...args: unknown[]) => toastCalls.success(...args),
    danger: (...args: unknown[]) => toastCalls.danger(...args),
  },
  ToastRegion: () => null,
}));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => stableApi };
});

const { default: PhoneNumbersPage } = await import('@/app/(dash)/settings/phone-numbers/page');
const { ApiError } = await import('@/lib/api');

function owned(did: string, extra: Record<string, unknown> = {}) {
  return {
    id: `p-${did}`,
    did,
    country_code: '91',
    number_type: 'Mobile',
    status: 'ASSIGNED',
    monthly_price_credits: '500',
    rented_at: '2026-08-01T00:00:00.000Z',
    next_renewal_at: '2026-09-01T00:00:00.000Z',
    past_due_since: null,
    ...extra,
  };
}

function available(did: string, extra: Record<string, unknown> = {}) {
  return {
    id: `a-${did}`,
    did,
    country_code: '91',
    number_type: 'Mobile',
    monthly_price_credits: '500',
    released_for_nonpayment: false,
    ...extra,
  };
}

/** Every request answers immediately from these fixtures. */
function respondWith({
  ownedRows = [owned('+919429390403')],
  availableRows = [available('+919429390501')],
  balance = '900',
  billingFails = false,
}: {
  ownedRows?: unknown[];
  availableRows?: unknown[];
  balance?: string;
  billingFails?: boolean;
} = {}) {
  handlers.push((path) => {
    if (path.endsWith('/phone-numbers')) return Promise.resolve(ownedRows);
    if (path.includes('/available')) return Promise.resolve(availableRows);
    if (path.includes('/billing')) {
      return billingFails
        ? Promise.reject(new ApiError('INTERNAL_ERROR', 'boom', 500))
        : Promise.resolve({ balance, ledger: [], nextCursor: null });
    }
    return undefined;
  });
}

beforeEach(() => {
  activeWorkspace.current = { id: 'ws-1', name: 'Workspace One', role: 'ADMIN' };
  searchParams.current = '';
});

afterEach(() => {
  cleanup();
  handlers.length = 0;
  apiCalls.length = 0;
  apiRequests.length = 0;
  toastCalls.success.mockClear();
  toastCalls.danger.mockClear();
  vi.restoreAllMocks();
});

/** Opens the Rent dialog on the first pool row, or the Release dialog on the
 *  first owned row, and swaps the handlers so the action itself is answered
 *  by `action` while the refetch afterwards is answered by fresh fixtures. */
async function openDialog(button: RegExp) {
  fireEvent.click(screen.getAllByRole('button', { name: button })[0]!);
  await settle();
}

function answerAction(fragment: string, result: Promise<unknown>) {
  handlers.length = 0;
  handlers.push((path) => (path.includes(fragment) ? result : undefined));
}

describe('loading the page', () => {
  it('renders the numbers when billing fails, rather than taking the page down', async () => {
    // Billing shared a `Promise.all` with the two lists, so a 500 there
    // rejected the whole load: an ADMIN saw the full-page error and could not
    // see their numbers or rent one, while a MEMBER — who never asks for
    // billing — saw the same page working.
    respondWith({ billingFails: true });

    render(<PhoneNumbersPage />);
    await settle();

    expect(screen.queryByText('+919429390403')).not.toBeNull();
    expect(screen.queryByText(/could not load phone numbers/i)).toBeNull();
  });

  it('says the balance could not be loaded rather than showing a zero', async () => {
    // This state was unreachable: under `Promise.all` a billing failure took
    // the whole page down, so `balance` could only be null for a MEMBER — who
    // never opens the dialog that renders it. A zero here would read as "you
    // have no credits" on the screen where that decides whether to spend.
    searchParams.current = 'tab=available';
    respondWith({ billingFails: true });

    render(<PhoneNumbersPage />);
    await settle();

    fireEvent.click(screen.getAllByRole('button', { name: /^rent$/i })[0]!);
    await settle();

    expect(screen.queryByText(/could not be loaded/i)).not.toBeNull();
    expect(screen.queryByText(/^0 credits$/)).toBeNull();
  });

  it('labels the balance as the owner\'s and shows it against the price', async () => {
    searchParams.current = 'tab=available';
    respondWith({ balance: '900' });

    render(<PhoneNumbersPage />);
    await settle();

    fireEvent.click(screen.getAllByRole('button', { name: /^rent$/i })[0]!);
    await settle();

    // Labelled, because an ADMIN who is not the owner would otherwise read it
    // as their own, beside a charge that will never touch them.
    expect(screen.queryByText(/owner.s balance/i)).not.toBeNull();
    expect(screen.queryByText('900 credits')).not.toBeNull();
  });

  it('warns and blocks the rent when the balance does not cover the price', async () => {
    searchParams.current = 'tab=available';
    // Compared in integer units: a naive string compare makes "9" > "500".
    respondWith({ balance: '9' });

    render(<PhoneNumbersPage />);
    await settle();

    fireEvent.click(screen.getAllByRole('button', { name: /^rent$/i })[0]!);
    await settle();

    expect(screen.queryByText(/does not cover this number/i)).not.toBeNull();
    expect(screen.getByRole('button', { name: /rent number/i }).hasAttribute('disabled')).toBe(true);
  });

  it('shows the loading state while a retry is in flight, not a blank page', async () => {
    // `load` did not set `loading`, so on retry the page rendered nothing at
    // all — no spinner, no error, no content — until the request settled.
    const first = deferred<unknown>();
    handlers.push(() => first.promise);

    render(<PhoneNumbersPage />);
    await waitFor(() => expect(apiCalls.length).toBeGreaterThan(0));
    first.reject(new ApiError('INTERNAL_ERROR', 'boom', 500));
    await settle();

    const retry = await screen.findByRole('button', { name: /try again/i });

    handlers.length = 0;
    const slow = deferred<unknown>();
    handlers.push(() => slow.promise);

    fireEvent.click(retry);
    await settle();

    expect(screen.queryByText(/loading phone numbers/i)).not.toBeNull();
  });
});

describe('acting on a number', () => {
  it('refreshes the list when an action fails, so the stale row cannot be clicked again', async () => {
    // PHONE_NUMBER_TAKEN's copy tells the reader to refresh the list. There
    // was no way to: the tab links do not remount the page and "Try again"
    // only exists inside the error panel, which is not showing.
    respondWith({ availableRows: [available('+919429390501')] });

    searchParams.current = 'tab=available';

    render(<PhoneNumbersPage />);
    await settle();

    fireEvent.click(screen.getAllByRole('button', { name: /^rent$/i })[0]!);
    await settle();

    handlers.length = 0;
    handlers.push((path) => {
      if (path.includes('/rent')) {
        return Promise.reject(new ApiError('PHONE_NUMBER_TAKEN', 'taken', 409));
      }
      return undefined;
    });
    // The refetch after the failure: the number is gone from the pool.
    respondWith({ availableRows: [] });

    const callsBefore = apiCalls.length;
    fireEvent.click(screen.getByRole('button', { name: /rent number/i }));
    await settle();

    // The failure triggered a reload rather than only rendering a message.
    expect(apiCalls.length).toBeGreaterThan(callsBefore + 1);
  });
});

describe('reporting the outcome by toast', () => {
  it('says a rent succeeded as a success toast and refreshes the lists', async () => {
    searchParams.current = 'tab=available';
    respondWith();

    render(<PhoneNumbersPage />);
    await settle();

    await openDialog(/^rent$/i);
    answerAction('/rent', Promise.resolve({}));
    // The refetch after the rent: the number has moved to the owned list.
    respondWith({ ownedRows: [owned('+919429390501')], availableRows: [] });

    const callsBefore = apiCalls.length;
    fireEvent.click(screen.getByRole('button', { name: /rent number/i }));
    await settle();

    expect(apiCalls.some((path) => path.endsWith('/rent'))).toBe(true);
    expect(toastCalls.success).toHaveBeenCalledWith('+919429390501 is now rented to this workspace.');
    expect(toastCalls.danger).not.toHaveBeenCalled();
    // The lists were refetched after the action, as before.
    expect(apiCalls.slice(callsBefore).some((path) => path.endsWith('/phone-numbers'))).toBe(true);
    expect(apiCalls.slice(callsBefore).some((path) => path.includes('/available'))).toBe(true);
    // The dialog closed, and nothing took the notice's place under the tabs.
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByText(/is now rented to this workspace/i)).toBeNull();
  });

  it('says a release succeeded as a success toast and refreshes the lists', async () => {
    respondWith();

    render(<PhoneNumbersPage />);
    await settle();

    await openDialog(/^release$/i);
    answerAction('/release', Promise.resolve({}));
    respondWith({ ownedRows: [], availableRows: [available('+919429390403')] });

    const callsBefore = apiCalls.length;
    fireEvent.click(screen.getByRole('button', { name: /release number/i }));
    await settle();

    expect(apiCalls.some((path) => path.endsWith('/release'))).toBe(true);
    expect(toastCalls.success).toHaveBeenCalledWith('+919429390403 was released back to the pool.');
    expect(toastCalls.danger).not.toHaveBeenCalled();
    expect(apiCalls.slice(callsBefore).some((path) => path.endsWith('/phone-numbers'))).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByText(/was released back to the pool/i)).toBeNull();
  });

  it('reports a refused rent for want of credits as a danger toast carrying the message', async () => {
    searchParams.current = 'tab=available';
    respondWith();

    render(<PhoneNumbersPage />);
    await settle();

    await openDialog(/^rent$/i);
    answerAction('/rent', Promise.reject(new ApiError('INSUFFICIENT_CREDITS', 'no', 402)));
    respondWith();

    fireEvent.click(screen.getByRole('button', { name: /rent number/i }));
    await settle();

    const message =
      'Not enough credits to rent this number. Top up the workspace owner’s balance and try again.';
    expect(toastCalls.danger).toHaveBeenCalledWith('Could not rent that number', message);
    expect(toastCalls.success).not.toHaveBeenCalled();
    // The dialog still renders the failure where the click happened.
    expect(screen.getByRole('alert').textContent).toBe(message);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('reports a failed release as a danger toast carrying the message', async () => {
    respondWith();

    render(<PhoneNumbersPage />);
    await settle();

    await openDialog(/^release$/i);
    answerAction('/release', Promise.reject(new ApiError('NOT_FOUND', 'gone', 404)));
    respondWith();

    fireEvent.click(screen.getByRole('button', { name: /release number/i }));
    await settle();

    const message =
      'That number is no longer held by this workspace. The list has been refreshed.';
    expect(toastCalls.danger).toHaveBeenCalledWith('Could not release that number', message);
    expect(toastCalls.success).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe(message);
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('the confirm dialogs', () => {
  /** Renting and releasing go to the supplier; the dialog cannot be left
   *  mid-request, so it says what it is waiting on. */
  it('say what a rent is doing while it is in flight', async () => {
    searchParams.current = 'tab=available';
    respondWith();

    render(<PhoneNumbersPage />);
    await settle();

    await openDialog(/^rent$/i);
    answerAction('/rent', new Promise(() => {}));
    fireEvent.click(screen.getByRole('button', { name: /rent number/i }));
    await settle();

    expect(screen.getByRole('status').textContent).toMatch(/adding the number to your workspace/i);
  });

  it('say what a release is doing while it is in flight', async () => {
    respondWith();

    render(<PhoneNumbersPage />);
    await settle();

    await openDialog(/^release$/i);
    answerAction('/release', new Promise(() => {}));
    fireEvent.click(screen.getByRole('button', { name: /release number/i }));
    await settle();

    expect(screen.getByRole('status').textContent).toMatch(/releasing/i);
  });

  it('still gate a rent: nothing is sent until the dialog confirms, and cancelling sends nothing', async () => {
    searchParams.current = 'tab=available';
    respondWith();

    render(<PhoneNumbersPage />);
    await settle();

    await openDialog(/^rent$/i);
    expect(screen.queryByRole('dialog')).not.toBeNull();
    expect(screen.queryByText(/price per month/i)).not.toBeNull();
    expect(apiCalls.some((path) => path.endsWith('/rent'))).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    await settle();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(apiCalls.some((path) => path.endsWith('/rent'))).toBe(false);
    expect(toastCalls.success).not.toHaveBeenCalled();
    expect(toastCalls.danger).not.toHaveBeenCalled();
  });

  it('still gate a release: nothing is sent until the dialog confirms, and cancelling sends nothing', async () => {
    respondWith();

    render(<PhoneNumbersPage />);
    await settle();

    await openDialog(/^release$/i);
    expect(screen.queryByRole('dialog')).not.toBeNull();
    expect(screen.queryByText(/the current month is not refunded/i)).not.toBeNull();
    expect(apiCalls.some((path) => path.endsWith('/release'))).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    await settle();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(apiCalls.some((path) => path.endsWith('/release'))).toBe(false);
    expect(toastCalls.success).not.toHaveBeenCalled();
    expect(toastCalls.danger).not.toHaveBeenCalled();
  });
});

describe('what a MEMBER sees', () => {
  it('renders no action controls and never asks for billing', async () => {
    activeWorkspace.current = { id: 'ws-1', name: 'Workspace One', role: 'MEMBER' };
    respondWith();

    render(<PhoneNumbersPage />);
    await settle();

    expect(screen.queryByRole('button', { name: /release/i })).toBeNull();
    // Asking and swallowing the 403 would put an expected failure in the
    // console on every load.
    expect(apiCalls.some((path) => path.includes('/billing'))).toBe(false);
  });

  it('reads the pool with no Rent button and nothing to toast about', async () => {
    activeWorkspace.current = { id: 'ws-1', name: 'Workspace One', role: 'MEMBER' };
    searchParams.current = 'tab=available';
    respondWith();

    render(<PhoneNumbersPage />);
    await settle();

    expect(screen.queryByText('+919429390501')).not.toBeNull();
    expect(screen.queryByRole('button', { name: /^rent$/i })).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    expect(toastCalls.success).not.toHaveBeenCalled();
    expect(toastCalls.danger).not.toHaveBeenCalled();
  });
});

describe('a number whose renewal is failing', () => {
  it('says so on the row', async () => {
    // The number still rings until the grace window runs out, so the only
    // warning the reader gets is this one.
    respondWith({
      ownedRows: [owned('+919429390403', { status: 'PAST_DUE', past_due_since: '2026-08-20T00:00:00.000Z' })],
    });

    render(<PhoneNumbersPage />);
    await settle();

    // The badge on the row, not the status filter's option of the same name.
    expect(screen.queryByText(/payment failed/i, { selector: 'td span' })).not.toBeNull();
  });
});

/** The request a bulk action sent, by its exact path suffix. */
function sent(suffix: string) {
  return apiRequests.filter((request) => request.method === 'POST' && request.path.endsWith(suffix));
}

describe('your numbers: sorting, searching and filtering', () => {
  const rows = [
    owned('+919429390403', { rented_at: '2026-08-01T00:00:00.000Z' }),
    owned('+918000000001', { rented_at: '2026-09-15T00:00:00.000Z' }),
    owned('+917000000002', {
      rented_at: null,
      status: 'PAST_DUE',
      past_due_since: '2026-09-20T00:00:00.000Z',
    }),
  ];

  function shownNumbers() {
    return screen
      .getAllByRole('row')
      .slice(1)
      .map((row) => row.querySelector('td:nth-child(2)')?.textContent?.match(/\+\d+/)?.[0]);
  }

  it('sorts by number by default and by date of purchase on request, nulls last', async () => {
    respondWith({ ownedRows: rows });
    render(<PhoneNumbersPage />);
    await settle();

    expect(shownNumbers()).toEqual(['+917000000002', '+918000000001', '+919429390403']);
    expect(
      screen.getByRole('columnheader', { name: /^number/i }).getAttribute('aria-sort'),
    ).toBe('ascending');

    fireEvent.click(screen.getByRole('button', { name: /date of purchase/i }));
    expect(shownNumbers()).toEqual(['+919429390403', '+918000000001', '+917000000002']);
    fireEvent.click(screen.getByRole('button', { name: /date of purchase/i }));
    expect(shownNumbers()).toEqual(['+918000000001', '+919429390403', '+917000000002']);
  });

  it('searches the number with spaces ignored and filters by status', async () => {
    respondWith({ ownedRows: rows });
    render(<PhoneNumbersPage />);
    await settle();

    fireEvent.change(screen.getByRole('searchbox', { name: /search your numbers/i }), {
      target: { value: '91 9429' },
    });
    expect(shownNumbers()).toEqual(['+919429390403']);

    fireEvent.change(screen.getByRole('searchbox', { name: /search your numbers/i }), {
      target: { value: '' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: /status/i }), {
      target: { value: 'past_due' },
    });
    expect(shownNumbers()).toEqual(['+917000000002']);

    fireEvent.change(screen.getByRole('searchbox', { name: /search your numbers/i }), {
      target: { value: '555' },
    });
    expect(screen.queryByText('No numbers match.')).not.toBeNull();
  });
});

describe('releasing several numbers', () => {
  const rows = [owned('+919429390403'), owned('+918000000001'), owned('+917000000002')];

  it('releases the ticked numbers in one request, naming them and the no-refund rule', async () => {
    respondWith({ ownedRows: rows });
    render(<PhoneNumbersPage />);
    await settle();

    expect(screen.queryByRole('region', { name: /selected numbers/i })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select +919429390403' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select +918000000001' }));
    expect(screen.getByRole('region', { name: /selected numbers/i }).textContent).toMatch(/2 selected/);

    fireEvent.click(screen.getByRole('button', { name: /release selected/i }));
    await settle();

    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toMatch(/release 2 numbers\?/i);
    expect(dialog.textContent).toMatch(/not refunded/i);
    expect(dialog.textContent).toMatch(/\+918000000001/);
    expect(dialog.textContent).toMatch(/1000 credits/);
    expect(sent('/phone-numbers/release')).toHaveLength(0);

    answerAction(
      '/phone-numbers/release',
      Promise.resolve({ released: ['p-+919429390403', 'p-+918000000001'], failed: [] }),
    );
    respondWith({ ownedRows: [owned('+917000000002')] });

    fireEvent.click(screen.getByRole('button', { name: /^release 2 numbers$/i }));
    await settle();

    expect(sent('/phone-numbers/release')[0]?.body).toEqual({
      ids: ['p-+919429390403', 'p-+918000000001'],
    });
    expect(toastCalls.success).toHaveBeenCalledWith('Released 2 numbers', undefined);
    expect(screen.queryByRole('dialog')).toBeNull();
    // Refreshed, and the selection went with the rows that left.
    expect(screen.queryByText('+919429390403')).toBeNull();
    expect(screen.queryByRole('region', { name: /selected numbers/i })).toBeNull();
  });

  it('says how many could not be released when the backend reports failures', async () => {
    respondWith({ ownedRows: rows });
    render(<PhoneNumbersPage />);
    await settle();

    fireEvent.click(screen.getByRole('checkbox', { name: /select all shown numbers/i }));
    fireEvent.click(screen.getByRole('button', { name: /release selected/i }));
    await settle();

    answerAction(
      '/phone-numbers/release',
      Promise.resolve({
        released: ['p-+919429390403', 'p-+918000000001'],
        failed: [{ id: 'p-+917000000002', code: 'NOT_FOUND' }],
      }),
    );
    respondWith({ ownedRows: [] });
    fireEvent.click(screen.getByRole('button', { name: /^release 3 numbers$/i }));
    await settle();

    const body = sent('/phone-numbers/release')[0]?.body as { ids: string[] };
    expect([...body.ids].sort()).toEqual(['p-+917000000002', 'p-+918000000001', 'p-+919429390403']);
    expect(toastCalls.success).toHaveBeenCalledWith(
      'Released 2 numbers',
      expect.stringMatching(/^1 could not be released/),
    );
  });

  it('names a number the backend could not release and says it is still held, not gone', async () => {
    respondWith({ ownedRows: rows });
    render(<PhoneNumbersPage />);
    await settle();

    fireEvent.click(screen.getByRole('checkbox', { name: /select all shown numbers/i }));
    fireEvent.click(screen.getByRole('button', { name: /release selected/i }));
    await settle();

    // One went, one was already gone, one hit an error on the backend and is
    // therefore still held and still billing. Only the second may be called
    // "no longer held".
    answerAction(
      '/phone-numbers/release',
      Promise.resolve({
        released: ['p-+919429390403'],
        failed: [
          { id: 'p-+918000000001', code: 'NOT_FOUND' },
          { id: 'p-+917000000002', code: 'INTERNAL_ERROR' },
        ],
      }),
    );
    respondWith({ ownedRows: [owned('+917000000002')] });
    fireEvent.click(screen.getByRole('button', { name: /^release 3 numbers$/i }));
    await settle();

    expect(toastCalls.success).toHaveBeenCalledWith('Released 1 number', expect.any(String));
    const body = toastCalls.success.mock.calls[0]?.[1] as string;
    expect(body).toMatch(/1 could not be released\. They may no longer be held by this workspace\./);
    expect(body).toMatch(/\+917000000002/);
    expect(body).toMatch(/could not be released[^.]*\+917000000002[^.]*\./);
    expect(body).toMatch(/try again/i);
    expect(body).not.toMatch(/\+917000000002[^.]*no longer/);
    expect(body).not.toMatch(/no longer[^.]*\+917000000002/);
  });

  it('does not say a number is gone when every failure was a backend error', async () => {
    respondWith({ ownedRows: rows });
    render(<PhoneNumbersPage />);
    await settle();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select +919429390403' }));
    fireEvent.click(screen.getByRole('button', { name: /release selected/i }));
    await settle();

    answerAction(
      '/phone-numbers/release',
      Promise.resolve({ released: [], failed: [{ id: 'p-+919429390403', code: 'INTERNAL_ERROR' }] }),
    );
    respondWith({ ownedRows: rows });
    fireEvent.click(screen.getByRole('button', { name: /^release 1 number$/i }));
    await settle();

    expect(toastCalls.danger).toHaveBeenCalledWith('Could not release those numbers', expect.any(String));
    const body = toastCalls.danger.mock.calls[0]?.[1] as string;
    expect(body).toMatch(/\+919429390403/);
    expect(body).toMatch(/could not be released/);
    expect(body).toMatch(/try again/i);
    expect(body).not.toMatch(/no longer be held/);
  });

  it('select-all takes only the numbers the search leaves on screen', async () => {
    respondWith({ ownedRows: rows });
    render(<PhoneNumbersPage />);
    await settle();

    fireEvent.change(screen.getByRole('searchbox', { name: /search your numbers/i }), {
      target: { value: '+91 9' },
    });
    fireEvent.click(screen.getByRole('checkbox', { name: /select all shown numbers/i }));
    expect(screen.getByRole('region', { name: /selected numbers/i }).textContent).toMatch(/1 selected/);
  });

  it('keeps the dialog open with the reason when the whole request is refused', async () => {
    respondWith({ ownedRows: rows });
    render(<PhoneNumbersPage />);
    await settle();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select +919429390403' }));
    fireEvent.click(screen.getByRole('button', { name: /release selected/i }));
    await settle();

    answerAction(
      '/phone-numbers/release',
      Promise.reject(new ApiError('VALIDATION_ERROR', 'ids must be unique', 400)),
    );
    respondWith({ ownedRows: rows });
    fireEvent.click(screen.getByRole('button', { name: /^release 1 number$/i }));
    await settle();

    expect(toastCalls.danger).toHaveBeenCalledWith('Could not release those numbers', 'ids must be unique');
    expect(screen.getByRole('alert').textContent).toBe('ids must be unique');
  });

  it('gives a MEMBER no checkboxes and no selection bar', async () => {
    activeWorkspace.current = { id: 'ws-1', name: 'Workspace One', role: 'MEMBER' };
    respondWith({ ownedRows: rows });
    render(<PhoneNumbersPage />);
    await settle();

    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    // Sorting and search are reading, so a MEMBER keeps them.
    expect(screen.queryByRole('searchbox', { name: /search your numbers/i })).not.toBeNull();
  });
});

describe('renting several numbers', () => {
  const pool = [
    available('+919000000003', { monthly_price_credits: '250.5' }),
    available('+919000000001'),
    available('+919000000002', { released_for_nonpayment: true }),
  ];

  async function openPool(balance = '5000') {
    searchParams.current = 'tab=available';
    respondWith({ availableRows: pool, balance });
    render(<PhoneNumbersPage />);
    await settle();
  }

  it('rents the ticked numbers in one request, showing their total against the balance', async () => {
    await openPool();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select +919000000003' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select +919000000001' }));
    const bar = screen.getByRole('region', { name: /selected numbers/i });
    expect(bar.textContent).toMatch(/2 selected/);
    expect(bar.textContent).toMatch(/750\.5 credits/);

    fireEvent.click(screen.getByRole('button', { name: /rent selected \(2\)/i }));
    await settle();
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toMatch(/rent 2 numbers\?/i);
    expect(dialog.textContent).toMatch(/750\.5 credits/);
    expect(dialog.textContent).toMatch(/5000 credits/);

    answerAction('/phone-numbers/rent', Promise.resolve({ rented: [{}, {}], total_credits: '750.5' }));
    respondWith({ availableRows: [pool[2]] });
    fireEvent.click(screen.getByRole('button', { name: /^rent 2 numbers$/i }));
    await settle();

    const body = sent('/phone-numbers/rent')[0]?.body as { ids: string[] };
    expect([...body.ids].sort()).toEqual(['a-+919000000001', 'a-+919000000003']);
    expect(toastCalls.success).toHaveBeenCalledWith(
      'Rented 2 numbers',
      '750.5 credits were charged to the owner’s balance.',
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('blocks a selection the owner’s balance does not cover', async () => {
    await openPool('900');

    fireEvent.click(screen.getByRole('checkbox', { name: /select all shown numbers/i }));
    fireEvent.click(screen.getByRole('button', { name: /rent selected \(3\)/i }));
    await settle();

    expect(screen.getByRole('dialog').textContent).toMatch(/1250\.5 credits/);
    expect(screen.queryByText(/does not cover these numbers/i)).not.toBeNull();
    expect(screen.queryByText(/one of these was previously released/i)).not.toBeNull();
    expect(screen.getByRole('button', { name: /^rent 3 numbers$/i }).hasAttribute('disabled')).toBe(true);
  });

  it('rents the first N by count, capped at the pool, totalling the numbers it will take', async () => {
    await openPool();

    fireEvent.click(screen.getByRole('button', { name: /rent several/i }));
    await settle();
    const field = screen.getByRole('spinbutton', { name: /how many numbers/i });

    fireEvent.change(field, { target: { value: '4' } });
    expect(screen.queryByText('Enter a whole number from 1 to 3.')).not.toBeNull();
    expect(screen.getByRole('button', { name: /^rent numbers$/i }).hasAttribute('disabled')).toBe(true);

    fireEvent.change(field, { target: { value: '2' } });
    // The first two by number are …001 and …002, at 500 each — not …003.
    expect(screen.getByRole('dialog').textContent).toMatch(/1000 credits/);

    answerAction('/phone-numbers/rent', Promise.resolve({ rented: [{}, {}], total_credits: '1000' }));
    respondWith({ availableRows: [pool[0]] });
    fireEvent.click(screen.getByRole('button', { name: /^rent 2 numbers$/i }));
    await settle();

    expect(sent('/phone-numbers/rent')[0]?.body).toEqual({ count: 2 });
    expect(toastCalls.success).toHaveBeenCalledWith(
      'Rented 2 numbers',
      '1000 credits were charged to the owner’s balance.',
    );
  });

  it('says the numbers were just taken, and refreshes the list', async () => {
    await openPool();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select +919000000001' }));
    fireEvent.click(screen.getByRole('button', { name: /rent selected/i }));
    await settle();

    answerAction(
      '/phone-numbers/rent',
      Promise.reject(
        new ApiError('PHONE_NUMBER_TAKEN', 'taken', 409, { ids: ['a-+919000000001'] }),
      ),
    );
    respondWith({ availableRows: pool.slice(0, 1) });
    fireEvent.click(screen.getByRole('button', { name: /^rent 1 number$/i }));
    await settle();

    const message = 'Some of those numbers were just taken. The list has been refreshed.';
    expect(toastCalls.danger).toHaveBeenCalledWith('Could not rent those numbers', message);
    // Closed: a dialog still listing the taken number offers the same failure.
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Select +919000000001' })).toBeNull();
    expect(screen.queryByRole('region', { name: /selected numbers/i })).toBeNull();
  });

  it('says how many are left when the pool is smaller than the count', async () => {
    await openPool();
    fireEvent.click(screen.getByRole('button', { name: /rent several/i }));
    await settle();
    fireEvent.change(screen.getByRole('spinbutton', { name: /how many numbers/i }), {
      target: { value: '3' },
    });

    answerAction(
      '/phone-numbers/rent',
      Promise.reject(new ApiError('NOT_ENOUGH_NUMBERS', 'short', 409, { available: 2 })),
    );
    respondWith({ availableRows: pool.slice(0, 2) });
    fireEvent.click(screen.getByRole('button', { name: /^rent 3 numbers$/i }));
    await settle();

    const alerts = screen.getAllByRole('alert').map((alert) => alert.textContent);
    expect(alerts).toContain('Only 2 numbers are available right now. The list has been refreshed.');
    // The refreshed pool is two, so the field now says so as well.
    expect(alerts).toContain('Enter a whole number from 1 to 2.');
  });

  it('names the shortfall when the backend refuses for want of credits', async () => {
    await openPool();
    fireEvent.click(screen.getByRole('button', { name: /rent several/i }));
    await settle();
    fireEvent.change(screen.getByRole('spinbutton', { name: /how many numbers/i }), {
      target: { value: '1' },
    });

    answerAction(
      '/phone-numbers/rent',
      Promise.reject(
        new ApiError('INSUFFICIENT_CREDITS', 'no', 402, { required: '500', balance: '20' }),
      ),
    );
    respondWith({ availableRows: pool });
    fireEvent.click(screen.getByRole('button', { name: /^rent 1 number$/i }));
    await settle();

    expect(screen.getByRole('alert').textContent).toBe(
      'Not enough credits: these numbers cost 500 credits and the owner’s balance is 20. Top up the workspace owner’s balance and try again.',
    );
  });

  it('gives a MEMBER no checkboxes and no Rent several', async () => {
    activeWorkspace.current = { id: 'ws-1', name: 'Workspace One', role: 'MEMBER' };
    await openPool();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /rent several/i })).toBeNull();
  });
});

describe('the Released tab', () => {
  function releasedRow(did: string, extra: Record<string, unknown> = {}) {
    return {
      id: `r-${did}`,
      phone_number_id: `p-${did}`,
      did,
      number_type: 'Landline',
      rented_at: '2026-08-01T00:00:00.000Z',
      released_at: '2026-10-01T00:00:00.000Z',
      reason: 'RELEASED_BY_WORKSPACE',
      ...extra,
    };
  }

  function respondWithReleased(rows: unknown[] | Promise<unknown>) {
    handlers.push((path) =>
      path.endsWith('/phone-numbers/released')
        ? rows instanceof Promise
          ? rows
          : Promise.resolve(rows)
        : undefined,
    );
  }

  it('is asked for only while its tab is open', async () => {
    respondWith();
    respondWithReleased([]);
    render(<PhoneNumbersPage />);
    await settle();

    expect(screen.getByText('Released')).not.toBeNull();
    expect(apiCalls.some((path) => path.endsWith('/released'))).toBe(false);
  });

  it('lists released numbers newest first, with each reason in customer words', async () => {
    searchParams.current = 'tab=released';
    respondWith();
    respondWithReleased([
      releasedRow('+919000000001', { released_at: '2026-09-01T00:00:00.000Z', reason: 'NONPAYMENT' }),
      releasedRow('+919000000002', { released_at: '2026-10-20T00:00:00.000Z', reason: 'RELEASED_UPSTREAM' }),
      releasedRow('+919000000003', { released_at: '2026-10-05T00:00:00.000Z', reason: 'STAFF', rented_at: null }),
      releasedRow('+919000000004', { released_at: '2026-08-05T00:00:00.000Z' }),
    ]);
    render(<PhoneNumbersPage />);
    await settle();

    const rows = screen.getAllByRole('row').slice(1);
    expect(rows.map((row) => row.querySelector('td')?.textContent)).toEqual([
      '+919000000002',
      '+919000000003',
      '+919000000001',
      '+919000000004',
    ]);
    expect(rows.map((row) => row.querySelector('td:last-child')?.textContent)).toEqual([
      'Released by the carrier',
      'Removed by Pineyard',
      'Payment failed',
      'Released by you',
    ]);
    expect(rows[1]?.textContent).toMatch(/not set/i);
    expect(
      screen.getByRole('columnheader', { name: /released on/i }).getAttribute('aria-sort'),
    ).toBe('descending');

    // Read-only for everybody, ADMIN included.
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /^(rent|release)( selected| several)?$/i })).toBeNull();

    fireEvent.change(screen.getByRole('searchbox', { name: /search released numbers/i }), {
      target: { value: '0004' },
    });
    expect(screen.getAllByRole('row')).toHaveLength(2);
  });

  it('says so when nothing has been released', async () => {
    searchParams.current = 'tab=released';
    respondWith();
    respondWithReleased([]);
    render(<PhoneNumbersPage />);
    await settle();

    expect(screen.queryByText('No released numbers yet.')).not.toBeNull();
  });

  it('fails on its own with a retry, leaving the rest of the page alone', async () => {
    searchParams.current = 'tab=released';
    respondWithReleased(Promise.reject(new ApiError('INTERNAL_ERROR', 'boom', 500)));
    respondWith();
    render(<PhoneNumbersPage />);
    await settle();

    expect(screen.queryByText('Could not load released numbers')).not.toBeNull();
    expect(screen.queryByText(/could not load phone numbers/i)).toBeNull();

    handlers.length = 0;
    respondWithReleased([releasedRow('+919000000001')]);
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    await settle();
    expect(screen.queryByText('+919000000001')).not.toBeNull();
  });

  it('never names the supplier anywhere on the page', async () => {
    searchParams.current = 'tab=released';
    respondWith();
    respondWithReleased([releasedRow('+919000000001', { reason: 'RELEASED_UPSTREAM' })]);
    render(<PhoneNumbersPage />);
    await settle();

    expect(document.body.textContent).not.toMatch(/supplier|vocobase|voicelink/i);
  });
});

describe('review fixes', () => {
  function bigPool(size: number) {
    return Array.from({ length: size }, (_, i) =>
      available(`+9190000${String(i).padStart(5, '0')}`),
    );
  }

  it('refuses to rent more than 100 selected numbers in one go, in the bar and the dialog', async () => {
    searchParams.current = 'tab=available';
    respondWith({ availableRows: bigPool(101), balance: '1000000' });
    render(<PhoneNumbersPage />);
    await settle();

    fireEvent.click(screen.getByRole('checkbox', { name: /select all shown numbers/i }));
    const bar = screen.getByRole('region', { name: /selected numbers/i });
    expect(bar.textContent).toMatch(/You can rent up to 100 numbers at a time\./);

    fireEvent.click(screen.getByRole('button', { name: /rent selected \(101\)/i }));
    await settle();
    expect(screen.getByRole('button', { name: /^rent 101 numbers$/i }).hasAttribute('disabled')).toBe(true);
  });

  it('refuses to release more than 500 selected numbers in one go', async () => {
    const rows = Array.from({ length: 501 }, (_, i) => owned(`+9180000${String(i).padStart(5, '0')}`));
    respondWith({ ownedRows: rows });
    render(<PhoneNumbersPage />);
    await settle();

    fireEvent.click(screen.getByRole('checkbox', { name: /select all shown numbers/i }));
    expect(screen.getByRole('region', { name: /selected numbers/i }).textContent).toMatch(
      /You can release up to 500 numbers at a time\./,
    );
    fireEvent.click(screen.getByRole('button', { name: /release selected/i }));
    await settle();
    expect(screen.getByRole('button', { name: /^release 501 numbers$/i }).hasAttribute('disabled')).toBe(true);
  }, 20_000);

  it('counts ticked numbers a search hides', async () => {
    respondWith({ ownedRows: [owned('+919429390403'), owned('+918000000001')] });
    render(<PhoneNumbersPage />);
    await settle();

    fireEvent.click(screen.getByRole('checkbox', { name: /select all shown numbers/i }));
    fireEvent.change(screen.getByRole('searchbox', { name: /search your numbers/i }), {
      target: { value: '9429' },
    });
    expect(screen.getByRole('region', { name: /selected numbers/i }).textContent).toMatch(
      /2 selected \(1 hidden by search\)/,
    );
  });

  it('lists the numbers Rent several will take, in number order', async () => {
    searchParams.current = 'tab=available';
    respondWith({
      availableRows: [available('+919000000003'), available('+919000000001'), available('+919000000002')],
    });
    render(<PhoneNumbersPage />);
    await settle();

    fireEvent.click(screen.getByRole('button', { name: /rent several/i }));
    await settle();
    fireEvent.change(screen.getByRole('spinbutton', { name: /how many numbers/i }), {
      target: { value: '2' },
    });
    const list = screen.getByRole('list', { name: 'Numbers' });
    expect([...list.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      '+919000000001',
      '+919000000002',
    ]);
  });

  it('keeps the count dialog open after NOT_ENOUGH_NUMBERS and lowers its ceiling to what is left', async () => {
    const pool = [available('+919000000001'), available('+919000000002'), available('+919000000003')];
    searchParams.current = 'tab=available';
    respondWith({ availableRows: pool, balance: '5000' });
    render(<PhoneNumbersPage />);
    await settle();

    fireEvent.click(screen.getByRole('button', { name: /rent several/i }));
    await settle();
    fireEvent.change(screen.getByRole('spinbutton', { name: /how many numbers/i }), {
      target: { value: '3' },
    });

    answerAction(
      '/phone-numbers/rent',
      Promise.reject(new ApiError('NOT_ENOUGH_NUMBERS', 'short', 409, { available: 1 })),
    );
    // The refresh still shows three: the server's figure is what caps the field.
    respondWith({ availableRows: pool, balance: '5000' });
    fireEvent.click(screen.getByRole('button', { name: /^rent 3 numbers$/i }));
    await settle();

    expect(screen.queryByRole('dialog')).not.toBeNull();
    expect(screen.getByRole('spinbutton', { name: /how many numbers/i }).getAttribute('max')).toBe('1');
    expect(screen.queryByText('Enter a whole number from 1 to 1.')).not.toBeNull();
  });
});

describe('who uses a number', () => {
  const uses = [
    {
      campaign_id: 'c1',
      campaign_name: 'Diwali leads',
      campaign_status: 'RUNNING',
      role: 'outbound',
      agent_id: 'a1',
      agent_name: 'Priya',
    },
    {
      campaign_id: 'c2',
      campaign_name: 'Winback',
      campaign_status: 'DRAFT',
      role: 'inbound',
      agent_id: null,
      agent_name: null,
    },
  ];
  const used = owned('+919429390403', { used_by: uses });
  const unused = owned('+918000000001', { used_by: [] });

  function usedByCell(did: string) {
    const cell = screen.getByText(did, { exact: false }).closest('tr')?.querySelector('td:nth-child(4)');
    if (!cell) throw new Error(`no Used by cell for ${did}`);
    return cell;
  }

  it('shows each campaign with its status and agent, linking to the campaign', async () => {
    respondWith({ ownedRows: [used] });
    render(<PhoneNumbersPage />);
    await settle();

    const cell = usedByCell('+919429390403');
    const link = cell.querySelector('a[href="/campaigns/c1"]');
    expect(link?.textContent).toBe('Diwali leads');
    expect(cell.querySelector('a[href="/campaigns/c2"]')?.textContent).toBe('Winback');
    expect(cell.textContent).toMatch(/Priya/);
    expect(cell.textContent).toMatch(/Running/);
    expect(cell.textContent).toMatch(/Draft/);
    expect(cell.textContent).toMatch(/Inbound/);
    // The "·" between campaign and agent is punctuation for the eye only.
    const dot = [...cell.querySelectorAll('span')].find((span) => span.textContent === '·');
    expect(dot?.getAttribute('aria-hidden')).toBe('true');
  });

  it('shows a dash when nothing uses the number, and says so to a screen reader', async () => {
    respondWith({ ownedRows: [unused] });
    render(<PhoneNumbersPage />);
    await settle();

    const cell = usedByCell('+918000000001');
    const dash = [...cell.querySelectorAll('span')].find((span) => span.textContent === '—');
    expect(dash?.getAttribute('aria-hidden')).toBe('true');
    expect(cell.querySelector('.sr-only')?.textContent).toBe('Not used by any campaign');
  });

  it('shows a dash when the backend does not say, without calling the number unused', async () => {
    respondWith({ ownedRows: [owned('+917000000002')] });
    render(<PhoneNumbersPage />);
    await settle();

    const cell = usedByCell('+917000000002');
    const dash = [...cell.querySelectorAll('span')].find((span) => span.textContent === '—');
    expect(dash?.getAttribute('aria-hidden')).toBe('true');
    expect(cell.querySelector('.sr-only')?.textContent).toBe('Usage not reported');
  });

  it('says the search box also takes a campaign or agent, on this tab only', async () => {
    respondWith({ ownedRows: [used] });
    render(<PhoneNumbersPage />);
    await settle();

    const search = screen.getByRole('searchbox', { name: /search your numbers/i });
    expect(search.getAttribute('placeholder')).toBe('Search by number, campaign or agent');
    expect(search.getAttribute('inputmode')).toBe('search');
    cleanup();

    searchParams.current = 'tab=available';
    respondWith({});
    render(<PhoneNumbersPage />);
    await settle();

    const pool = screen.getByRole('searchbox', { name: /search available numbers/i });
    expect(pool.getAttribute('placeholder')).toBe('Search by number');
    expect(pool.getAttribute('inputmode')).toBe('tel');
  });

  it('sorts by the first campaign using the number, unused numbers last both ways', async () => {
    const a = owned('+919429390403', { used_by: [uses[1]] }); // Winback
    const b = owned('+918000000001', { used_by: [] });
    const c = owned('+917000000002', { used_by: [uses[0]] }); // Diwali leads
    respondWith({ ownedRows: [a, b, c] });
    render(<PhoneNumbersPage />);
    await settle();

    const shown = () =>
      screen
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.querySelector('td:nth-child(2)')?.textContent?.match(/\+\d+/)?.[0]);

    fireEvent.click(screen.getByRole('button', { name: /used by/i }));
    expect(shown()).toEqual(['+917000000002', '+919429390403', '+918000000001']);
    fireEvent.click(screen.getByRole('button', { name: /used by/i }));
    expect(shown()).toEqual(['+919429390403', '+917000000002', '+918000000001']);
  });

  it('finds a number by the campaign or agent using it', async () => {
    respondWith({ ownedRows: [used, unused] });
    render(<PhoneNumbersPage />);
    await settle();

    const search = screen.getByRole('searchbox', { name: /search your numbers/i });
    fireEvent.change(search, { target: { value: 'Winback' } });
    expect(screen.getAllByRole('row').slice(1)).toHaveLength(1);
    expect(screen.queryByText('+919429390403')).not.toBeNull();
    expect(screen.queryByText('+918000000001')).toBeNull();

    fireEvent.change(search, { target: { value: 'Priya' } });
    expect(screen.getAllByRole('row').slice(1)).toHaveLength(1);
    expect(screen.queryByText('+919429390403')).not.toBeNull();
    expect(screen.queryByText('+918000000001')).toBeNull();
  });

  it('warns which campaigns lose the number before a single release', async () => {
    respondWith({ ownedRows: [used] });
    render(<PhoneNumbersPage />);
    await settle();

    await openDialog(/^release$/i);
    const note = screen.getByRole('dialog').querySelector('[role="note"]');
    expect(note?.textContent).toBe('Used by Diwali leads and Winback. They will lose this number.');
    // A warning, not a gate.
    expect(screen.getByRole('button', { name: /release number/i }).hasAttribute('disabled')).toBe(false);
  });

  it('says how many selected numbers are in use before a bulk release', async () => {
    respondWith({ ownedRows: [used, unused] });
    render(<PhoneNumbersPage />);
    await settle();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select +919429390403' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select +918000000001' }));
    fireEvent.click(screen.getByRole('button', { name: /release selected/i }));
    await settle();

    const note = screen.getByRole('dialog').querySelector('[role="note"]');
    expect(note?.textContent).toBe('1 of 2 numbers is used by campaigns: Diwali leads and Winback.');
    expect(screen.getByRole('button', { name: /^release 2 numbers$/i }).hasAttribute('disabled')).toBe(false);
  });

  it('says "a campaign" when the selected numbers share one', async () => {
    const first = owned('+919429390403', { used_by: [uses[0]] });
    const second = owned('+918000000001', { used_by: [uses[0]] });
    respondWith({ ownedRows: [first, second] });
    render(<PhoneNumbersPage />);
    await settle();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select +919429390403' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select +918000000001' }));
    fireEvent.click(screen.getByRole('button', { name: /release selected/i }));
    await settle();

    const note = screen.getByRole('dialog').querySelector('[role="note"]');
    expect(note?.textContent).toBe('2 of 2 numbers are used by a campaign: Diwali leads.');
  });

  it('warns in the singular when one campaign loses the number', async () => {
    respondWith({ ownedRows: [owned('+919429390403', { used_by: [uses[0]] })] });
    render(<PhoneNumbersPage />);
    await settle();

    await openDialog(/^release$/i);
    const note = screen.getByRole('dialog').querySelector('[role="note"]');
    expect(note?.textContent).toBe('Used by Diwali leads. It will lose this number.');
  });

  it('keeps two campaigns that share a name apart', async () => {
    // Distinct by id, not by name: a workspace can have two "Diwali leads".
    const twin = { ...uses[0], campaign_id: 'c9' };
    respondWith({ ownedRows: [owned('+919429390403', { used_by: [uses[0], twin] })] });
    render(<PhoneNumbersPage />);
    await settle();

    await openDialog(/^release$/i);
    const note = screen.getByRole('dialog').querySelector('[role="note"]');
    expect(note?.textContent).toBe('Used by Diwali leads and Diwali leads. They will lose this number.');
  });

  it('shows no warning when nothing uses the number', async () => {
    respondWith({ ownedRows: [unused] });
    render(<PhoneNumbersPage />);
    await settle();

    await openDialog(/^release$/i);
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).not.toMatch(/used by/i);
    expect(dialog.querySelector('[role="note"]')).toBeNull();
  });
});

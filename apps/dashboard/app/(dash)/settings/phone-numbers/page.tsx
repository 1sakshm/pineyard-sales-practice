'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { useWorkspace } from '@/components/workspace-provider';
import { ApiError, useApi } from '@/lib/api';
import { routeNotServed, userMessage } from '@/lib/errors';
import { Button } from '@/components/ui/primitives';
import { toast } from '@/components/ui/toast';
import type {
  AvailablePhoneNumber,
  BulkReleaseResult,
  BulkRentResult,
  PhoneNumber,
  ReleasedPhoneNumber,
  WorkspaceBilling,
} from '@/lib/types';
import { OwnedTab } from './owned-tab';
import { AvailableTab, type RentRequest } from './available-tab';
import { ReleasedTab } from './released-tab';
import { RefusedError, countNumbers } from './table-parts';

/** A handful of DIDs for a toast, with the rest counted rather than listed. */
const NAMED_DIDS = 5;
function nameFew(dids: string[]): string {
  const shown = dids.slice(0, NAMED_DIDS).join(', ');
  const rest = dids.length - NAMED_DIDS;
  return rest > 0 ? `${shown} and ${rest} more` : shown;
}

/**
 * Phone numbers for the active workspace.
 *
 * Three views on `?tab=` — Your numbers, Get a number, Released — so each is
 * addressable and the back button behaves. MEMBERs read all three and act on
 * none — with no controls at all rather than
 * disabled ones, matching the agents surface: a greyed-out button promises a
 * capability that is coming, and this one is not.
 */

/** The refusal rethrown to the dialog, keeping the code and `details`. */
function refused(err: unknown, message: string): RefusedError {
  return err instanceof ApiError
    ? new RefusedError(message, err.code, err.details)
    : new RefusedError(message);
}

/** The bulk rent's refusals, with the specifics the backend sends in `details`. */
function rentManyOverrides(err: unknown): Record<string, string> {
  const details = (err instanceof ApiError ? err.details : undefined) as
    | { available?: unknown; required?: unknown; balance?: unknown }
    | undefined;

  const available = typeof details?.available === 'number' ? details.available : null;
  const required = typeof details?.required === 'string' ? details.required : null;
  const balance = typeof details?.balance === 'string' ? details.balance : null;

  return {
    PHONE_NUMBER_TAKEN: 'Some of those numbers were just taken. The list has been refreshed.',
    NOT_ENOUGH_NUMBERS:
      available === null
        ? 'There are not that many numbers available right now. The list has been refreshed.'
        : available === 0
          ? 'No numbers are available right now. The list has been refreshed.'
          : `Only ${countNumbers(available)} ${available === 1 ? 'is' : 'are'} available right now. The list has been refreshed.`,
    INSUFFICIENT_CREDITS:
      required !== null && balance !== null
        ? `Not enough credits: these numbers cost ${required} credits and the owner’s balance is ${balance}. Top up the workspace owner’s balance and try again.`
        : 'Not enough credits to rent these numbers. Top up the workspace owner’s balance and try again.',
  };
}

const TABS = [
  { key: 'owned', label: 'Your numbers' },
  { key: 'available', label: 'Get a number' },
  { key: 'released', label: 'Released' },
] as const;

type TabKey = (typeof TABS)[number]['key'];

function PhoneNumbersPage() {
  const { activeWorkspace } = useWorkspace();
  const api = useApi();
  const params = useSearchParams();

  const raw = params.get('tab');
  const tab: TabKey = raw === 'available' || raw === 'released' ? raw : 'owned';

  const [owned, setOwned] = useState<PhoneNumber[] | null>(null);
  const [available, setAvailable] = useState<AvailablePhoneNumber[] | null>(null);
  const [balance, setBalance] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // The Released list has its own lifecycle: it is asked for only while its
  // tab is open, and a failure there is not a failure of the other two.
  const [released, setReleased] = useState<ReleasedPhoneNumber[] | null>(null);
  const [releasedError, setReleasedError] = useState<string | null>(null);

  const workspaceId = activeWorkspace?.id;
  const isAdmin = activeWorkspace?.role === 'ADMIN';

  // Read at await boundaries so a request spanning a workspace switch can tell
  // it has been superseded. Switching workspaces does not navigate, so this
  // component is never unmounted by it and an effect cleanup flag alone would
  // not cover the action handlers.
  const activeWorkspaceRef = useRef(workspaceId);
  activeWorkspaceRef.current = workspaceId;

  const isCurrent = useCallback(() => activeWorkspaceRef.current === workspaceId, [workspaceId]);

  /**
   * `fresh` distinguishes the two reasons this runs.
   *
   * A first load or a retry has nothing on screen, so it shows the skeleton. A
   * refresh after renting or releasing has the whole list on screen already,
   * and replacing it with a skeleton for the length of a round trip reads as
   * the page resetting itself rather than as the row updating.
   */
  const load = useCallback(
    async (guard: () => boolean, { fresh = false }: { fresh?: boolean } = {}) => {
      if (!workspaceId) return;
      setError(null);
      if (fresh) setLoading(true);
      try {
        // The pool is readable by any member; billing is ADMIN-only, so a
        // MEMBER simply does not ask for it. Requesting it and swallowing the
        // 403 would put an expected failure in the console every load.
        //
        // Billing is settled separately from the two lists. Under `Promise.all`
        // a billing failure rejected the whole load, so a 500 there took the
        // entire page down for ADMINs — no numbers, no pool, no way to rent —
        // while MEMBERs, who never ask for it, saw the page working. It also
        // made the balance's own "could not be loaded" state unreachable: the
        // only way `balance` could be null was a MEMBER, who never sees it.
        const [ownedRows, availableRows] = await Promise.all([
          api<PhoneNumber[]>(`/api/workspaces/${workspaceId}/phone-numbers`),
          api<AvailablePhoneNumber[]>(`/api/workspaces/${workspaceId}/phone-numbers/available`),
        ]);

        const billing = isAdmin
          ? await api<WorkspaceBilling>(`/api/workspaces/${workspaceId}/billing?limit=1`).catch(
              () => null,
            )
          : null;

        if (!guard()) return;
        setOwned(ownedRows);
        setAvailable(availableRows);
        setBalance(billing?.balance ?? null);
      } catch (err) {
        if (guard()) setError(userMessage(err, 'Could not load phone numbers.'));
      } finally {
        if (guard()) setLoading(false);
      }
    },
    [api, workspaceId, isAdmin],
  );

  /**
   * Re-read every time the tab is opened, not once: a release made on Your
   * numbers a moment ago belongs at the top of this list. Rows already on
   * screen stay there while the re-read is out, as the other lists do.
   */
  const loadReleased = useCallback(
    async (guard: () => boolean) => {
      if (!workspaceId) return;
      setReleasedError(null);
      try {
        const rows = await api<ReleasedPhoneNumber[]>(
          `/api/workspaces/${workspaceId}/phone-numbers/released`,
        );
        if (guard()) setReleased(rows);
      } catch (err) {
        if (!guard()) return;
        setReleasedError(
          routeNotServed(err)
            ? 'Released numbers are not available on this server yet.'
            : userMessage(err, 'Could not load released numbers.'),
        );
      }
    },
    [api, workspaceId],
  );

  useEffect(() => {
    if (tab !== 'released') return;
    let active = true;
    void loadReleased(() => active && isCurrent());
    return () => {
      active = false;
    };
  }, [tab, loadReleased, isCurrent]);

  useEffect(() => {
    let active = true;
    setOwned(null);
    setAvailable(null);
    setBalance(null);
    setReleased(null);
    setReleasedError(null);
    void load(() => active && isCurrent(), { fresh: true });
    return () => {
      active = false;
    };
  }, [load, isCurrent]);

  /**
   * The outcome is reported by toast — a success once the dialog has closed,
   * a refusal as the danger toast carrying the server's sentence — rather
   * than by a notice under the tabs, which followed the reader across tabs
   * and went on describing the event minutes later.
   *
   * A refusal also rethrows, so the dialog can render the same failure where
   * the click happened: a toast can be missed, and a failure the reader never
   * sees is indistinguishable from one that silently succeeded.
   * `userMessage` resolves INSUFFICIENT_CREDITS and PHONE_NUMBER_TAKEN to
   * copy that names the next action — the one place a silent failure would be
   * most costly, since the reader cannot tell a refused charge from a
   * successful one by looking.
   */
  const act = async (path: string, success: string, failure: string) => {
    try {
      await api(path, { method: 'POST' });
    } catch (err) {
      // Refresh on the way out. Both failures worth naming here are failures
      // *because the list is stale* — PHONE_NUMBER_TAKEN literally tells the
      // reader to refresh it — and there was no way to: the tab links do not
      // remount this component, and "Try again" only exists inside the error
      // panel, which is not showing. So the row kept its Rent button and the
      // obvious next action was to click it again for the same 409.
      if (isCurrent()) void load(isCurrent);
      // `NOT_FOUND` is curated here rather than app-wide: on this surface it
      // means the release lost a race with the renewal sweep, and the reader
      // needs to know what became of their number. It means something else
      // everywhere else, so the sentence stays with the screen that means it.
      const message = userMessage(err, 'That did not work.', {
        NOT_FOUND: 'That number is no longer held by this workspace. The list has been refreshed.',
      });
      toast.danger(failure, message);
      throw new Error(message);
    }

    if (!isCurrent()) return;
    toast.success(success);
    await load(isCurrent);
  };

  /** The DID the reader knows a row by; the id itself when the row is not on screen. */
  const didOf = (id: string) => owned?.find((n) => n.id === id)?.did ?? id;

  /**
   * Release many at once. Each id is handled on its own by the backend, so a
   * 200 can carry failures: the toast says how many went and how many did not,
   * and the refresh shows which. Only a refusal of the whole request rethrows
   * into the dialog.
   */
  const releaseMany = async (ids: string[]) => {
    let result: BulkReleaseResult;
    try {
      result = await api<BulkReleaseResult>(`/api/workspaces/${workspaceId}/phone-numbers/release`, {
        method: 'POST',
        body: { ids },
      });
    } catch (err) {
      if (isCurrent()) void load(isCurrent);
      const message = userMessage(err, 'That did not work.');
      toast.danger('Could not release those numbers', message);
      throw refused(err, message);
    }

    if (!isCurrent()) return;
    const released = result.released?.length ?? 0;
    const failures = result.failed ?? [];
    const failed = failures.length;
    // NOT_FOUND means the number was already gone (another tab, the renewal
    // sweep). Anything else means the backend could not let go of it: it is
    // still held and still billing, so it must not be reported as gone.
    const gone = failures.filter((f) => f.code === 'NOT_FOUND').length;
    const stuck = failures.filter((f) => f.code !== 'NOT_FOUND').map((f) => didOf(f.id));
    const notes: string[] = [];
    if (gone > 0) {
      notes.push(`${gone} could not be released. They may no longer be held by this workspace.`);
    }
    if (stuck.length > 0) {
      notes.push(
        `${stuck.length} could not be released and ${stuck.length === 1 ? 'is' : 'are'} still held: ${nameFew(stuck)}. Try again.`,
      );
    }
    const failedNote = notes.length > 0 ? notes.join(' ') : undefined;

    if (released === 0 && failed > 0) {
      toast.danger('Could not release those numbers', failedNote);
    } else {
      toast.success(`Released ${countNumbers(released)}`, failedNote);
    }
    await load(isCurrent);
  };

  /**
   * Rent many at once — chosen ids, or the first N of the pool. All or nothing
   * on the backend, so a failure means nothing was charged, and each refusal
   * names what changed: the list moved under the reader (refreshed here), the
   * pool is smaller than asked, or the owner's balance is short — with the
   * figures from `details`, because "not enough" alone does not say by how much.
   */
  const rentMany = async (request: RentRequest) => {
    let result: BulkRentResult;
    try {
      result = await api<BulkRentResult>(`/api/workspaces/${workspaceId}/phone-numbers/rent`, {
        method: 'POST',
        body: request,
      });
    } catch (err) {
      if (isCurrent()) void load(isCurrent);
      const message = userMessage(err, 'That did not work.', rentManyOverrides(err));
      toast.danger('Could not rent those numbers', message);
      throw refused(err, message);
    }

    if (!isCurrent()) return;
    const rented = result.rented?.length ?? 0;
    toast.success(
      `Rented ${countNumbers(rented)}`,
      result.total_credits
        ? `${result.total_credits} credits were charged to the owner’s balance.`
        : undefined,
    );
    await load(isCurrent);
  };

  if (!activeWorkspace) return null;

  return (
    <div className="px-8 py-7">
      <header className="mb-6">
        <h1 className="text-[17px] font-semibold tracking-[-0.01em]">Phone numbers</h1>
        <p className="mt-1 max-w-[62ch] text-[13px] text-[var(--text-muted)]">
          Numbers rented to this workspace. Rental is billed monthly to the
          workspace owner’s credit balance.
          {!isAdmin ? ' Renting and releasing are admin actions.' : ''}
        </p>
      </header>

      <nav className="mb-5 flex gap-1 border-b border-[var(--border)]">
        {TABS.map(({ key, label }) => (
          <Link
            key={key}
            href={`/settings/phone-numbers?tab=${key}`}
            aria-current={tab === key ? 'page' : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-[13.5px] transition-colors ${
              tab === key
                ? 'border-[var(--accent)] font-medium text-[var(--text)]'
                : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            {label}
          </Link>
        ))}
      </nav>

      {tab === 'released' ? (
        released === null && releasedError ? (
          <div className="rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-8 text-center">
            <p className="text-[13.5px] font-medium">Could not load released numbers</p>
            <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">
              {releasedError}
            </p>
            <Button className="mt-4" onClick={() => void loadReleased(isCurrent)}>
              Try again
            </Button>
          </div>
        ) : released === null ? (
          <p className="flex items-center gap-2 text-[13px] text-[var(--text-muted)]">
            <Loader2 size={14} className="animate-spin" /> Loading released numbers…
          </p>
        ) : (
          <>
            {/* A failed re-read keeps the list it has and says it may be
                behind, rather than replacing rows that were nearly right. */}
            {releasedError ? (
              <p role="alert" className="mb-3 text-[12.5px] text-[var(--danger)]">
                Could not refresh this list: {releasedError}
              </p>
            ) : null}
            <ReleasedTab rows={released} />
          </>
        )
      ) : null}

      {tab !== 'released' && loading ? (
        <p className="flex items-center gap-2 text-[13px] text-[var(--text-muted)]">
          <Loader2 size={14} className="animate-spin" /> Loading phone numbers…
        </p>
      ) : null}

      {/* A failed request and an empty pool are different facts, so they never
          share a rendering — one is retryable, the other is not. */}
      {tab !== 'released' && !loading && error ? (
        <div className="rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-8 text-center">
          <p className="text-[13.5px] font-medium">Could not load phone numbers</p>
          <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">{error}</p>
          <Button className="mt-4" onClick={() => void load(isCurrent, { fresh: true })}>
            Try again
          </Button>
        </div>
      ) : null}

      {tab !== 'released' && !loading && !error && owned && available ? (
        tab === 'owned' ? (
          <OwnedTab
            numbers={owned}
            isAdmin={Boolean(isAdmin)}
            onRelease={(number) =>
              act(
                `/api/workspaces/${workspaceId}/phone-numbers/${number.id}/release`,
                `${number.did} was released back to the pool.`,
                'Could not release that number',
              )
            }
            onReleaseMany={releaseMany}
          />
        ) : (
          <AvailableTab
            numbers={available}
            isAdmin={Boolean(isAdmin)}
            balance={balance}
            onRent={(number) =>
              act(
                `/api/workspaces/${workspaceId}/phone-numbers/${number.id}/rent`,
                `${number.did} is now rented to this workspace.`,
                'Could not rent that number',
              )
            }
            onRentMany={rentMany}
          />
        )
      ) : null}
    </div>
  );
}

/** `useSearchParams` needs a Suspense boundary to keep the route statically
 *  renderable; without one the whole page opts into dynamic rendering. */
export default function Page() {
  return (
    <Suspense fallback={null}>
      <PhoneNumbersPage />
    </Suspense>
  );
}

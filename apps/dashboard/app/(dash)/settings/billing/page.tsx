'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useWorkspace } from '@/components/workspace-provider';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import type { PhoneNumber, TransactionPage, WorkspaceBilling, WorkspacePlan } from '@/lib/types';
import { BalanceCard } from './balance-card';
import { PlanCard } from './plan-card';
import { UpcomingCharges } from './upcoming-charges';
import { TransactionsTable, TYPES, type Filters } from './transactions-table';

/**
 * The copy for the one backend refusal this page can provoke.
 *
 * `VALIDATION_ERROR` is not in the shared map — it means something different
 * everywhere — so without this the reader got the generic fallback for a
 * mistake they can fix in one click. The range picker cannot produce a
 * backwards range, so this covers a hand-typed URL rather than the picker.
 */
const HISTORY_ERRORS = {
  VALIDATION_ERROR:
    'Those filters are not a range we can read. Clear them and pick the dates again.',
};

/**
 * Billing for the active workspace. ADMIN only.
 *
 * **There is no checkout in this wave.** Credits enter the system through an
 * Pineyard staff grant, so this page reports a balance, what is about to be charged
 * against it, and what already was — with a way to ask for more and no
 * purchase control of any kind, not even a disabled one.
 *
 * **Two loads, deliberately separate.** The summary (balance + projection) and
 * the workspace's numbers settle together and are read once; the transaction
 * page re-reads on every filter and page change. Sharing one request would
 * make a history failure blank the balance card — the failure the phone-numbers
 * page already had to unpick when billing shared a `Promise.all` with the
 * number lists — and would refetch the balance on every keystroke of a date
 * filter.
 *
 * The gate here is UX. Every route this page calls is ADMIN at the backend and
 * answers a MEMBER with 403; a MEMBER who types the URL is told so rather than
 * being left on a spinner or shown an error they cannot act on.
 */

function readFilters(params: URLSearchParams): Filters {
  const page = Number(params.get('page'));

  // A type the select has no option for would leave the control blank while
  // the URL claimed a filter was applied, and the backend would 400 the
  // request behind it. Treated as no filter, the same way a bad `page` is
  // treated as the first one.
  const type = params.get('type') ?? '';

  return {
    type: TYPES.some((option) => option.value === type) ? type : '',
    from: params.get('from') ?? '',
    to: params.get('to') ?? '',
    // A page that is not a whole number at least 1 is treated as the first
    // one. The backend refuses it outright; there is no reason to make a
    // mistyped URL a dead end on a read-only page.
    page: Number.isInteger(page) && page >= 1 ? page : 1,
  };
}

function transactionQuery({ type, from, to, page }: Filters): string {
  const query = new URLSearchParams();
  if (type) query.set('type', type);
  if (from) query.set('from', from);
  if (to) query.set('to', to);
  if (page > 1) query.set('page', String(page));

  const suffix = query.toString();
  return suffix ? `?${suffix}` : '';
}

function BillingPage() {
  const { activeWorkspace } = useWorkspace();
  const api = useApi();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  const filters = readFilters(params);
  const query = transactionQuery(filters);

  const [billing, setBilling] = useState<WorkspaceBilling | null>(null);
  const [numbers, setNumbers] = useState<PhoneNumber[] | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const [plan, setPlan] = useState<WorkspacePlan | null>(null);
  const [planLoading, setPlanLoading] = useState(true);
  const [planError, setPlanError] = useState<string | null>(null);

  const [transactions, setTransactions] = useState<TransactionPage | null>(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const workspaceId = activeWorkspace?.id;
  const isAdmin = activeWorkspace?.role === 'ADMIN';

  // Read at await boundaries so a request spanning a workspace switch can tell
  // it has been superseded. Switching does not navigate, so this component is
  // never unmounted by it and an effect cleanup flag alone would not cover it.
  const activeWorkspaceRef = useRef(workspaceId);
  activeWorkspaceRef.current = workspaceId;

  const isCurrent = useCallback(() => activeWorkspaceRef.current === workspaceId, [workspaceId]);

  const loadSummary = useCallback(
    async (guard: () => boolean) => {
      if (!workspaceId || !isAdmin) return;
      setSummaryLoading(true);
      setSummaryError(null);
      try {
        // `?limit=1` because this page reads the balance and the projection off
        // this route and never its superseded `ledger` — asking for a page of
        // rows nothing renders would be a query run for nothing.
        const [summary, held] = await Promise.all([
          api<WorkspaceBilling>(`/api/workspaces/${workspaceId}/billing?limit=1`),
          api<PhoneNumber[]>(`/api/workspaces/${workspaceId}/phone-numbers`),
        ]);

        if (!guard()) return;
        setBilling(summary);
        setNumbers(held);
      } catch (err) {
        if (guard()) setSummaryError(userMessage(err, 'Could not load the balance.'));
      } finally {
        if (guard()) setSummaryLoading(false);
      }
    },
    [api, workspaceId, isAdmin],
  );

  /**
   * The plan, on its own request.
   *
   * Deliberately not folded into `loadSummary`. The balance and the projection
   * are the page's subject; a plan lookup that fails must not blank them —
   * which is the same failure splitting the ledger onto its own route already
   * exists to prevent. It is read once per page load and never re-read on a
   * filter change, so it does not belong with the history either.
   */
  const loadPlan = useCallback(
    async (guard: () => boolean) => {
      if (!workspaceId || !isAdmin) return;
      setPlanLoading(true);
      setPlanError(null);
      try {
        const next = await api<WorkspacePlan>(`/api/workspaces/${workspaceId}/billing/plan`);

        if (!guard()) return;
        setPlan(next);
      } catch (err) {
        if (guard()) setPlanError(userMessage(err, 'Could not load your plan.'));
      } finally {
        if (guard()) setPlanLoading(false);
      }
    },
    [api, workspaceId, isAdmin],
  );

  const loadHistory = useCallback(
    async (guard: () => boolean) => {
      if (!workspaceId || !isAdmin) return;
      setHistoryLoading(true);
      setHistoryError(null);
      try {
        const page = await api<TransactionPage>(
          `/api/workspaces/${workspaceId}/billing/transactions${query}`,
        );

        if (!guard()) return;
        setTransactions(page);
      } catch (err) {
        if (guard()) {
          setHistoryError(userMessage(err, 'Could not load transactions.', HISTORY_ERRORS));
        }
      } finally {
        if (guard()) setHistoryLoading(false);
      }
    },
    [api, workspaceId, isAdmin, query],
  );

  useEffect(() => {
    let active = true;
    setBilling(null);
    setNumbers(null);
    void loadSummary(() => active && isCurrent());
    return () => {
      active = false;
    };
  }, [loadSummary, isCurrent]);

  useEffect(() => {
    let active = true;
    setPlan(null);
    void loadPlan(() => active && isCurrent());
    return () => {
      active = false;
    };
  }, [loadPlan, isCurrent]);

  // The rows belong to a workspace. Keeping them through a filter or page
  // change is what stops the table flickering; keeping them through a
  // workspace switch would show one workspace's history under another's name.
  useEffect(() => {
    setTransactions(null);
  }, [workspaceId]);

  useEffect(() => {
    let active = true;
    // Deliberately NOT cleared here. Blanking the page replaced the table and
    // its pagination controls with a one-line spinner on every page step, so
    // the Next button moved out from under the cursor mid-click. The table
    // stays put and dims; `historyLoading` is what the panel renders from, and
    // a stale page under a spinner is what every other list on this dashboard
    // shows. It is cleared on a workspace switch below, where the rows really
    // do belong to somebody else.
    void loadHistory(() => active && isCurrent());
    return () => {
      active = false;
    };
  }, [loadHistory, isCurrent]);

  /**
   * Filters live in the URL, so a filtered view is addressable and the back
   * button behaves — the pattern the tabs on the other settings pages use.
   *
   * `replace`, not `push`: adjusting a filter is refining one view rather than
   * moving to another, and pushing would make Back walk through every
   * intermediate selection.
   */
  const applyFilters = (next: Partial<Omit<Filters, 'page'>>) => {
    const merged = { ...filters, ...next };
    const query = new URLSearchParams();
    if (merged.type) query.set('type', merged.type);
    if (merged.from) query.set('from', merged.from);
    if (merged.to) query.set('to', merged.to);
    // Deliberately no `page`: page 4 of the old result set names nothing in the
    // new one, so a filter change always lands on the first page.
    const suffix = query.toString();
    router.replace(suffix ? `${pathname}?${suffix}` : pathname);
  };

  const goToPage = (page: number) => {
    const query = new URLSearchParams();
    if (filters.type) query.set('type', filters.type);
    if (filters.from) query.set('from', filters.from);
    if (filters.to) query.set('to', filters.to);
    if (page > 1) query.set('page', String(page));
    const suffix = query.toString();
    router.replace(suffix ? `${pathname}?${suffix}` : pathname);
  };

  if (!activeWorkspace) return null;

  if (!isAdmin) {
    return (
      <div className="px-8 py-7">
        <h1 className="text-[17px] font-semibold tracking-[-0.01em]">Billing</h1>
        <p className="mt-2 max-w-[62ch] text-[13px] text-[var(--text-muted)]">
          Billing is managed by workspace admins. Ask an admin or the workspace
          owner if you need the balance or a copy of the history.
        </p>
      </div>
    );
  }

  return (
    <div className="px-8 py-7">
      <header className="mb-6">
        <h1 className="text-[17px] font-semibold tracking-[-0.01em]">Billing</h1>
        <p className="mt-1 max-w-[62ch] text-[13px] text-[var(--text-muted)]">
          Credits pay for the phone numbers this workspace rents. They are added
          by the Pineyard team — there is nothing to buy here.
        </p>
      </header>

      <div className="flex flex-col gap-7">
        <BalanceCard
          balance={billing?.balance ?? null}
          loading={summaryLoading}
          error={summaryError}
          onRetry={() => {
            // Cleared before the retry, so a second failure cannot leave the
            // previous balance and its shortfall alert sitting above the error
            // that says we could not read them.
            setBilling(null);
            setNumbers(null);
            void loadSummary(isCurrent);
          }}
        />

        <UpcomingCharges
          numbers={numbers}
          upcoming={billing?.upcoming ?? null}
          loading={summaryLoading}
          error={summaryError}
        />

        <PlanCard
          plan={plan}
          loading={planLoading}
          error={planError}
          onRetry={() => {
            setPlan(null);
            void loadPlan(isCurrent);
          }}
        />

        <TransactionsTable
          page={transactions}
          filters={filters}
          loading={historyLoading}
          error={historyError}
          onFilterChange={applyFilters}
          onPageChange={goToPage}
          onRetry={() => void loadHistory(isCurrent)}
        />
      </div>
    </div>
  );
}

/** `useSearchParams` needs a Suspense boundary to keep the route statically
 *  renderable; without one the whole page opts into dynamic rendering. */
export default function Page() {
  return (
    <Suspense fallback={null}>
      <BillingPage />
    </Suspense>
  );
}

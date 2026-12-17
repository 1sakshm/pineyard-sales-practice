'use client';

import { Suspense } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Panel, PanelHeader } from '@/components/agents/panel';
import { EmptyState, SkeletonRows } from '@/components/evals/states';
import { useLoad } from '@/components/evals/use-load';
import { Button, Select } from '@/components/ui/primitives';
import { AgreementStrip } from '@/components/practice-admin/agreement';
import { PracticeCallsTable } from '@/components/practice-admin/calls-table';
import { FilterBar, usePracticeFilters } from '@/components/practice-admin/filters';
import { TilesSkeleton } from '@/components/practice-admin/report-bits';
import { PracticeLoadError } from '@/components/practice-admin/states';
import { REVIEW_REASON_LABEL } from '@/lib/practice/calls';
import { usePracticeApi } from '@/lib/practice/api';
import type { Agreement, ReviewList, ReviewReason } from '@/lib/practice/types';

/**
 * The calls waiting for a lead's eye (bigger bet "Needs review"): a big jump
 * from the rep's usual score, a perfect score on a short call, a call where
 * most points did not apply, or one the rep reported a problem with. Newest
 * first. Opening a call and marking it reviewed (or changing an answer) takes
 * it off the list.
 *
 * Above it, how often leads agree with the AI — the PRD's success metric —
 * over the window in the filter.
 */

const LIMIT = 50;
const REASONS = Object.keys(REVIEW_REASON_LABEL) as ReviewReason[];

function ReviewBody() {
  const api = usePracticeApi();
  const { filters, update, goToPage } = usePracticeFilters();
  const page = Math.max(1, Math.min(200, Number(filters.params.get('page')) || 1));
  const rawReason = filters.params.get('reason') ?? '';
  const reason = (REASONS as string[]).includes(rawReason) ? (rawReason as ReviewReason) : undefined;

  const agreement = useLoad<Agreement>(api.workspaceId ? `practice-agreement|${api.workspaceId}|${filters.key}` : null, () =>
    api.agreement(filters.query),
  );
  const queue = useLoad<ReviewList>(
    api.workspaceId ? `practice-review|${api.workspaceId}|${reason ?? ''}|${page}` : null,
    () => api.reviewQueue({ page, limit: LIMIT, ...(reason ? { reason } : {}) }),
  );
  const data = queue.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / LIMIT)) : 1;

  return (
    <div className="flex flex-col gap-5">
      <FilterBar filters={filters} update={update} showPersona={false} showDifficulty={false} showAgent={false}>
        <label className="flex flex-col gap-1 text-[12px] font-medium text-[var(--text-muted)]">
          Why it needs review
          <Select value={reason ?? ''} onChange={(event) => update({ reason: event.target.value })} className="w-[240px]">
            <option value="">Any reason</option>
            {REASONS.map((r) => (
              <option key={r} value={r}>
                {REVIEW_REASON_LABEL[r]}
              </option>
            ))}
          </Select>
        </label>
      </FilterBar>

      <section aria-label="Agreement with the AI">
        {agreement.error ? (
          <PracticeLoadError error={agreement.error} what="agreement" onRetry={agreement.reload} />
        ) : agreement.loading || !agreement.data ? (
          <TilesSkeleton count={4} label="Loading agreement" />
        ) : (
          <AgreementStrip agreement={agreement.data} />
        )}
        <p className="mt-1.5 text-[12px] text-[var(--text-faint)]">
          Agreement counts the answers on calls you reviewed in this range: left alone is agreement, changed is not. The date
          range applies to agreement only; the queue below lists every call waiting.
        </p>
      </section>

      <Panel>
        <PanelHeader title="Waiting for review" meta={data ? `${data.total.toLocaleString()}` : undefined} />
        {queue.error ? (
          <PracticeLoadError error={queue.error} what="the review queue" onRetry={queue.reload} />
        ) : queue.loading || !data ? (
          <SkeletonRows rows={5} label="Loading the review queue" />
        ) : data.total === 0 ? (
          <EmptyState icon={CheckCircle2} title={reason ? 'Nothing waiting for this reason' : 'Nothing waiting for review'}>
            Calls land here when a score looks unusual or a rep reports a problem.
          </EmptyState>
        ) : data.items.length === 0 ? (
          <EmptyState
            icon={CheckCircle2}
            title="No calls on this page"
            action={<Button onClick={() => goToPage(1)}>Back to page 1</Button>}
          />
        ) : (
          <>
            <PracticeCallsTable
              rows={data.items}
              label="Calls waiting for review"
              workspaceId={api.workspaceId ?? ''}
              linkSearch="?review=needs"
            />
            {pages > 1 ? (
              <div className="flex items-center justify-between px-4 py-3 text-[12.5px] text-[var(--text-muted)]">
                <span role="status">
                  Page {page} of {pages}
                </span>
                <span className="flex gap-2">
                  <Button disabled={page <= 1} onClick={() => goToPage(page - 1)}>
                    Previous page
                  </Button>
                  <Button disabled={page >= pages} onClick={() => goToPage(page + 1)}>
                    Next page
                  </Button>
                </span>
              </div>
            ) : null}
          </>
        )}
      </Panel>
    </div>
  );
}

export default function ReviewPage() {
  return (
    <Suspense fallback={<SkeletonRows rows={6} label="Loading the review queue" />}>
      <ReviewBody />
    </Suspense>
  );
}

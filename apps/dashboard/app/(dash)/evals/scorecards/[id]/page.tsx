'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { ScorecardBuilder } from '@/components/evals/scorecard-builder';
import { useWorkspaceAgents } from '@/components/evals/use-references';
import { useLoad } from '@/components/evals/use-load';
import { LoadError, Skeleton } from '@/components/evals/states';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { toast } from '@/components/ui/toast';
import { ApiError } from '@/lib/api';
import { useCanManageEvals, useEvalsApi } from '@/lib/evals/api';
import { userMessage } from '@/lib/errors';
import type { Scorecard } from '@/lib/evals/types';

export default function ScorecardPage() {
  const evals = useEvalsApi();
  const agents = useWorkspaceAgents();
  const canManage = useCanManageEvals();
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;

  const key = evals.workspaceId && id ? `scorecard|${evals.workspaceId}|${id}` : null;
  const card = useLoad<Scorecard>(key, () => evals.getScorecard(id));

  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const back = (
    <Link
      href="/evals/scorecards"
      className="inline-flex items-center gap-1.5 text-[12.5px] text-[var(--text-muted)] hover:text-[var(--text)]"
    >
      <ArrowLeft size={14} aria-hidden />
      Scorecards
    </Link>
  );

  if (card.error instanceof ApiError && card.error.status === 404) {
    return (
      <div>
        {back}
        <div className="mt-6 rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] px-5 py-12 text-center">
          <p className="text-[13.5px] font-medium">That scorecard is not in this workspace</p>
          <p className="mx-auto mt-1 max-w-[48ch] text-[13px] text-[var(--text-muted)]">
            It may have been deleted, or the link belongs to another workspace.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div>
      {back}
      {card.error ? (
        <div className="mt-4">
          <LoadError error={card.error} what="this scorecard" onRetry={card.reload} />
        </div>
      ) : card.loading || !card.data ? (
        <div role="status" aria-label="Loading the scorecard" className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
          <Skeleton className="h-[480px] rounded-[var(--radius-lg)]" />
          <Skeleton className="h-[260px] rounded-[var(--radius-lg)]" />
        </div>
      ) : (
        <>
          <div className="mt-3 mb-4 flex flex-wrap items-baseline gap-x-3">
            <h2 className="text-[17px] font-semibold tracking-[-0.01em]">{card.data.name}</h2>
            {card.data.evaluation_count ? (
              <Link
                href={`/evals/calls?scorecard=${encodeURIComponent(card.data.id)}`}
                className="text-[12.5px] text-[var(--accent)] hover:underline"
              >
                {card.data.evaluation_count.toLocaleString()} calls scored
              </Link>
            ) : null}
          </div>
          <ScorecardBuilder
            key={`${card.data.id}|${card.data.updated_at}`}
            initial={card.data}
            agents={agents.data}
            agentsError={Boolean(agents.error)}
            canEdit={canManage}
            saveLabel="Save changes"
            onSave={async (input) => {
              try {
                const saved = await evals.updateScorecard(card.data!.id, input);
                card.set(saved);
                toast.success('Scorecard saved', 'New calls are scored with these questions.');
              } catch (err) {
                throw new Error(
                  userMessage(err, 'The scorecard could not be saved.', {
                    DUPLICATE_NAME: 'A scorecard with that name already exists. Choose another.',
                    NAME_TAKEN: 'A scorecard with that name already exists. Choose another.',
                  }),
                );
              }
            }}
            footer={
              <button
                type="button"
                onClick={() => {
                  setDeleteError(null);
                  setConfirming(true);
                }}
                className="mt-2 w-full rounded-[var(--radius)] px-3 py-2 text-[12.5px] text-[var(--danger)] hover:bg-[var(--surface-hover)]"
              >
                Delete scorecard
              </button>
            }
          />
        </>
      )}

      {confirming && card.data ? (
        <ConfirmDialog
          title={`Delete “${card.data.name}”?`}
          confirmLabel="Delete scorecard"
          tone="danger"
          busy={deleting}
          error={deleteError}
          onCancel={() => setConfirming(false)}
          onConfirm={async () => {
            setDeleting(true);
            setDeleteError(null);
            try {
              await evals.deleteScorecard(card.data!.id);
              toast.success('Scorecard deleted');
              router.push('/evals/scorecards');
            } catch (err) {
              setDeleteError(userMessage(err, 'The scorecard could not be deleted.'));
              setDeleting(false);
            }
          }}
        >
          <p>
            Its questions and every score it produced are removed, including reviewers&rsquo; changes.
            New calls by its agents stop being scored. This cannot be undone.
          </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

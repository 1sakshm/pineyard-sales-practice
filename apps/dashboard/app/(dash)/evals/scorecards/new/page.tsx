'use client';

import { Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { ScorecardBuilder, type BuilderInitial } from '@/components/evals/scorecard-builder';
import { useWorkspaceAgents } from '@/components/evals/use-references';
import { TabError } from '@/components/agents/tab-state';
import { toast } from '@/components/ui/toast';
import { useCanManageEvals, useEvalsApi } from '@/lib/evals/api';
import { userMessage } from '@/lib/errors';
import { TEMPLATES } from '@/lib/evals/templates';

const BLANK: BuilderInitial = {
  name: '',
  description: null,
  pass_score: 70,
  sections: [
    { name: 'Opening', criteria: [{ key: '', question: '', type: 'yes_no', weight: 10, fatal: false }] },
  ],
  agent_ids: [],
};

function NewScorecardInner() {
  const evals = useEvalsApi();
  const agents = useWorkspaceAgents();
  const canManage = useCanManageEvals();
  const router = useRouter();
  const params = useSearchParams();

  const template = TEMPLATES.find((t) => t.id === params?.get('template'));
  const initial: BuilderInitial = template
    ? {
        name: template.name,
        description: template.description,
        pass_score: template.pass_score,
        sections: template.sections,
        agent_ids: [],
      }
    : BLANK;

  return (
    <div>
      <Link
        href="/evals/scorecards"
        className="inline-flex items-center gap-1.5 text-[12.5px] text-[var(--text-muted)] hover:text-[var(--text)]"
      >
        <ArrowLeft size={14} aria-hidden />
        Scorecards
      </Link>
      <h2 className="mt-3 mb-4 text-[17px] font-semibold tracking-[-0.01em]">
        {template ? `New scorecard from “${template.name}”` : 'New scorecard'}
      </h2>

      {canManage ? (
        <ScorecardBuilder
          key={template?.id ?? 'blank'}
          initial={initial}
          agents={agents.data}
          agentsError={Boolean(agents.error)}
          canEdit
          saveLabel="Create scorecard"
          onSave={async (input) => {
            try {
              const created = await evals.createScorecard(input);
              toast.success('Scorecard created', input.agent_ids?.length ? 'New calls by its agents will be scored.' : undefined);
              router.push(`/evals/scorecards/${encodeURIComponent(created.id)}`);
            } catch (err) {
              throw new Error(
                userMessage(err, 'The scorecard could not be created.', {
                  DUPLICATE_NAME: 'A scorecard with that name already exists. Choose another.',
                  NAME_TAKEN: 'A scorecard with that name already exists. Choose another.',
                }),
              );
            }
          }}
        />
      ) : (
        <TabError
          title="Only admins can create scorecards"
          message="Ask a workspace admin to set up a scorecard. You can read every scorecard and scored call."
        />
      )}
    </div>
  );
}

export default function NewScorecardPage() {
  return (
    <Suspense fallback={null}>
      <NewScorecardInner />
    </Suspense>
  );
}

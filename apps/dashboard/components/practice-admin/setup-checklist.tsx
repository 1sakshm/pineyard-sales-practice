'use client';

import { useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Circle } from 'lucide-react';
import { Panel, PanelHeader } from '@/components/agents/panel';
import { practicePath } from '@/lib/practice/api';
import { DIFFICULTIES, DIFFICULTY_LABEL, formatDate } from '@/lib/practice/format';
import type { PracticeContext } from '@/lib/practice/types';
import { CopyAppLinkButton } from './copy-app-link';

export interface ChecklistStep {
  key: string;
  title: string;
  done: boolean;
  detail: string;
  href?: string;
  action?: string;
}

/**
 * The five steps from an empty workspace to a team that practises, each
 * ticked from live data (`context.setup`), never from what the lead clicked:
 * a persona added, one published at every difficulty, reps added, a rep
 * signed in (the app link reached them), the first call in.
 */
export function checklistSteps(context: Pick<PracticeContext, 'setup'>, workspaceId: string): ChecklistStep[] {
  const setup = context.setup;
  const missing = DIFFICULTIES.filter((d) => (setup.publishedByDifficulty?.[d] ?? 0) === 0);
  return [
    {
      key: 'persona',
      title: 'Add a persona',
      done: setup.personas > 0,
      detail:
        setup.personas > 0
          ? `${setup.personas} ${setup.personas === 1 ? 'persona' : 'personas'} so far.`
          : 'Copy a ready-made customer from the library, or build your own.',
      href: practicePath(workspaceId, 'personas/new'),
      action: 'Add a persona',
    },
    {
      key: 'publish',
      title: 'Publish an Easy, a Medium and a Hard persona',
      done: missing.length === 0,
      detail:
        missing.length === 0
          ? 'Reps can practise at every difficulty.'
          : `Still to publish: ${missing.map((d) => DIFFICULTY_LABEL[d]).join(', ')}. Reps only see published personas.`,
      href: practicePath(workspaceId, 'personas'),
      action: 'Open personas',
    },
    {
      key: 'reps',
      title: 'Add your reps',
      done: setup.agents > 0,
      detail:
        setup.agents > 0
          ? `${setup.agents} ${setup.agents === 1 ? 'rep' : 'reps'} on the team.`
          : 'Paste their emails or upload a CSV. Each gets an invite to the practice app.',
      href: practicePath(workspaceId, 'agents'),
      action: 'Add reps',
    },
    {
      key: 'signin',
      title: 'Share the practice app link',
      done: setup.agentsSignedIn > 0,
      detail:
        setup.agentsSignedIn > 0
          ? `${setup.agentsSignedIn} of ${setup.agents} ${setup.agents === 1 ? 'rep has' : 'reps have'} signed in.`
          : 'Nobody has signed in yet. Send the link to the team as well as the invite emails.',
    },
    {
      key: 'call',
      title: 'First practice call',
      done: setup.firstCallAt !== null,
      detail: setup.firstCallAt ? `The first call came in on ${formatDate(setup.firstCallAt)}.` : 'Waiting for the first rep to call a persona.',
    },
  ];
}

const hiddenKey = (workspaceId: string) => `pineyard:practice-checklist-hidden:${workspaceId}`;

function readHidden(workspaceId: string): boolean {
  try {
    return window.localStorage.getItem(hiddenKey(workspaceId)) === '1';
  } catch {
    return false;
  }
}

/**
 * The setup checklist, in place of an Overview of zeros. Gone for good once
 * every step is done; the lead may also hide it earlier (remembered in this
 * browser), and it comes back on its own if they never finished — a hidden
 * checklist on a team that never got going would hide why the page is empty.
 */
export function SetupChecklist({
  context,
  workspaceId,
  appUrl,
}: {
  context: Pick<PracticeContext, 'setup'>;
  workspaceId: string;
  appUrl: string | null;
}) {
  const steps = checklistSteps(context, workspaceId);
  const done = steps.filter((s) => s.done).length;
  const [hidden, setHidden] = useState(() => readHidden(workspaceId));
  if (done === steps.length || !context.setup) return null;
  if (hidden && context.setup.firstCallAt) return null;

  const hide = () => {
    try {
      window.localStorage.setItem(hiddenKey(workspaceId), '1');
    } catch {
      // Blocked storage: hidden for this visit only.
    }
    setHidden(true);
  };

  if (hidden) {
    return (
      <p className="text-[12.5px] text-[var(--text-muted)]">
        Setup: {done} of {steps.length} steps done.{' '}
        <button
          type="button"
          className="font-medium text-[var(--accent)] hover:underline"
          onClick={() => {
            try {
              window.localStorage.removeItem(hiddenKey(workspaceId));
            } catch {
              // ignore
            }
            setHidden(false);
          }}
        >
          Show the checklist
        </button>
      </p>
    );
  }

  return (
    <Panel>
      <PanelHeader
        title="Get your team practising"
        meta={
          <span className="flex items-center gap-3">
            <span className="tabular-nums">
              {done} of {steps.length} done
            </span>
            <button type="button" onClick={hide} className="text-[12px] hover:text-[var(--text)] hover:underline">
              Hide
            </button>
          </span>
        }
      />
      <ol className="divide-y divide-[var(--border)]">
        {steps.map((step) => (
          <li key={step.key} className="flex flex-col gap-2 px-4 py-3 text-[13px] sm:flex-row sm:items-center">
            <span className="flex min-w-0 flex-1 items-start gap-2.5">
              {step.done ? (
                <CheckCircle2 size={16} aria-hidden className="mt-0.5 shrink-0 text-[var(--success)]" />
              ) : (
                <Circle size={16} aria-hidden className="mt-0.5 shrink-0 text-[var(--text-faint)]" />
              )}
              <span className="min-w-0">
                <span className={`font-medium ${step.done ? 'text-[var(--text-muted)]' : ''}`}>
                  {step.title}
                  <span className="sr-only">{step.done ? ' (done)' : ' (to do)'}</span>
                </span>
                <span className="block text-[12.5px] text-[var(--text-muted)]">{step.detail}</span>
              </span>
            </span>
            {!step.done && step.href ? (
              <Link href={step.href} className="shrink-0 text-[12.5px] font-medium text-[var(--accent)] hover:underline sm:ml-3">
                {step.action}
              </Link>
            ) : null}
            {!step.done && step.key === 'signin' ? <CopyAppLinkButton url={appUrl} label="Copy app link" /> : null}
          </li>
        ))}
      </ol>
    </Panel>
  );
}

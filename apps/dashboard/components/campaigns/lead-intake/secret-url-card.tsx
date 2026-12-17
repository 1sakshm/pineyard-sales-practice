'use client';

import Link from 'next/link';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/primitives';
import { absoluteTime, relativeTime } from '@/lib/format';
import type { LeadIntake } from '@/lib/types';

/**
 * How leads reach this campaign: the secret URL, and the API key route beside
 * it.
 *
 * Presentational — the section owns the requests and the dialogs, because the
 * dialog holding a new URL has to outlive this card being re-rendered for a
 * reload. What this card can show of an existing URL is its last four
 * characters and its dates; the URL itself is never sent again.
 */
export function SecretUrlCard({
  hook,
  waiting = null,
  disabled,
  onCreate,
  onRegenerate,
  onTurnOff,
}: {
  hook: LeadIntake['hook'];
  /** A URL never used is being watched for its first lead; `arrived` once one lands. */
  waiting?: 'waiting' | 'arrived' | null;
  /** Writes are refused, for the reason the section states once above. */
  disabled: boolean;
  onCreate: () => void;
  onRegenerate: () => void;
  onTurnOff: () => void;
}) {
  return (
    <div>
      {hook === null ? (
        <div className="mt-1.5 flex flex-wrap items-start justify-between gap-3">
          <p className="max-w-[60ch] text-[13px] text-[var(--text-muted)]">
            A secret URL lets tools that can’t send an authorization header, like a CRM’s
            webhook, post leads straight into this campaign.
          </p>
          <Button variant="primary" onClick={onCreate} disabled={disabled}>
            Create URL
          </Button>
        </div>
      ) : (
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-3">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-[13px]">
            <dt className="text-[var(--text-faint)]">Ends in</dt>
            <dd>
              <code className="font-mono text-[12.5px]">…{hook.lastFour}</code>
            </dd>
            <dt className="text-[var(--text-faint)]">Created</dt>
            <dd className="text-[var(--text-muted)]">
              <span title={absoluteTime(hook.createdAt)}>{relativeTime(hook.createdAt)}</span>
            </dd>
            <dt className="text-[var(--text-faint)]">Last used</dt>
            <dd className="text-[var(--text-muted)]">
              {hook.lastUsedAt ? (
                <span title={absoluteTime(hook.lastUsedAt)}>{relativeTime(hook.lastUsedAt)}</span>
              ) : (
                'Never used'
              )}
            </dd>
          </dl>
          <div className="flex gap-2">
            <Button onClick={onRegenerate} disabled={disabled}>
              Regenerate
            </Button>
            <Button variant="danger" onClick={onTurnOff} disabled={disabled}>
              Turn off
            </Button>
          </div>
        </div>
      )}

      {hook !== null && waiting ? (
        <p
          role="status"
          className="mt-3 flex items-center gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[13px]"
        >
          {waiting === 'waiting' ? (
            <>
              <Loader2 size={14} className="animate-spin text-[var(--text-muted)]" aria-hidden />
              <span>
                Waiting for your first lead… Send one from your tool, or run the command shown
                when the URL was made.
              </span>
            </>
          ) : (
            <>
              <CheckCircle2 size={14} className="text-[var(--success)]" aria-hidden />
              {/* "Request", not "lead": the URL is stamped as used before the body is read, so the first one through may have been refused. */}
              <span>First request arrived. What became of it is under Recent deliveries.</span>
            </>
          )}
        </p>
      ) : null}

      <p className="mt-3 text-[12.5px] text-[var(--text-muted)]">
        <Link href="/settings/api-keys" className="text-[var(--text)] underline underline-offset-2">
          Or send leads with an API key
        </Link>{' '}
        — for your own server, which can send the header.
      </p>
    </div>
  );
}

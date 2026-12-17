'use client';

import { useState } from 'react';
import { Bell } from 'lucide-react';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import type { DailySummaryResult } from '@/lib/types';
import { Button } from '@/components/ui/primitives';
import { clock } from './format';

type Outcome =
  | { kind: 'delivered'; result: DailySummaryResult; at: string | null }
  | { kind: 'error'; message: string };

/**
 * "Send day-end summary now" — ADMIN only; the caller does not render it for
 * a MEMBER. The result is reported beside the button, never as a toast: a
 * delivery that failed and one that landed look the same from outside, and
 * the reader has to see which it was where they pressed.
 */
export function SendSummaryButton({
  workspaceId,
  campaignId,
  zone,
}: {
  workspaceId: string;
  campaignId: string;
  zone: string | undefined;
}) {
  const api = useApi();
  const [sending, setSending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const send = async () => {
    setSending(true);
    setOutcome(null);
    try {
      const result = await api<DailySummaryResult>(
        `/api/workspaces/${workspaceId}/campaigns/${campaignId}/daily-summary`,
        { method: 'POST' },
      );
      setOutcome({ kind: 'delivered', result, at: clock(result?.sentAt ?? new Date().toISOString(), zone) });
    } catch (err) {
      setOutcome({ kind: 'error', message: userMessage(err, 'The summary could not be sent.') });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col items-end gap-1">
      <Button onClick={() => void send()} loading={sending} className="h-8 px-3 text-[13px]">
        {sending ? null : <Bell size={14} aria-hidden />}
        Send day-end summary now
      </Button>
      <p aria-live="polite" className="min-h-[18px] text-right text-[12px]">
        {outcome?.kind === 'delivered' ? (
          outcome.result?.delivery === 'sent' ? (
            <>
              <span className="text-[var(--success)]">Delivery: sent</span>
              <span className="text-[var(--text-faint)]">
                {' '}
                · in the notification bell{outcome.at ? `, ${outcome.at}` : ''}
              </span>
            </>
          ) : (
            <>
              <span className="text-[var(--danger)]">Delivery: failed</span>
              {outcome.at ? <span className="text-[var(--text-faint)]"> · {outcome.at}</span> : null}
            </>
          )
        ) : outcome?.kind === 'error' ? (
          <span className="text-[var(--danger)]">{outcome.message}</span>
        ) : null}
      </p>
    </div>
  );
}

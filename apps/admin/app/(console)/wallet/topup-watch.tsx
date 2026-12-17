'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button, Input } from '@/components/ui/primitives';
import { StatusPill, type Tone } from '@/components/ui/status-pill';
import { date, rupees } from '@/lib/format';
import { TERMINAL_TOPUP_STATUSES, type TopupRow, type TopupStatus } from '@/lib/types';
import { pollTopup } from './actions';

const POLL_MS = 30_000;

const STATUS: Record<TopupStatus, { label: string; tone: Tone }> = {
  CREATED: { label: 'Created', tone: 'neutral' },
  ATTEMPTED: { label: 'Attempted', tone: 'accent' },
  FAILED: { label: 'Payment failed — can retry', tone: 'warning' },
  CREDITED: { label: 'Credited', tone: 'positive' },
  EXPIRED: { label: 'Expired', tone: 'danger' },
  MISMATCH: { label: 'Amount mismatch', tone: 'danger' },
};

/**
 * One payment link, watched until it settles.
 *
 * There is no callback from the platform, so this polls — every thirty
 * seconds, and only while the link is open and unexpired *on our clock*. The
 * platform marks expiry on an hourly sweep, so a link can read CREATED for an
 * hour after it died; the guide says to stop on `expires_at`, and this does.
 *
 * A failed check keeps the last known state and says so. It does not stop:
 * the next tick may succeed, and a page that gave up would need reloading to
 * find out the money had landed.
 */
export function TopupWatch({ initial, onReset }: { initial: TopupRow; onReset: () => void }) {
  const router = useRouter();
  const [topup, setTopup] = useState(initial);
  const [checkFailed, setCheckFailed] = useState<string | null>(null);

  const expired = new Date(topup.expires_at).getTime() <= Date.now();
  const terminal = TERMINAL_TOPUP_STATUSES.includes(topup.status);
  const shown: TopupStatus = !terminal && expired ? 'EXPIRED' : topup.status;

  useEffect(() => {
    if (terminal || expired) return;

    const handle = setInterval(async () => {
      const result = await pollTopup(topup.payment_order_id);
      if (!result.ok) {
        setCheckFailed(result.message);
        return;
      }
      setCheckFailed(null);
      setTopup(result.topup);
      if (result.topup.status === 'CREDITED') router.refresh();
    }, POLL_MS);

    return () => clearInterval(handle);
  }, [topup.payment_order_id, topup.status, topup.expires_at, terminal, expired, router]);

  return (
    <div className="space-y-3 text-[13px]">
      <div className="flex flex-wrap items-center gap-3">
        <StatusPill tone={STATUS[shown].tone}>{STATUS[shown].label}</StatusPill>
        <span className="text-[var(--text-muted)]">
          {rupees(topup.amount_rupees)} to the wallet · payer is charged{' '}
          {rupees(topup.total_rupees)} · expires {date(topup.expires_at)}
        </span>
      </div>

      {shown === 'CREDITED' ? (
        <p role="status" className="font-medium text-[var(--success)]">
          {rupees(topup.amount_rupees)} added to the wallet
          {topup.credited_at ? ` on ${date(topup.credited_at)}` : ''}.
        </p>
      ) : null}
      {shown === 'EXPIRED' ? (
        <p>This link has expired or was cancelled. Nothing was charged. Create a new one.</p>
      ) : null}
      {shown === 'MISMATCH' ? (
        <p>
          The platform received an amount that does not match this link. Nothing was credited.
          Contact support@vocobase.com and quote <code>{topup.payment_order_id}</code>.
        </p>
      ) : null}
      {shown === 'FAILED' ? <p>A payment attempt failed. The same link can be paid again.</p> : null}

      {!terminal && !expired ? (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            readOnly
            value={topup.short_url}
            aria-label="Payment link"
            className="max-w-sm"
            onFocus={(e) => e.currentTarget.select()}
          />
          <Button
            type="button"
            size="sm"
            onClick={() => navigator.clipboard?.writeText(topup.short_url)}
          >
            Copy
          </Button>
          <a
            href={topup.short_url}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-[var(--accent)] hover:underline"
          >
            Open payment page
          </a>
          <span className="text-[var(--text-faint)]">Checked every 30 seconds.</span>
        </div>
      ) : null}

      {checkFailed ? <p className="text-[var(--warning)]">{checkFailed}</p> : null}

      {terminal || expired ? (
        <Button type="button" variant="secondary" onClick={onReset}>
          Create a new link
        </Button>
      ) : null}
    </div>
  );
}

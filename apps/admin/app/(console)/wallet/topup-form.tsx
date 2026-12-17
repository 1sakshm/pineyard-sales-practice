'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Button, FieldError, Input, Label } from '@/components/ui/primitives';
import { date, rupees } from '@/lib/format';
import type { TopupConfig, TopupQuote, TopupRow } from '@/lib/types';
import { createTopup, quoteTopup } from './actions';

const QUOTE_DEBOUNCE_MS = 300;

/**
 * Add money to the supplier wallet.
 *
 * The consequence is stated before the click, as everywhere on this console:
 * the button names the amount the payer will be charged, and the line above
 * it says what lands in the wallet. Those are different numbers — GST is
 * charged on top and not credited — and a form that showed only one of them
 * would have somebody paying ₹5,900 to see ₹5,000 arrive and calling it a bug.
 *
 * The quote is upstream's arithmetic, debounced: the platform allows sixty
 * an hour, and a quote per keystroke would spend that on one amount.
 */
export function TopupForm({
  config,
  openLinks,
  onCreated,
}: {
  config: TopupConfig;
  /** Links already open, for the moment the platform refuses a sixth. */
  openLinks: TopupRow[];
  onCreated: (topup: TopupRow) => void;
}) {
  const [amount, setAmount] = useState<number | ''>('');
  const [quote, setQuote] = useState<TopupQuote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [limitHit, setLimitHit] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const inRange =
    typeof amount === 'number' &&
    Number.isInteger(amount) &&
    amount >= config.min &&
    amount <= config.max;
  const rangeLine = `Enter a whole amount between ${rupees(config.min)} and ${rupees(config.max)}.`;

  useEffect(() => {
    setQuote(null);
    setQuoteError(null);
    if (!inRange) return;

    // Clearing the timer is not enough. Once it has fired, the request is
    // away, and a slow quote for an old amount could land after a fast one
    // for the new amount — leaving the button naming a total the field is no
    // longer asking for, while `submit` sends the field. `cancelled` is what
    // makes a superseded quote unable to speak.
    let cancelled = false;
    const handle = setTimeout(async () => {
      const result = await quoteTopup(amount as number);
      if (cancelled) return;
      if (result.ok) setQuote(result.quote);
      else setQuoteError(result.message);
    }, QUOTE_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [amount, inRange]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!inRange || !quote || submitting) return;
    setSubmitting(true);
    setError(null);
    setLimitHit(false);

    const result = await createTopup(amount as number);
    setSubmitting(false);

    if (result.ok) {
      onCreated(result.topup);
      return;
    }
    if (result.code === 'OPEN_ORDER_LIMIT') {
      setLimitHit(true);
      return;
    }
    setError(result.message);
  }

  return (
    <form onSubmit={submit} className="space-y-4" aria-label="Add money">
      <p className="text-[13px] text-[var(--text-muted)]">
        The link credits Pineyard&apos;s platform wallet. Do not send it to a customer — their payment
        would land here, and a chargeback on their card is charged back to Pineyard.
      </p>

      <div className="flex flex-wrap gap-2">
        {config.presets.map((preset) => (
          <Button
            key={preset}
            type="button"
            variant={amount === preset ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setAmount(preset)}
          >
            {rupees(preset)}
          </Button>
        ))}
      </div>

      <div className="max-w-xs">
        <Label htmlFor="topup-amount">Amount (₹)</Label>
        <Input
          id="topup-amount"
          type="number"
          inputMode="numeric"
          min={config.min}
          max={config.max}
          step={1}
          value={amount}
          onChange={(event) =>
            setAmount(event.target.value === '' ? '' : Number(event.target.value))
          }
        />
        {amount !== '' && !inRange ? <FieldError>{rangeLine}</FieldError> : null}
        {quoteError ? <FieldError>{quoteError}</FieldError> : null}
      </div>

      {quote ? (
        <p className="text-[13px]">
          Payer is charged <strong>{rupees(quote.total)}</strong> ({rupees(quote.base)} +{' '}
          {rupees(quote.gst)} GST). <strong>{rupees(quote.base)}</strong> is added to the wallet.
        </p>
      ) : null}

      {limitHit ? (
        <div
          role="status"
          className="space-y-2 border border-[var(--warning)]/40 bg-[var(--warning-soft)] p-3 text-[13px]"
        >
          <p>
            The platform already has five payment links open, which is its limit. Pay one of them,
            or wait for one to expire.
          </p>
          <ul className="space-y-1">
            {openLinks.map((link) => (
              <li
                key={link.payment_order_id}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <span>
                  {rupees(link.amount_rupees)} to the wallet · expires {date(link.expires_at)}
                </span>
                <a
                  href={link.short_url}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-[var(--accent)] hover:underline"
                >
                  Pay {rupees(link.total_rupees)}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {error ? <FieldError>{error}</FieldError> : null}

      <Button type="submit" variant="primary" disabled={!inRange || !quote || submitting} loading={submitting}>
        {quote ? `Create ${rupees(quote.total)} payment link` : 'Create payment link'}
      </Button>
    </form>
  );
}

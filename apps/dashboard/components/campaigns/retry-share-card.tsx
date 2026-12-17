'use client';

import { useState } from 'react';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { Button, Input } from '@/components/ui/primitives';
import { Field, Panel, PanelBody, PanelHeader } from '@/components/agents/panel';
import type { Campaign } from '@/lib/types';

/**
 * How the slots that reach contacts already called are divided between plain
 * retries and the urgent lanes — callbacks somebody asked for, and calls picked
 * back up after they dropped.
 *
 * **It saves on its own, and it is on the one shape that has no form** — the
 * locked one. The field is accepted by the API in every status, RUNNING
 * included: it re-paces the NEXT claim and contradicts no call already placed.
 * The draft and mid-campaign forms both carry it in their own Pace panel and
 * send it with the rest of the form, so neither shape draws this card beside
 * it; what is left for this card is a campaign that has finished or been
 * stopped, where the setting is still a fact worth being able to correct.
 */
export function RetryShareCard({
  campaign,
  workspaceId,
  onSaved,
}: {
  campaign: Campaign;
  workspaceId: string;
  /** Re-reads the campaign, so the Pace sentence on the page and this card's
   *  baseline cannot disagree about what was just saved. */
  onSaved: () => void;
}) {
  const api = useApi();

  const [value, setValue] = useState(String(campaign.retrySharePercent));
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);

  const share = wholeInRange(value, 0, 100, 0);

  const save = async () => {
    setSaving(true);
    setNotice(null);
    try {
      // This field alone. The API refuses a body that also carries a locked
      // field, whatever this one says, and names the locked field.
      await api(`/api/workspaces/${workspaceId}/campaigns/${campaign.id}`, {
        method: 'PATCH',
        body: { retrySharePercent: share },
      });
      onSaved();
      setNotice({ tone: 'success', text: 'Saved. The next dialing pass uses it.' });
    } catch (err) {
      setNotice({
        tone: 'error',
        // `userMessage`, never `err.message`: an UPSTREAM_ERROR can quote an
        // upstream response verbatim, and those carry partner credentials.
        text: userMessage(err, 'Could not save the retry share.'),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Panel>
      <PanelHeader
        title="Retries’ share"
        meta="Still adjustable after the campaign has finished or been stopped, so the record reads the way it was meant to. No call already placed is affected."
      />
      <PanelBody>
        {notice ? (
          <p
            role={notice.tone === 'error' ? 'alert' : 'status'}
            className={`text-[13px] ${notice.tone === 'error' ? 'text-[var(--danger)]' : 'text-[var(--text-muted)]'}`}
          >
            {notice.text}
          </p>
        ) : null}

        <Field
          label="Retries’ share, percent"
          htmlFor="campaign-retry-share"
          hint={`Of the slots that go to contacts already called${campaign.retryConcurrency > 0 ? ` — at least ${campaign.retryConcurrency} of the ${campaign.concurrencyLimit}` : ''}, the share held for plain retries; the rest goes to callbacks someone asked for. A floor, not a ceiling — whichever side runs out of contacts first, the other takes the slack in the same pass. 0 sets no floor: callbacks go first, and retries take what is left.`}
        >
          <Input
            type="number"
            min={0}
            max={100}
            step={1}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            className="w-28"
          />
        </Field>

        <div className="flex justify-end">
          <Button
            type="button"
            variant="primary"
            loading={saving}
            disabled={share === campaign.retrySharePercent}
            onClick={() => void save()}
          >
            Save share
          </Button>
        </div>
      </PanelBody>
    </Panel>
  );
}

/** A whole number in range, or the fallback for a box holding nothing
 *  readable. Never NaN: an unreadable box must not become a payload field. */
function wholeInRange(raw: string, min: number, max: number, fallback: number): number {
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed)) return fallback;

  return Math.max(min, Math.min(max, parsed));
}

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { Button, Input } from '@/components/ui/primitives';
import { Field, MonoChip, NotSet, Panel, PanelBody, PanelHeader } from '@/components/agents/panel';
import {
  addWonBucket,
  extractionKeys,
  pinnedValuesFor,
  removeWonBucket,
  toggleWonBucket,
  unpinnedWonBuckets,
  type BucketKey,
} from '@/lib/campaigns/lead-buckets';
import type { AgentDetail, Campaign } from '@/lib/types';

/**
 * Which extracted answer sorts this campaign's leads, and which of its values
 * count as won.
 *
 * **It saves on its own**, rather than through the settings form beside it,
 * and that is the point rather than an inconvenience. These two fields are
 * accepted in EVERY status — including the ones where the form renders
 * read-only facts and offers no Save at all — because membership is computed
 * at read time out of what each call extracted: choosing a key re-reads the
 * campaign's history rather than changing what any call did. Folded into the
 * form, they would have become editable exactly where the form is, which is
 * the opposite of the rule.
 *
 * That an operator can pick a key **after** the campaign has finished is not a
 * loophole either. It is when they know which answer mattered.
 */

export function LeadBucketsCard({
  campaign,
  workspaceId,
  canEdit,
  onSaved,
}: {
  campaign: Campaign;
  workspaceId: string;
  canEdit: boolean;
  /** Re-reads the campaign, so the chips on the page and the card's own
   *  baseline cannot disagree about what was just saved. */
  onSaved: () => void;
}) {
  const api = useApi();

  const [key, setKey] = useState<string>(campaign.leadBucketKey ?? '');
  const [buckets, setBuckets] = useState<string[]>(campaign.wonBuckets ?? []);
  const [pending, setPending] = useState('');
  const [bucketError, setBucketError] = useState<string | null>(null);

  const [keys, setKeys] = useState<BucketKey[] | null>(null);
  const [keysLoading, setKeysLoading] = useState(true);

  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);

  // Read at await boundaries so a request spanning a workspace switch can tell
  // it has been superseded — switching workspaces does not navigate.
  const activeRef = useRef(workspaceId);
  activeRef.current = workspaceId;
  const isCurrent = useCallback(() => activeRef.current === workspaceId, [workspaceId]);

  const agentId = campaign.agentId;

  useEffect(() => {
    // The list exists to populate a select a MEMBER is never shown, so asking
    // for it would be a request whose result nothing renders. Guarded inside
    // the effect rather than around it: an early return above would make the
    // hooks conditional on a prop.
    if (!agentId || !canEdit) {
      setKeys([]);
      setKeysLoading(false);

      return;
    }

    let active = true;
    const guard = () => active && isCurrent();
    setKeysLoading(true);

    void (async () => {
      try {
        const detail = await api<AgentDetail>(`/api/workspaces/${workspaceId}/agents/${agentId}`);
        if (guard()) setKeys(extractionKeys(detail.config));
      } catch {
        // No list rather than an error: the stored key is still shown and
        // still saveable, so a failed read must not take the card away.
        if (guard()) setKeys([]);
      } finally {
        if (guard()) setKeysLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [api, workspaceId, agentId, canEdit, isCurrent]);

  const save = async () => {
    setSaving(true);
    setNotice(null);
    try {
      await api(`/api/workspaces/${workspaceId}/campaigns/${campaign.id}`, {
        method: 'PATCH',
        body: {
          leadBucketKey: key || null,
          /**
           * Sent together, always. The API refuses a won bucket with no key to
           * be a value of, so a card that cleared only the key would post a
           * body it already knows will 400 — and one that cleared only the
           * buckets would leave the operator's list quietly gone.
           */
          wonBuckets: key ? [...buckets] : [],
        },
      });
      onSaved();
      setNotice({ tone: 'success', text: 'Saved.' });
    } catch (err) {
      setNotice({
        tone: 'error',
        // `userMessage`, never `err.message`: an UPSTREAM_ERROR can quote an
        // upstream response verbatim, and those carry partner credentials.
        text: userMessage(err, 'Could not save the lead buckets.'),
      });
    } finally {
      setSaving(false);
    }
  };

  /**
   * A key change takes the won buckets with it, always.
   *
   * They name values of the key, so carried across they name values the new
   * key cannot produce: the campaign reports as having won nothing while this
   * card still lists what it counts. Between two keys that both pin answers it
   * reads worse still — the stray value is drawn above the checkboxes as an
   * answer the agent *stopped* pinning, which is a claim about the agent's
   * history that nothing that happened supports.
   */
  const changeKey = (next: string) => {
    setKey(next);
    setBuckets([]);
    setPending('');
    setBucketError(null);
  };

  const add = () => {
    const result = addWonBucket(buckets, pending);
    setBuckets(result.buckets);
    setBucketError(result.error);
    if (result.error === null) setPending('');
  };

  if (!canEdit) return <ReadOnlyBuckets campaign={campaign} />;

  return (
    <Panel>
      <PanelHeader
        title="Lead buckets"
        meta="Sort this campaign’s leads by one of the answers its agent extracts."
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

        <BucketKeyField
          campaign={campaign}
          keys={keys}
          loading={keysLoading}
          value={key}
          onChange={changeKey}
        />

        {/* Won buckets name values of the key, so there is nothing to name
            until one is chosen. Absent rather than present and useless.
            Gated on the read as well: which control this is — checkboxes or a
            text box — is decided by what the agent pins, so drawn before the
            answers land it offers free text to a key that pins answers and is
            replaced a moment later. `keys === null` rather than the loading
            flag, which is the question `BucketKeyField` asks: an agent swapped
            on the form beside this card re-reads the list with answers already
            on screen, and a block that vanished there beside a select that did
            not would read as the card losing the operator's list. */}
        {key && keys !== null ? (
          <WonBuckets
            pinned={pinnedValuesFor(keys ?? [], key)}
            buckets={buckets}
            pending={pending}
            error={bucketError}
            onToggle={(name) => {
              setBuckets(toggleWonBucket(buckets, name));
              setBucketError(null);
            }}
            onRemove={(name) => {
              setBuckets(removeWonBucket(buckets, name));
              setBucketError(null);
            }}
            onPending={(value) => {
              setPending(value);
              setBucketError(null);
            }}
            onAdd={add}
          />
        ) : null}

        <div className="pt-1">
          <Button type="button" variant="primary" loading={saving} onClick={() => void save()}>
            Save lead buckets
          </Button>
        </div>
      </PanelBody>
    </Panel>
  );
}

/**
 * Which of the key's values count as a won lead.
 *
 * **Two controls, chosen by the key rather than by a preference.** An agent
 * that pinned its answers has already written the list of what this field can
 * come back as, so retyping them by hand is a typo waiting to happen — and the
 * typo is silent, because a won bucket that matches nothing simply reports the
 * campaign as having won nothing. An agent that pinned nothing has buckets that
 * are whatever a model wrote, which is a supported choice the agent editor
 * states out loud, so that key keeps the free-text control.
 *
 * A stored value the pinned list no longer offers is drawn above it and can be
 * removed, never silently dropped: an answer pinned last month and taken away
 * since is still counting real calls as won, and unchecking it because a page
 * was opened would change what the campaign reports.
 */
function WonBuckets({
  pinned,
  buckets,
  pending,
  error,
  onToggle,
  onRemove,
  onPending,
  onAdd,
}: {
  pinned: string[];
  buckets: string[];
  pending: string;
  error: string | null;
  onToggle: (name: string) => void;
  onRemove: (name: string) => void;
  onPending: (value: string) => void;
  onAdd: () => void;
}) {
  const held = new Set(buckets.map((name) => name.trim().toLowerCase()));
  const stray = unpinnedWonBuckets(buckets, pinned);

  return (
    <div className="py-2.5">
      {/* Not a `Field`: that primitive clones its single child to carry the
          label's id, and neither branch here is a single control. The pinned
          branch is a checkbox group, which is named by a `<p>` it points at;
          the free-text branch has a box to type into, so it keeps a real
          `<label>` pointing at that box. */}
      {pinned.length > 0 ? (
        <p
          id="lead-bucket-won-label"
          className="mb-1.5 text-[12px] font-medium text-[var(--text-muted)]"
        >
          Won buckets
        </p>
      ) : (
        <label
          htmlFor="lead-bucket-won"
          className="mb-1.5 block text-[12px] font-medium text-[var(--text-muted)]"
        >
          Won buckets
        </label>
      )}

      {pinned.length > 0 ? (
        <>
          {/* Only meaningful beside a pinned list. With nothing pinned every
              stored bucket is "unpinned", and this would draw a second copy of
              the chip list the free-text branch below already draws. */}
          {stray.length > 0 ? (
            <>
              <ul className="mb-2 flex flex-wrap gap-1.5">
                {stray.map((name) => (
                  <li
                    key={name}
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] py-0.5 pl-2.5 pr-1 text-[12.5px]"
                  >
                    {name}
                    <button
                      type="button"
                      aria-label={`Remove won bucket ${name}`}
                      onClick={() => onRemove(name)}
                      className="rounded-full p-0.5 text-[var(--text-faint)] hover:bg-[var(--bg)] hover:text-[var(--text)]"
                    >
                      <X size={13} aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
              <p className="mb-2 max-w-[68ch] text-[12px] text-[var(--text-faint)]">
                The buckets above are not answers this key is pinned to any more. They still count
                calls that gave them, until you remove them.
              </p>
            </>
          ) : null}

          <div
            role="group"
            aria-labelledby="lead-bucket-won-label"
            className="flex flex-wrap gap-x-4 gap-y-2"
          >
            {pinned.map((name) => (
              <label key={name} className="inline-flex items-center gap-2 text-[13.5px]">
                <input
                  type="checkbox"
                  checked={held.has(name.trim().toLowerCase())}
                  onChange={() => onToggle(name)}
                  className="h-4 w-4 rounded border-[var(--border-control)] accent-[var(--accent)]"
                />
                {name}
              </label>
            ))}
          </div>

          <p className="mt-1.5 max-w-[68ch] text-[12px] text-[var(--text-faint)]">
            The answers that mean this lead was won. These are the answers the agent is pinned to;
            with none ticked, nothing is counted as won.
          </p>
        </>
      ) : (
        <>
          {buckets.length > 0 ? (
            <ul className="mb-2 flex flex-wrap gap-1.5">
              {buckets.map((name) => (
                <li
                  key={name}
                  className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] py-0.5 pl-2.5 pr-1 text-[12.5px]"
                >
                  {name}
                  <button
                    type="button"
                    aria-label={`Remove won bucket ${name}`}
                    onClick={() => onRemove(name)}
                    className="rounded-full p-0.5 text-[var(--text-faint)] hover:bg-[var(--bg)] hover:text-[var(--text)]"
                  >
                    <X size={13} aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}

          <div className="flex max-w-[420px] items-center gap-2">
            <Input
              id="lead-bucket-won"
              value={pending}
              maxLength={120}
              placeholder="Hot"
              aria-describedby={
                error ? 'lead-bucket-won-error lead-bucket-won-hint' : 'lead-bucket-won-hint'
              }
              aria-invalid={error ? true : undefined}
              onChange={(event) => onPending(event.target.value)}
              onKeyDown={(event) => {
                // Enter adds the chip rather than submitting anything: this
                // card is not inside the settings form, and a stray submit
                // would be a page reload.
                if (event.key === 'Enter') {
                  event.preventDefault();
                  onAdd();
                }
              }}
            />
            <Button type="button" onClick={onAdd}>
              Add
            </Button>
          </div>

          {error ? (
            <p id="lead-bucket-won-error" role="alert" className="mt-1.5 text-[12.5px] text-[var(--danger)]">
              {error}
            </p>
          ) : null}
          <p id="lead-bucket-won-hint" className="mt-1.5 max-w-[68ch] text-[12px] text-[var(--text-faint)]">
            The answers that mean this lead was won. This agent pins no answers for this key, so
            type whatever its calls come back with. Matched without regard to case, spacing or a final “lead”; left empty,
            nothing is counted as won.
          </p>
        </>
      )}
    </div>
  );
}

function BucketKeyField({
  campaign,
  keys,
  loading,
  value,
  onChange,
}: {
  campaign: Campaign;
  keys: BucketKey[] | null;
  loading: boolean;
  value: string;
  onChange: (next: string) => void;
}) {
  // A dead end rather than an empty select, and the next step is on another
  // page — so the field says so instead of offering a control with no options.
  if (!campaign.agentId) {
    return (
      <p className="max-w-[68ch] py-1.5 text-[13px] text-[var(--text-muted)]">
        Sorting leads needs an agent. The buckets are the answers the agent extracts from a call,
        so choose one on this campaign first.
      </p>
    );
  }

  if (loading && keys === null) {
    return (
      <p className="py-1.5 text-[13px] text-[var(--text-faint)]">Loading the agent’s answers…</p>
    );
  }

  /**
   * A stored key the agent no longer declares stays in the list and stays
   * selected. Dropped, the select would fall back to its first option and
   * silently re-point a working campaign at a different answer.
   */
  const options = [...new Set([...(keys ?? []).map((entry) => entry.name), ...(value ? [value] : [])])];

  if (options.length === 0) {
    return (
      <p className="max-w-[68ch] py-1.5 text-[13px] text-[var(--text-muted)]">
        This campaign’s agent does not extract anything yet. Add an extraction key on the agent —
        a lead stage, a budget, an interest level — and it can be chosen here.
      </p>
    );
  }

  return (
    <Field
      label="Sort leads by"
      htmlFor="lead-bucket-key"
      hint="One of the answers this campaign’s agent extracts from a call. Leads are re-sorted from calls already made, so this can be chosen at any time — including after the campaign has finished."
    >
      <select
        id="lead-bucket-key"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-9 w-full max-w-[320px] rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2.5 text-[13.5px] focus:border-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)]"
      >
        <option value="">Do not sort leads</option>
        {options.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** The same settings as facts. A greyed-out control promises a capability that
 *  is coming, and for a MEMBER this one is not. */
function ReadOnlyBuckets({ campaign }: { campaign: Campaign }) {
  const key = campaign.leadBucketKey ?? null;
  const won = campaign.wonBuckets ?? [];

  return (
    <Panel>
      <PanelHeader title="Lead buckets" />
      <PanelBody>
        <div className="py-1.5 text-[13px]">
          {key === null ? (
            <p className="max-w-[68ch] text-[var(--text-muted)]">
              This campaign’s leads are not sorted.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              <p className="flex items-center gap-1.5">
                <span className="text-[var(--text-muted)]">Sorted by</span>
                <MonoChip>{key}</MonoChip>
              </p>
              <p className="flex flex-wrap items-center gap-1.5">
                <span className="text-[var(--text-muted)]">Won</span>
                {won.length > 0 ? (
                  won.map((name) => (
                    <span
                      key={name}
                      className="inline-flex rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-0.5 text-[12.5px]"
                    >
                      {name}
                    </span>
                  ))
                ) : (
                  <NotSet />
                )}
              </p>
            </div>
          )}
        </div>
      </PanelBody>
    </Panel>
  );
}

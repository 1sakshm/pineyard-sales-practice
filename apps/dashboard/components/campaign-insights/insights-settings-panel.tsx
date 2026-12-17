'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Plus, X } from 'lucide-react';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { useUnsavedGuard } from '@/lib/unsaved';
import { Button, Checkbox, Input, Select } from '@/components/ui/primitives';
import { MonoChip, NotSet, Panel, PanelBody, PanelHeader } from '@/components/agents/panel';
import {
  DEFAULT_SUMMARY_HOUR,
  MAX_THEMES,
  MAX_THEME_LABEL,
  PANEL_LEAD_FIELDS,
  addKeywords,
  buildInsightConfig,
  disqualifiedGuess,
  draftFromConfig,
  hourLabel,
  knownBuckets,
  moveBucket,
  newRowKey,
  orderedBuckets,
  shownDisqualified,
  toggleDisqualified,
  validateDraft,
  assignThemeIds,
  type InsightDraft,
  type KnownBucket,
  type ThemeDraft,
} from '@/lib/campaigns/insight-settings';
import type { Campaign, InsightConfig, LeadFieldName } from '@/lib/types';

/**
 * How a campaign's Analytics tab, Calls log and Leads page read its calls:
 * themes, which variable fills each lead column, bucket rank, the upload
 * window and the day-end summary.
 *
 * **It saves on its own**, through `PATCH { insightConfig }`, for the reason
 * the lead-bucket card does: the API accepts it in every status, because none
 * of it changes what the dialer does — it changes how calls already made are
 * read. Folded into the settings form it would have been editable exactly
 * where that form is, and its Save would have carried fields the status
 * forbids. Its dirty state is its own, so neither Save can report or discard
 * the other's edits.
 *
 * **Every field it reads is optional on the wire.** A backend deployed before
 * campaign insights sends none of them, and a panel drawn over absent fields
 * would offer controls whose save the server does not understand — so it says
 * so in one sentence instead. `insightVariableKeys` is the field that decides:
 * a current backend always sends the list, while `insightConfig` is
 * legitimately null on every campaign nobody has configured.
 */

const DEFAULT_ZONE = 'Asia/Kolkata';

export function InsightsSettingsPanel({
  campaign,
  workspaceId,
  canEdit,
  onSaved,
}: {
  campaign: Campaign;
  workspaceId: string;
  canEdit: boolean;
  /** Re-reads the campaign, so the page and this panel agree on what was saved. */
  onSaved: () => void;
}) {
  const variableKeys = campaign.insightVariableKeys ?? null;

  if (variableKeys === null) {
    return (
      <Panel>
        <PanelHeader title="Insights" />
        <PanelBody>
          <p className="text-[13px] text-[var(--text-muted)]">
            Insights settings need a newer server.
          </p>
        </PanelBody>
      </Panel>
    );
  }

  return canEdit ? (
    <InsightsEditor
      campaign={campaign}
      workspaceId={workspaceId}
      variableKeys={variableKeys}
      onSaved={onSaved}
    />
  ) : (
    <InsightsReadOnly campaign={campaign} />
  );
}

const PANEL_META =
  'How this campaign’s Analytics tab reads your calls. Changes apply the next time the report loads; nothing is re-dialled.';

/* ---------------------------------------------------------------- editor */

function InsightsEditor({
  campaign,
  workspaceId,
  variableKeys,
  onSaved,
}: {
  campaign: Campaign;
  workspaceId: string;
  variableKeys: string[];
  onSaved: () => void;
}) {
  const api = useApi();
  const zone = campaign.timezone || DEFAULT_ZONE;
  const guess = campaign.insightFieldGuess ?? {};
  const sortsLeads = Boolean(campaign.leadBucketKey ?? null);

  const [draft, setDraft] = useState<InsightDraft>(() =>
    draftFromConfig(campaign.insightConfig ?? null),
  );
  /** The body the server last accepted, or opened with. Dirty is a difference
   *  from it rather than a flag set by every handler, so undoing an edit by
   *  hand is clean again. */
  const [baseline, setBaseline] = useState(() =>
    JSON.stringify(buildInsightConfig(draftFromConfig(campaign.insightConfig ?? null))),
  );
  const [pending, setPending] = useState<Record<string, string>>({});
  const [keywordErrors, setKeywordErrors] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);

  const activeRef = useRef(workspaceId);
  activeRef.current = workspaceId;

  const body = useMemo(() => buildInsightConfig(draft), [draft]);
  const dirty = JSON.stringify(body) !== baseline;
  const issues = useMemo(() => validateDraft(draft), [draft]);

  useUnsavedGuard(dirty && !saving, { discardsOnTabChange: true });

  const known = useMemo(() => knownBuckets(campaign), [campaign]);
  const ranked = orderedBuckets(known, draft.bucketOrder);
  const dqGuess = useMemo(() => disqualifiedGuess(campaign), [campaign]);
  const dqTicked = shownDisqualified(draft.disqualified, dqGuess);
  const dqOnGuess = draft.disqualified === null;
  const dqGuessNames = dqGuess ? namesOf(ranked, dqGuess) : null;

  const edit = useCallback((next: (d: InsightDraft) => InsightDraft) => {
    setDraft(next);
    setNotice(null);
  }, []);

  const editTheme = (key: string, patch: Partial<ThemeDraft>) =>
    edit((d) => ({ ...d, themes: d.themes.map((t) => (t.key === key ? { ...t, ...patch } : t)) }));

  const commitKeywords = (theme: ThemeDraft, raw: string) => {
    const result = addKeywords(theme.keywords, raw);
    editTheme(theme.key, { keywords: result.keywords });
    setKeywordErrors((e) => ({ ...e, [theme.key]: result.error ?? '' }));
    if (result.error === null) setPending((p) => ({ ...p, [theme.key]: '' }));
  };

  const save = async () => {
    if (issues.count > 0) {
      setSubmitted(true);
      return;
    }

    const sent: InsightConfig = body;
    const origin = workspaceId;
    setSaving(true);
    setNotice(null);
    try {
      await api(`/api/workspaces/${workspaceId}/campaigns/${campaign.id}`, {
        method: 'PATCH',
        body: { insightConfig: sent },
      });
      if (activeRef.current !== origin) return;

      // The ids minted on the way out are the rows' ids from now on, so a
      // rename after this save cannot move a theme's action list.
      const ids = assignThemeIds(draft.themes);
      setDraft((d) => ({ ...d, themes: d.themes.map((t, i) => ({ ...t, id: t.id ?? ids[i] ?? null })) }));
      setBaseline(JSON.stringify(sent));
      setSubmitted(false);
      setNotice({ tone: 'success', text: 'Saved.' });
      onSaved();
    } catch (err) {
      if (activeRef.current !== origin) return;
      setNotice({
        tone: 'error',
        // A VALIDATION_ERROR carries the rule that was broken, and `userMessage`
        // passes that through; anything else falls back to this sentence.
        text: userMessage(err, 'Could not save the insights settings.'),
      });
    } finally {
      if (activeRef.current === origin) setSaving(false);
    }
  };

  return (
    <Panel>
      <PanelHeader title="Insights" meta={PANEL_META} />
      <div>
        {/* Themes */}
        <Section
          title="Themes"
          hint="Matched against what the customer said on each call. Turn on “Action list” to list every lead who raised it on the Analytics tab."
        >
          {draft.themes.length > 0 ? (
            <ul className="flex flex-col gap-3">
              {draft.themes.map((theme, i) => {
                const n = i + 1;
                const issue = submitted ? issues.themes[theme.key] : undefined;
                const kwError = keywordErrors[theme.key] || issue?.keywords || null;
                const labelError = issue?.label ?? null;

                return (
                  <li key={theme.key}>
                    <div className="grid gap-2 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_auto_auto] sm:items-start">
                      <Input
                        aria-label={`Theme ${n} name`}
                        value={theme.label}
                        maxLength={MAX_THEME_LABEL}
                        placeholder="Free sample"
                        aria-invalid={labelError ? true : undefined}
                        onChange={(e) => editTheme(theme.key, { label: e.target.value })}
                      />
                      <KeywordBox
                        n={n}
                        theme={theme}
                        pending={pending[theme.key] ?? ''}
                        invalid={Boolean(kwError)}
                        onPending={(value) => {
                          // A comma pasted in the middle of text splits it,
                          // the same as the key does.
                          if (value.includes(',')) commitKeywords(theme, value);
                          else setPending((p) => ({ ...p, [theme.key]: value }));
                        }}
                        onCommit={() => commitKeywords(theme, pending[theme.key] ?? '')}
                        onRemove={(word) => {
                          editTheme(theme.key, { keywords: theme.keywords.filter((k) => k !== word) });
                          setKeywordErrors((e) => ({ ...e, [theme.key]: '' }));
                        }}
                        onRemoveLast={() =>
                          editTheme(theme.key, { keywords: theme.keywords.slice(0, -1) })
                        }
                      />
                      <label className="inline-flex h-9 items-center gap-2 whitespace-nowrap text-[13px]">
                        <Checkbox
                          checked={theme.action}
                          onChange={(e) => editTheme(theme.key, { action: e.target.checked })}
                        />
                        Action list
                      </label>
                      <Button
                        type="button"
                        variant="ghost"
                        className="w-9 px-0"
                        aria-label={`Remove theme ${n}`}
                        onClick={() => edit((d) => ({ ...d, themes: d.themes.filter((t) => t.key !== theme.key) }))}
                      >
                        <X size={15} aria-hidden />
                      </Button>
                    </div>
                    {labelError ? <RowError>{labelError}</RowError> : null}
                    {kwError ? <RowError>{kwError}</RowError> : null}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-[13px] text-[var(--text-muted)]">
              No themes yet. Add one for each thing customers bring up that you want counted.
            </p>
          )}
          <div className="mt-3 flex items-center gap-3">
            <Button
              type="button"
              disabled={draft.themes.length >= MAX_THEMES}
              onClick={() =>
                edit((d) => ({
                  ...d,
                  themes: [...d.themes, { key: newRowKey(), id: null, label: '', keywords: [], action: false }],
                }))
              }
            >
              <Plus size={15} aria-hidden />
              Add theme
            </Button>
            <span className="text-[12px] text-[var(--text-faint)] tabular-nums">
              {draft.themes.length} of {MAX_THEMES}
            </span>
          </div>
        </Section>

        {/* Lead fields */}
        <Section
          title="Lead fields"
          hint="Which call variable fills each column on Calls, Leads and the Analytics tab. Guessed from the variable names this campaign sends until you choose."
        >
          <div className="grid grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-4">
            {PANEL_LEAD_FIELDS.map(({ field, label }) => (
              <LeadFieldSelect
                key={field}
                field={field}
                label={label}
                keys={variableKeys}
                guess={guess[field] ?? null}
                chosen={field in draft.fields ? (draft.fields[field] ?? null) : undefined}
                onChoose={(value) => edit((d) => ({ ...d, fields: { ...d.fields, [field]: value } }))}
                onUseGuess={() =>
                  edit((d) => {
                    const fields = { ...d.fields };
                    delete fields[field];
                    return { ...d, fields };
                  })
                }
              />
            ))}
          </div>
        </Section>

        {sortsLeads ? (
          <>
            <Section
              title="Bucket order"
              hint="Best first. Sets each bucket’s rank on the Analytics tab and the order of the tabs on Leads."
            >
              {ranked.length > 0 ? (
                <>
                  <ol aria-label="Bucket order" className="flex max-w-[420px] flex-col gap-1">
                    {ranked.map((bucket, i) => (
                      <li
                        key={bucket.folded}
                        className="flex items-center gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] py-1 pl-2.5 pr-1 text-[13px]"
                      >
                        <span className="w-5 text-right text-[12px] text-[var(--text-faint)] tabular-nums">
                          {i + 1}
                        </span>
                        <span className="min-w-0 flex-1 truncate">{bucket.name}</span>
                        <OrderButton
                          label={`Move ${bucket.name} up`}
                          disabled={i === 0}
                          onClick={() => edit((d) => ({ ...d, bucketOrder: moveBucket(ranked, i, -1) }))}
                        >
                          <ChevronUp size={15} aria-hidden />
                        </OrderButton>
                        <OrderButton
                          label={`Move ${bucket.name} down`}
                          disabled={i === ranked.length - 1}
                          onClick={() => edit((d) => ({ ...d, bucketOrder: moveBucket(ranked, i, 1) }))}
                        >
                          <ChevronDown size={15} aria-hidden />
                        </OrderButton>
                      </li>
                    ))}
                  </ol>
                  <div className="mt-2 flex items-center gap-3 text-[12px] text-[var(--text-faint)]">
                    {draft.bucketOrder ? (
                      <Button
                        type="button"
                        variant="ghost"
                        className="h-7 px-2 text-[12.5px]"
                        onClick={() => edit((d) => ({ ...d, bucketOrder: null }))}
                      >
                        Reset to default order
                      </Button>
                    ) : (
                      <span>Default order: won buckets first, then by number of leads.</span>
                    )}
                  </div>
                </>
              ) : (
                <NoBuckets bucketKey={campaign.leadBucketKey ?? ''} />
              )}
            </Section>

            <Section
              title="Disqualified buckets"
              titleId="insights-disqualified"
              hint="Leads in these buckets count as disqualified on the Analytics tab."
            >
              {ranked.length > 0 ? (
                <>
                  {/* On the guess the boxes the backend guessed are drawn
                      ticked — they are what the report counts — and the first
                      click turns them into an explicit list. */}
                  <div
                    role="group"
                    aria-labelledby="insights-disqualified"
                    aria-describedby={dqOnGuess ? 'insights-disqualified-guess' : undefined}
                    className="flex flex-wrap gap-x-4 gap-y-2"
                  >
                    {ranked.map((bucket) => (
                      <label key={bucket.folded} className="inline-flex items-center gap-2 text-[13.5px]">
                        <Checkbox
                          checked={dqTicked.includes(bucket.folded)}
                          onChange={(e) =>
                            edit((d) => ({
                              ...d,
                              disqualified: toggleDisqualified(d.disqualified, dqGuess, bucket.folded, e.target.checked),
                            }))
                          }
                        />
                        {bucket.name}
                      </label>
                    ))}
                  </div>
                  {/* The lead-field selects' pattern: a guess until chosen, a
                      way to choose "none" from the guess, and a way back. */}
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--text-faint)]">
                    {draft.disqualified === null ? (
                      <>
                        <span id="insights-disqualified-guess">
                          {dqGuess !== null && dqGuess.length === 0
                            ? 'Guessed: no bucket here is named like ‘not interested’, until you choose.'
                            : 'Guessed from names like ‘not interested’ until you choose.'}
                        </span>
                        <button
                          type="button"
                          onClick={() => edit((d) => ({ ...d, disqualified: [] }))}
                          className={LINK_BUTTON}
                        >
                          Disqualify none
                        </button>
                      </>
                    ) : (
                      <>
                        {draft.disqualified.length === 0 ? <span>No bucket counts as disqualified.</span> : null}
                        <button
                          type="button"
                          aria-label="Use guess for disqualified buckets"
                          onClick={() => edit((d) => ({ ...d, disqualified: null }))}
                          className={LINK_BUTTON}
                        >
                          Use guess
                          {dqGuessNames ? ` (${dqGuessNames.length > 0 ? dqGuessNames.join(', ') : 'none'})` : ''}
                        </button>
                      </>
                    )}
                  </div>
                  {issues.disqualified ? <RowError>{issues.disqualified}</RowError> : null}
                </>
              ) : (
                <NoBuckets bucketKey={campaign.leadBucketKey ?? ''} />
              )}
            </Section>
          </>
        ) : null}

        {/* Upload window and the day-end summary */}
        <Section title="Daily rhythm">
          <div className="grid grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-4">
            <div>
              <label htmlFor="insights-upload-start" className={LABEL}>
                Uploads expected from
              </label>
              <Select
                id="insights-upload-start"
                value={draft.uploadWindow ? String(draft.uploadWindow.startHour) : 'off'}
                onChange={(e) => {
                  const v = e.target.value;
                  edit((d) => {
                    if (v === 'off') return { ...d, uploadWindow: null };
                    const startHour = Number(v);
                    const endHour = d.uploadWindow?.endHour ?? Math.min(startHour + 2, 24);
                    return { ...d, uploadWindow: { startHour, endHour } };
                  });
                }}
              >
                <option value="off">Off</option>
                {HOURS_FROM.map((h) => (
                  <option key={h} value={h}>
                    {hourLabel(h)}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label htmlFor="insights-upload-end" className={LABEL}>
                Uploads expected until
              </label>
              <Select
                id="insights-upload-end"
                disabled={!draft.uploadWindow}
                value={draft.uploadWindow ? String(draft.uploadWindow.endHour) : ''}
                aria-invalid={issues.uploadWindow ? true : undefined}
                aria-describedby={issues.uploadWindow ? 'insights-upload-error' : undefined}
                onChange={(e) => {
                  const endHour = Number(e.target.value);
                  edit((d) => (d.uploadWindow ? { ...d, uploadWindow: { ...d.uploadWindow, endHour } } : d));
                }}
              >
                {draft.uploadWindow ? null : <option value="">—</option>}
                {HOURS_UNTIL.map((h) => (
                  <option key={h} value={h}>
                    {hourLabel(h)}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label htmlFor="insights-summary-hour" className={LABEL}>
                Day-end summary at
              </label>
              <Select
                id="insights-summary-hour"
                disabled={!draft.dailySummary.enabled}
                value={String(draft.dailySummary.hour)}
                onChange={(e) => {
                  const hour = Number(e.target.value);
                  edit((d) => ({ ...d, dailySummary: { ...d.dailySummary, hour } }));
                }}
              >
                {HOURS_FROM.map((h) => (
                  <option key={h} value={h}>
                    {hourLabel(h)}
                  </option>
                ))}
              </Select>
            </div>
            <label className="inline-flex items-center gap-2 self-end pb-2 text-[13px]">
              <Checkbox
                checked={draft.dailySummary.enabled}
                onChange={(e) =>
                  edit((d) => ({
                    ...d,
                    dailySummary: { hour: d.dailySummary.hour ?? DEFAULT_SUMMARY_HOUR, enabled: e.target.checked },
                  }))
                }
              />
              Send a day-end summary
            </label>
          </div>
          {issues.uploadWindow ? (
            <p id="insights-upload-error" role="alert" className="mt-1.5 text-[12.5px] text-[var(--danger)]">
              {issues.uploadWindow}
            </p>
          ) : null}
          <p className="mt-2 max-w-[68ch] text-[12px] text-[var(--text-faint)]">
            The upload window is when new leads are expected each day; the Analytics tab warns when it
            passes with nothing uploaded. The summary arrives in the notification bell for everyone in the
            workspace, at this hour in the campaign’s timezone ({zone}).
          </p>
        </Section>

        <div className="flex flex-wrap items-center gap-3 border-t border-[var(--border)] px-4 py-3">
          <Button
            type="button"
            variant="primary"
            loading={saving}
            disabled={!dirty}
            onClick={() => void save()}
          >
            Save insights
          </Button>
          {dirty && !saving ? (
            <span className="text-[12.5px] text-[var(--text-muted)]">Unsaved changes</span>
          ) : null}
          {submitted && issues.count > 0 ? (
            <span className="text-[12.5px] text-[var(--danger)]">
              Fix the {issues.count === 1 ? 'highlighted field' : `${issues.count} highlighted fields`} to save.
            </span>
          ) : null}
          {notice ? (
            <p
              role={notice.tone === 'error' ? 'alert' : 'status'}
              className={`basis-full text-[13px] ${notice.tone === 'error' ? 'text-[var(--danger)]' : 'text-[var(--text-muted)]'}`}
            >
              {notice.text}
            </p>
          ) : null}
        </div>
      </div>
    </Panel>
  );
}

const HOURS_FROM = Array.from({ length: 24 }, (_, h) => h);
const HOURS_UNTIL = Array.from({ length: 24 }, (_, h) => h + 1);
const LABEL = 'mb-1.5 block text-[12px] font-medium text-[var(--text-muted)]';
const LINK_BUTTON =
  'text-[11.5px] text-[var(--accent)] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)]';

function Section({
  title,
  titleId,
  hint,
  children,
}: {
  title: string;
  titleId?: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="border-t border-[var(--border)] px-4 py-4 first:border-t-0">
      <h3 id={titleId} className="text-[13px] font-medium text-[var(--text)]">
        {title}
      </h3>
      {hint ? (
        <p className="mt-0.5 mb-3 max-w-[68ch] text-[12px] text-[var(--text-faint)]">{hint}</p>
      ) : (
        <div className="mb-3" />
      )}
      {children}
    </div>
  );
}

function RowError({ children }: { children: string }) {
  return (
    <p role="alert" className="mt-1 text-[12.5px] text-[var(--danger)]">
      {children}
    </p>
  );
}

function OrderButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="grid h-7 w-7 place-items-center rounded-[var(--radius)] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-35"
    >
      {children}
    </button>
  );
}

/** Folded bucket names in the spelling the row shows them in, in its order. */
function namesOf(ranked: readonly KnownBucket[], folded: readonly string[]): string[] {
  const listed = ranked.filter((b) => folded.includes(b.folded));
  const unlisted = folded.filter((f) => !ranked.some((b) => b.folded === f));

  return [...listed.map((b) => b.name), ...unlisted];
}

function NoBuckets({ bucketKey }: { bucketKey: string }) {
  return (
    <p className="text-[13px] text-[var(--text-muted)]">
      No buckets yet. They appear here once calls have answered <MonoChip>{bucketKey}</MonoChip>.
    </p>
  );
}

/**
 * A theme's keywords as chips, with the box to type the next one into.
 *
 * Enter or a comma adds what is typed; Backspace in an empty box takes the
 * last chip back. Enter never submits anything: this panel is not a form, and
 * sits outside the settings form beside it.
 */
function KeywordBox({
  n,
  theme,
  pending,
  invalid,
  onPending,
  onCommit,
  onRemove,
  onRemoveLast,
}: {
  n: number;
  theme: ThemeDraft;
  pending: string;
  invalid: boolean;
  onPending: (value: string) => void;
  onCommit: () => void;
  onRemove: (word: string) => void;
  onRemoveLast: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div
      onClick={() => inputRef.current?.focus()}
      className={`flex min-h-9 cursor-text flex-wrap items-center gap-1 rounded-[var(--radius)] border bg-[var(--bg)] px-1.5 py-1 focus-within:border-[var(--accent)] focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-[var(--accent)] ${invalid ? 'border-[var(--danger)]' : 'border-[var(--border-control)]'}`}
    >
      {theme.keywords.map((word) => (
        <span
          key={word}
          className="inline-flex items-center gap-0.5 rounded-[4px] bg-[var(--surface-hover)] py-0.5 pl-1.5 pr-0.5 text-[12px]"
        >
          {word}
          <button
            type="button"
            aria-label={`Remove keyword ${word}`}
            onClick={(e) => {
              e.stopPropagation();
              onRemove(word);
            }}
            className="rounded-[3px] p-0.5 text-[var(--text-faint)] hover:bg-[var(--bg)] hover:text-[var(--text)]"
          >
            <X size={11} aria-hidden />
          </button>
        </span>
      ))}
      <input
        ref={inputRef}
        aria-label={`Theme ${n} keywords`}
        aria-invalid={invalid ? true : undefined}
        value={pending}
        placeholder={theme.keywords.length === 0 ? 'Type a keyword, then Enter' : ''}
        onChange={(e) => onPending(e.target.value)}
        onBlur={() => {
          if (pending.trim()) onCommit();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault();
            onCommit();
          } else if (e.key === 'Backspace' && pending === '' && theme.keywords.length > 0) {
            e.preventDefault();
            onRemoveLast();
          }
        }}
        className="h-7 min-w-[8rem] flex-1 bg-transparent px-1 text-[13px] outline-none placeholder:text-[var(--text-faint)]"
      />
    </div>
  );
}

const NOT_USED = '';

function LeadFieldSelect({
  field,
  label,
  keys,
  guess,
  chosen,
  onChoose,
  onUseGuess,
}: {
  field: LeadFieldName;
  label: string;
  keys: string[];
  guess: string | null;
  /** undefined = no choice made, the guess applies; null = "Not used". */
  chosen: string | null | undefined;
  onChoose: (value: string | null) => void;
  onUseGuess: () => void;
}) {
  const guessed = chosen === undefined;
  const value = guessed ? guess : chosen;
  // A stored or guessed key the campaign no longer sends stays offered and
  // selected: dropping it would re-point the column the moment the panel opened.
  const options = [...new Set([...keys, ...(guess ? [guess] : []), ...(value ? [value] : [])])];
  const id = `insights-field-${field}`;

  return (
    <div>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <Select
        id={id}
        value={value ?? NOT_USED}
        onChange={(e) => onChoose(e.target.value === NOT_USED ? null : e.target.value)}
      >
        <option value={NOT_USED}>Not used</option>
        {options.map((key) => (
          <option key={key} value={key}>
            {key}
          </option>
        ))}
      </Select>
      {guessed ? (
        <p className="mt-1 text-[11.5px] text-[var(--text-faint)]">Guessed</p>
      ) : (
        <button
          type="button"
          aria-label={`Use guess for ${label}`}
          onClick={onUseGuess}
          className="mt-1 text-[11.5px] text-[var(--accent)] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)]"
        >
          Use guess{guess ? ` (${guess})` : ''}
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------- read-only */

/** The same settings as facts, for a MEMBER. A greyed-out control promises a
 *  capability that is coming, and for a MEMBER this one is not. */
function InsightsReadOnly({ campaign }: { campaign: Campaign }) {
  const config = campaign.insightConfig ?? null;
  const draft = draftFromConfig(config);
  const guess = campaign.insightFieldGuess ?? {};
  const zone = campaign.timezone || DEFAULT_ZONE;
  const ranked: KnownBucket[] = orderedBuckets(knownBuckets(campaign), draft.bucketOrder);
  const dqGuess = disqualifiedGuess(campaign);
  const onGuess = draft.disqualified === null;
  // On the guess, the buckets the report counts — the backend's guess — by
  // name. Only a backend that sends no guess leaves the sentence in its place.
  const disqualified = namesOf(ranked, shownDisqualified(draft.disqualified, dqGuess));

  return (
    <Panel>
      <PanelHeader title="Insights" meta={PANEL_META} />
      <div>
        <Section title="Themes">
          {draft.themes.length > 0 ? (
            <ul className="flex flex-col gap-2.5">
              {draft.themes.map((t) => (
                <li key={t.key} className="text-[13px]">
                  <p className="flex items-center gap-2">
                    <span className="font-medium">{t.label}</span>
                    {t.action ? (
                      <span className="rounded-full border border-[var(--border)] px-2 text-[11px] text-[var(--text-muted)]">
                        Action list
                      </span>
                    ) : null}
                  </p>
                  <ul className="mt-1 flex flex-wrap gap-1">
                    {t.keywords.map((k) => (
                      <li key={k} className="rounded-[4px] bg-[var(--surface-hover)] px-1.5 py-0.5 text-[12px]">
                        {k}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px] text-[var(--text-muted)]">No themes set.</p>
          )}
        </Section>

        <Section title="Lead fields">
          <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-[13px] sm:grid-cols-4">
            {PANEL_LEAD_FIELDS.map(({ field, label }) => {
              const guessed = !(field in draft.fields);
              const value = guessed ? (guess[field] ?? null) : (draft.fields[field] ?? null);
              return (
                <div key={field}>
                  <dt className="text-[12px] text-[var(--text-muted)]">{label}</dt>
                  <dd className="mt-0.5 flex flex-wrap items-center gap-1.5">
                    {value ? <MonoChip>{value}</MonoChip> : <span>Not used</span>}
                    {guessed ? <span className="text-[11.5px] text-[var(--text-faint)]">Guessed</span> : null}
                  </dd>
                </div>
              );
            })}
          </dl>
        </Section>

        {campaign.leadBucketKey ? (
          <Section title="Buckets">
            <div className="flex flex-col gap-2 text-[13px]">
              <p className="flex flex-wrap items-center gap-1.5">
                <span className="text-[var(--text-muted)]">Order</span>
                {ranked.length > 0 ? ranked.map((b, i) => (
                  <span key={b.folded}>
                    {i > 0 ? <span className="text-[var(--text-faint)]">› </span> : null}
                    {b.name}
                  </span>
                )) : <NotSet />}
              </p>
              <p className="flex flex-wrap items-center gap-1.5">
                <span className="text-[var(--text-muted)]">Disqualified</span>
                {onGuess && dqGuess === null ? (
                  <span className="text-[var(--text-faint)]">Guessed from names like ‘not interested’.</span>
                ) : (
                  <>
                    {disqualified.length === 0 ? <span>None</span> : disqualified.map((name) => <span key={name}>{name}</span>)}
                    {onGuess ? <span className="text-[11.5px] text-[var(--text-faint)]">Guessed</span> : null}
                  </>
                )}
              </p>
            </div>
          </Section>
        ) : null}

        <Section title="Daily rhythm">
          <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-[13px]">
            <div>
              <dt className="text-[12px] text-[var(--text-muted)]">Upload window</dt>
              <dd className="mt-0.5">
                {draft.uploadWindow
                  ? `${hourLabel(draft.uploadWindow.startHour)}–${hourLabel(draft.uploadWindow.endHour)}`
                  : 'Off'}
              </dd>
            </div>
            <div>
              <dt className="text-[12px] text-[var(--text-muted)]">Day-end summary</dt>
              <dd className="mt-0.5">
                {draft.dailySummary.enabled ? `Sent at ${hourLabel(draft.dailySummary.hour)}, ${zone}` : 'Off'}
              </dd>
            </div>
          </dl>
        </Section>
      </div>
    </Panel>
  );
}

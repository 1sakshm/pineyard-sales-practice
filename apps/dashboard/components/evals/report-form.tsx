'use client';

import { useId, useState } from 'react';
import { X } from 'lucide-react';
import { FormError, FormModal, ModalFooter } from '@/components/agents/form-modal';
import { Checkbox, Input, Select } from '@/components/ui/primitives';
import { hourLabel, isEmail, scheduleSentence, WEEKDAYS } from '@/lib/evals/format';
import type { Report, ReportFrequency, ReportInput, Scorecard } from '@/lib/evals/types';
import type { Agent } from '@/lib/types';

/**
 * Create or edit a scheduled report.
 *
 * A report is about one agent's calls, so the agent is required; the
 * scorecard narrows it further and is optional. The schedule is said back as
 * a sentence under the controls ("Every Monday at 9:00 am IST"), because three
 * selects in a row are easy to set and hard to read.
 *
 * Recipients are chips: typed, pasted or picked from the workspace's members,
 * each checked as an email before it becomes a chip, ten at most.
 */

const ZONES = [
  'Asia/Kolkata',
  'Asia/Dubai',
  'Asia/Singapore',
  'Europe/London',
  'America/New_York',
  'America/Los_Angeles',
  'UTC',
];

const MAX_RECIPIENTS = 10;

export function ReportForm({
  initial,
  agents,
  scorecards,
  memberEmails,
  onClose,
  onSave,
}: {
  initial: Report | null;
  agents: Agent[];
  scorecards: Scorecard[];
  memberEmails: string[];
  onClose: () => void;
  /** Resolves on success; rejects with the sentence to show. */
  onSave: (input: ReportInput) => Promise<void>;
}) {
  const [name, setName] = useState(initial?.name ?? 'Weekly QA summary');
  const [agentId, setAgentId] = useState(initial?.agent_id ?? agents[0]?.id ?? '');
  const [scorecardId, setScorecardId] = useState(initial?.scorecard_id ?? '');
  const [frequency, setFrequency] = useState<ReportFrequency>(initial?.frequency ?? 'weekly');
  const [day, setDay] = useState(initial?.day_of_week ?? 1);
  const [hour, setHour] = useState(initial?.hour ?? 9);
  const [timezone, setTimezone] = useState(initial?.timezone ?? 'Asia/Kolkata');
  const [recipients, setRecipients] = useState<string[]>(initial?.recipients ?? []);
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [draft, setDraft] = useState('');
  const [draftError, setDraftError] = useState<string | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listId = useId();

  const snapshot = JSON.stringify([name, agentId, scorecardId, frequency, day, hour, timezone, recipients, enabled, draft]);
  const [baseline] = useState(snapshot);
  const dirty = snapshot !== baseline;

  const zones = ZONES.includes(timezone) ? ZONES : [timezone, ...ZONES];
  const agentStillHere = !agentId || agents.some((a) => a.id === agentId);

  const addRecipients = (raw: string) => {
    const parts = raw.split(/[\s,;]+/).map((p) => p.trim()).filter(Boolean);
    if (parts.length === 0) return;
    const bad = parts.filter((p) => !isEmail(p));
    const next = [...recipients];
    for (const part of parts) {
      if (!isEmail(part)) continue;
      const lower = part.toLowerCase();
      if (!next.some((r) => r.toLowerCase() === lower)) next.push(part);
    }
    if (next.length > MAX_RECIPIENTS) {
      setDraftError(`A report can go to ${MAX_RECIPIENTS} people at most.`);
      setRecipients(next.slice(0, MAX_RECIPIENTS));
      setDraft('');
      return;
    }
    setRecipients(next);
    setDraft(bad.join(' '));
    setDraftError(bad.length ? `${bad.join(', ')} ${bad.length === 1 ? 'is not an email address' : 'are not email addresses'}.` : null);
  };

  const problems = {
    name: !name.trim() ? 'Name the report.' : null,
    agent: !agentId ? 'Choose the agent this report is about.' : null,
    recipients: recipients.length === 0 ? 'Add at least one person to send it to.' : null,
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setAttempted(true);
    setError(null);
    if (draft.trim()) {
      addRecipients(draft);
      return;
    }
    if (Object.values(problems).some(Boolean)) return;
    setSaving(true);
    try {
      await onSave({
        name: name.trim(),
        agent_id: agentId,
        scorecard_id: scorecardId || null,
        frequency,
        day_of_week: frequency === 'weekly' ? day : null,
        hour,
        timezone,
        recipients,
        enabled,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The report could not be saved.');
      setSaving(false);
    }
  };

  const label = 'mb-1.5 block text-[12px] font-medium text-[var(--text-muted)]';
  const hint = 'mt-1 text-[12px] text-[var(--danger)]';
  const suggestions = memberEmails.filter((email) => !recipients.some((r) => r.toLowerCase() === email.toLowerCase()));

  return (
    <FormModal title={initial ? 'Edit report' : 'New report'} onClose={onClose} dirty={dirty && !saving}>
      <form noValidate onSubmit={(event) => void submit(event)} className="space-y-4">
        <div>
          <label htmlFor="rp-name" className={label}>
            Report name
          </label>
          <Input id="rp-name" autoFocus maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
          {attempted && problems.name ? <p className={hint}>{problems.name}</p> : null}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="rp-agent" className={label}>
              Agent
            </label>
            <Select id="rp-agent" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
              {!agentStillHere ? <option value={agentId}>An agent no longer in this workspace</option> : null}
              {agents.length === 0 ? <option value="">No agents in this workspace</option> : null}
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </Select>
            {attempted && problems.agent ? <p className={hint}>{problems.agent}</p> : null}
          </div>
          <div>
            <label htmlFor="rp-scorecard" className={label}>
              Scorecard
            </label>
            <Select id="rp-scorecard" value={scorecardId} onChange={(e) => setScorecardId(e.target.value)}>
              <option value="">Every scorecard</option>
              {scorecards.map((card) => (
                <option key={card.id} value={card.id}>
                  {card.name}
                </option>
              ))}
            </Select>
          </div>
        </div>

        <fieldset>
          <legend className={label}>Send</legend>
          <div className="flex flex-wrap items-center gap-2">
            <div role="radiogroup" aria-label="How often" className="inline-flex rounded-[var(--radius)] border border-[var(--border-control)] p-0.5">
              {(['daily', 'weekly'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={frequency === value}
                  onClick={() => setFrequency(value)}
                  className={`h-8 rounded-[5px] px-3 text-[12.5px] transition-colors ${
                    frequency === value
                      ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                      : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]'
                  }`}
                >
                  {value === 'daily' ? 'Daily' : 'Weekly'}
                </button>
              ))}
            </div>
            {frequency === 'weekly' ? (
              <>
                <label htmlFor="rp-day" className="sr-only">
                  Day of the week
                </label>
                <Select id="rp-day" value={day} onChange={(e) => setDay(Number(e.target.value))} className="h-9 w-[130px]">
                  {WEEKDAYS.map((weekday, i) => (
                    <option key={weekday} value={i}>
                      {weekday}
                    </option>
                  ))}
                </Select>
              </>
            ) : null}
            <span className="text-[12.5px] text-[var(--text-muted)]">at</span>
            <label htmlFor="rp-hour" className="sr-only">
              Time
            </label>
            <Select id="rp-hour" value={hour} onChange={(e) => setHour(Number(e.target.value))} className="h-9 w-[110px]">
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>
                  {hourLabel(h)}
                </option>
              ))}
            </Select>
            <label htmlFor="rp-zone" className="sr-only">
              Time zone
            </label>
            <Select id="rp-zone" value={timezone} onChange={(e) => setTimezone(e.target.value)} className="h-9 w-[170px]">
              {zones.map((zone) => (
                <option key={zone} value={zone}>
                  {zone.replace(/_/g, ' ')}
                </option>
              ))}
            </Select>
          </div>
          <p className="mt-2 text-[12px] text-[var(--text-faint)]">
            {scheduleSentence({ frequency, day_of_week: frequency === 'weekly' ? day : null, hour, timezone })}, covering
            the {frequency === 'weekly' ? 'last 7 days' : 'last 24 hours'}.
          </p>
        </fieldset>

        <div>
          <label htmlFor="rp-recipients" className={label}>
            Send to
          </label>
          <div className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2 py-1.5 focus-within:border-[var(--accent)]">
            {recipients.map((email) => (
              <span
                key={email}
                className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-hover)] py-0.5 pr-1 pl-2 text-[12px]"
              >
                {email}
                <button
                  type="button"
                  aria-label={`Remove ${email}`}
                  onClick={() => setRecipients((all) => all.filter((r) => r !== email))}
                  className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[var(--text-faint)] hover:bg-[var(--border)] hover:text-[var(--text)]"
                >
                  <X size={11} />
                </button>
              </span>
            ))}
            <input
              id="rp-recipients"
              list={listId}
              value={draft}
              disabled={recipients.length >= MAX_RECIPIENTS}
              onChange={(event) => {
                setDraftError(null);
                const value = event.target.value;
                if (/[,;\s]$/.test(value)) addRecipients(value);
                else setDraft(value);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && draft.trim()) {
                  event.preventDefault();
                  addRecipients(draft);
                } else if (event.key === 'Backspace' && !draft && recipients.length) {
                  setRecipients((all) => all.slice(0, -1));
                }
              }}
              onBlur={() => draft.trim() && addRecipients(draft)}
              onPaste={(event) => {
                const text = event.clipboardData.getData('text');
                if (/[,;\s]/.test(text.trim())) {
                  event.preventDefault();
                  addRecipients(text);
                }
              }}
              placeholder={recipients.length ? '' : 'name@company.com'}
              className="min-w-[160px] flex-1 border-0 bg-transparent px-1 text-[13.5px] outline-none placeholder:text-[var(--text-faint)] disabled:cursor-not-allowed"
            />
            <datalist id={listId}>
              {suggestions.map((email) => (
                <option key={email} value={email} />
              ))}
            </datalist>
          </div>
          {draftError ? <p className={hint}>{draftError}</p> : null}
          {attempted && problems.recipients && !draftError ? <p className={hint}>{problems.recipients}</p> : null}
          <p className="mt-1 text-[12px] text-[var(--text-faint)]">
            Press Enter or a comma after each address. Up to {MAX_RECIPIENTS} people, inside or outside this workspace.
          </p>
        </div>

        <label className="flex items-center gap-2 text-[13px]">
          <Checkbox checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          Send on this schedule
        </label>

        <FormError>{error}</FormError>
        <ModalFooter onCancel={onClose} confirmLabel={initial ? 'Save report' : 'Create report'} pending={saving} />
      </form>
    </FormModal>
  );
}

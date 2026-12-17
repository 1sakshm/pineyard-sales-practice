'use client';

import { useId, useState } from 'react';
import { Panel, PanelBody, PanelHeader } from '@/components/agents/panel';
import { Button, Checkbox, Input, Label, Select } from '@/components/ui/primitives';
import { toast } from '@/components/ui/toast';
import { usePracticeContext, useReloadPracticeContext } from '@/components/practice-admin/practice-context';
import { practiceMessage } from '@/components/practice-admin/states';
import { useUnsavedGuard } from '@/lib/unsaved';
import { usePracticeApi } from '@/lib/practice/api';
import type { PracticeContext } from '@/lib/practice/types';
import { draftOf, settingsErrors, settingsPatch, type SettingsDraft } from '@/components/practice-admin/settings-draft';
import { titleOf, useDocumentTitle } from '@/lib/use-document-title';

/**
 * The lead's Settings tab (bigger bet "Lead Settings tab", PRD B7/C15).
 *
 * Three things a lead decides: how long a practice call may run (within the
 * maximum Pineyard set), the pass score new personas start with, and an optional
 * weekly goal agents see as a count (never a score). Each save is audited
 * server-side (`SETTINGS_UPDATED`).
 *
 * Beside them, the limits Pineyard sets, read-only and said so — a greyed control
 * with no reason reads as a bug — and the lead's own name and weekly-digest
 * choice.
 */

function LimitsForm({ context }: { context: PracticeContext }) {
  const api = usePracticeApi();
  const reload = useReloadPracticeContext();
  const base = useId();
  const [baseline, setBaseline] = useState<SettingsDraft>(() => draftOf(context));
  const [draft, setDraft] = useState<SettingsDraft>(baseline);
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const maxMins = Math.floor(context.settings.maxCallCapSecs / 60);
  const patch = settingsPatch(baseline, draft);
  const dirty = Object.keys(patch).length > 0;
  const errors = attempted ? settingsErrors(draft, context.settings.maxCallCapSecs) : {};
  useUnsavedGuard(dirty && !busy);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setAttempted(true);
    if (Object.keys(settingsErrors(draft, context.settings.maxCallCapSecs)).length > 0 || !dirty) return;
    setBusy(true);
    setError(null);
    try {
      const view = await api.updateSettings(patch);
      const next: SettingsDraft = {
        callCapMins: String(Math.round(view.callCapSecs / 60)),
        defaultPassScore: String(view.defaultPassScore),
        weeklyGoalCalls: view.weeklyGoalCalls === null ? '' : String(view.weeklyGoalCalls),
      };
      setBaseline(next);
      setDraft(next);
      setAttempted(false);
      reload();
      toast.success(
        'Settings saved',
        patch.callCapSecs !== undefined ? 'The new call length applies to calls started from now on.' : undefined,
      );
    } catch (err) {
      setError(practiceMessage(err, 'The settings could not be saved. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  const minuteOptions = Array.from({ length: Math.max(0, maxMins - 1) }, (_, i) => i + 2);

  return (
    <form onSubmit={(event) => void save(event)} noValidate>
      <Panel>
        <PanelHeader title="Practice calls" meta="Applies to your whole workspace" />
        <PanelBody className="flex flex-col gap-4">
          <div className="max-w-[320px]">
            <Label htmlFor={`${base}-cap`}>Longest call</Label>
            <Select
              id={`${base}-cap`}
              value={draft.callCapMins}
              aria-describedby={`${base}-cap-help${errors.callCapMins ? ` ${base}-cap-e` : ''}`}
              aria-invalid={errors.callCapMins ? true : undefined}
              onChange={(event) => setDraft({ ...draft, callCapMins: event.target.value })}
            >
              {minuteOptions.map((m) => (
                <option key={m} value={String(m)}>
                  {m} minutes
                </option>
              ))}
              {!minuteOptions.includes(Number(draft.callCapMins)) ? (
                <option value={draft.callCapMins}>{draft.callCapMins} minutes</option>
              ) : null}
            </Select>
            <p id={`${base}-cap-help`} className="mt-1 text-[12px] text-[var(--text-faint)]">
              Calls end on their own at this length. Pineyard allows up to {maxMins} minutes. A persona can set a shorter one.
              Calls already running keep the length they started with.
            </p>
            {errors.callCapMins ? (
              <p id={`${base}-cap-e`} className="mt-1 text-[12.5px] text-[var(--danger)]">
                {errors.callCapMins}
              </p>
            ) : null}
          </div>

          <div className="max-w-[200px]">
            <Label htmlFor={`${base}-pass`}>Default pass score</Label>
            <Input
              id={`${base}-pass`}
              inputMode="numeric"
              value={draft.defaultPassScore}
              aria-describedby={`${base}-pass-help${errors.defaultPassScore ? ` ${base}-pass-e` : ''}`}
              aria-invalid={errors.defaultPassScore ? true : undefined}
              onChange={(event) => setDraft({ ...draft, defaultPassScore: event.target.value })}
            />
            <p id={`${base}-pass-help`} className="mt-1 text-[12px] text-[var(--text-faint)]">
              What new personas start with. Existing personas keep their own.
            </p>
            {errors.defaultPassScore ? (
              <p id={`${base}-pass-e`} className="mt-1 text-[12.5px] text-[var(--danger)]">
                {errors.defaultPassScore}
              </p>
            ) : null}
          </div>

          <div className="max-w-[200px]">
            <Label htmlFor={`${base}-goal`}>Weekly goal (calls per agent)</Label>
            <Input
              id={`${base}-goal`}
              inputMode="numeric"
              value={draft.weeklyGoalCalls}
              placeholder="No goal"
              aria-describedby={`${base}-goal-help${errors.weeklyGoalCalls ? ` ${base}-goal-e` : ''}`}
              aria-invalid={errors.weeklyGoalCalls ? true : undefined}
              onChange={(event) => setDraft({ ...draft, weeklyGoalCalls: event.target.value })}
            />
            <p id={`${base}-goal-help`} className="mt-1 text-[12px] text-[var(--text-faint)]">
              Agents see “3 of 5 calls this week” in the practice app. It counts calls, never scores.
            </p>
            {errors.weeklyGoalCalls ? (
              <p id={`${base}-goal-e`} className="mt-1 text-[12.5px] text-[var(--danger)]">
                {errors.weeklyGoalCalls}
              </p>
            ) : null}
          </div>

          {error ? (
            <p role="alert" className="rounded-[var(--radius)] border border-[var(--danger)] px-3 py-2 text-[13px] text-[var(--danger)]">
              {error}
            </p>
          ) : null}
          <div className="flex items-center justify-end gap-2">
            {dirty ? (
              <>
                <span role="status" className="mr-auto text-[13px] font-medium">
                  Unsaved changes
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    setDraft(baseline);
                    setAttempted(false);
                  }}
                >
                  Discard
                </Button>
              </>
            ) : null}
            <Button type="submit" variant="primary" loading={busy} disabled={!dirty}>
              Save settings
            </Button>
          </div>
        </PanelBody>
      </Panel>
    </form>
  );
}

function StaffLimits({ context }: { context: PracticeContext }) {
  const s = context.settings;
  const rows: Array<[string, string]> = [
    ['Calls at the same time', `${s.liveCallCap} across the workspace`],
    ['Calls per agent per day', String(s.dailyLimit)],
    ['Longest call allowed', `${Math.floor(s.maxCallCapSecs / 60)} minutes`],
    ['Seats', s.seatLimit === null ? `${context.seats.used} used · no limit` : `${context.seats.used} of ${s.seatLimit} used`],
    ['Call history kept', s.retentionDays === null ? 'Indefinitely' : `${s.retentionDays} days`],
  ];
  return (
    <Panel>
      <PanelHeader title="Set by Pineyard" meta="Read-only — contact Pineyard to change these" />
      <dl className="divide-y divide-[var(--border)]">
        {rows.map(([label, value]) => (
          <div key={label} className="flex flex-wrap justify-between gap-2 px-4 py-2.5 text-[13px]">
            <dt className="text-[var(--text-muted)]">{label}</dt>
            <dd className="font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}

function MeForm({ context }: { context: PracticeContext }) {
  const api = usePracticeApi();
  const reload = useReloadPracticeContext();
  const base = useId();
  const [saved, setSaved] = useState({ name: context.me.name ?? '', digestOptOut: context.me.digestOptOut });
  const [name, setName] = useState(saved.name);
  const [digestOptOut, setDigestOptOut] = useState(saved.digestOptOut);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = name.trim() !== saved.name.trim() || digestOptOut !== saved.digestOptOut;
  useUnsavedGuard(dirty && !busy);

  if (context.as === 'SUPER_ADMIN') {
    return (
      <Panel>
        <PanelHeader title="You" />
        <PanelBody>
          <p className="text-[13px] text-[var(--text-muted)]">
            You are here as an Pineyard admin. Name and weekly digest settings belong to each sales lead.
          </p>
        </PanelBody>
      </Panel>
    );
  }

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!dirty) return;
    setBusy(true);
    setError(null);
    try {
      const me = await api.updateMe({
        ...(name.trim() !== saved.name.trim() ? { name: name.trim() || null } : {}),
        ...(digestOptOut !== saved.digestOptOut ? { digestOptOut } : {}),
      });
      setSaved({ name: me.name ?? '', digestOptOut: me.digestOptOut });
      setName(me.name ?? '');
      setDigestOptOut(me.digestOptOut);
      reload();
      toast.success('Saved');
    } catch (err) {
      setError(practiceMessage(err, 'That could not be saved. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(event) => void save(event)} noValidate>
      <Panel>
        <PanelHeader title="You" meta={context.me.email} />
        <PanelBody className="flex flex-col gap-4">
          <div className="max-w-[320px]">
            <Label htmlFor={`${base}-name`}>Your name</Label>
            <Input
              id={`${base}-name`}
              value={name}
              maxLength={80}
              placeholder="Shown to your agents in invites"
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <label className="flex items-start gap-2 text-[13px]">
            <Checkbox checked={!digestOptOut} onChange={(event) => setDigestOptOut(!event.target.checked)} className="mt-0.5" />
            <span>
              Email me a weekly summary
              <span className="block text-[12px] text-[var(--text-muted)]">
                Monday morning: calls, pass rate, biggest gaps and who needs a nudge.
              </span>
            </span>
          </label>
          {error ? (
            <p role="alert" className="rounded-[var(--radius)] border border-[var(--danger)] px-3 py-2 text-[13px] text-[var(--danger)]">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end">
            <Button type="submit" variant="primary" loading={busy} disabled={!dirty}>
              Save
            </Button>
          </div>
        </PanelBody>
      </Panel>
    </form>
  );
}

export default function PracticeSettingsPage() {
  const context = usePracticeContext();
  useDocumentTitle(titleOf('Settings', 'Sales Practice'));
  if (!context) return null;
  return (
    <div className="flex max-w-[760px] flex-col gap-5">
      <LimitsForm key={`${context.settings.callCapSecs}|${context.settings.defaultPassScore}|${context.settings.weeklyGoalCalls}`} context={context} />
      <StaffLimits context={context} />
      <MeForm context={context} />
    </div>
  );
}

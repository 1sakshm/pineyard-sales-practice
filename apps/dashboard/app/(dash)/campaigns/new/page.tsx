'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { useWorkspace } from '@/components/workspace-provider';
import { ApiError, useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { useUnsavedGuard } from '@/lib/unsaved';
import { Button, Input, Textarea } from '@/components/ui/primitives';
import { Field, Panel, PanelBody, PanelHeader } from '@/components/agents/panel';
import { Frozen, PendingNotice } from '@/components/agents/tab-state';
import { AgentPicker } from '@/components/campaigns/agent-picker';
import { CampaignTypePicker, isInboundFacing } from '@/components/campaigns/campaign-type-picker';
import { dialsCalls } from '@/lib/campaigns/inbound';
import { NumberListPicker } from '@/components/campaigns/number-list-picker';
import { FollowUpPolicyCard } from '@/components/campaigns/follow-up-policy-card';
import {
  MAX_DIALS_PER_DAY,
  MAX_FOLLOW_UP_HOURS,
  MAX_FOLLOW_UPS,
  MIN_DIALS_PER_DAY,
  MIN_FOLLOW_UP_HOURS,
  MIN_FOLLOW_UPS,
} from '@/lib/campaigns/goal';
import { DialingWindow } from '@/components/campaigns/dialing-window';
import {
  RetryPolicyEditor,
  type RetryPolicyValue,
} from '@/components/campaigns/retry-policy-editor';
import { DEFAULT_COUNTRIES } from '@/lib/campaigns/countries';
import { resizeCustomDelays, validateRetryPolicy } from '@/lib/campaigns/retry-policy';
import { EVERY_DAY, seedTimezone, windowError } from '@/lib/dialing-window';
import type { Agent, Campaign, CampaignType, PhoneNumber } from '@/lib/types';

/**
 * Creating a campaign.
 *
 * **A page, not the one-field dialog it replaces.** That dialog asked for a
 * name, created a draft, and left every decision with a consequence — how many
 * lines it holds, how many times a stranger's phone rings, which hours it may
 * ring in — to be found later on a settings form. A campaign is a
 * configuration, so it is configured where it is created, in numbered sections
 * that read in the order the decisions are made.
 *
 * Nothing here dials. The draft is created and its contacts are added on its
 * own page, which is what the fourth section says rather than leaving the
 * reader to discover it.
 *
 * Validation is submit-gated, the convention every form on this surface keeps:
 * a page that turns red while somebody is still filling in the first field is
 * scolding them for a state they are passing through.
 */

const MIN_CONCURRENCY = 1;
const MAX_CONCURRENCY = 10;

/** A whole number in range, or the fallback for a box that holds nothing
 *  readable. Never NaN: an unreadable box must not become a payload field. */
function wholeInRange(raw: string, min: number, max: number, fallback: number): number {
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed)) return fallback;

  return Math.max(min, Math.min(parsed, max));
}

/** Whether a box holds something the API would refuse. Clamping is fine for
 *  the value that gets SENT once the form has decided to submit; deciding
 *  whether to submit at all is a separate question, and one this page answers
 *  by refusing rather than by quietly creating a campaign at a number nobody
 *  typed. */
function outOfRange(raw: string, min: number, max: number): boolean {
  const parsed = Number.parseInt(raw, 10);

  return raw.trim() === '' || !Number.isInteger(parsed) || parsed < min || parsed > max;
}

export default function NewCampaignPage() {
  const { activeWorkspace } = useWorkspace();
  const api = useApi();
  const router = useRouter();

  const workspaceId = activeWorkspace?.id;
  const isAdmin = activeWorkspace?.role === 'ADMIN';

  const [form, setForm] = useState({
    name: '',
    // Outbound by default — the historical shape, and what a campaign is unless
    // the operator says otherwise. INBOUND/BOTH need an inbound-enabled agent.
    type: 'OUTBOUND' as CampaignType,
    description: '',
    agentId: '',
    phoneNumberIds: [] as string[],
    // A working day in a real timezone, not around the clock: three empty
    // columns are what nobody chose, and the backend defaults to these anyway.
    fromTime: '09:00',
    toTime: '21:00',
    timezone: '',
    // Every day, matching the API's own `[]`. A campaign nobody restricted
    // dials on every day, which is what an operator expects to have created.
    dialDays: [...EVERY_DAY],
    defaultCountry: 'IN',
    concurrencyLimit: '1',
    retryConcurrency: '0',
    // No floor, which is the old behaviour and the API's own default: retries
    // take whatever callbacks and resumes leave. Setting one is opting in.
    retrySharePercent: '0',
    // Follow-ups default **off**, deliberately, and this is not the API's own
    // default (2). Nothing on this page may opt somebody into paid re-dials
    // they did not ask for, which is the rule the retry count follows too.
    maxGoalFollowUps: '0',
    followUpDelayHours: '24',
    maxDialsPerDay: '2',
  });

  const [retry, setRetry] = useState<RetryPolicyValue>({
    // Retries default **off**. Nothing on this page may opt somebody into paid
    // re-dials they did not ask for.
    retryCount: 0,
    cooldownMinutes: 30,
    customCadence: false,
    retryDelaysMinutes: [],
  });

  const [agents, setAgents] = useState<Agent[] | null>(null);
  const [agentsLoading, setAgentsLoading] = useState(true);
  const [agentsError, setAgentsError] = useState<string | null>(null);

  const [numbers, setNumbers] = useState<PhoneNumber[] | null>(null);
  const [numbersLoading, setNumbersLoading] = useState(true);
  const [numbersError, setNumbersError] = useState<string | null>(null);

  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  // Read at await boundaries: switching workspaces does not navigate, so a
  // response for the workspace just left can otherwise paint under the new one.
  const activeRef = useRef(workspaceId);
  activeRef.current = workspaceId;
  const isCurrent = useCallback(() => activeRef.current === workspaceId, [workspaceId]);

  const loadAgents = useCallback(
    async (guard: () => boolean) => {
      if (!workspaceId) return;
      setAgentsLoading(true);
      setAgentsError(null);
      try {
        const data = await api<Agent[]>(`/api/workspaces/${workspaceId}/agents`);
        if (guard()) setAgents(data);
      } catch (err) {
        // Reported inside the field: one failed request must not make the rest
        // of the form unusable.
        if (guard()) setAgentsError(userMessage(err, 'Could not load agents.'));
      } finally {
        if (guard()) setAgentsLoading(false);
      }
    },
    [api, workspaceId],
  );

  const loadNumbers = useCallback(
    async (guard: () => boolean) => {
      if (!workspaceId) return;
      setNumbersLoading(true);
      setNumbersError(null);
      try {
        const data = await api<PhoneNumber[]>(
          // `inbound_agent` lets the picker grey out a number another agent
          // already answers, which an inbound start would be refused on.
          `/api/workspaces/${workspaceId}/phone-numbers?include=inbound_agent`,
        );
        if (guard()) setNumbers(data);
      } catch (err) {
        if (guard()) setNumbersError(userMessage(err, 'Could not load phone numbers.'));
      } finally {
        if (guard()) setNumbersLoading(false);
      }
    },
    [api, workspaceId],
  );

  useEffect(() => {
    let active = true;
    const guard = () => active && isCurrent();
    void loadAgents(guard);
    void loadNumbers(guard);
    return () => {
      active = false;
    };
  }, [loadAgents, loadNumbers, isCurrent]);

  /**
   * The timezone a new campaign opens on: the workspace's own most recent
   * choice, else Asia/Kolkata.
   *
   * Never the browser's zone — `Intl` reports the operator's laptop, and
   * somebody in Dubai configuring an India campaign would be handed Asia/Dubai
   * and might not notice. A failure is silent: this is a convenience nobody
   * asked for, and the field ends up with a sensible value either way.
   */
  useEffect(() => {
    if (!workspaceId) return;
    let active = true;
    const guard = () => active && isCurrent();

    void (async () => {
      try {
        const data = await api<{ campaigns: Campaign[] }>(
          `/api/workspaces/${workspaceId}/campaigns?include=none`,
        );
        if (guard()) {
          setForm((f) => (f.timezone ? f : { ...f, timezone: seedTimezone(data.campaigns) }));
        }
      } catch {
        if (guard()) setForm((f) => (f.timezone ? f : { ...f, timezone: seedTimezone(null) }));
      }
    })();

    return () => {
      active = false;
    };
  }, [api, workspaceId, isCurrent]);

  const dirty =
    form.name.trim().length > 0 ||
    form.description.trim().length > 0 ||
    form.agentId.length > 0 ||
    form.phoneNumberIds.length > 0;

  /** A page a stray sidebar click can leave, holding a configuration somebody
   *  has just made half a dozen decisions about. */
  useUnsavedGuard(dirty && !pending);

  const concurrencyLimit = wholeInRange(form.concurrencyLimit, MIN_CONCURRENCY, MAX_CONCURRENCY, 1);

  /**
   * At one line the reservation control is not on screen, so the payload
   * collapses to none rather than clamping to one: clamping would reserve the
   * campaign's only slot for retries — a setting nobody chose, and nobody can
   * see to undo.
   */
  const retryConcurrency =
    concurrencyLimit <= 1 ? 0 : wholeInRange(form.retryConcurrency, 0, concurrencyLimit, 0);

  /**
   * Kept whatever the reservation is, including none.
   *
   * The share bounds what callbacks and resumes may take of **every** pool the
   * dispatcher divides, and a campaign that reserves nothing still divides one
   * — its whole pass. Collapsing this to 0 when `retryConcurrency` is 0 would
   * silently discard the setting on exactly the campaigns it matters most to,
   * since 0 is the reservation's own default.
   */
  const retrySharePercent = wholeInRange(form.retrySharePercent, 0, 100, 0);

  const maxGoalFollowUps = wholeInRange(
    form.maxGoalFollowUps,
    MIN_FOLLOW_UPS,
    MAX_FOLLOW_UPS,
    0,
  );
  const followUpDelayHours = wholeInRange(
    form.followUpDelayHours,
    MIN_FOLLOW_UP_HOURS,
    MAX_FOLLOW_UP_HOURS,
    24,
  );
  const maxDialsPerDay = wholeInRange(
    form.maxDialsPerDay,
    MIN_DIALS_PER_DAY,
    MAX_DIALS_PER_DAY,
    2,
  );

  /**
   * The follow-up boxes, refused rather than clamped — the rule every other
   * control on this page follows. Clamping would create the campaign at a
   * number nobody typed, with nothing on screen saying it had happened.
   */
  const followUpError =
    outOfRange(form.maxGoalFollowUps, MIN_FOLLOW_UPS, MAX_FOLLOW_UPS) ||
    outOfRange(form.followUpDelayHours, MIN_FOLLOW_UP_HOURS, MAX_FOLLOW_UP_HOURS) ||
    outOfRange(form.maxDialsPerDay, MIN_DIALS_PER_DAY, MAX_DIALS_PER_DAY);

  /** Flat cadence sends an empty ladder. Rows left over from a look at the
   *  custom mode would otherwise govern attempts the operator cannot see. */
  const retryDelaysMinutes = retry.customCadence
    ? resizeCustomDelays(retry.retryDelaysMinutes, retry.retryCount, retry.cooldownMinutes)
    : [];

  const nameError = form.name.trim() ? null : 'Give the campaign a name.';
  const agentError = form.agentId ? null : 'Choose the agent that will make these calls.';

  // Offered with the reason and the fix rather than silently hidden: an
  // inbound-facing campaign needs an agent that can answer, so a chosen agent
  // with no inbound face is named here with what to do about it. The backend
  // enforces the same rule (422); this catches it before the request.
  const selectedAgent = (agents ?? []).find((a) => a.id === form.agentId) ?? null;
  const typeAgentError =
    isInboundFacing(form.type) && selectedAgent && !(selectedAgent.inbound_enabled ?? false)
      ? `${selectedAgent.name} can’t answer calls yet. Turn Inbound on for this agent before it can run an inbound campaign.`
      : null;

  const numberError =
    form.phoneNumberIds.length > 0
      ? null
      : isInboundFacing(form.type)
        ? 'Choose at least one number for this campaign to answer on.'
        : 'Choose at least one number to dial from.';
  const dialingWindowError = windowError(form);
  const retryIssues = validateRetryPolicy({
    retryCount: retry.retryCount,
    cooldownMinutes: retry.cooldownMinutes,
    retryDelaysMinutes,
  });
  /**
   * Whether this form should offer dialing at all.
   *
   * `form.type`, never a saved value — the type is a live picker on this page,
   * and a panel reading anything else would keep drawing a retry ladder under a
   * control that now says INBOUND.
   */
  const dials = dialsCalls(form.type);

  /**
   * The validation has to follow the controls off the screen.
   *
   * With the dialing panels hidden their values are whatever the form was
   * initialised with, so a rule that still read them would refuse an INBOUND
   * create over a box the operator cannot see and has no way to fix. Name, the
   * agent, the type/agent pairing and the numbers all stay — an inbound
   * campaign needs every one of them, the numbers to answer ON.
   */
  const blocking =
    nameError !== null ||
    agentError !== null ||
    typeAgentError !== null ||
    numberError !== null ||
    (dials &&
      (followUpError || dialingWindowError !== null || retryIssues.length > 0));

  const show = (message: string | null) => (submitted ? message : null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!workspaceId || pending) return;

    setSubmitted(true);
    if (blocking) return;

    setPending(true);
    setError(null);
    setErrorCode(null);

    try {
      const created = await api<Campaign>(`/api/workspaces/${workspaceId}/campaigns`, {
        method: 'POST',
        body: {
          name: form.name.trim(),
          type: form.type,
          // Empty is "no note", not an empty note.
          description: form.description.trim() || null,
          agentId: form.agentId,
          phoneNumberIds: form.phoneNumberIds,
          /**
           * A campaign that never dials sends nothing about dialing.
           *
           * Not merely cosmetic: these columns would sit in the database
           * describing a schedule, a retry ladder and a pace that govern
           * nothing, and the next reader of that row — a person or a query —
           * would believe them.
           */
          ...(dials
            ? {
                fromTime: form.fromTime || null,
                toTime: form.toTime || null,
                timezone: form.timezone || null,
                // Never `|| null`: `[]` is a legal value the API reads as every
                // day, and the form always holds a full week rather than an
                // empty one. The asymmetry — the form sending the explicit
                // seven where the API stores `[]` — is written down once, on
                // `dialDays` in `lib/campaigns/payload.ts`.
                dialDays: [...form.dialDays],
                defaultCountry: form.defaultCountry || null,
                concurrencyLimit,
                retryConcurrency,
                retrySharePercent,
                retryCount: retry.retryCount,
                cooldownMinutes: retry.cooldownMinutes,
                retryDelaysMinutes,
                maxGoalFollowUps,
                followUpDelayHours,
                maxDialsPerDay,
              }
            : {}),
          // `goalEnabled`, `maxTotalDials` and `immediateCallbackMinutes` are
          // deliberately absent: all three are inert columns the API accepts
          // for an older build's sake, and sending them would keep teaching
          // whoever reads this that a campaign has a ceiling and a resume gap
          // of its own.
        },
      });

      // Straight to its contacts: a draft with nothing to dial is the state
      // this page leaves behind, and adding them is the next thing to do.
      router.push(`/campaigns/${created.id}?tab=contacts`);
    } catch (err) {
      setError(userMessage(err, 'Could not create the campaign.'));
      setErrorCode(err instanceof ApiError ? err.code : null);
      setPending(false);
    }
  };

  if (!activeWorkspace) return null;

  if (!isAdmin) {
    // No disabled form behind it: a greyed-out control promises a capability
    // that is coming, and this one is not.
    return (
      <div className="px-8 py-7">
        <Link
          href="/campaigns"
          className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-muted)] hover:text-[var(--text)]"
        >
          <ArrowLeft size={14} /> Campaigns
        </Link>
        <h1 className="mt-4 text-[17px] font-semibold tracking-[-0.01em]">New campaign</h1>
        <p className="mt-2 max-w-[62ch] text-[13px] text-[var(--text-muted)]">
          Only workspace admins can create campaigns. Ask an admin or the workspace owner to set one
          up — you can read every campaign in this workspace once it exists.
        </p>
      </div>
    );
  }

  return (
    <div className="px-8 py-7">
      <Link
        href="/campaigns"
        className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-muted)] hover:text-[var(--text)]"
      >
        <ArrowLeft size={14} /> Campaigns
      </Link>

      <form onSubmit={(event) => void submit(event)} className="max-w-[760px]">
        <header className="mt-4 mb-5 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[17px] font-semibold tracking-[-0.01em]">New campaign</h1>
            <p className="mt-1 max-w-[62ch] text-[13px] text-[var(--text-muted)]">
              This creates a draft. Nothing is dialed until you add contacts and start it.
            </p>
          </div>

          <div className="flex flex-col items-end gap-1.5">
            <Button type="submit" variant="primary" loading={pending}>
              {pending ? 'Creating…' : 'Create draft'}
            </Button>
            {/* Beside the button that was pressed, which is where the reader is
                looking, rather than at the foot of four panels. */}
            {submitted && blocking ? (
              <span role="alert" className="text-[13px] text-[var(--danger)]">
                Fix the highlighted fields first.
              </span>
            ) : null}
          </div>
        </header>

        {error ? (
          <div
            role="status"
            className="mb-5 rounded-[var(--radius)] border border-[var(--danger)] px-3.5 py-2.5 text-[13px] text-[var(--danger)]"
          >
            {error}
            {/* The one refusal whose remedy lives on another page. */}
            {errorCode === 'INSUFFICIENT_CREDITS' ? (
              <>
                {' '}
                <Link href="/settings/billing" className="underline underline-offset-2">
                  Go to billing
                </Link>
              </>
            ) : null}
          </div>
        ) : null}

        {pending ? (
          <PendingNotice className="mb-5">Creating the draft.</PendingNotice>
        ) : null}

        {/* Frozen while the create is in flight: what is typed after the press
            is not in the draft being created, and would be lost on the way
            into it with nothing said. */}
        <Frozen frozen={pending}>
          <div className="flex flex-col gap-5">
            <Panel>
              <PanelHeader
                /* A lone numbered section is not a sequence. With the dialing
                   panels gone this is the whole form, so it loses its ordinal
                   rather than standing alone as a "1." with no "2." after it. */
                title={dials ? '1. Basics' : 'Basics'}
                meta={
                  dials
                    ? 'Who calls, from which numbers, and how many calls run at once.'
                    : 'Who answers, and on which numbers.'
                }
              />
              <PanelBody>
                <Field label="Name" htmlFor="campaign-name" error={show(nameError)}>
                  <Input
                    value={form.name}
                    maxLength={120}
                    autoFocus
                    placeholder="Diwali outreach"
                    onChange={(event) => setForm((f) => ({ ...f, name: event.target.value }))}
                  />
                </Field>

                <Field
                  label="Description"
                  htmlFor="campaign-description"
                  hint="Optional. What this run is for, so the next operator knows."
                >
                  <Textarea
                    rows={2}
                    value={form.description}
                    onChange={(event) => setForm((f) => ({ ...f, description: event.target.value }))}
                  />
                </Field>

                {/* A fieldset, not a Field: the control is a radiogroup with no
                    single element for a `for` attribute to name — the same shape
                    the numbers picker uses below. */}
                <fieldset className="py-2.5">
                  <legend className="mb-1.5 block text-[12px] font-medium text-[var(--text-muted)]">
                    Type
                  </legend>
                  <CampaignTypePicker
                    value={form.type}
                    onChange={(type) => setForm((f) => ({ ...f, type }))}
                  />
                  <p className="mt-1.5 text-[12px] text-[var(--text-faint)]">
                    What this campaign does with calls. It cannot be changed once the campaign starts.
                  </p>
                </fieldset>

                <Field
                  label="Agent"
                  htmlFor="campaign-agent"
                  error={show(agentError) ?? show(typeAgentError)}
                  hint="A campaign needs an agent before it can start."
                >
                  <AgentPicker
                    id="campaign-agent"
                    agents={agents}
                    loading={agentsLoading}
                    error={agentsError}
                    value={form.agentId}
                    assigned={null}
                    disabled={false}
                    onChange={(agentId) => setForm((f) => ({ ...f, agentId }))}
                    onRetry={() => void loadAgents(isCurrent)}
                  />
                </Field>

                {/* A fieldset rather than a label: the control is a list of rows
                    and an add-select, so there is no single element for a
                    `for` attribute to name. */}
                <fieldset className="py-2.5">
                  <legend className="mb-1.5 block text-[12px] font-medium text-[var(--text-muted)]">
                    {form.type === 'INBOUND'
                      ? 'Numbers to answer on'
                      : form.type === 'BOTH'
                        ? 'Numbers to dial from and answer on'
                        : 'Numbers to dial from'}
                  </legend>
                  <NumberListPicker
                    value={form.phoneNumberIds}
                    onChange={(phoneNumberIds) => setForm((f) => ({ ...f, phoneNumberIds }))}
                    numbers={numbers}
                    loading={numbersLoading}
                    error={numbersError}
                    disabled={false}
                    invalid={show(numberError) !== null}
                    onRetry={() => void loadNumbers(isCurrent)}
                    inbound={isInboundFacing(form.type) ? { agentId: form.agentId || null } : null}
                  />
                  {show(numberError) ? (
                    <p role="alert" className="mt-1.5 text-[12.5px] text-[var(--danger)]">
                      {numberError}
                    </p>
                  ) : null}
                </fieldset>

                <Field
                  label="Calls at once"
                  htmlFor="campaign-concurrency"
                  hint="Between 1 and 10. Your telephony provider's own channel limit still applies, and it may be lower."
                >
                  <input
                    type="number"
                    min={MIN_CONCURRENCY}
                    max={MAX_CONCURRENCY}
                    step={1}
                    value={form.concurrencyLimit}
                    onChange={(event) =>
                      setForm((f) => ({ ...f, concurrencyLimit: event.target.value }))
                    }
                    className={numberClass}
                  />
                </Field>

                {/* Only once there is more than one line to divide. At one line
                    a reservation is either nothing or the whole campaign. */}
                {concurrencyLimit > 1 ? (
                  <>
                    <Field
                      label="Slots reserved for retries"
                      htmlFor="campaign-retry-concurrency"
                      hint={`Out of the ${concurrencyLimit} simultaneous calls, keep this many for contacts that have already been called, so a backlog of them and a fresh import cannot starve each other. When one side has nothing to dial, the other borrows its slots. 0 keeps a single shared pool.`}
                    >
                      <input
                        type="number"
                        min={0}
                        max={concurrencyLimit}
                        step={1}
                        value={form.retryConcurrency}
                        onChange={(event) =>
                          setForm((f) => ({ ...f, retryConcurrency: event.target.value }))
                        }
                        className={numberClass}
                      />
                    </Field>
                  </>
                ) : null}

                {/* Shown whatever the reservation is, and at one line too. A campaign
                    that reserves nothing still divides its pass between the two, and 0
                    is the reservation's own default — so gating this on it would hide
                    the setting from most campaigns. And the value is sent at any
                    limit, so hidden at one line it would be a setting nothing on the
                    page admits to. */}
                <Field
                  label="Retries’ share, percent"
                  htmlFor="campaign-retry-share"
                  hint={`Of the slots that go to contacts already called${retryConcurrency > 0 ? ` — at least ${retryConcurrency} of them` : ''}, the share held for plain retries; the rest goes to callbacks someone asked for. A floor, not a ceiling — whichever side runs out of contacts first, the other takes the slack in the same pass. 0 sets no floor: callbacks go first, and retries take what is left.`}
                >
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    value={form.retrySharePercent}
                    onChange={(event) =>
                      setForm((f) => ({ ...f, retrySharePercent: event.target.value }))
                    }
                    className={numberClass}
                  />
                </Field>
              </PanelBody>
            </Panel>

            {/* Every panel below describes DIALING, and a campaign that only
                answers places no calls to schedule, retry or pace. */}
            {dials ? (
              <>
            <Panel>
              <PanelHeader
                title="2. Dialing window"
                meta="The hours this campaign is allowed to call in."
              />
              <PanelBody>
                <DialingWindow
                  bare
                  value={{
                    fromTime: form.fromTime,
                    toTime: form.toTime,
                    timezone: form.timezone,
                    dialDays: form.dialDays,
                  }}
                  onChange={(patch) => setForm((f) => ({ ...f, ...patch }))}
                  disabled={false}
                  error={show(dialingWindowError)}
                />

                <Field
                  label="Default country"
                  htmlFor="campaign-country"
                  hint="An uploaded number with no country code is read as this country, so a plain 10-digit Indian mobile number works as-is. A number that already carries its own code always keeps it."
                >
                  <select
                    value={form.defaultCountry}
                    onChange={(event) =>
                      setForm((f) => ({ ...f, defaultCountry: event.target.value }))
                    }
                    className="h-9 w-full max-w-[320px] rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2.5 text-[13.5px] focus:border-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)]"
                  >
                    {DEFAULT_COUNTRIES.map(({ code, label }) => (
                      <option key={code} value={code}>
                        {label}
                      </option>
                    ))}
                  </select>
                </Field>
              </PanelBody>
            </Panel>

            <section>
              <h2 className="mb-2 text-[11.5px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase">
                3. Calls per contact
              </h2>
              <RetryPolicyEditor
                value={retry}
                onChange={(patch) => setRetry((current) => ({ ...current, ...patch }))}
                disabled={false}
                dialWindow={{
                  fromTime: form.fromTime || null,
                  toTime: form.toTime || null,
                  timezone: form.timezone || null,
                  dialDays: form.dialDays,
                }}
                // A draft has no roster yet, so the sentence quotes what one
                // person would be put through rather than a ceiling of zero.
                totalContacts={0}
                showErrors={submitted}
              />

              {/*
                Under the retry panel, in the same section: the two are one
                decision read top to bottom — how patient to be with a number
                that never answers, then how often to go back to somebody who
                did. The card carries the sentence describing both.
              */}
              <div className="mt-4">
                <FollowUpPolicyCard
                  value={{
                    maxGoalFollowUps: form.maxGoalFollowUps,
                    followUpDelayHours: form.followUpDelayHours,
                    maxDialsPerDay: form.maxDialsPerDay,
                  }}
                  onChange={(next) => setForm((current) => ({ ...current, ...next }))}
                  idPrefix="new-"
                  retryCount={retry.retryCount}
                  showErrors={submitted}
                />
              </div>
            </section>

            <Panel>
              <PanelHeader title="4. Contacts" meta="Nothing to do here yet." />
              <PanelBody>
                <p className="max-w-[68ch] text-[13px] text-[var(--text-muted)]">
                  Contacts are added on the campaign&rsquo;s own page, once the draft exists — pick them
                  from your library, add everyone carrying a tag, or upload a CSV. The campaign stays
                  a draft, and dials nothing, until you start it there.
                </p>
              </PanelBody>
            </Panel>
              </>
            ) : null}
          </div>
        </Frozen>

      </form>
    </div>
  );
}

const numberClass =
  'h-9 w-24 rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2.5 text-[13.5px] tabular-nums focus:border-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)]';

'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { Button, FieldError, Input, Label, Select, Textarea } from '@/components/ui/primitives';
import { credits } from '@/lib/format';
import { BULK_LEAD_MAX, parseLeadLines, plural } from '@/lib/practice';
import { onboardCustomer } from './actions';
import type { OnboardResult } from '@/lib/types';

export interface PoolAgent {
  id: string;
  name: string;
  status: string | null;
}

export interface PoolNumber {
  id: string;
  did: string;
  monthly_price_credits: string;
  status: string;
  /** Reserved for internal use: staff may still hand it out, and the picker
   *  says so beside the price. */
  reserved?: boolean;
}

export interface AssignableTier {
  id: string;
  name: string;
  rate: string | null;
}

/** An amount of display credits: positive, at most four decimal places. The
 *  same rule the backend applies, checked here so an operator learns that
 *  `1.5.2` is not an amount before the round trip. */
const AMOUNT = /^\d+(\.\d{1,4})?$/;

/**
 * Everything a customer needs to place their first call, in one form.
 *
 * The parts are deliberately not four separate saves. Done by hand across the
 * console this is six writes with no transaction around them, and each
 * half-finished state is silent — a workspace whose owner has no membership
 * row cannot be opened by its owner, and nothing anywhere says so.
 */
export function OnboardForm({
  agents,
  numbers,
  tiers,
}: {
  agents: PoolAgent[];
  numbers: PoolNumber[];
  tiers: AssignableTier[];
}) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [agentIds, setAgentIds] = useState<string[]>([]);
  const [phoneNumberIds, setPhoneNumberIds] = useState<string[]>([]);
  const [amount, setAmount] = useState('');
  const [tierId, setTierId] = useState('');
  const [practiceOn, setPracticeOn] = useState(false);
  const [practiceStatus, setPracticeStatus] = useState<'SETUP' | 'LIVE'>('SETUP');
  const [leadText, setLeadText] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<OnboardResult | null>(null);
  // Remembered for the receipt: an API older than the fieldset ignores it, and
  // the receipt has to tell "not asked for" from "asked for, not reported".
  const [practiceAsked, setPracticeAsked] = useState(false);

  const tier = tiers.find((row) => row.id === tierId) ?? null;
  const parsedLeads = parseLeadLines(leadText);

  // The pools are props, and they change underneath this form: a refusal
  // refreshes them, and so does anybody else assigning an agent. A selected id
  // the pool no longer holds is exactly the id the backend just refused, so it
  // leaves the selection rather than being re-sent on the retry.
  useEffect(() => {
    setAgentIds((list) => prune(list, agents));
  }, [agents]);
  useEffect(() => {
    setPhoneNumberIds((list) => prune(list, numbers));
  }, [numbers]);

  function toggle(list: string[], id: string): string[] {
    return list.includes(id) ? list.filter((value) => value !== id) : [...list, id];
  }

  function review(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setDone(null);

    // Checked here as well as at the API, because a round trip to learn that
    // an address has no @ in it is a round trip nobody needed.
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) {
      setError('Enter the customer’s email address.');
      return;
    }
    if (!workspaceName.trim()) {
      setError('Give the workspace a name — the customer sees it on every page.');
      return;
    }
    if (!AMOUNT.test(amount.trim()) || Number(amount) <= 0) {
      setError(
        'Enter an opening credit greater than zero, e.g. 500. At most 4 decimal places.',
      );
      return;
    }

    if (practiceOn) {
      if (parsedLeads.invalid.length > 0) {
        setError(
          `These sales lead lines hold no email address: ${parsedLeads.invalid.slice(0, 3).join(' · ')}. Fix or delete them.`,
        );
        return;
      }
      if (parsedLeads.entries.length > BULK_LEAD_MAX) {
        setError(`Add at most ${BULK_LEAD_MAX} sales leads here; more can be added on the workspace page.`);
        return;
      }
    }

    setConfirming(true);
  }

  async function apply() {
    setSubmitting(true);
    setError(null);

    const result = await onboardCustomer({
      email: email.trim(),
      workspaceName: workspaceName.trim(),
      agentIds,
      phoneNumberIds,
      credits: amount.trim(),
      tierId: tierId || null,
      ...(practiceOn
        ? { practice: { status: practiceStatus, leads: parsedLeads.entries } }
        : {}),
    });

    setSubmitting(false);
    setConfirming(false);

    if (!result.ok) {
      // The refusals that matter here — an agent or a number somebody else
      // took first — tell the operator to refresh the pool and try again. So
      // refresh it: the pickers re-render from the new props, and the effect
      // above drops the id that was just refused.
      setError(result.message);
      router.refresh();
      return;
    }

    setPracticeAsked(practiceOn);
    setDone(result.result);
    setEmail('');
    setWorkspaceName('');
    setAgentIds([]);
    setPhoneNumberIds([]);
    setAmount('');
    setTierId('');
    setPracticeOn(false);
    setPracticeStatus('SETUP');
    setLeadText('');
    router.refresh();
  }

  if (done) {
    return (
      <Receipt result={done} practiceAsked={practiceAsked} onAgain={() => setDone(null)} />
    );
  }

  if (confirming) {
    return (
      <div className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--surface)] p-4">
        <p className="text-[13.5px] font-medium">Confirm this onboarding</p>
        <p className="mt-1 max-w-[76ch] text-[12.5px] text-[var(--text-muted)]">
          Everything below happens in one transaction: either all of it lands, or none of it
          does.
        </p>

        <dl className="mt-3 space-y-1.5 text-[13px]">
          <Row label="Customer">{email.trim()}</Row>
          <Row label="Workspace">{workspaceName.trim()}</Row>
          <Row label="Agents">
            {agentIds.length
              ? agents
                  .filter((agent) => agentIds.includes(agent.id))
                  .map((agent) => agent.name)
                  .join(', ')
              : 'None'}
          </Row>
          <Row label="Phone numbers">
            {phoneNumberIds.length
              ? numbers
                  .filter((number) => phoneNumberIds.includes(number.id))
                  .map((number) => number.did)
                  .join(', ')
              : 'None'}
          </Row>
          <Row label="Opening credit">{credits(amount.trim())}</Row>
          <Row label="Tier">{tier ? tier.name : 'The platform default'}</Row>
          <Row label="Sales Practice">
            {practiceOn
              ? `${practiceStatus === 'LIVE' ? 'Live' : 'Setup'}, ${plural(parsedLeads.entries.length, 'sales lead')}`
              : 'Not set up'}
          </Row>
        </dl>

        {practiceOn && parsedLeads.entries.length > 0 ? (
          <p className="mt-3 max-w-[76ch] text-[12.5px] text-[var(--text-muted)]">
            Each sales lead is emailed an invite to the dashboard
            {practiceStatus === 'SETUP'
              ? '. Their sales agents get theirs only when the workspace goes live.'
              : ', and their agents can start calls as soon as they are added.'}
          </p>
        ) : null}

        {phoneNumberIds.length ? (
          <p className="mt-3 max-w-[76ch] text-[12.5px] text-[var(--warning)]">
            Assigning a number starts its billing cycle. Nothing is charged today; the first
            renewal falls a month from now and is charged to this account.
          </p>
        ) : null}

        <div className="mt-4 flex gap-2">
          <Button variant="primary" onClick={apply} loading={submitting}>
            Onboard customer
          </Button>
          <Button onClick={() => setConfirming(false)} disabled={submitting}>
            Back
          </Button>
        </div>

        <FieldError>{error}</FieldError>
      </div>
    );
  }

  return (
    <form onSubmit={review} className="space-y-5">
      <fieldset className="rounded-[var(--radius-lg)] border border-[var(--border)] p-4">
        <legend className="px-1 text-[13.5px] font-medium">Who and what</legend>

        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="email">Customer email</Label>
            {/* `inputMode` rather than `type="email"`: the native type blocks
                submission with a browser tooltip, so the form's own message —
                in the console's own error style, announced as an alert — would
                never be the one the operator reads. */}
            <Input
              id="email"
              inputMode="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="ops@example.com"
              autoComplete="off"
            />
            <p className="mt-1 text-[12px] text-[var(--text-muted)]">
              An existing account is reused. A new address gets a sign-in identity, and no
              email is sent — tell them yourself.
            </p>
          </div>

          <div>
            <Label htmlFor="workspace">Workspace name</Label>
            <Input
              id="workspace"
              value={workspaceName}
              onChange={(event) => setWorkspaceName(event.target.value)}
              placeholder="Moomba Foods"
            />
            <p className="mt-1 text-[12px] text-[var(--text-muted)]">
              The customer sees this on every page. Its address is generated from it.
            </p>
          </div>
        </div>
      </fieldset>

      <fieldset className="rounded-[var(--radius-lg)] border border-[var(--border)] p-4">
        <legend className="px-1 text-[13.5px] font-medium">What they get</legend>

        <div className="mt-2 grid gap-4 lg:grid-cols-2">
          <Picker
            title="Agents"
            empty="No agent is unassigned. Sync the pool, or free one on the Agents page."
            hint="Only agents nobody holds can be assigned."
            items={agents.map((agent) => ({
              id: agent.id,
              label: agent.name,
              detail: agent.status ?? 'no status',
            }))}
            selected={agentIds}
            onToggle={(id) => setAgentIds((list) => toggle(list, id))}
          />

          <Picker
            title="Phone numbers"
            empty="No number is free. Sync the inventory, or release one on the Phone numbers page."
            hint="Only numbers in the shared pool can be assigned."
            items={numbers.map((number) => ({
              id: number.id,
              label: number.did,
              detail: `${credits(number.monthly_price_credits)}/mo${
                number.reserved ? ' · Internal' : ''
              }`,
            }))}
            selected={phoneNumberIds}
            onToggle={(id) => setPhoneNumberIds((list) => toggle(list, id))}
          />
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-[200px_1fr]">
          <div>
            <Label htmlFor="credits">Opening credit</Label>
            <Input
              id="credits"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              placeholder="500"
              inputMode="decimal"
            />
            <p className="mt-1 text-[12px] text-[var(--text-muted)]">
              Recorded in the ledger as an onboarding credit.
            </p>
          </div>

          <div>
            <Label htmlFor="tier">Tier</Label>
            <Select
              id="tier"
              value={tierId}
              onChange={(event) => setTierId(event.target.value)}
            >
              <option value="">Leave on the platform default</option>
              {tiers.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name}
                  {row.rate ? ` — ${credits(row.rate)}/min` : ' — unpriced'}
                </option>
              ))}
            </Select>
            <p className="mt-1 text-[12px] text-[var(--text-muted)]">
              They pay the list price until somebody gives them a rate of their own on the
              account page. Leaving this unset means the platform default applies — which is
              nothing at all when no default is set.
            </p>
          </div>
        </div>
      </fieldset>

      <fieldset className="rounded-[var(--radius-lg)] border border-[var(--border)] p-4">
        <legend className="px-1 text-[13.5px] font-medium">Sales Practice (optional)</legend>

        <label className="mt-1 flex items-start gap-2.5 text-[13px]">
          <input
            type="checkbox"
            checked={practiceOn}
            onChange={(event) => setPracticeOn(event.target.checked)}
            className="mt-0.5 accent-[var(--accent)]"
          />
          <span>
            Set up Sales Practice for this workspace
            <span className="block text-[12px] text-[var(--text-muted)]">
              The AI role-play product. It can also be switched on later from the workspace page.
            </span>
          </span>
        </label>

        {practiceOn ? (
          <div className="mt-3 grid gap-4 lg:grid-cols-[240px_1fr]">
            <fieldset>
              <legend className="mb-1.5 text-[12px] font-medium text-[var(--text-muted)]">
                Start in
              </legend>
              <label className="flex items-start gap-2 text-[13px]">
                <input
                  type="radio"
                  name="practice-status"
                  checked={practiceStatus === 'SETUP'}
                  onChange={() => setPracticeStatus('SETUP')}
                  className="mt-0.5 accent-[var(--accent)]"
                />
                <span>
                  Setup
                  <span className="block text-[12px] text-[var(--text-muted)]">
                    Leads build and test personas first; agents wait.
                  </span>
                </span>
              </label>
              <label className="mt-2 flex items-start gap-2 text-[13px]">
                <input
                  type="radio"
                  name="practice-status"
                  checked={practiceStatus === 'LIVE'}
                  onChange={() => setPracticeStatus('LIVE')}
                  className="mt-0.5 accent-[var(--accent)]"
                />
                <span>
                  Live
                  <span className="block text-[12px] text-[var(--text-muted)]">
                    Agents can practise as soon as they are added.
                  </span>
                </span>
              </label>
            </fieldset>

            <div>
              <Label htmlFor="practice-leads">Sales leads, one per line</Label>
              <Textarea
                id="practice-leads"
                rows={4}
                value={leadText}
                onChange={(event) => setLeadText(event.target.value)}
                placeholder={'Priya Shah, priya@company.com\nraj@company.com'}
              />
              <p className="mt-1 text-[12px] text-[var(--text-muted)]">
                Optional. <code>email</code> or <code>Name, email</code>.{' '}
                {leadText.trim()
                  ? `${plural(parsedLeads.entries.length, 'address', 'addresses')} read${
                      parsedLeads.invalid.length
                        ? `, ${plural(parsedLeads.invalid.length, 'line')} not understood`
                        : ''
                    }.`
                  : 'Without a lead nobody can run it from the dashboard except a super admin.'}
              </p>
            </div>
          </div>
        ) : null}
      </fieldset>

      <FieldError>{error}</FieldError>

      <Button type="submit" variant="primary">
        Review
      </Button>
    </form>
  );
}

/** The ids in `selected` that `pool` still holds — the same array when nothing
 *  left, so an unchanged pool does not re-render the pickers. */
function prune(selected: string[], pool: Array<{ id: string }>): string[] {
  const kept = selected.filter((id) => pool.some((item) => item.id === id));
  return kept.length === selected.length ? selected : kept;
}

function Picker({
  title,
  hint,
  empty,
  items,
  selected,
  onToggle,
}: {
  title: string;
  hint: string;
  empty: string;
  items: Array<{ id: string; label: string; detail: string }>;
  selected: string[];
  onToggle: (id: string) => void;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <span className="text-[12px] font-medium text-[var(--text-muted)]">{title}</span>
        <span className="text-[12px] text-[var(--text-faint)]">
          {selected.length} of {items.length} selected
        </span>
      </div>

      {items.length === 0 ? (
        <p className="rounded-[var(--radius)] border border-dashed border-[var(--border)] px-3 py-4 text-[12.5px] text-[var(--text-muted)]">
          {empty}
        </p>
      ) : (
        <>
          {/* The whole pool, scrolled rather than paged: this list is short by
              construction — anything in it is something nobody holds. */}
          <ul className="max-h-[196px] overflow-y-auto rounded-[var(--radius)] border border-[var(--border)]">
            {items.map((item) => (
              <li key={item.id} className="border-b border-[var(--border)] last:border-b-0">
                <label className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-[13px] transition-colors duration-[var(--dur-fast)] ease-[var(--ease)] hover:bg-[var(--surface-hover)]">
                  <input
                    type="checkbox"
                    checked={selected.includes(item.id)}
                    onChange={() => onToggle(item.id)}
                    className="accent-[var(--accent)]"
                  />
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  <span className="shrink-0 text-[12px] text-[var(--text-faint)]">
                    {item.detail}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-[12px] text-[var(--text-muted)]">{hint}</p>
        </>
      )}
    </div>
  );
}

/**
 * What was created, with the way into it.
 *
 * A success message that says only "done" leaves the operator to go and find
 * the workspace to check — which on a write this wide is exactly what they
 * will do, every time.
 */
function Receipt({
  result,
  practiceAsked,
  onAgain,
}: {
  result: OnboardResult;
  practiceAsked: boolean;
  onAgain: () => void;
}) {
  return (
    <div className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--surface)] p-4">
      <p role="status" className="text-[13.5px] font-medium text-[var(--success)]">
        {result.workspace.name} is ready.
      </p>

      <dl className="mt-3 space-y-1.5 text-[13px]">
        <Row label="Account">
          <Link
            href={`/accounts/${result.account.id}`}
            className="text-[var(--accent)] hover:underline"
          >
            {result.account.email}
          </Link>
          <span className="ml-2 text-[12px] text-[var(--text-muted)]">
            {result.account.created ? 'new account' : 'existing account'}
          </span>
        </Row>
        <Row label="Workspace">
          <Link
            href={`/workspaces/${result.workspace.id}`}
            className="text-[var(--accent)] hover:underline"
          >
            {result.workspace.slug}
          </Link>
        </Row>
        <Row label="Agents">{result.assigned.agents}</Row>
        <Row label="Phone numbers">{result.assigned.phone_numbers}</Row>
        <Row label="Opening credit">{credits(result.assigned.credits)}</Row>
        <Row label="Tier">{result.assigned.tier ?? 'The platform default'}</Row>
        {practiceAsked || result.practice ? (
          <Row label="Sales Practice">
            {result.practice ? (
              `${result.practice.status === 'LIVE' ? 'Live' : result.practice.status === 'SETUP' ? 'Setup' : 'Off'}, ${plural(result.practice.leads, 'sales lead')} invited`
            ) : (
              <span className="text-[var(--warning)]">
                Not reported — check the workspace page and set it up there
              </span>
            )}
          </Row>
        ) : null}
      </dl>

      <p className="mt-3 max-w-[76ch] text-[12.5px] text-[var(--text-muted)]">
        {result.account.clerk_user_created
          ? 'They have a sign-in identity but have never used it, and nothing was emailed to them. Tell them the address to sign in with.'
          : 'They already had a sign-in identity, so they can open this workspace as soon as you tell them it exists.'}
      </p>

      <div className="mt-4">
        <Button onClick={onAgain}>Onboard another</Button>
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="shrink-0 text-[var(--text-muted)]">{label}</dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </div>
  );
}

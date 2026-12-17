'use client';

import { Suspense, useEffect, useId, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, ArrowUpDown, UserPlus, Users } from 'lucide-react';
import { EmptyState, SkeletonRows } from '@/components/evals/states';
import { FormError, FormModal, ModalFooter } from '@/components/agents/form-modal';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Button, Checkbox, Input, Label, Select } from '@/components/ui/primitives';
import { toast } from '@/components/ui/toast';
import { AddAgentsDialog } from '@/components/practice-admin/add-agents-dialog';
import { AssignDialog } from '@/components/practice-admin/assign-dialog';
import { CopyAppLinkButton, usePracticeAppUrl } from '@/components/practice-admin/copy-app-link';
import { ExportButton } from '@/components/practice-admin/export-button';
import { FilterBar, usePracticeFilters, withFilters } from '@/components/practice-admin/filters';
import { AgentStatusPill, TrendMark } from '@/components/practice-admin/marks';
import { nudgeOutcome } from '@/components/practice-admin/nudges-panel';
import { usePracticeContext, useReloadPracticeContext } from '@/components/practice-admin/practice-context';
import { PracticeLoadError, practiceMessage } from '@/components/practice-admin/states';
import { usePersonaList, useReportLoad } from '@/components/practice-admin/use-practice';
import { practicePath, usePracticeApi } from '@/lib/practice/api';
import {
  AGENT_STATUS_LABEL,
  INVITE_STATUS_LABEL,
  formatCredits,
  formatDate,
  formatPercent,
  formatRelative,
  formatScore,
  repName,
} from '@/lib/practice/format';
import {
  filterAgents,
  isSelectable,
  nextSort,
  pruneSelection,
  sortAgents,
  type TeamSort,
  type TeamSortKey,
} from '@/lib/practice/team';
import type { AgentStatus, AgentWithTotals } from '@/lib/practice/types';

/**
 * The team (PRD C2): every sales rep on the lead's team — or every team, for
 * a super admin — with status and invite in words and their numbers for the
 * window. Search by name or email, sort any column, hide removed reps (the
 * default), select reps to remind, assign practice to or (super admin) move.
 * Add by paste or CSV; resend an invite to a rep who has not signed in;
 * restore or erase a removed rep. Below `sm` the table becomes cards.
 *
 * `?status=INVITED` (the Overview's "never signed in" link) is a filter in
 * the URL; search, sort and selection are this view's own state, and the
 * selection is cleared whenever what is shown changes.
 */

const TH = 'border-b border-[var(--border)] px-3 py-2 text-left text-[11.5px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase whitespace-nowrap';
const TD = 'border-b border-[var(--border)] px-3 py-2.5 align-middle';

const STATUS_FILTERS: Array<{ value: AgentStatus | ''; label: string }> = [
  { value: '', label: 'All reps' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'INVITED', label: 'Never signed in' },
  { value: 'REMOVED', label: 'Removed' },
];

function InviteCell({ agent }: { agent: AgentWithTotals }) {
  if (agent.erasedAt) return <span className="text-[var(--text-faint)]">Personal data erased</span>;
  if (agent.declinedAt) return <span className="text-[var(--warning)]">Declined the invite</span>;
  if (agent.status === 'ACTIVE') {
    return <span className="text-[var(--text-muted)]">{agent.joinedAt ? `Joined ${formatRelative(agent.joinedAt)}` : 'Signed in'}</span>;
  }
  if (agent.status === 'REMOVED') return <span className="text-[var(--text-faint)]">Removed {agent.removedAt ? formatRelative(agent.removedAt) : ''}</span>;
  const label = agent.inviteStatus ? INVITE_STATUS_LABEL[agent.inviteStatus] ?? agent.inviteStatus : 'Invited';
  const failed = agent.inviteStatus === 'FAILED' || agent.inviteStatus === 'NOT_SENT';
  return (
    <span className={failed ? 'text-[var(--danger)]' : 'text-[var(--text-muted)]'} title={agent.invitedAt ? formatDate(agent.invitedAt) : undefined}>
      {label}
      {agent.invitedAt && !failed ? ` · ${formatRelative(agent.invitedAt)}` : ''}
    </span>
  );
}

function SortHeader({
  label,
  sortKey,
  sort,
  onSort,
  align,
}: {
  label: string;
  sortKey: TeamSortKey;
  sort: TeamSort | null;
  onSort: (key: TeamSortKey) => void;
  align?: 'end';
}) {
  const active = sort?.key === sortKey;
  const Icon = !active ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th
      scope="col"
      className={`${TH} ${align === 'end' ? 'text-right' : ''}`}
      aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`inline-flex items-center gap-1 uppercase tracking-[0.06em] hover:text-[var(--text)] ${active ? 'text-[var(--text)]' : ''}`}
      >
        {label}
        <Icon size={11} aria-hidden className={active ? '' : 'opacity-50'} />
      </button>
    </th>
  );
}

function RenameDialog({ agent, onClose, onSaved }: { agent: AgentWithTotals; onClose: () => void; onSaved: () => void }) {
  const api = usePracticeApi();
  const id = useId();
  const [name, setName] = useState(agent.name ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length > 80) {
      setError('Keep the name to 80 characters.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.renameAgent(agent.id, trimmed ? trimmed : null);
      onSaved();
      onClose();
    } catch (err) {
      setError(practiceMessage(err, 'The name could not be saved. Try again.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <FormModal title="Rep's name" onClose={onClose} dirty={name !== (agent.name ?? '')}>
      <form onSubmit={(event) => void submit(event)}>
        <p className="mb-3 text-[13px] text-[var(--text-muted)]">{agent.email}</p>
        <Label htmlFor={id}>Name</Label>
        <Input id={id} value={name} maxLength={80} onChange={(event) => setName(event.target.value)} autoFocus placeholder="Priya Sharma" />
        <p className="mt-1 text-[12px] text-[var(--text-faint)]">Shown in your reports. Leave empty to show the email.</p>
        <FormError>{error}</FormError>
        <ModalFooter onCancel={onClose} confirmLabel="Save name" pending={busy} />
      </form>
    </FormModal>
  );
}

function AgentsBody() {
  const api = usePracticeApi();
  const workspaceId = api.workspaceId ?? '';
  const context = usePracticeContext();
  const reloadContext = useReloadPracticeContext();
  const appUrl = usePracticeAppUrl();
  const superAdmin = context?.as === 'SUPER_ADMIN';
  const { filters, update } = usePracticeFilters();
  const personas = usePersonaList();
  const rawStatus = filters.params.get('status') ?? '';
  const status = (['ACTIVE', 'INVITED', 'REMOVED'] as string[]).includes(rawStatus) ? (rawStatus as AgentStatus) : '';
  const [showRemoved, setShowRemoved] = useState(false);
  const includeRemoved = showRemoved || status === 'REMOVED';
  const agents = useReportLoad<AgentWithTotals[]>(
    api.workspaceId ? `practice-agents|${api.workspaceId}|${filters.key}|${includeRemoved ? 'all' : 'live'}` : null,
    () => api.agents({ ...filters.query, ...(includeRemoved ? { includeRemoved: true } : {}) }),
  );
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<TeamSort | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<AgentWithTotals | null>(null);
  const [erasing, setErasing] = useState<AgentWithTotals | null>(null);
  const [renaming, setRenaming] = useState<AgentWithTotals | null>(null);
  const [dialogBusy, setDialogBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [assigning, setAssigning] = useState(false);
  const [moveTo, setMoveTo] = useState('');
  const [bulkBusy, setBulkBusy] = useState<'move' | 'nudge' | null>(null);

  const all = useMemo(() => agents.data ?? [], [agents.data]);
  const shown = useMemo(
    () => sortAgents(filterAgents(all, { search, status, showRemoved }), sort),
    [all, search, status, showRemoved, sort],
  );
  const selectableShown = shown.filter(isSelectable);
  const existing = useMemo(() => new Map(all.map((a) => [a.email.toLowerCase(), a.status])), [all]);
  const liveLeads = (context?.leads ?? []).filter((l) => !l.removedAt);
  const seats = context?.seats ?? null;

  // A selection only ever names rows on screen that can still be acted on:
  // a filter, a search or a refresh that hides or removes a row drops it.
  useEffect(() => {
    setSelected((prev) => pruneSelection(prev, shown));
  }, [shown]);
  useEffect(() => {
    setSelected(new Set());
  }, [filters.key, status, showRemoved, search]);

  const afterWrite = () => {
    agents.refresh();
    reloadContext();
  };

  const resend = async (agent: AgentWithTotals) => {
    setRowBusy(agent.id);
    try {
      const { inviteStatus } = await api.resendInvite(agent.id);
      if (inviteStatus === 'FAILED' || inviteStatus === 'NOT_SENT') {
        toast.danger('Invite not sent', `${agent.email} can still sign in to the practice app with this email.`);
      } else if (inviteStatus === 'HELD') {
        toast.success('Invite held', 'It goes out when Pineyard switches Sales Practice on.');
      } else {
        toast.success('Invite on its way', `A new invite is going to ${agent.email}.`);
      }
      agents.refresh();
    } catch (err) {
      toast.danger('Invite not sent', practiceMessage(err, 'Try again.'));
    } finally {
      setRowBusy(null);
    }
  };

  const restore = async (agent: AgentWithTotals) => {
    setRowBusy(agent.id);
    try {
      await api.restoreAgent(agent.id);
      toast.success('Rep added back', repName(agent));
      afterWrite();
    } catch (err) {
      toast.danger('Could not add the rep back', practiceMessage(err, 'Try again.'));
    } finally {
      setRowBusy(null);
    }
  };

  const remove = async () => {
    if (!removing) return;
    setDialogBusy(true);
    setDialogError(null);
    try {
      await api.removeAgent(removing.id);
      toast.success('Rep removed', repName(removing));
      setRemoving(null);
      afterWrite();
    } catch (err) {
      setDialogError(practiceMessage(err, 'The rep could not be removed. Try again.'));
    } finally {
      setDialogBusy(false);
    }
  };

  const erase = async () => {
    if (!erasing) return;
    setDialogBusy(true);
    setDialogError(null);
    try {
      const { sessions } = await api.eraseAgent(erasing.id);
      toast.success('Personal data erased', `${sessions} ${sessions === 1 ? 'call was' : 'calls were'} cleared of transcripts and notes.`);
      setErasing(null);
      afterWrite();
    } catch (err) {
      setDialogError(practiceMessage(err, 'The rep could not be erased. Try again.'));
    } finally {
      setDialogBusy(false);
    }
  };

  const move = async () => {
    if (!moveTo || selected.size === 0) return;
    setBulkBusy('move');
    try {
      const { moved } = await api.moveAgents([...selected], moveTo);
      toast.success('Reps moved', `${moved} ${moved === 1 ? 'rep' : 'reps'} moved.`);
      setSelected(new Set());
      agents.refresh();
    } catch (err) {
      toast.danger('Could not move reps', practiceMessage(err, 'Try again.'));
    } finally {
      setBulkBusy(null);
    }
  };

  const nudgeSelected = async () => {
    setBulkBusy('nudge');
    try {
      const outcome = nudgeOutcome(await api.nudgeAgents([...selected]));
      if (outcome.ok) toast.success(outcome.title, outcome.description);
      else toast.danger(outcome.title, outcome.description);
      agents.refresh();
    } catch (err) {
      toast.danger('Reminders not sent', practiceMessage(err, 'Try again.'));
    } finally {
      setBulkBusy(null);
    }
  };

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const allSelected = selectableShown.length > 0 && selectableShown.every((a) => selected.has(a.id));
  const someSelected = selectableShown.some((a) => selected.has(a.id));
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(selectableShown.map((a) => a.id)));
  const onSort = (key: TeamSortKey) => setSort((current) => nextSort(current, key));
  const agentHref = (id: string) => withFilters(practicePath(workspaceId, `agents/${encodeURIComponent(id)}`), filters);
  const selectedLabel = selected.size === 1 ? repName(all.find((a) => selected.has(a.id)) ?? { email: '1 rep' }) : `${selected.size} reps`;

  const actions = (agent: AgentWithTotals) => {
    if (agent.erasedAt) return null;
    if (agent.status === 'REMOVED') {
      return (
        <span className="inline-flex flex-wrap justify-end gap-1">
          <Button variant="ghost" onClick={() => void restore(agent)} loading={rowBusy === agent.id}>
            Add back<span className="sr-only"> {agent.email}</span>
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              setDialogError(null);
              setErasing(agent);
            }}
          >
            Erase<span className="sr-only"> {agent.email}</span>
          </Button>
        </span>
      );
    }
    return (
      <span className="inline-flex flex-wrap justify-end gap-1">
        {agent.status === 'INVITED' && !agent.declinedAt ? (
          <Button variant="ghost" onClick={() => void resend(agent)} loading={rowBusy === agent.id}>
            Resend invite<span className="sr-only"> to {agent.email}</span>
          </Button>
        ) : null}
        <Button variant="ghost" onClick={() => setRenaming(agent)}>
          {agent.name ? 'Rename' : 'Add name'}
          <span className="sr-only"> for {agent.email}</span>
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            setDialogError(null);
            setRemoving(agent);
          }}
        >
          Remove<span className="sr-only"> {agent.email}</span>
        </Button>
      </span>
    );
  };

  const lastActive = (agent: AgentWithTotals) => {
    const at = agent.lastActiveAt ?? agent.totals?.lastActiveAt ?? null;
    return at ? <span title={formatDate(at)}>{formatRelative(at)}</span> : 'Never';
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-[var(--text-muted)]">
          {seats ? (
            seats.limit !== null ? (
              <>
                <span className="font-medium text-[var(--text)] tabular-nums">
                  {seats.used} of {seats.limit}
                </span>{' '}
                seats used
                {seats.used >= seats.limit ? ' · ask Pineyard for more seats to add reps' : ''}
              </>
            ) : (
              <>
                <span className="font-medium text-[var(--text)] tabular-nums">{seats.used}</span> {seats.used === 1 ? 'rep' : 'reps'} on
                {superAdmin ? ' every team' : ' the team'}
              </>
            )
          ) : null}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <CopyAppLinkButton url={appUrl} />
          <ExportButton kind="agents" query={filters.query} label="Export CSV" />
          <Button variant="primary" onClick={() => setAdding(true)}>
            <UserPlus size={14} aria-hidden />
            Add reps
          </Button>
        </div>
      </div>

      <FilterBar filters={filters} update={update} personas={personas.data} showAgent={false}>
        <label className="flex flex-col gap-1 text-[12px] font-medium text-[var(--text-muted)]">
          Find a rep
          <Input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Name or email"
            className="w-[200px]"
          />
        </label>
        <label className="flex flex-col gap-1 text-[12px] font-medium text-[var(--text-muted)]">
          Status
          <Select value={status} onChange={(event) => update({ status: event.target.value }, { keepPage: true })} className="w-[160px]">
            {STATUS_FILTERS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </label>
        {status === '' ? (
          <label className="flex h-9 items-center gap-2 self-end text-[13px]">
            <Checkbox checked={showRemoved} onChange={(event) => setShowRemoved(event.target.checked)} />
            Show removed reps
          </label>
        ) : null}
      </FilterBar>

      {selected.size > 0 ? (
        <div
          role="region"
          aria-label="Selected reps"
          className="mb-3 flex flex-wrap items-center gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[13px]"
        >
          <span className="font-medium">{selected.size} selected</span>
          <Button onClick={() => void nudgeSelected()} loading={bulkBusy === 'nudge'} disabled={bulkBusy !== null}>
            Remind
          </Button>
          <Button onClick={() => setAssigning(true)} disabled={bulkBusy !== null}>
            Assign practice
          </Button>
          {superAdmin ? (
            <>
              <span className="text-[var(--text-muted)]">· Move to lead</span>
              <Select value={moveTo} onChange={(event) => setMoveTo(event.target.value)} className="w-[220px]" aria-label="Lead to move to">
                <option value="">Choose a lead…</option>
                {liveLeads.map((lead) => (
                  <option key={lead.id} value={lead.id}>
                    {lead.name?.trim() ? `${lead.name} (${lead.email})` : lead.email}
                  </option>
                ))}
              </Select>
              <Button onClick={() => void move()} loading={bulkBusy === 'move'} disabled={!moveTo || bulkBusy !== null}>
                Move
              </Button>
            </>
          ) : null}
          <Button variant="ghost" onClick={() => setSelected(new Set())}>
            Clear selection
          </Button>
        </div>
      ) : null}

      <p role="status" aria-live="polite" className="sr-only">
        {agents.stale ? 'Updating the team…' : agents.data ? `${shown.length} ${shown.length === 1 ? 'rep' : 'reps'} shown` : ''}
      </p>

      {agents.error ? (
        <PracticeLoadError error={agents.error} what="the team" onRetry={agents.reload} />
      ) : !agents.data ? (
        <SkeletonRows rows={6} label="Loading the team" />
      ) : all.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No reps yet"
          action={
            <>
              <Button variant="primary" onClick={() => setAdding(true)}>
                Add reps
              </Button>
              <CopyAppLinkButton url={appUrl} />
            </>
          }
        >
          Add your sales reps by email. Each gets an invite to the practice app — share the app link with the team too.
        </EmptyState>
      ) : shown.length === 0 ? (
        <EmptyState icon={Users} title="No reps match">
          {search.trim() ? `Nobody on the team matches “${search.trim()}”.` : 'No rep has this status.'}
        </EmptyState>
      ) : (
        <div className={`transition-opacity ${agents.stale ? 'opacity-60' : ''}`} aria-busy={agents.stale || undefined}>
          {/* Phones: one card per rep. */}
          <ul className="flex flex-col gap-2 sm:hidden" aria-label="Sales reps">
            {shown.map((agent) => (
              <li key={agent.id} className="rounded-[var(--radius-lg)] border border-[var(--border)] px-3.5 py-3 text-[13px]">
                <div className="flex items-start gap-2.5">
                  {isSelectable(agent) ? (
                    <Checkbox
                      checked={selected.has(agent.id)}
                      onChange={() => toggle(agent.id)}
                      aria-label={`Select ${repName(agent)}`}
                      className="mt-0.5"
                    />
                  ) : null}
                  <div className="min-w-0 flex-1">
                    <Link href={agentHref(agent.id)} className="block truncate font-medium hover:underline">
                      {repName(agent)}
                    </Link>
                    {agent.name ? <span className="block truncate text-[12px] text-[var(--text-muted)]">{agent.email}</span> : null}
                  </div>
                  <AgentStatusPill status={agent.status} />
                </div>
                <p className="mt-1.5 text-[12px]">
                  <InviteCell agent={agent} />
                </p>
                <dl className="mt-2 grid grid-cols-4 gap-2 text-[12px]">
                  <div>
                    <dt className="text-[var(--text-faint)]">Calls</dt>
                    <dd className="tabular-nums">{agent.totals.testCalls.toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt className="text-[var(--text-faint)]">Avg</dt>
                    <dd className="tabular-nums">{formatScore(agent.totals.averageScore)}</dd>
                  </div>
                  <div>
                    <dt className="text-[var(--text-faint)]">Pass</dt>
                    <dd className="tabular-nums">{formatPercent(agent.totals.passRate)}</dd>
                  </div>
                  <div>
                    <dt className="text-[var(--text-faint)]">Active</dt>
                    <dd>{lastActive(agent)}</dd>
                  </div>
                </dl>
                <div className="mt-2 flex justify-end">{actions(agent)}</div>
              </li>
            ))}
          </ul>

          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[1080px] border-separate border-spacing-0 overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)] text-[13px]">
              <caption className="sr-only">Sales reps and their practice results</caption>
              <thead className="bg-[var(--surface)]">
                <tr>
                  <th scope="col" className={TH}>
                    <Checkbox
                      checked={allSelected}
                      ref={(node) => {
                        if (node) node.indeterminate = someSelected && !allSelected;
                      }}
                      onChange={toggleAll}
                      disabled={selectableShown.length === 0}
                      aria-label={allSelected ? 'Clear selection' : 'Select every rep shown'}
                    />
                  </th>
                  <SortHeader label="Rep" sortKey="rep" sort={sort} onSort={onSort} />
                  <SortHeader label="Status" sortKey="status" sort={sort} onSort={onSort} />
                  <th scope="col" className={TH}>Invite</th>
                  {superAdmin ? <th scope="col" className={TH}>Lead</th> : null}
                  <SortHeader label="Calls" sortKey="calls" sort={sort} onSort={onSort} align="end" />
                  <SortHeader label="Avg" sortKey="avg" sort={sort} onSort={onSort} align="end" />
                  <SortHeader label="Best" sortKey="best" sort={sort} onSort={onSort} align="end" />
                  <SortHeader label="Pass rate" sortKey="pass" sort={sort} onSort={onSort} align="end" />
                  <th scope="col" className={`${TH} text-right`}>Trend</th>
                  <SortHeader label="Credits" sortKey="credits" sort={sort} onSort={onSort} align="end" />
                  <SortHeader label="Last active" sortKey="lastActive" sort={sort} onSort={onSort} />
                  <th scope="col" className={TH}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((agent) => (
                  <tr key={agent.id} className={agent.status === 'REMOVED' ? 'text-[var(--text-muted)]' : undefined}>
                    <td className={TD}>
                      {isSelectable(agent) ? (
                        <Checkbox
                          checked={selected.has(agent.id)}
                          onChange={() => toggle(agent.id)}
                          aria-label={`Select ${repName(agent)}`}
                        />
                      ) : null}
                    </td>
                    <td className={TD}>
                      <Link href={agentHref(agent.id)} className="font-medium hover:underline">
                        {repName(agent)}
                      </Link>
                      {agent.name ? <span className="block text-[12px] text-[var(--text-muted)]">{agent.email}</span> : null}
                    </td>
                    <td className={TD}>
                      <AgentStatusPill status={agent.status} />
                      <span className="sr-only"> {AGENT_STATUS_LABEL[agent.status]}</span>
                    </td>
                    <td className={`${TD} text-[12.5px]`}>
                      <InviteCell agent={agent} />
                    </td>
                    {superAdmin ? (
                      <td className={`${TD} text-[var(--text-muted)]`}>{agent.leadEmail ?? 'No lead'}</td>
                    ) : null}
                    <td className={`${TD} text-right tabular-nums`}>{agent.totals.testCalls.toLocaleString()}</td>
                    <td className={`${TD} text-right tabular-nums`}>{formatScore(agent.totals.averageScore)}</td>
                    <td className={`${TD} text-right tabular-nums`}>{formatScore(agent.totals.bestScore)}</td>
                    <td className={`${TD} text-right tabular-nums`}>{formatPercent(agent.totals.passRate)}</td>
                    <td className={`${TD} text-right`}>
                      <TrendMark trend={agent.totals.trend} />
                    </td>
                    <td className={`${TD} text-right tabular-nums`}>{formatCredits(agent.totals.credits)}</td>
                    <td className={`${TD} whitespace-nowrap text-[var(--text-muted)]`}>{lastActive(agent)}</td>
                    <td className={`${TD} whitespace-nowrap text-right`}>{actions(agent)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {adding ? (
        <AddAgentsDialog
          leads={superAdmin ? (context?.leads ?? []) : null}
          appUrl={appUrl}
          existing={existing}
          seats={seats}
          onClose={() => setAdding(false)}
          onAdded={afterWrite}
        />
      ) : null}

      {assigning ? (
        <AssignDialog
          agentIds={[...selected]}
          agentLabel={selectedLabel}
          onClose={() => setAssigning(false)}
          onAssigned={() => setSelected(new Set())}
        />
      ) : null}

      {renaming ? <RenameDialog agent={renaming} onClose={() => setRenaming(null)} onSaved={() => agents.refresh()} /> : null}

      {removing ? (
        <ConfirmDialog
          title={`Remove ${repName(removing)}?`}
          confirmLabel="Remove rep"
          tone="danger"
          busy={dialogBusy}
          error={dialogError}
          onConfirm={() => void remove()}
          onCancel={() => setRemoving(null)}
        >
          <p className="text-[13px]">
            They can&apos;t start new calls, and a call in progress is ended. Their past calls and scores stay, and you can
            add them back later.
          </p>
        </ConfirmDialog>
      ) : null}

      {erasing ? (
        <ConfirmDialog
          title={`Erase ${repName(erasing)}'s personal data?`}
          confirmLabel="Erase for good"
          tone="danger"
          busy={dialogBusy}
          error={dialogError}
          onConfirm={() => void erase()}
          onCancel={() => setErasing(null)}
        >
          <p className="text-[13px]">
            Their email and name are replaced, and the transcripts, quotes and notes on their calls are deleted. Scores
            stay in your reports, unnamed. This cannot be undone, and they cannot be added back.
          </p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

export default function PracticeAgentsPage() {
  return (
    <Suspense fallback={<SkeletonRows rows={6} label="Loading the team" />}>
      <AgentsBody />
    </Suspense>
  );
}

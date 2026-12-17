'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { X } from 'lucide-react';
import { Input, Select } from '@/components/ui/primitives';
import { usePracticeWorkspaceId } from '@/lib/practice/api';
import { DIFFICULTIES, DIFFICULTY_LABEL, lastDays, personaLabel, repName } from '@/lib/practice/format';
import type { AgentStatus, Difficulty, Lead, ReportQuery } from '@/lib/practice/types';
import { usePracticeContext } from './practice-context';

/**
 * The filters every Sales Practice report shares (PRD C8, C9), held in the
 * URL so a filtered view is a link and Back walks the reader's path:
 *
 * - the window: `?days=7|30|90|365` (30 by default), a calendar preset
 *   `?range=week|month|lastmonth`, or a custom `?from=YYYY-MM-DD&to=YYYY-MM-DD`
 *   (local days, inclusive, at most 366 — the API's own limit);
 * - `?persona=`, `?difficulty=`, `?agent=`, and `?lead=` for super admins
 *   (the backend pins a lead to their own team whatever is sent).
 *
 * The last window a lead chose is remembered per workspace in this browser
 * and applies to any report opened without one in its URL. Every active
 * filter is also drawn as a removable chip, with one Clear all.
 */

export const RANGE_OPTIONS = [7, 30, 90, 365] as const;
export type RangeDays = (typeof RANGE_OPTIONS)[number];
export const DEFAULT_DAYS: RangeDays = 30;
const PRESETS = ['week', 'month', 'lastmonth'] as const;
type Preset = (typeof PRESETS)[number];
const PRESET_LABEL: Record<Preset, string> = { week: 'This week', month: 'This month', lastmonth: 'Last month' };
const MAX_SPAN_DAYS = 366;
const RANGE_KEYS = ['days', 'range', 'from', 'to'] as const;

export type RangeChoice =
  | { kind: 'days'; days: RangeDays }
  | { kind: 'preset'; preset: Preset }
  | { kind: 'custom'; from: string; to: string };

export interface PracticeFilters {
  range: RangeChoice;
  /** The window's length in whole days, for "vs previous N days". */
  days: number;
  /** The window in words: "Last 30 days", "This week", "3 Nov – 20 Nov". */
  rangeLabel: string;
  personaId: string;
  difficulty: Difficulty | '';
  agentId: string;
  leadId: string;
  /** What goes to the API. */
  query: ReportQuery;
  /** Stable text for a load key: the window by its choice, never by instants. */
  key: string;
  /** The effective parameters, the remembered window included. */
  params: URLSearchParams;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A `YYYY-MM-DD` as local midnight, or null when it is not a real day. */
export function parseDay(value: string | null | undefined): Date | null {
  if (!value || !DAY_RE.test(value)) return null;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d ? date : null;
}

export function dayString(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function shortDay(date: Date, now: Date): string {
  return date.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}),
  });
}

/** The range a set of parameters names, or null when they name none (or a broken one). */
export function readRange(search: URLSearchParams): RangeChoice | null {
  const from = search.get('from');
  const to = search.get('to');
  if (from || to) {
    const start = parseDay(from);
    const end = parseDay(to);
    if (!start || !end || end < start) return null;
    const span = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
    return span > MAX_SPAN_DAYS ? null : { kind: 'custom', from: from as string, to: to as string };
  }
  const preset = search.get('range');
  if (preset && (PRESETS as readonly string[]).includes(preset)) return { kind: 'preset', preset: preset as Preset };
  const asked = Number(search.get('days'));
  if ((RANGE_OPTIONS as readonly number[]).includes(asked)) return { kind: 'days', days: asked as RangeDays };
  return null;
}

/** The instants a range covers, and its label. */
export function rangeWindow(range: RangeChoice, now: Date = new Date()): { from: string; to: string; days: number; label: string } {
  if (range.kind === 'days') {
    const { from, to } = lastDays(range.days, now);
    return { from, to, days: range.days, label: range.days === 365 ? 'Last 12 months' : `Last ${range.days} days` };
  }
  if (range.kind === 'custom') {
    const start = parseDay(range.from) as Date;
    const end = parseDay(range.to) as Date;
    const endExclusive = new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1);
    const to = endExclusive > now ? now : endExclusive;
    const days = Math.round((endExclusive.getTime() - start.getTime()) / 86_400_000);
    const label = range.from === range.to ? shortDay(start, now) : `${shortDay(start, now)} – ${shortDay(end, now)}`;
    return { from: start.toISOString(), to: to.toISOString(), days, label };
  }
  const today = startOfDay(now);
  let start: Date;
  let end: Date = now;
  if (range.preset === 'week') {
    // Monday-start, the week every Indian sales floor reports on.
    const offset = (today.getDay() + 6) % 7;
    start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset);
  } else if (range.preset === 'month') {
    start = new Date(today.getFullYear(), today.getMonth(), 1);
  } else {
    start = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    end = new Date(today.getFullYear(), today.getMonth(), 1);
  }
  const days = Math.max(1, Math.ceil((end.getTime() - start.getTime()) / 86_400_000));
  return { from: start.toISOString(), to: end.toISOString(), days, label: PRESET_LABEL[range.preset] };
}

function rangeKey(range: RangeChoice): string {
  if (range.kind === 'days') return `d${range.days}`;
  if (range.kind === 'preset') return range.preset;
  return `c${range.from}..${range.to}`;
}

/** The range as URL parameters. */
export function rangeParams(range: RangeChoice): Record<string, string | null> {
  return {
    days: range.kind === 'days' && range.days !== DEFAULT_DAYS ? String(range.days) : null,
    range: range.kind === 'preset' ? range.preset : null,
    from: range.kind === 'custom' ? range.from : null,
    to: range.kind === 'custom' ? range.to : null,
  };
}

function isDefaultRange(range: RangeChoice): boolean {
  return range.kind === 'days' && range.days === DEFAULT_DAYS;
}

/**
 * Filters from a query string. `remembered` is the window this lead last
 * chose here, applied only when the URL names none.
 */
export function readFilters(text: string, remembered: string | null = null, now: Date = new Date()): PracticeFilters {
  const search = new URLSearchParams(text);
  const urlHasRange = RANGE_KEYS.some((name) => search.has(name));
  let range = urlHasRange ? readRange(search) : null;
  if (!range && !urlHasRange && remembered) range = readRange(new URLSearchParams(remembered));
  if (!range) range = { kind: 'days', days: DEFAULT_DAYS };

  // The effective parameters, so a link carried to another report keeps the
  // window on screen even when it came from memory rather than the URL.
  const params = new URLSearchParams(text);
  for (const name of RANGE_KEYS) params.delete(name);
  for (const [name, value] of Object.entries(rangeParams(range))) if (value) params.set(name, value);

  const window = rangeWindow(range, now);
  const personaId = search.get('persona') ?? '';
  const rawDifficulty = search.get('difficulty') ?? '';
  const difficulty = (DIFFICULTIES as string[]).includes(rawDifficulty) ? (rawDifficulty as Difficulty) : '';
  const agentId = search.get('agent') ?? '';
  const leadId = search.get('lead') ?? '';
  return {
    range,
    days: window.days,
    rangeLabel: window.label,
    personaId,
    difficulty,
    agentId,
    leadId,
    query: {
      from: window.from,
      to: window.to,
      ...(personaId ? { personaId } : {}),
      ...(difficulty ? { difficulty } : {}),
      ...(agentId ? { agentId } : {}),
      ...(leadId ? { leadId } : {}),
    },
    key: `${rangeKey(range)}|${personaId}|${difficulty}|${agentId}|${leadId}`,
    params,
  };
}

const rangeStorageKey = (workspaceId: string) => `pineyard:practice-range:${workspaceId}`;

export function readRememberedRange(workspaceId: string | null): string | null {
  if (!workspaceId) return null;
  try {
    return window.localStorage.getItem(rangeStorageKey(workspaceId));
  } catch {
    return null;
  }
}

function rememberRange(workspaceId: string | null, range: RangeChoice | null): void {
  if (!workspaceId) return;
  try {
    if (!range || isDefaultRange(range)) {
      window.localStorage.removeItem(rangeStorageKey(workspaceId));
      return;
    }
    const search = new URLSearchParams();
    for (const [name, value] of Object.entries(rangeParams(range))) if (value) search.set(name, value);
    window.localStorage.setItem(rangeStorageKey(workspaceId), search.toString());
  } catch {
    // Private browsing or blocked storage: the window still works for this visit.
  }
}

export function usePracticeFilters() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const workspaceId = usePracticeWorkspaceId();
  const text = params?.toString() ?? '';
  // Read once per workspace: the stored window only matters while the URL
  // names none, and writes below keep it current.
  const [remembered, setRemembered] = useState<string | null>(() => readRememberedRange(workspaceId));
  useEffect(() => setRemembered(readRememberedRange(workspaceId)), [workspaceId]);

  const filters = useMemo(() => readFilters(text, remembered), [text, remembered]);

  /** Replace, not push: a filter edits the view already on screen. Resets the page. */
  const update = (changes: Record<string, string | null>, { keepPage = false } = {}) => {
    // Start from the effective parameters, so editing the persona keeps a
    // remembered window rather than dropping back to 30 days.
    const search = new URLSearchParams(filters.params.toString());
    for (const [name, value] of Object.entries(changes)) {
      if (value === null || value === '') search.delete(name);
      else search.set(name, value);
    }
    if (!keepPage) search.delete('page');
    if (RANGE_KEYS.some((name) => name in changes)) {
      const range = readRange(search);
      rememberRange(workspaceId, range);
      setRemembered(readRememberedRange(workspaceId));
    }
    const next = search.toString();
    router.replace(next ? `${pathname}?${next}` : (pathname ?? '/sales-practice'), { scroll: false });
  };

  /** Push: turning a page is a step Back should undo. */
  const goToPage = (page: number) => {
    const search = new URLSearchParams(text);
    if (page <= 1) search.delete('page');
    else search.set('page', String(page));
    const next = search.toString();
    router.push(next ? `${pathname}?${next}` : (pathname ?? '/sales-practice'), { scroll: false });
  };

  return { filters, update, goToPage };
}

/** Carries the current window (and filters) onto a link to another report. */
export function withFilters(
  href: string,
  filters: PracticeFilters,
  keep: string[] = ['days', 'range', 'from', 'to', 'persona', 'difficulty', 'lead'],
  extra: Record<string, string> = {},
): string {
  const search = new URLSearchParams();
  for (const name of keep) {
    const value = filters.params.get(name);
    if (value) search.set(name, value);
  }
  for (const [name, value] of Object.entries(extra)) search.set(name, value);
  const text = search.toString();
  return text ? `${href}?${text}` : href;
}

function leadOption(lead: Lead): string {
  const who = lead.name?.trim() ? `${lead.name} (${lead.email})` : lead.email;
  return lead.removedAt ? `${who} (removed)` : who;
}

/** What a persona picker needs; the `?fields=basic` list or the full one. */
export interface PersonaOption {
  id: string;
  name: string;
  difficulty: Difficulty;
  published?: boolean;
}

/** What a rep picker needs; the `?fields=basic` list or the full one. */
export interface AgentOption {
  id: string;
  email: string;
  name?: string | null;
  status?: AgentStatus;
}

const SELECT_VALUE_CUSTOM = 'custom';

function rangeSelectValue(range: RangeChoice): string {
  if (range.kind === 'days') return String(range.days);
  if (range.kind === 'preset') return range.preset;
  return SELECT_VALUE_CUSTOM;
}

function CustomRange({
  range,
  onApply,
}: {
  range: RangeChoice;
  onApply: (from: string, to: string) => void;
}) {
  const fromId = useId();
  const toId = useId();
  const today = dayString(new Date());
  const [from, setFrom] = useState(range.kind === 'custom' ? range.from : dayString(new Date(Date.now() - 29 * 86_400_000)));
  const [to, setTo] = useState(range.kind === 'custom' ? range.to : today);
  const start = parseDay(from);
  const end = parseDay(to);
  const span = start && end ? Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1 : 0;
  const problem =
    !start || !end
      ? 'Pick both days.'
      : end < start
        ? 'The end is before the start.'
        : span > MAX_SPAN_DAYS
          ? 'Pick at most 366 days.'
          : null;

  const commit = (nextFrom: string, nextTo: string) => {
    const a = parseDay(nextFrom);
    const b = parseDay(nextTo);
    if (!a || !b || b < a) return;
    if (Math.round((b.getTime() - a.getTime()) / 86_400_000) + 1 > MAX_SPAN_DAYS) return;
    onApply(nextFrom, nextTo);
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-end gap-2">
        <label htmlFor={fromId} className="flex flex-col gap-1 text-[12px] font-medium text-[var(--text-muted)]">
          From
          <Input
            id={fromId}
            type="date"
            value={from}
            max={to || today}
            onChange={(event) => {
              setFrom(event.target.value);
              commit(event.target.value, to);
            }}
            className="w-[150px]"
          />
        </label>
        <label htmlFor={toId} className="flex flex-col gap-1 text-[12px] font-medium text-[var(--text-muted)]">
          To
          <Input
            id={toId}
            type="date"
            value={to}
            min={from}
            max={today}
            onChange={(event) => {
              setTo(event.target.value);
              commit(from, event.target.value);
            }}
            className="w-[150px]"
          />
        </label>
      </div>
      {problem ? <p className="text-[12px] text-[var(--danger)]">{problem}</p> : null}
    </div>
  );
}

interface Chip {
  key: string;
  label: string;
  clear: Record<string, string | null>;
}

export function FilterBar({
  filters,
  update,
  personas,
  agents,
  showPersona = true,
  showDifficulty = true,
  showAgent = true,
  children,
}: {
  filters: PracticeFilters;
  update: ReturnType<typeof usePracticeFilters>['update'];
  personas?: PersonaOption[] | null;
  agents?: AgentOption[] | null;
  showPersona?: boolean;
  showDifficulty?: boolean;
  showAgent?: boolean;
  children?: React.ReactNode;
}) {
  const context = usePracticeContext();
  const leads = context?.as === 'SUPER_ADMIN' ? context.leads : [];
  const [customOpen, setCustomOpen] = useState(filters.range.kind === 'custom');
  const selectValue = customOpen ? SELECT_VALUE_CUSTOM : rangeSelectValue(filters.range);

  const personaList = personas ?? [];
  const hasPublishedFlag = personaList.some((p) => typeof p.published === 'boolean');
  const published = personaList.filter((p) => p.published !== false);
  const drafts = personaList.filter((p) => p.published === false);
  const agentList = (agents ?? []).filter((a) => a.status !== 'REMOVED');

  const personaName = (id: string) => {
    const persona = personaList.find((p) => p.id === id);
    return persona ? personaLabel(persona.name, persona.difficulty) : 'Unknown persona';
  };
  const agentName = (id: string) => {
    const agent = (agents ?? []).find((a) => a.id === id);
    return agent ? repName(agent) : 'Unknown rep';
  };

  const chips: Chip[] = [];
  if (!isDefaultRange(filters.range)) {
    chips.push({ key: 'range', label: filters.rangeLabel, clear: { days: null, range: null, from: null, to: null } });
  }
  if (showPersona && filters.personaId) chips.push({ key: 'persona', label: `Persona: ${personaName(filters.personaId)}`, clear: { persona: null } });
  if (showDifficulty && filters.difficulty) {
    chips.push({ key: 'difficulty', label: `Difficulty: ${DIFFICULTY_LABEL[filters.difficulty]}`, clear: { difficulty: null } });
  }
  if (showAgent && filters.agentId) chips.push({ key: 'agent', label: `Rep: ${agentName(filters.agentId)}`, clear: { agent: null } });
  if (leads.length > 0 && filters.leadId) {
    const lead = leads.find((l) => l.id === filters.leadId);
    chips.push({ key: 'lead', label: `Lead: ${lead ? (lead.name?.trim() || lead.email) : 'Unknown lead'}`, clear: { lead: null } });
  }

  const clearAll = () => {
    setCustomOpen(false);
    update(Object.assign({}, ...chips.map((chip) => chip.clear)));
  };

  return (
    <div className="mb-5 flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-[12px] font-medium text-[var(--text-muted)]">
          Date range
          <Select
            value={selectValue}
            onChange={(event) => {
              const value = event.target.value;
              if (value === SELECT_VALUE_CUSTOM) {
                setCustomOpen(true);
                return;
              }
              setCustomOpen(false);
              const range: RangeChoice = (PRESETS as readonly string[]).includes(value)
                ? { kind: 'preset', preset: value as Preset }
                : { kind: 'days', days: Number(value) as RangeDays };
              update(rangeParams(range));
            }}
            className="w-[160px]"
          >
            {RANGE_OPTIONS.map((days) => (
              <option key={days} value={days}>
                {days === 365 ? 'Last 12 months' : `Last ${days} days`}
              </option>
            ))}
            {PRESETS.map((preset) => (
              <option key={preset} value={preset}>
                {PRESET_LABEL[preset]}
              </option>
            ))}
            <option value={SELECT_VALUE_CUSTOM}>Custom range…</option>
          </Select>
        </label>
        {customOpen ? (
          <CustomRange range={filters.range} onApply={(from, to) => update({ days: null, range: null, from, to })} />
        ) : null}
        {showPersona ? (
          <label className="flex flex-col gap-1 text-[12px] font-medium text-[var(--text-muted)]">
            Persona
            <Select value={filters.personaId} onChange={(event) => update({ persona: event.target.value })} className="w-[200px]">
              <option value="">All personas</option>
              {hasPublishedFlag ? (
                <>
                  {published.length > 0 ? (
                    <optgroup label="Published">
                      {published.map((persona) => (
                        <option key={persona.id} value={persona.id}>
                          {personaLabel(persona.name, persona.difficulty)}
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                  {drafts.length > 0 ? (
                    <optgroup label="Drafts">
                      {drafts.map((persona) => (
                        <option key={persona.id} value={persona.id}>
                          {personaLabel(persona.name, persona.difficulty)}
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                </>
              ) : (
                personaList.map((persona) => (
                  <option key={persona.id} value={persona.id}>
                    {personaLabel(persona.name, persona.difficulty)}
                  </option>
                ))
              )}
              {filters.personaId && personas && !personas.some((p) => p.id === filters.personaId) ? (
                <option value={filters.personaId}>Unknown persona</option>
              ) : null}
            </Select>
          </label>
        ) : null}
        {showDifficulty ? (
          <label className="flex flex-col gap-1 text-[12px] font-medium text-[var(--text-muted)]">
            Difficulty
            <Select value={filters.difficulty} onChange={(event) => update({ difficulty: event.target.value })} className="w-[140px]">
              <option value="">Any difficulty</option>
              {DIFFICULTIES.map((difficulty) => (
                <option key={difficulty} value={difficulty}>
                  {DIFFICULTY_LABEL[difficulty]}
                </option>
              ))}
            </Select>
          </label>
        ) : null}
        {showAgent ? (
          <label className="flex flex-col gap-1 text-[12px] font-medium text-[var(--text-muted)]">
            Rep
            <Select value={filters.agentId} onChange={(event) => update({ agent: event.target.value })} className="w-[220px]">
              <option value="">All reps</option>
              {agentList.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name?.trim() ? `${agent.name} (${agent.email})` : agent.email}
                </option>
              ))}
              {filters.agentId && agents && !agentList.some((a) => a.id === filters.agentId) ? (
                <option value={filters.agentId}>{agentName(filters.agentId)}</option>
              ) : null}
            </Select>
          </label>
        ) : null}
        {leads.length > 0 ? (
          <label className="flex flex-col gap-1 text-[12px] font-medium text-[var(--text-muted)]">
            Lead
            <Select value={filters.leadId} onChange={(event) => update({ lead: event.target.value })} className="w-[220px]">
              <option value="">Every team</option>
              {leads.map((lead) => (
                <option key={lead.id} value={lead.id}>
                  {leadOption(lead)}
                </option>
              ))}
            </Select>
          </label>
        ) : null}
        {children}
      </div>
      {chips.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5" aria-label="Active filters" role="group">
          {chips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              onClick={() => {
                if (chip.key === 'range') setCustomOpen(false);
                update(chip.clear);
              }}
              aria-label={`Remove filter ${chip.label}`}
              className="inline-flex items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--surface)] px-2 py-0.5 text-[12px] text-[var(--text)] hover:bg-[var(--surface-hover)]"
            >
              {chip.label}
              <X size={12} aria-hidden />
            </button>
          ))}
          <button
            type="button"
            onClick={clearAll}
            className="ml-1 text-[12px] font-medium text-[var(--text-muted)] underline-offset-2 hover:text-[var(--text)] hover:underline"
          >
            Clear all
          </button>
        </div>
      ) : null}
    </div>
  );
}

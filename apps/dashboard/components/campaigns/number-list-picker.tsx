'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Check, ChevronDown, ChevronUp, Loader2, Plus, Search, X } from 'lucide-react';
import { StatusPill } from '@/components/ui/status-pill';
import {
  MAX_CAMPAIGN_PHONE_NUMBERS,
  insertMany,
  move,
  removeAt,
} from '@/lib/campaigns/number-rotation';
import { inboundInUseLabel } from '@/lib/campaigns/inbound';
import type { PhoneNumber, PhoneNumberStatus } from '@/lib/types';

/**
 * The numbers a campaign dials from, in the order it dials them.
 *
 * An ordered list, because the order is data: the dispatcher rotates through
 * these in the order they are saved, so the row at the top is the caller id
 * most contacts will see. Numbers are ADDED through a searchable multi-select
 * dropdown (a rotation can hold up to a hundred, and picking them one
 * `<select>` at a time does not scale); the ticked ones join the end of the
 * list in the order they appear in the dropdown, and the arrows set the order.
 *
 * `ASSIGNED` and `PAST_DUE` only, mirroring the backend and the single-number
 * picker beside it. A past-due DID still belongs to the workspace and still
 * rings, so hiding it would create a state this control cannot reproduce on a
 * campaign that is working; pool and released numbers are not this
 * workspace's to dial from at all.
 *
 * **An inbound-facing campaign also cannot take a number another agent
 * already answers** (`inbound`, set by the forms for INBOUND and BOTH). The
 * backend refuses that start with `CAMPAIGN_INBOUND_DID_IN_USE`, because
 * taking the number over silently is how a support line came to answer for
 * nobody (2026-10-19). Such a number is offered DISABLED, labelled with the
 * agent it answers for, rather than hidden: hiding it would read as "you do
 * not have this number", and the remedy — unbind it from that agent — needs
 * the reader to know which one. A number already on the list keeps its row
 * and gains the same label, since the start is what it will fail and the
 * reader should see why before pressing it. The label is a hint read from the
 * platform at page load; the start gate is the enforcement.
 */

const SELECTABLE: readonly PhoneNumberStatus[] = ['ASSIGNED', 'PAST_DUE'];

const addTriggerClass =
  'inline-flex h-9 w-full max-w-[320px] items-center justify-between gap-2 rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2.5 text-left text-[13.5px] focus:border-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-60';

export function NumberListPicker({
  value,
  onChange,
  numbers,
  loading,
  error,
  disabled,
  invalid,
  onRetry,
  inbound = null,
}: {
  /** The rotation, in dial order. */
  value: string[];
  onChange: (next: string[]) => void;
  /** The workspace's numbers. Null until they have loaded, or if loading failed. */
  numbers: PhoneNumber[] | null;
  loading: boolean;
  error: string | null;
  disabled: boolean;
  /** Set by the form after a submit it refused. The fault belongs to the
   *  selection as a whole, so the ring goes round the control, not a row. */
  invalid: boolean;
  onRetry: () => void;
  /** Set when the campaign answers on these numbers (INBOUND or BOTH), with
   *  the LOCAL id of the agent that would answer — or null when none is
   *  chosen yet. Absent for an outbound-only campaign, which may dial from a
   *  number some other agent answers. */
  inbound?: { agentId: string | null } | null;
}) {
  // "Remove all" is two clicks. One click emptying a hundred-number
  // rotation, with no undo on the form, is the kind of mistake a reader
  // cannot take back; the first click turns the control into the question.
  // The question remembers how many it asked about, so it lapses on its own
  // once the list it was asked about has changed under it.
  const [askedToClear, setAskedToClear] = useState<number | null>(null);
  const confirmClear = askedToClear === value.length;
  const inUse = (number: PhoneNumber) =>
    inbound ? inboundInUseLabel(number, inbound.agentId) : null;
  const eligible = (numbers ?? []).filter((number) => SELECTABLE.includes(number.status));
  const byId = new Map(eligible.map((number) => [number.id, number]));
  const remaining = eligible.filter((number) => !value.includes(number.id));
  const atCap = value.length >= MAX_CAMPAIGN_PHONE_NUMBERS;

  if (error) {
    // Reported inside the field and nowhere else, with a retry: the rest of a
    // campaign's settings must not become uneditable because one request
    // failed.
    return (
      <p role="alert" className="text-[13px]">
        <span className="text-[var(--danger)]">{error}</span>{' '}
        <button
          type="button"
          onClick={onRetry}
          className="text-[var(--accent)] underline hover:no-underline"
        >
          Retry
        </button>
      </p>
    );
  }

  if (loading) {
    return (
      <p className="flex items-center gap-2 text-[13px] text-[var(--text-faint)]">
        <Loader2 size={14} className="animate-spin" aria-hidden />
        {/* The control keeps its place and its name while the options are on
            their way, rather than the field disappearing and coming back. */}
        <button
          type="button"
          aria-label="Add numbers"
          aria-busy="true"
          disabled
          className={addTriggerClass}
        >
          <span className="text-[var(--text-faint)]">Loading numbers…</span>
          <ChevronDown size={14} className="shrink-0 text-[var(--text-faint)]" aria-hidden />
        </button>
      </p>
    );
  }

  // No dropdown at all. An empty one is a dead end, and the next step is on a
  // different page — so the field says so and links there.
  if (eligible.length === 0 && value.length === 0) {
    return (
      <div className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] px-4 py-5 text-[13px] text-[var(--text-muted)]">
        <p className="font-medium text-[var(--text)]">No numbers to dial from</p>
        <p className="mt-1 max-w-[56ch]">
          This workspace has no phone numbers yet. A campaign dials from the numbers this workspace
          rents.{' '}
          <Link
            href="/settings/phone-numbers"
            className="text-[var(--accent)] underline hover:no-underline"
          >
            Rent one in Settings → Phone numbers
          </Link>
          .
        </p>
      </div>
    );
  }

  return (
    <div
      data-invalid={invalid ? 'true' : undefined}
      className={
        invalid
          ? 'rounded-[var(--radius-lg)] ring-1 ring-[var(--danger)]'
          : undefined
      }
    >
      {value.length > 0 ? (
        <div className="mb-1.5 flex items-center justify-between gap-2 text-[12px] text-[var(--text-faint)]">
          <span className="tabular-nums">
            {value.length} of {MAX_CAMPAIGN_PHONE_NUMBERS} numbers
          </span>
          {value.length > 1 && !disabled ? (
            confirmClear ? (
              <span className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setAskedToClear(null);
                    onChange([]);
                  }}
                  className="font-medium text-[var(--danger)] underline hover:no-underline"
                >
                  Remove all {value.length}?
                </button>
                <button
                  type="button"
                  onClick={() => setAskedToClear(null)}
                  className="text-[var(--text-muted)] underline hover:no-underline"
                >
                  Cancel
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setAskedToClear(value.length)}
                className="text-[var(--text-muted)] underline hover:text-[var(--danger)] hover:no-underline"
              >
                Remove all
              </button>
            )
          ) : null}
        </div>
      ) : null}

      {value.length > 0 ? (
        <ol className="max-h-[360px] overflow-y-auto rounded-[var(--radius-lg)] border border-[var(--border)]">
          {value.map((id, index) => {
            const number = byId.get(id);
            const last = index === value.length - 1;

            return (
              <li
                key={id}
                className="flex items-center gap-2 border-b border-[var(--border)] px-2.5 py-1.5 last:border-b-0"
              >
                {/* The position is already carried by the list itself; the
                    numeral is for the eye and would be read twice otherwise. */}
                <span aria-hidden className="w-5 shrink-0 text-center text-[12.5px] tabular-nums text-[var(--text-faint)]">
                  {index + 1}
                </span>
                <span className="min-w-0 flex-1 truncate text-[13.5px] tabular-nums">
                  {number?.did ?? id}
                </span>
                {/* Active is the unremarkable case and carries no pill. A
                    number the workspace no longer holds is named rather than
                    dropped — the pointer is real, and a row that vanished
                    would hide what happened to the caller id. */}
                {number ? (
                  number.status === 'ASSIGNED' ? null : (
                    <StatusPill status={number.status.toLowerCase()} />
                  )
                ) : (
                  <StatusPill status="unavailable" />
                )}
                {number && inUse(number) ? (
                  <span className="shrink-0 text-[12px] text-[var(--warning)]">{inUse(number)}</span>
                ) : null}

                {/* One number has no order, so the arrows are absent rather
                    than present and useless. */}
                {value.length > 1 && !disabled ? (
                  <>
                    <IconButton
                      label={`Move number ${index + 1} up`}
                      disabled={index === 0}
                      onClick={() => onChange(move(value, index, -1))}
                    >
                      <ChevronUp size={15} aria-hidden />
                    </IconButton>
                    <IconButton
                      label={`Move number ${index + 1} down`}
                      disabled={last}
                      onClick={() => onChange(move(value, index, 1))}
                    >
                      <ChevronDown size={15} aria-hidden />
                    </IconButton>
                  </>
                ) : null}

                {!disabled ? (
                  <IconButton
                    label={`Remove number ${index + 1}`}
                    disabled={false}
                    onClick={() => onChange(removeAt(value, index))}
                  >
                    <X size={15} aria-hidden />
                  </IconButton>
                ) : null}
              </li>
            );
          })}
        </ol>
      ) : null}

      {!disabled && atCap ? (
        <p className="mt-2 text-[12px] text-[var(--text-faint)]">
          A campaign can attach at most {MAX_CAMPAIGN_PHONE_NUMBERS} numbers.
        </p>
      ) : null}

      {!disabled && !atCap && remaining.length > 0 ? (
        <AddNumbersDropdown
          options={remaining}
          room={MAX_CAMPAIGN_PHONE_NUMBERS - value.length}
          empty={value.length === 0}
          inUse={inUse}
          onAdd={(ids) => onChange(insertMany(value, ids))}
        />
      ) : null}

      {value.length > 1 ? (
        <p className="mt-2 text-[12px] text-[var(--text-faint)]">
          Calls rotate across these numbers in this order.
        </p>
      ) : null}
    </div>
  );
}

/**
 * The multi-select that adds numbers to the rotation.
 *
 * Ticks are held locally until "Add" is pressed, so closing the dropdown
 * (Escape, a click outside, Cancel) changes nothing. Numbers another agent
 * answers stay visible but cannot be ticked, with the reason beside them.
 * Once the ticks would fill the campaign's remaining room, the unticked rows
 * lock rather than letting the add fail.
 */
function AddNumbersDropdown({
  options,
  room,
  empty,
  inUse,
  onAdd,
}: {
  options: PhoneNumber[];
  /** How many more numbers the rotation can take. */
  room: number;
  /** True when the rotation has no numbers yet. */
  empty: boolean;
  inUse: (number: PhoneNumber) => string | null;
  onAdd: (ids: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const listId = useId();

  /**
   * Closing, and whether focus comes home — the split `overflow-menu.tsx`
   * keeps. Escape, Cancel and Add all leave focus on an element about to
   * unmount, so it is handed back to the trigger explicitly; otherwise it
   * falls to <body> and the reader's next Tab starts again at the top of the
   * page. An outside click is the opposite case: the reader has already said
   * where they want to be, and yanking them back would be the picker arguing
   * with them.
   */
  const close = ({ returnFocus }: { returnFocus: boolean }) => {
    setOpen(false);
    if (returnFocus) trigger.current?.focus();
  };

  useEffect(() => {
    if (open) {
      search.current?.focus();
    } else {
      setQuery('');
      setPicked(new Set());
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) close({ returnFocus: false });
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const matches = useMemo(() => {
    const needle = query.replace(/[\s()-]/g, '').toLowerCase();
    if (!needle) return options;
    return options.filter((number) =>
      number.did.replace(/[\s()-]/g, '').toLowerCase().includes(needle),
    );
  }, [options, query]);

  const pickable = matches.filter((number) => inUse(number) === null);
  const full = picked.size >= room;
  const allPicked = pickable.length > 0 && pickable.every((number) => picked.has(number.id));

  const toggle = (id: string) =>
    setPicked((was) => {
      const next = new Set(was);
      if (next.has(id)) next.delete(id);
      else if (next.size < room) next.add(id);
      return next;
    });

  const toggleAll = () =>
    setPicked((was) => {
      const next = new Set(was);
      if (allPicked) {
        for (const number of pickable) next.delete(number.id);
        return next;
      }
      for (const number of pickable) {
        if (next.size >= room) break;
        next.add(number.id);
      }
      return next;
    });

  const add = () => {
    // Dropdown order, not click order: the rotation should not depend on
    // which box somebody happened to tick first.
    onAdd(options.filter((number) => picked.has(number.id)).map((number) => number.id));
    close({ returnFocus: true });
  };

  return (
    <div
      className="relative mt-2 max-w-[360px]"
      ref={root}
      data-popover-open={open ? '' : undefined}
    >
      <button
        ref={trigger}
        type="button"
        role="combobox"
        aria-label="Add numbers"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listId : undefined}
        onClick={() => setOpen((was) => !was)}
        className={addTriggerClass}
      >
        <span className="flex items-center gap-1.5 text-[var(--text-muted)]">
          <Plus size={14} aria-hidden />
          {empty ? 'Choose numbers…' : 'Add more numbers…'}
        </span>
        <ChevronDown size={14} className="shrink-0 text-[var(--text-faint)]" aria-hidden />
      </button>

      {open ? (
        <div
          className="absolute z-30 mt-1 w-full min-w-[300px] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] shadow-lg"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              close({ returnFocus: true });
            }
          }}
        >
          <div className="border-b border-[var(--border)] p-1.5">
            <div className="relative">
              <Search
                size={13}
                aria-hidden
                className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[var(--text-faint)]"
              />
              <input
                ref={search}
                type="text"
                aria-label="Search numbers"
                value={query}
                placeholder="Search numbers"
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  // Always swallowed: the picker sits inside a <form> with a
                  // submit button, so an unhandled Enter here is implicit
                  // form submission — on the settings tab, a PATCH against
                  // a live campaign that nobody pressed Save for.
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    if (picked.size > 0) add();
                  }
                }}
                className="h-8 w-full rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] pl-7 pr-2 text-[13px] tabular-nums focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          </div>

          {pickable.length > 1 ? (
            <div className="border-b border-[var(--border)] py-1">
              <CheckRow
                checked={allPicked}
                disabled={!allPicked && full}
                onToggle={toggleAll}
              >
                <span className="font-medium">
                  {query.trim() ? 'Select all matching' : 'Select all'}
                  <span className="ml-1 font-normal text-[var(--text-faint)] tabular-nums">
                    ({Math.min(pickable.length, room)})
                  </span>
                </span>
              </CheckRow>
            </div>
          ) : null}

          <ul
            id={listId}
            role="listbox"
            aria-label="Numbers"
            aria-multiselectable="true"
            className="max-h-64 overflow-y-auto py-1"
          >
            {matches.map((number) => {
              const taken = inUse(number);
              const checked = picked.has(number.id);
              return (
                <CheckRow
                  key={number.id}
                  option
                  checked={checked}
                  disabled={taken !== null || (!checked && full)}
                  onToggle={() => toggle(number.id)}
                >
                  <span className="truncate tabular-nums">{number.did}</span>
                  {taken ? (
                    <span className="ml-2 truncate text-[12px] text-[var(--warning)]">{taken}</span>
                  ) : number.status === 'PAST_DUE' ? (
                    <span className="ml-2 text-[12px] text-[var(--text-faint)]">Past due</span>
                  ) : null}
                </CheckRow>
              );
            })}
            {matches.length === 0 ? (
              <li className="px-2.5 py-2 text-[12.5px] text-[var(--text-muted)]">
                No numbers match “{query.trim()}”.
              </li>
            ) : null}
          </ul>

          <div className="flex items-center justify-between gap-2 border-t border-[var(--border)] px-2.5 py-2">
            <span aria-live="polite" className="text-[12px] text-[var(--text-faint)] tabular-nums">
              {full
                ? `Limit reached (${room} more allowed)`
                : `${picked.size} selected · ${room} more allowed`}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => close({ returnFocus: true })}
                className="h-7 rounded-[var(--radius)] px-2.5 text-[12.5px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={picked.size === 0}
                onClick={add}
                className="h-7 rounded-[var(--radius)] bg-[var(--accent)] px-2.5 text-[12.5px] font-medium text-white hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {picked.size === 0
                  ? 'Add'
                  : `Add ${picked.size} ${picked.size === 1 ? 'number' : 'numbers'}`}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function CheckRow({
  checked,
  disabled,
  onToggle,
  option = false,
  children,
}: {
  checked: boolean;
  disabled: boolean;
  onToggle: () => void;
  /** A real listbox option (vs. the "Select all" row above the list). */
  option?: boolean;
  children: React.ReactNode;
}) {
  const Tag = option ? 'li' : 'div';
  return (
    <Tag
      role={option ? 'option' : 'checkbox'}
      aria-selected={option ? checked : undefined}
      aria-checked={option ? undefined : checked}
      aria-disabled={disabled || undefined}
      tabIndex={disabled ? -1 : 0}
      onClick={disabled ? undefined : onToggle}
      onKeyDown={(event) => {
        if (disabled || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        onToggle();
      }}
      className={`flex items-center gap-2 px-2.5 py-1.5 text-[13px] focus-visible:bg-[var(--surface-hover)] focus-visible:outline-none ${
        disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:bg-[var(--surface-hover)]'
      }`}
    >
      <span
        aria-hidden
        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border ${
          checked
            ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
            : 'border-[var(--border-strong)] bg-[var(--bg)]'
        }`}
      >
        {checked ? <Check size={11} strokeWidth={3} /> : null}
      </span>
      <span className="flex min-w-0 flex-1 items-center">{children}</span>
    </Tag>
  );
}

function IconButton({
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
      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--radius)] text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-40"
    >
      {children}
    </button>
  );
}

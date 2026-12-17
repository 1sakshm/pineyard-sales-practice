'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, Loader2, X } from 'lucide-react';
import { StatusPill } from '@/components/ui/status-pill';
import type { Agent, CampaignAgent } from '@/lib/types';

/**
 * Chooses the agent a campaign dials with.
 *
 * A listbox rather than a native `<select>`, for two reasons that are not
 * cosmetic: an `<option>` cannot contain a status pill, and a native select
 * cannot be filtered as you type. A workspace with thirty agents needs both.
 *
 * The cost of leaving the platform control is that the accessibility has to be
 * built rather than inherited, so it is, following the ARIA combobox pattern:
 * one tab stop, `aria-activedescendant` naming a row that is actually in the
 * tree, focus returned to the trigger on close, and arrow keys, Home, End,
 * Enter and Escape behaving as they do in a native one.
 */

/** The "no agent" row, and the value it writes. Clearing is a choice like any other. */
const NONE = '';

type Row = { id: string; name: string; status: string | null };

/**
 * Which of the four mutually exclusive bodies the popup is rendering.
 *
 * Computed once and used for both the markup and the keyboard handler. When
 * these were derived separately, `rows` was non-empty while the options branch
 * was not rendered at all, so Enter selected a row that existed only in state
 * and `aria-activedescendant` pointed at an id that was not in the document.
 */
type Branch = 'loading' | 'error' | 'empty' | 'options';

export function AgentPicker({
  id,
  agents,
  loading,
  error,
  value,
  assigned,
  disabled,
  onChange,
  onRetry,
}: {
  /** Carried onto whichever control is rendered, so a <Label htmlFor> lands on
   *  a real element rather than on nothing. The two are never both present. */
  id: string;
  /** The workspace's agents. Null until they have loaded. */
  agents: Agent[] | null;
  loading: boolean;
  error: string | null;
  /** The selected agent's id, or '' for none. */
  value: string;
  /** The summary the campaign came with, used to name the current selection. */
  assigned: CampaignAgent | null;
  disabled: boolean;
  onChange: (agentId: string) => void;
  onRetry: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlighted, setHighlighted] = useState(0);

  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const optionId = (index: number) => `${listId}-option-${index}`;

  /**
   * Retired agents are not offered. The API refuses to assign one, so listing
   * it would invite a pick that can only fail on save — and the agents endpoint
   * does not filter them itself.
   */
  const selectable = useMemo(
    () => (agents ?? []).filter((agent) => agent.status !== 'removed'),
    [agents],
  );

  const rowsFor = useCallback(
    (q: string): Row[] => {
      const needle = q.trim().toLowerCase();
      const matches = needle
        ? selectable.filter((agent) => agent.name.toLowerCase().includes(needle))
        : selectable;
      return [{ id: NONE, name: 'No agent', status: null }, ...matches];
    },
    [selectable],
  );

  const rows = useMemo(() => rowsFor(query), [rowsFor, query]);

  const branch: Branch = loading
    ? 'loading'
    : error
      ? 'error'
      : rows.length === 1 && query.trim()
        ? 'empty'
        : 'options';

  const selected = useMemo(
    () => selectable.find((agent) => agent.id === value) ?? null,
    [selectable, value],
  );

  /**
   * The name to show for the current value, or null when there is none to show.
   *
   * Read from the campaign payload, never from the fetched list. The list can
   * be absent for reasons that say nothing about the assignment — still
   * loading, or the request failed — and deriving the state from it made the
   * field claim "No agent" while the header two lines above said "Unavailable".
   */
  const selectedName =
    selected?.name ?? (assigned && assigned.id === value ? assigned.name : null);

  /**
   * The campaign points at an agent this workspace cannot see — unassigned,
   * reassigned or retired. The pointer is real, so this is not "nothing
   * selected": rendering it as `Not set` would quietly contradict the Start
   * button's refusal.
   */
  const unavailable = value !== NONE && selectedName === null;

  /** Where the highlight belongs when the list opens: on what is already chosen. */
  const indexOfValue = useCallback(
    (list: Row[]) => {
      const found = list.findIndex((row) => row.id === value);
      return found === -1 ? 0 : found;
    },
    [value],
  );

  const openList = () => {
    setQuery('');
    setHighlighted(indexOfValue(rowsFor('')));
    setOpen(true);
  };

  const close = () => {
    setQuery('');
    setOpen(false);
  };

  const choose = (agentId: string) => {
    onChange(agentId);
    close();
  };

  // Focus returns to the trigger whenever the popup closes — on Escape, on a
  // selection, on a click outside. Without this the open state's input
  // unmounted and focus fell to <body>, sending the next Tab back through the
  // whole page. Guarded on a previous-open flag so it never steals focus on
  // mount.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) buttonRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    // Pointer alone leaves a keyboard user unable to dismiss: they tab away and
    // the popup stays open over the form.
    const onFocusOut = (event: FocusEvent) => {
      const next = event.relatedTarget as Node | null;
      if (next && !rootRef.current?.contains(next)) setOpen(false);
    };

    document.addEventListener('mousedown', onPointerDown);
    rootRef.current?.addEventListener('focusout', onFocusOut);
    const root = rootRef.current;
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      root?.removeEventListener('focusout', onFocusOut);
    };
  }, [open]);

  // A highlight that is scrolled out of view is a highlight the reader cannot
  // see. With thirty agents in a 248px box that is most of them.
  useEffect(() => {
    if (!open || branch !== 'options') return;
    // By position rather than by selector: in the options branch the rows are
    // the list's only children, and a generated id is not always a valid CSS
    // selector without escaping.
    const el = listRef.current?.children[highlighted];
    // Feature-checked: jsdom does not implement it, and a missing scroll must
    // not take the whole picker down.
    if (el instanceof HTMLElement && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [open, branch, highlighted]);

  const move = (to: number) => {
    const last = rows.length - 1;
    setHighlighted(Math.max(0, Math.min(to, last)));
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      if (open) {
        event.preventDefault();
        close();
      }
      return;
    }

    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'Enter') {
        event.preventDefault();
        openList();
      }
      return;
    }

    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        move(highlighted + 1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        move(highlighted - 1);
        break;
      case 'Home':
        event.preventDefault();
        move(0);
        break;
      case 'End':
        event.preventDefault();
        move(rows.length - 1);
        break;
      case 'Enter': {
        event.preventDefault();
        // Only the options branch has rows in the document. In the loading,
        // error and no-match branches Enter used to select `rows[0]` — the
        // "No agent" row — and silently cleared the campaign's agent.
        if (branch !== 'options') break;
        const row = rows[highlighted];
        if (row) choose(row.id);
        break;
      }
      default:
        break;
    }
  };

  const buttonLabel = selectedName ?? (unavailable ? 'Agent unavailable' : 'No agent');

  return (
    <div ref={rootRef} className="relative" data-popover-open={open ? '' : undefined}>
      {/* The button is the control when closed; opening swaps in the filter
          input, so there is one focus target rather than two. */}
      {open ? (
        <input
          id={id}
          autoFocus
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-autocomplete="list"
          // Only ever names a row that is rendered. Pointing at an id that is
          // not in the tree makes a screen reader announce nothing, or worse,
          // the row that was there before the filter emptied the list.
          aria-activedescendant={
            branch === 'options' && rows[highlighted] ? optionId(highlighted) : undefined
          }
          value={query}
          onChange={(e) => {
            const next = e.target.value;
            setQuery(next);
            // The first *agent*, not row 0. Row 0 is "No agent", so highlighting
            // it on every keystroke meant typing a filter and pressing Enter —
            // the obvious way to pick the one visible match — cleared the field
            // instead.
            const list = rowsFor(next);
            setHighlighted(next.trim() && list.length > 1 ? 1 : indexOfValue(list));
          }}
          onKeyDown={onKeyDown}
          placeholder="Search agents…"
          className="h-9 w-full rounded-[var(--radius)] border border-[var(--accent)] bg-[var(--bg)] px-3 text-[13.5px] placeholder:text-[var(--text-faint)] focus:outline-none"
        />
      ) : (
        <button
          id={id}
          ref={buttonRef}
          type="button"
          role="combobox"
          aria-expanded={false}
          aria-controls={listId}
          disabled={disabled}
          onClick={openList}
          onKeyDown={onKeyDown}
          className="flex h-9 w-full items-center justify-between gap-2 rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-3 text-left text-[13.5px] transition-colors hover:bg-[var(--surface)] focus:border-[var(--accent)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
        >
          <span className="flex min-w-0 items-center gap-2">
            <span
              className={`truncate ${
                selectedName
                  ? ''
                  : unavailable
                    ? 'text-[var(--danger)]'
                    : 'text-[var(--text-faint)]'
              }`}
            >
              {buttonLabel}
            </span>
            {selected ? <StatusPill status={selected.status} /> : null}
          </span>
          {loading ? (
            <Loader2 size={14} className="shrink-0 animate-spin text-[var(--text-faint)]" />
          ) : (
            <ChevronDown size={14} className="shrink-0 text-[var(--text-faint)]" aria-hidden />
          )}
        </button>
      )}

      {open ? (
        <ul
          id={listId}
          ref={listRef}
          role="listbox"
          aria-label="Agents"
          className="absolute z-20 mt-1 max-h-[248px] w-full overflow-y-auto rounded-[var(--radius)] border border-[var(--border-strong)] bg-[var(--bg)] py-1 shadow-lg"
        >
          {branch === 'loading' ? (
            <li className="px-3 py-2 text-[13px] text-[var(--text-faint)]">Loading agents…</li>
          ) : branch === 'error' ? (
            // Not silent and not fatal: the field says what failed and offers a
            // retry, and the rest of the form stays usable.
            <li className="px-3 py-2 text-[13px]">
              <span className="text-[var(--danger)]">{error}</span>{' '}
              <button
                type="button"
                onClick={onRetry}
                className="text-[var(--accent)] underline hover:no-underline"
              >
                Retry
              </button>
            </li>
          ) : branch === 'empty' ? (
            <li className="px-3 py-2 text-[13px] text-[var(--text-faint)]">
              No agent matches “{query.trim()}”.
            </li>
          ) : (
            rows.map((row, index) => (
              // role="option" sits on the <li> itself: as a grandchild of the
              // listbox it was not an owned element, so counts like "2 of 7"
              // were unreliable. tabIndex -1 keeps the widget to a single tab
              // stop — as focusable buttons, the options let Tab walk out of
              // the popup one row at a time.
              <li
                key={row.id || '__none__'}
                id={optionId(index)}
                role="option"
                aria-selected={row.id === value}
                tabIndex={-1}
                onMouseEnter={() => setHighlighted(index)}
                onClick={() => choose(row.id)}
                className={`flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-left text-[13px] ${
                  index === highlighted ? 'bg-[var(--surface-hover)]' : ''
                }`}
              >
                <span className={`truncate ${row.id ? '' : 'text-[var(--text-muted)] italic'}`}>
                  {row.name}
                </span>
                {row.id ? <StatusPill status={row.status} /> : null}
              </li>
            ))
          )}
        </ul>
      ) : null}

      {/* Shown outside the dropdown as well: the reason Start is refused should
          be readable without opening anything. */}
      {unavailable && !open ? (
        <p className="mt-1.5 flex items-start gap-1.5 text-[12.5px] text-[var(--danger)]">
          <X size={13} className="mt-[3px] shrink-0" aria-hidden />
          <span>
            This campaign points at an agent that is no longer available in this workspace
            {value ? <> (<code className="font-mono text-[12px]">{value}</code>)</> : null}. Choose
            another before starting it.
          </span>
        </p>
      ) : null}
    </div>
  );
}

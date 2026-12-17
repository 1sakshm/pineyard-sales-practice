'use client';

import { useId, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Button, Input } from '@/components/ui/primitives';
import { MAX_LEAVES, isEmptyValue, isTagList, previewValue, type SampleLeaf } from '@/lib/lead-intake/flatten';
import {
  CONTACT_FIELDS,
  FIELD_LABELS,
  variableNameProblem,
  type SlotTarget,
} from '@/lib/lead-intake/mapping';

/**
 * Every field of the sample, each with its value, filled ones first.
 *
 * The value beside the path is the point: a payload names its phone field
 * whatever its tool calls it, and the reader recognises their own lead's
 * number long before they recognise `Current.mx_Phone_2`. Empty fields are
 * tucked under a toggle rather than dropped — a field empty on this lead may
 * be the one filled on the next, and is a legitimate fallback.
 *
 * Clicking a field opens its assign bar in place, rather than a floating menu:
 * five plain buttons in the row, reachable by Tab, with nothing to dismiss.
 *
 * The leaves are one lead's, not the whole body's — the mapper picks the
 * first lead of the list, since every path is read inside each lead. Lists
 * found elsewhere in the body are offered above, one click from being the
 * list path.
 */

export function FieldList({
  leaves,
  truncated,
  usedIn,
  declared,
  disabled,
  onAssign,
  fromList,
  notice,
  listPaths,
  onUseListPath,
}: {
  leaves: SampleLeaf[];
  truncated: boolean;
  /** The leaves are the first entry of a list of leads. */
  fromList: boolean;
  /** Why there are no leaves to show, in place of the usual sentence. */
  notice: string | null;
  /** Lists in the body that may hold the leads, offered as the list path. */
  listPaths: string[];
  onUseListPath: (path: string) => void;
  /** Path → the slots it already sits in, to show beside the row. */
  usedIn: Map<string, string[]>;
  /** The agent's declared variable names, offered as suggestions; null when unknown. */
  declared: string[] | null;
  disabled: boolean;
  /** Returns the reason it could not, or null when it landed. */
  onAssign: (path: string, target: SlotTarget) => string | null;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [showEmpty, setShowEmpty] = useState(false);
  const searchId = useId();

  const { filled, empty } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = q
      ? leaves.filter(
          (leaf) =>
            leaf.path.toLowerCase().includes(q) || previewValue(leaf.value).toLowerCase().includes(q),
        )
      : leaves;
    return {
      filled: matches.filter((leaf) => !isEmptyValue(leaf.value)),
      empty: matches.filter((leaf) => isEmptyValue(leaf.value)),
    };
  }, [leaves, query]);

  const row = (leaf: SampleLeaf) => (
    <FieldRow
      key={leaf.path}
      leaf={leaf}
      open={open === leaf.path}
      onToggle={() => setOpen(open === leaf.path ? null : leaf.path)}
      onClose={() => setOpen(null)}
      usedIn={usedIn.get(leaf.path) ?? []}
      declared={declared}
      disabled={disabled}
      onAssign={onAssign}
    />
  );

  return (
    <section aria-label="Fields in the sample">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h4 className="text-[13px] font-medium">Fields in the sample</h4>
        <div className="w-full max-w-[280px]">
          <label htmlFor={searchId} className="sr-only">
            Search fields
          </label>
          <Input
            id={searchId}
            type="search"
            placeholder="Search by field or value"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>
      <p className="mt-1 text-[12.5px] text-[var(--text-muted)]">
        {fromList
          ? 'The first lead in the list; every lead is read the same way. Click a field to choose what it fills.'
          : 'Click a field to choose what it fills.'}
      </p>

      {listPaths.length > 0 && !disabled ? (
        <ul className="mt-2 space-y-1">
          {listPaths.map((path) => (
            <li key={path} className="text-[12.5px] text-[var(--text-muted)]">
              Leads might be in a list at <code className="font-mono text-[var(--text)]">{path}</code> —{' '}
              <button
                type="button"
                aria-label={`Use the list at ${path}`}
                onClick={() => onUseListPath(path)}
                className="font-medium text-[var(--accent)] underline-offset-2 hover:underline"
              >
                use it
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {notice ? (
        <p role="status" className="mt-2 text-[13px] text-[var(--text-muted)]">
          {notice}
        </p>
      ) : leaves.length === 0 ? (
        <p className="mt-2 text-[13px] text-[var(--text-muted)]">
          This sample has no fields to map — it is a single value rather than an object.
        </p>
      ) : (
        <div className="mt-2 max-h-[420px] overflow-y-auto rounded-[var(--radius)] border border-[var(--border)]">
          {filled.length === 0 && empty.length === 0 ? (
            <p className="px-3 py-2 text-[13px] text-[var(--text-muted)]">No field matches that search.</p>
          ) : null}
          <ul>{filled.map(row)}</ul>
          {empty.length > 0 ? (
            <div className="border-t border-[var(--border)]">
              <button
                type="button"
                aria-expanded={showEmpty}
                onClick={() => setShowEmpty(!showEmpty)}
                className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-[12.5px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
              >
                {showEmpty ? <ChevronDown size={13} aria-hidden /> : <ChevronRight size={13} aria-hidden />}
                {empty.length === 1 ? '1 empty field' : `${empty.length} empty fields`}
              </button>
              {showEmpty ? <ul>{empty.map(row)}</ul> : null}
            </div>
          ) : null}
        </div>
      )}
      {truncated ? (
        <p className="mt-1.5 text-[12.5px] text-[var(--text-muted)]">
          Only the first {MAX_LEAVES.toLocaleString()} fields are listed; the sample has more, and
          they are not in this list. To use one of them, type its path into a skip rule.
        </p>
      ) : null}
    </section>
  );
}

function FieldRow({
  leaf,
  open,
  onToggle,
  onClose,
  usedIn,
  declared,
  disabled,
  onAssign,
}: {
  leaf: SampleLeaf;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  usedIn: string[];
  declared: string[] | null;
  disabled: boolean;
  onAssign: (path: string, target: SlotTarget) => string | null;
}) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const nameId = useId();
  const listId = useId();
  const shown = previewValue(leaf.value);
  const empty = isEmptyValue(leaf.value);
  const tagList = isTagList(leaf.value);

  const assign = (target: SlotTarget) => {
    const reason = onAssign(leaf.path, target);
    if (reason) {
      setProblem(reason);
      return;
    }
    setProblem(null);
    setNaming(false);
    setName('');
    onClose();
  };

  const addVariable = () => {
    const trimmed = name.trim();
    const reason = variableNameProblem(trimmed);
    if (reason) {
      setProblem(reason);
      return;
    }
    assign({ kind: 'variable', name: trimmed });
  };

  return (
    <li className="border-b border-[var(--border)] last:border-b-0">
      <button
        type="button"
        aria-expanded={open}
        aria-label={`${leaf.path}, ${empty ? 'empty' : shown}`}
        disabled={disabled}
        onClick={() => {
          setProblem(null);
          setNaming(false);
          onToggle();
        }}
        className="grid w-full grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-baseline gap-3 px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:cursor-not-allowed"
      >
        <span className="min-w-0">
          <code className="break-all font-mono text-[12.5px]">{leaf.path}</code>
          {usedIn.length > 0 ? (
            <span className="ml-2 text-[11.5px] text-[var(--text-faint)]">→ {usedIn.join(', ')}</span>
          ) : null}
        </span>
        <span
          className={`truncate text-[12.5px] ${empty ? 'italic text-[var(--text-faint)]' : 'text-[var(--text-muted)]'}`}
          title={shown}
        >
          {empty ? (shown === '' ? 'empty' : shown) : shown}
        </span>
      </button>

      {open ? (
        <div className="space-y-2 bg-[var(--surface)] px-3 py-2">
          <div role="group" aria-label={`Use ${leaf.path} as`} className="flex flex-wrap items-center gap-1.5">
            <span className="text-[12px] text-[var(--text-muted)]">Use as</span>
            {/* A list is passed over by every slot but Tags, so only Tags is offered for one. */}
            {(tagList ? (['tags'] as const) : CONTACT_FIELDS).map((field) => (
              <Button key={field} onClick={() => assign({ kind: 'field', field })} className="h-7 px-2 text-[12.5px]">
                {FIELD_LABELS[field]}
              </Button>
            ))}
            {tagList ? (
              <span className="text-[12px] text-[var(--text-faint)]">A list can only fill Tags.</span>
            ) : (
              <Button
                onClick={() => {
                  setNaming(true);
                  setProblem(null);
                }}
                aria-expanded={naming}
                className="h-7 px-2 text-[12.5px]"
              >
                Agent variable…
              </Button>
            )}
          </div>
          {naming ? (
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                addVariable();
              }}
            >
              <label htmlFor={nameId} className="text-[12px] text-[var(--text-muted)]">
                Variable name
              </label>
              <Input
                id={nameId}
                value={name}
                autoFocus
                list={declared && declared.length > 0 ? listId : undefined}
                onChange={(e) => setName(e.target.value)}
                className="h-8 max-w-[220px] font-mono text-[12.5px]"
                aria-invalid={problem ? true : undefined}
              />
              {declared && declared.length > 0 ? (
                <datalist id={listId}>
                  {declared.map((v) => (
                    <option key={v} value={v} />
                  ))}
                </datalist>
              ) : null}
              <Button type="submit" variant="primary" className="h-8">
                Add
              </Button>
            </form>
          ) : null}
          {problem ? (
            <p role="alert" className="text-[12.5px] text-[var(--danger)]">
              {problem}
            </p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

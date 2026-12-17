'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { Label } from '@/components/ui/primitives';

/**
 * A filter that offers the values people actually use, without closing the set.
 *
 * Status and disposition were plain text inputs, and the reason was sound: those
 * values come from whichever carrier placed the call, and the published set
 * grows without this dashboard deploying — a fixed `<select>` would make a real
 * disposition unfilterable, and a reader who went looking for it would be told
 * there were none.
 *
 * But that reason argued for *accepting* anything, not for *offering* nothing.
 * Asking somebody to guess at `no_answer` versus `no answer` versus `No Answer`
 * puts the burden of the carrier's spelling on the reader, and a wrong guess
 * returns an empty list that looks exactly like a fact about their calls.
 *
 * So: a listbox of what is known, **plus** a text field that commits whatever
 * is typed. The dropdown answers the common case; the field keeps the set open.
 *
 * The label shown is humanised and the value committed is raw — the API matches
 * on the carrier's own word, and sending "No answer" where it expects
 * "no_answer" is the empty-list failure this component exists to prevent.
 */

function humanise(value: string): string {
  return value
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^./, (c) => c.toUpperCase());
}

export function ComboFilter({
  id,
  label,
  value,
  options,
  placeholder,
  onCommit,
}: {
  id: string;
  label: string;
  value: string;
  /** Raw values, in the carrier's own spelling. */
  options: string[];
  placeholder?: string;
  onCommit: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);

  // A value restored from a shared link may name something this build has never
  // heard of. It belongs in the list regardless, or the control would show a
  // selection it cannot display as chosen.
  const all = useMemo(() => {
    const seen = new Set(options.map((o) => o.toLowerCase()));
    return value && !seen.has(value.toLowerCase()) ? [value, ...options] : options;
  }, [options, value]);

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return all;
    return all.filter(
      (option) =>
        option.toLowerCase().includes(needle) || humanise(option).toLowerCase().includes(needle),
    );
  }, [all, query]);

  useEffect(() => {
    if (open) search.current?.focus();
    else setQuery('');
  }, [open]);

  // A click outside is a dismissal, not a selection.
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const commit = (next: string) => {
    onCommit(next);
    setOpen(false);
  };

  const typed = query.trim();

  return (
    <div className="min-w-0 flex-1" ref={root}>
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <button
          id={id}
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-haspopup="listbox"
          // Required by the combobox role alongside aria-expanded: it names the
          // popup this control owns, which is how a screen reader follows the
          // choice it just opened.
          aria-controls={`${id}-listbox`}
          onClick={() => setOpen((was) => !was)}
          className="flex h-9 w-full items-center justify-between gap-2 rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2.5 text-left text-[13.5px] focus:border-[var(--accent)] focus:outline-none"
        >
          <span className={`truncate ${value ? '' : 'text-[var(--text-faint)]'}`}>
            {value ? humanise(value) : (placeholder ?? `Any ${label.toLowerCase()}`)}
          </span>
          <ChevronDown size={14} className="shrink-0 text-[var(--text-faint)]" />
        </button>

        {open ? (
          <div className="absolute z-30 mt-1 w-full min-w-[200px] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] shadow-lg">
            <div className="border-b border-[var(--border)] p-1.5">
              <input
                ref={search}
                type="text"
                role="textbox"
                aria-label={`Filter ${label.toLowerCase()}, or type any value`}
                value={query}
                placeholder="Search, or type any value"
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    setOpen(false);
                    return;
                  }
                  // Enter commits what was typed verbatim — the escape hatch
                  // that keeps the carrier vocabulary open.
                  if (event.key === 'Enter' && typed) {
                    event.preventDefault();
                    commit(typed);
                  }
                }}
                className="h-8 w-full rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2 text-[13px] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            <ul
              id={`${id}-listbox`}
              role="listbox"
              aria-label={label}
              className="max-h-56 overflow-y-auto py-1"
            >
              {!typed ? (
                <Option selected={value === ''} onSelect={() => commit('')}>
                  Any {label.toLowerCase()}
                </Option>
              ) : null}

              {matches.map((option) => (
                <Option
                  key={option}
                  selected={option.toLowerCase() === value.toLowerCase()}
                  onSelect={() => commit(option)}
                >
                  {humanise(option)}
                </Option>
              ))}

              {typed && !matches.some((m) => m.toLowerCase() === typed.toLowerCase()) ? (
                // Never a dead end. "No matches" alone would imply the value is
                // not filterable, which is exactly the wrong lesson.
                <Option selected={false} onSelect={() => commit(typed)}>
                  <span className="text-[var(--text-muted)]">Use “{typed}”</span>
                </Option>
              ) : null}

              {matches.length === 0 && !typed ? (
                <li className="px-2.5 py-2 text-[12.5px] text-[var(--text-muted)]">
                  Nothing to suggest yet — type any value.
                </li>
              ) : null}
            </ul>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Option({
  selected,
  onSelect,
  children,
}: {
  selected: boolean;
  onSelect: () => void;
  children: React.ReactNode;
}) {
  return (
    <li
      role="option"
      aria-selected={selected}
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        onSelect();
      }}
      className="flex cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5 text-[13px] hover:bg-[var(--surface-hover)] focus-visible:bg-[var(--surface-hover)] focus-visible:outline-none"
    >
      <span className="truncate">{children}</span>
      {selected ? <Check size={13} className="shrink-0 text-[var(--accent)]" /> : null}
    </li>
  );
}

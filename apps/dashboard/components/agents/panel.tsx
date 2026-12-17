import { cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react';

/**
 * The card every section of the agent workspace is built from.
 *
 * One idea per panel: a heading that names it, an optional line at the far end
 * of the head saying what it is for, and a body. The head's label is the same
 * uppercase, letter-spaced treatment the list column headers use, so a section
 * heading and a column heading read as the same kind of thing.
 *
 * The explanatory line lives in the head rather than as placeholder text
 * inside the field, because a placeholder disappears the moment there is a
 * word in the box — leaving the section labelled but unexplained for anyone
 * who did not set it up.
 */

/**
 * The clip keeps the header's fill inside the rounded corners. A dropdown
 * hangs out of its panel, so near the panel's bottom the clip cut it off —
 * list and Add button gone. A popup marks its root `data-popover-open` while
 * open, and the panel lets go of the clip for that long. The header carries
 * its own rounded top so nothing pokes out meanwhile.
 */
export function Panel({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <section
      className={`overflow-hidden has-[[data-popover-open]]:overflow-visible rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg)] ${className}`}
    >
      {children}
    </section>
  );
}

export function PanelHeader({ title, meta }: { title: string; meta?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-t-[calc(var(--radius-lg)-1px)] border-b border-[var(--border)] bg-[var(--surface)] px-4 py-2.5">
      <h2 className="text-[11.5px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase">
        {title}
      </h2>
      {meta ? <p className="text-[12.5px] text-[var(--text-muted)]">{meta}</p> : null}
    </header>
  );
}

export function PanelBody({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={`px-4 py-3.5 ${className}`}>{children}</div>;
}

/**
 * Attaches the ids a control needs to its label, hint and error.
 *
 * Injected rather than repeated at every call site, because the failure this
 * prevents is *forgetting one* — a hint no screen reader ever reads, an error
 * announced once and then unreachable. A prop the caller set explicitly always
 * wins, so this can only ever fill in a blank.
 */
export function wireControl(node: ReactNode, props: Record<string, unknown>): ReactNode {
  if (!isValidElement(node)) return node;

  const element = node as ReactElement<Record<string, unknown>>;
  const fill: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props)) {
    if (value !== undefined && element.props[key] === undefined) fill[key] = value;
  }

  return Object.keys(fill).length > 0 ? cloneElement(element, fill) : element;
}

/**
 * A labelled control, with its hint and its error wired to it.
 *
 * An absent value renders "Not set", never a blank — a blank cell reads as a
 * bug, and hiding the row entirely would make "unset" indistinguishable from
 * "does not exist".
 */
export function Field({
  label,
  hint,
  error,
  htmlFor,
  children,
}: {
  label: string;
  hint?: string;
  /** Renders below the control, announced once, and marks the control invalid. */
  error?: string | null;
  htmlFor: string;
  children: ReactNode;
}) {
  const hintId = hint ? `${htmlFor}-hint` : undefined;
  const errorId = error ? `${htmlFor}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;

  return (
    <div className="py-2.5">
      <label
        htmlFor={htmlFor}
        className="mb-1.5 block text-[12px] font-medium text-[var(--text-muted)]"
      >
        {label}
      </label>

      {wireControl(children, {
        id: htmlFor,
        'aria-describedby': describedBy,
        'aria-invalid': error ? true : undefined,
      })}

      {error ? (
        <p id={errorId} role="alert" className="mt-1.5 text-[12.5px] text-[var(--danger)]">
          {error}
        </p>
      ) : null}
      {hint ? (
        <p id={hintId} className="mt-1.5 text-[12px] text-[var(--text-faint)]">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** The one place "no value" is written, so every surface says it the same way. */
export function NotSet() {
  return <span className="text-[var(--text-faint)]">Not set</span>;
}

/** A machine value — a URL, a slug — set apart from the prose describing it. */
export function MonoChip({ children }: { children: ReactNode }) {
  return (
    <span className="inline-block max-w-full truncate rounded-[var(--radius)] bg-[var(--surface)] px-1.5 py-0.5 align-bottom font-mono text-[12px] text-[var(--text-muted)]">
      {children}
    </span>
  );
}

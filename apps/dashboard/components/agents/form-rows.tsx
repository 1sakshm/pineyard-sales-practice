'use client';

import type { ReactNode } from 'react';
import { Switch } from '@/components/agents/switch';
import { NotSet, wireControl } from '@/components/agents/panel';

/**
 * The labelled row both of an agent's configurations are built from.
 *
 * Moved out of the Settings tab when the inbound face gained an editor: the
 * two tabs render the same rows against two different configurations, and a
 * second copy of this is how one of them comes to label its controls
 * differently from the other.
 */

/**
 * A labelled row.
 *
 * With a `controlId` the label is a real `<label for>` — clicking the words
 * focuses the control — and the hint is wired to it, so the constraint it
 * states is announced with the field rather than sitting next to it unread.
 * Without one the row is static text, where a label element would be a lie.
 */
export function Row({
  label,
  hint,
  controlId,
  children,
  adornment,
}: {
  label: string;
  hint?: string;
  controlId?: string;
  children: ReactNode;
  adornment?: ReactNode;
}) {
  const hintId = hint && controlId ? `${controlId}-hint` : undefined;

  return (
    <div className="grid grid-cols-1 items-start gap-x-6 gap-y-1.5 py-3.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,320px)]">
      <div>
        {controlId ? (
          <label htmlFor={controlId} className="block cursor-pointer text-[13.5px] font-medium">
            {label}
          </label>
        ) : (
          <p className="text-[13.5px] font-medium">{label}</p>
        )}
        {hint ? (
          <p id={hintId} className="mt-0.5 text-[12.5px] text-[var(--text-muted)]">
            {hint}
          </p>
        ) : null}
      </div>
      <div className="flex min-w-0 items-center gap-2.5">
        {controlId
          ? wireControl(children, { id: controlId, 'aria-describedby': hintId })
          : children}
        {adornment}
      </div>
    </div>
  );
}

/**
 * A switch whose value may be unset.
 *
 * `null` means the platform has never been told either way, which is not the
 * same as "off" — so the row says so beside the control rather than showing an
 * off switch and inventing a fact.
 */
export function SwitchRow({
  label,
  hint,
  controlId,
  value,
  onChange,
}: {
  label: string;
  hint?: string;
  controlId: string;
  value: boolean | null;
  onChange: (next: boolean) => void;
}) {
  return (
    <Row
      label={label}
      hint={hint}
      controlId={controlId}
      adornment={
        value === null ? (
          <span className="text-[12.5px]">
            <NotSet />
          </span>
        ) : null
      }
    >
      <Switch label={label} checked={value === true} onChange={onChange} />
    </Row>
  );
}

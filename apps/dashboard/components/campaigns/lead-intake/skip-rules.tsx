'use client';

import { useId } from 'react';
import { X } from 'lucide-react';
import { Button, Input, Select } from '@/components/ui/primitives';
import { MAX_RULE_VALUE, MAX_SKIP_RULES, ruleNeedsValue, ruleValueTooLong } from '@/lib/lead-intake/mapping';
import type { SkipRule } from '@/lib/types';

/**
 * Reasons not to call a lead, each one on its own: a lead matching **any**
 * rule is skipped. Compared on the value as text, trimmed, ignoring case — so
 * the reader types `1` for a do-not-call flag however the tool spells it.
 *
 * The field box suggests the sample's own paths but takes free text, because
 * the field a rule watches is often one this sample happens to leave out.
 */

const OPS: { value: SkipRule['op']; label: string }[] = [
  { value: 'equals', label: 'equals' },
  { value: 'notEquals', label: 'does not equal' },
  { value: 'isEmpty', label: 'is empty' },
  { value: 'isNotEmpty', label: 'is not empty' },
];

export function SkipRules({
  rules,
  paths,
  disabled,
  onChange,
  errorFor,
}: {
  rules: SkipRule[];
  /** The sample's paths, offered as suggestions. */
  paths: string[];
  disabled: boolean;
  onChange: (next: SkipRule[]) => void;
  /** Why a save refused a rule's control (`skipIf.{i}.path` or `.value`), drawn beside it. */
  errorFor?: (field: string) => string | null;
}) {
  const listId = useId();

  const update = (index: number, patch: Partial<SkipRule>) => {
    onChange(rules.map((rule, i) => (i === index ? { ...rule, ...patch } : rule)));
  };

  return (
    <section aria-label="Skip rules">
      <h4 className="text-[13px] font-medium">Skip rules</h4>
      <p className="mt-0.5 text-[12.5px] text-[var(--text-muted)]">
        Leads matching any rule are skipped and listed in Recent deliveries.
      </p>

      {paths.length > 0 ? (
        <datalist id={listId}>
          {paths.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
      ) : null}

      {rules.length > 0 ? (
        <ol className="mt-2 space-y-2">
          {rules.map((rule, i) => {
            const n = i + 1;
            const tooLong = ruleValueTooLong(rule);
            const pathError = errorFor?.(`skipIf.${i}.path`) ?? null;
            const valueError = errorFor?.(`skipIf.${i}.value`) ?? null;
            return (
              <li key={i} className="flex flex-wrap items-center gap-2">
                <span className="w-12 text-[12px] text-[var(--text-faint)]">Rule {n}</span>
                <Input
                  aria-label={`Rule ${n} field`}
                  value={rule.path}
                  list={paths.length > 0 ? listId : undefined}
                  placeholder="Field path"
                  disabled={disabled}
                  onChange={(e) => update(i, { path: e.target.value })}
                  className="h-8 max-w-[260px] flex-1 font-mono text-[12.5px]"
                  aria-invalid={pathError ? true : undefined}
                />
                <Select
                  aria-label={`Rule ${n} condition`}
                  value={rule.op}
                  disabled={disabled}
                  onChange={(e) => {
                    const op = e.target.value as SkipRule['op'];
                    update(i, ruleNeedsValue(op) ? { op } : { op, value: undefined });
                  }}
                  className="h-8 w-auto"
                >
                  {OPS.map((op) => (
                    <option key={op.value} value={op.value}>
                      {op.label}
                    </option>
                  ))}
                </Select>
                {ruleNeedsValue(rule.op) ? (
                  <Input
                    aria-label={`Rule ${n} value`}
                    value={rule.value ?? ''}
                    placeholder="Value"
                    disabled={disabled}
                    onChange={(e) => update(i, { value: e.target.value })}
                    className="h-8 max-w-[180px]"
                    aria-invalid={tooLong || valueError ? true : undefined}
                  />
                ) : null}
                {tooLong ? (
                  <span className="text-[12px] text-[var(--danger)]">At most {MAX_RULE_VALUE} characters.</span>
                ) : null}
                {pathError || (valueError && !tooLong) ? (
                  <span className="text-[12px] text-[var(--danger)]">{pathError ?? valueError}</span>
                ) : null}
                {!disabled ? (
                  <button
                    type="button"
                    aria-label={`Remove rule ${n}`}
                    onClick={() => onChange(rules.filter((_, j) => j !== i))}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                  >
                    <X size={14} aria-hidden />
                  </button>
                ) : null}
              </li>
            );
          })}
        </ol>
      ) : null}

      {!disabled ? (
        rules.length < MAX_SKIP_RULES ? (
          <Button
            className="mt-2 h-8"
            onClick={() => onChange([...rules, { path: '', op: 'equals', value: '' }])}
          >
            Add skip rule
          </Button>
        ) : (
          <p className="mt-2 text-[12.5px] text-[var(--text-muted)]">
            A mapping holds at most {MAX_SKIP_RULES} skip rules.
          </p>
        )
      ) : null}
    </section>
  );
}

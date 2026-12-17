'use client';

import { useState } from 'react';
import { ChevronRight, Plus, Settings2 } from 'lucide-react';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { Button, Checkbox, Input, Textarea } from '@/components/ui/primitives';
import { NotSet } from '@/components/agents/panel';
import { FormError, FormModal, ModalFooter } from '@/components/agents/form-modal';
import { Field } from '@/components/agents/panel';
import { TabEmpty, TabError, TabLoading } from '@/components/agents/tab-state';
import { useLiveList } from '@/components/agents/use-live-list';
import { DICTIONARY_CHAR_LIMIT, type Dictionary } from '@/lib/types';

/**
 * Words the agent should expect to hear.
 *
 * A dictionary is a folder of terms, so the row is the folder and the terms
 * open in place: a list of forty words is something you glance at to confirm a
 * word is in there, not somewhere you navigate to.
 *
 * Attachment upstream is a **set-replace**, not add/remove, so the control is
 * a replace flow with the whole resulting set shown before it is committed —
 * a pair of add and remove buttons would misrepresent what actually happens.
 */
export function DictionaryTab({ workspaceId, agentId }: { workspaceId: string; agentId: string }) {
  const scope = `/api/workspaces/${encodeURIComponent(workspaceId)}`;
  const base = `${scope}/agents/${encodeURIComponent(agentId)}`;

  const attached = useLiveList<Dictionary>(`${base}/dictionaries`, 'Could not load dictionaries.');
  const [choosing, setChoosing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const body = () => {
    if (attached.loading) return <TabLoading what="dictionaries" />;

    if (attached.error) {
      return (
        <TabError
          title="Could not load dictionaries"
          message={attached.error}
          onRetry={() => void attached.reload()}
        />
      );
    }

    if (!attached.rows || attached.rows.length === 0) {
      return (
        <TabEmpty title="No dictionaries attached">
          Attach one to help the agent recognise names, products or jargon it would
          otherwise mishear.
        </TabEmpty>
      );
    }

    return (
      <div className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)]">
        {attached.rows.map((dictionary, index) => {
          const id = dictionary.id ?? String(index);
          const expanded = open === id;

          return (
            <div key={id} className="border-b border-[var(--border)] last:border-b-0">
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setOpen(expanded ? null : id)}
                className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-[var(--surface)]"
              >
                <ChevronRight
                  size={14}
                  aria-hidden
                  className={`shrink-0 text-[var(--text-faint)] transition-transform ${
                    expanded ? 'rotate-90' : ''
                  }`}
                />
                <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium">
                  {dictionary.name ?? <NotSet />}
                </span>
                <span className="shrink-0 text-[12.5px] tabular-nums text-[var(--text-muted)]">
                  {/* A count the platform never sent is not zero. Rendering it
                      as "0 terms" states that this dictionary is empty, which
                      is a claim about the customer's configuration and may be
                      false. */}
                  {dictionary.term_count === null ? <NotSet /> : `${dictionary.term_count} terms`}
                </span>
              </button>

              {expanded ? (
                <div className="flex flex-wrap gap-1.5 border-t border-[var(--border)] bg-[var(--surface)] px-4 py-3 pl-11">
                  {dictionary.terms.length > 0 ? (
                    dictionary.terms.map((term) => (
                      <span
                        key={term}
                        className="rounded-[var(--radius)] bg-[var(--bg)] px-2 py-1 text-[12.5px]"
                      >
                        {term}
                      </span>
                    ))
                  ) : (
                    <span className="text-[12.5px] text-[var(--text-faint)]">
                      The platform did not return this dictionary&rsquo;s terms.
                    </span>
                  )}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <p className="max-w-[60ch] text-[13px] text-[var(--text-muted)]">
          Terms the agent should expect to hear — names, products, jargon. Attached
          dictionaries share a {DICTIONARY_CHAR_LIMIT.toLocaleString()}-character budget.
        </p>
        <div className="flex items-center gap-2">
          <Button onClick={() => setCreating(true)}>
            <Plus size={14} /> New dictionary
          </Button>
          {/* Disabled until the attached set is actually known. Opening this
              while `attached` is unread seeds every checkbox unticked, so the
              modal states that nothing is attached — and because the upstream
              call is a set-replace, saving from that screen detaches every
              dictionary the agent had. A failed read must not become a
              destructive write. */}
          <Button
            variant="primary"
            disabled={attached.rows === null}
            title={
              attached.rows === null
                ? 'The attached dictionaries could not be read, so they cannot be changed yet.'
                : undefined
            }
            onClick={() => setChoosing(true)}
          >
            <Settings2 size={14} /> Change attached
          </Button>
        </div>
      </div>

      {body()}

      {choosing ? (
        <ReplaceDictionariesModal
          scope={scope}
          base={base}
          attached={attached.rows}
          onClose={() => setChoosing(false)}
          onSaved={() => {
            setChoosing(false);
            void attached.reload();
          }}
        />
      ) : null}

      {creating ? (
        <NewDictionaryModal
          scope={scope}
          onClose={() => setCreating(false)}
          onCreated={() => setCreating(false)}
        />
      ) : null}
    </div>
  );
}

/**
 * The replace flow.
 *
 * The running character total is shown **before** saving, against the
 * platform's cap. Discovering the limit by rejection is a wasted round trip
 * and an error message where a number would have done.
 */
function ReplaceDictionariesModal({
  scope,
  base,
  attached,
  onClose,
  onSaved,
}: {
  scope: string;
  base: string;
  /** Never `null` in practice — the control that opens this is disabled until
   *  the attached set is read — but typed as it is read so the guard cannot be
   *  removed without this failing to compile. */
  attached: Dictionary[] | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const api = useApi();
  const library = useLiveList<Dictionary>(`${scope}/dictionaries`, 'Could not load dictionaries.');

  const [selected, setSelected] = useState<Set<string>>(
    () => new Set((attached ?? []).map((row) => row.id).filter((id): id is string => !!id)),
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rows = library.rows ?? [];
  const selectedRows = rows.filter((row) => row.id && selected.has(row.id));
  // A dictionary whose size the platform did not report contributes an unknown
  // amount, not nothing. Counting it as zero shows a budget that reads safe and
  // is then rejected upstream — the exact round trip this total exists to save.
  const sizeUnknown = selectedRows.some((row) => row.char_count === null);
  const chars = selectedRows.reduce((total, row) => total + (row.char_count ?? 0), 0);
  const overBudget = chars > DICTIONARY_CHAR_LIMIT;

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await api(`${base}/dictionaries`, {
        method: 'PUT',
        body: { dictionary_ids: [...selected] },
      });
      onSaved();
    } catch (err) {
      setError(userMessage(err, 'Could not change the attached dictionaries.'));
      setPending(false);
    }
  };

  return (
    <FormModal title="Attached dictionaries" onClose={onClose}>
      <form onSubmit={(event) => void save(event)}>
        <p className="mb-3 text-[13px] text-[var(--text-muted)]">
          Saving <strong>replaces</strong> the agent&rsquo;s dictionaries with the ones ticked
          here. Unticking them all detaches everything.
        </p>

        {library.loading ? <TabLoading what="your dictionaries" /> : null}

        {library.error ? (
          <TabError
            title="Could not load your dictionaries"
            message={library.error}
            onRetry={() => void library.reload()}
          />
        ) : null}

        {!library.loading && !library.error && rows.length === 0 ? (
          <TabEmpty title="No dictionaries yet">
            Create one first, then come back to attach it.
          </TabEmpty>
        ) : null}

        {rows.length > 0 ? (
          <div className="overflow-hidden rounded-[var(--radius)] border border-[var(--border)]">
            {rows.map((row) => {
              const id = row.id ?? '';
              return (
                <label
                  key={id}
                  className="flex cursor-pointer items-center gap-3 border-b border-[var(--border)] px-3 py-2.5 last:border-b-0 hover:bg-[var(--surface)]"
                >
                  <Checkbox
                    checked={selected.has(id)}
                    onChange={(event) => {
                      const next = new Set(selected);
                      if (event.target.checked) next.add(id);
                      else next.delete(id);
                      setSelected(next);
                    }}
                  />
                  <span className="min-w-0 flex-1 truncate text-[13.5px]">
                    {row.name ?? <NotSet />}
                  </span>
                  <span className="shrink-0 text-[12.5px] tabular-nums text-[var(--text-muted)]">
                    {row.term_count === null ? '—' : `${row.term_count} terms`} ·{' '}
                    {row.char_count === null ? '—' : `${row.char_count.toLocaleString()} chars`}
                  </span>
                </label>
              );
            })}
          </div>
        ) : null}

        {rows.length > 0 ? (
          <p
            className={`mt-2.5 text-[12.5px] tabular-nums ${
              overBudget ? 'font-medium text-[var(--danger)]' : 'text-[var(--text-muted)]'
            }`}
          >
            {sizeUnknown ? 'At least ' : ''}
            {chars.toLocaleString()} of {DICTIONARY_CHAR_LIMIT.toLocaleString()} characters
            {overBudget ? ' — over the limit. Untick something before saving.' : ''}
            {sizeUnknown && !overBudget
              ? ' — one of these was not measured by the platform, so the total may be higher.'
              : ''}
          </p>
        ) : null}

        <FormError>{error}</FormError>

        <ModalFooter
          onCancel={onClose}
          confirmLabel="Replace attached"
          pending={pending}
          disabled={overBudget || library.loading}
        />
      </form>
    </FormModal>
  );
}

function NewDictionaryModal({
  scope,
  onClose,
  onCreated,
}: {
  scope: string;
  onClose: () => void;
  onCreated: () => void;
}) {
  const api = useApi();
  const [name, setName] = useState('');
  const [terms, setTerms] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // One per line rather than comma-separated: a term can contain a comma, and
  // a line cannot be ambiguous about where it ends.
  const parsed = terms
    .split('\n')
    .map((term) => term.trim())
    .filter(Boolean);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await api(`${scope}/dictionaries`, { method: 'POST', body: { name, terms: parsed } });
      onCreated();
    } catch (err) {
      setError(userMessage(err, 'Could not create the dictionary.'));
      setPending(false);
    }
  };

  return (
    <FormModal title="New dictionary" onClose={onClose} dirty={name.length > 0 || terms.length > 0}>
      <form onSubmit={(event) => void submit(event)}>
        <Field label="Name" htmlFor="dictionary-name">
          <Input
            value={name}
            maxLength={100}
            autoFocus
            placeholder="Clinical terms"
            onChange={(event) => setName(event.target.value)}
          />
        </Field>

        <Field
          label="Terms"
          htmlFor="dictionary-terms"
          hint={`One per line. ${parsed.length} ${parsed.length === 1 ? 'term' : 'terms'}.`}
        >
          <Textarea
            rows={8}
            value={terms}
            placeholder={'amoxicillin\nibuprofen\nparacetamol'}
            onChange={(event) => setTerms(event.target.value)}
          />
        </Field>

        <FormError>{error}</FormError>

        <ModalFooter
          onCancel={onClose}
          confirmLabel="Create dictionary"
          pending={pending}
          disabled={!name.trim() || parsed.length === 0}
        />
      </form>
    </FormModal>
  );
}

'use client';

import { useState } from 'react';
import { Plus } from 'lucide-react';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { Button, Input, Textarea } from '@/components/ui/primitives';
import { GridCell, GridList, GridRow } from '@/components/agents/grid-list';
import { Field, MonoChip, NotSet } from '@/components/agents/panel';
import { Switch } from '@/components/agents/switch';
import { ConfirmDialog } from '@/components/agents/confirm-dialog';
import { FormError, FormModal, ModalFooter } from '@/components/agents/form-modal';
import { TabEmpty, TabError, TabLoading } from '@/components/agents/tab-state';
import { useLiveList } from '@/components/agents/use-live-list';
import type { AgentFunction } from '@/lib/types';

const TEMPLATE = 'minmax(0,1fr) minmax(0,1.4fr) 90px 130px';

const COLUMNS = [
  { key: 'name', label: 'Function' },
  { key: 'endpoint', label: 'Endpoint' },
  { key: 'enabled', label: 'Enabled', align: 'end' as const },
  { key: 'actions', label: '', srLabel: 'Actions', align: 'end' as const },
];

/**
 * What the agent can call out to mid-call.
 *
 * Defining a function and attaching one to an agent are separate acts,
 * because they are separate upstream: one definition serves any number of
 * agents. Detaching therefore leaves the definition in the workspace's
 * library, and the copy on both controls says which is which.
 */
export function FunctionsTab({ workspaceId, agentId }: { workspaceId: string; agentId: string }) {
  const api = useApi();
  const scope = `/api/workspaces/${encodeURIComponent(workspaceId)}`;
  const base = `${scope}/agents/${encodeURIComponent(agentId)}`;

  const attached = useLiveList<AgentFunction>(`${base}/functions`, 'Could not load functions.');
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [attaching, setAttaching] = useState(false);
  const [creating, setCreating] = useState(false);
  const [detaching, setDetaching] = useState<AgentFunction | null>(null);

  const toggle = async (fn: AgentFunction, enabled: boolean) => {
    if (!fn.id) return;
    setPendingId(fn.id);
    setActionError(null);
    try {
      await api(`${base}/functions/${encodeURIComponent(fn.id)}`, {
        method: 'PATCH',
        body: { enabled },
      });
      await attached.reload();
    } catch (err) {
      setActionError(userMessage(err, 'Could not change that function.'));
    } finally {
      setPendingId(null);
    }
  };

  const body = () => {
    if (attached.loading) return <TabLoading what="functions" />;

    if (attached.error) {
      return (
        <TabError
          title="Could not load functions"
          message={attached.error}
          onRetry={() => void attached.reload()}
        />
      );
    }

    if (!attached.rows || attached.rows.length === 0) {
      return (
        <TabEmpty title="No functions on this agent">
          A function lets the agent call one of your endpoints mid-call — to look something
          up, or to book something.
        </TabEmpty>
      );
    }

    return (
      <GridList label="Functions" template={TEMPLATE} columns={COLUMNS}>
        {attached.rows.map((fn, index) => {
          const off = fn.enabled !== true;
          return (
            <GridRow key={fn.id ?? index} template={TEMPLATE}>
              <GridCell className={`min-w-0 ${off ? 'text-[var(--text-faint)]' : ''}`}>
                <span className="block truncate font-medium">{fn.name ?? <NotSet />}</span>
                {fn.description ? (
                  <span className="block truncate text-[12.5px] text-[var(--text-muted)]">
                    {fn.description}
                  </span>
                ) : null}
              </GridCell>

              <GridCell>
                {fn.url ? (
                  <MonoChip>
                    {fn.method ? `${fn.method} ` : ''}
                    {fn.url}
                  </MonoChip>
                ) : (
                  <NotSet />
                )}
              </GridCell>

              <GridCell align="end" raised>
                {/* Never sent is not off — the same rule the settings switches
                    follow. An off switch here is an assertion the platform did
                    not make, and acting on it writes. */}
                {fn.enabled === null ? (
                  <NotSet />
                ) : (
                  <Switch
                    label={`Enable ${fn.name ?? 'function'}`}
                    checked={fn.enabled}
                    pending={pendingId === fn.id}
                    onChange={(next) => void toggle(fn, next)}
                  />
                )}
              </GridCell>

              <GridCell align="end" raised>
                <button
                  type="button"
                  onClick={() => setDetaching(fn)}
                  className="text-[12.5px] text-[var(--text-muted)] hover:text-[var(--danger)]"
                >
                  Remove
                </button>
              </GridCell>
            </GridRow>
          );
        })}
      </GridList>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <p className="max-w-[60ch] text-[13px] text-[var(--text-muted)]">
          Endpoints the agent can call during a conversation. A function is defined once and
          can be used by any agent in this workspace.
        </p>
        <div className="flex items-center gap-2">
          <Button onClick={() => setAttaching(true)}>Attach existing</Button>
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus size={14} /> New function
          </Button>
        </div>
      </div>

      {actionError ? (
        <p
          role="alert"
          className="rounded-[var(--radius)] border border-[var(--danger)] px-3.5 py-2.5 text-[13px] text-[var(--danger)]"
        >
          {actionError}
        </p>
      ) : null}

      {body()}

      {attaching ? (
        <AttachFunctionModal
          scope={scope}
          base={base}
          onClose={() => setAttaching(false)}
          onAttached={() => {
            setAttaching(false);
            void attached.reload();
          }}
        />
      ) : null}

      {creating ? (
        <FunctionModal
          scope={scope}
          onClose={() => setCreating(false)}
          onSaved={() => setCreating(false)}
        />
      ) : null}

      {detaching ? (
        <ConfirmDialog
          title="Remove from this agent"
          confirmLabel="Remove from agent"
          tone="danger"
          onConfirm={async () => {
            await api(`${base}/functions/${encodeURIComponent(detaching.id ?? '')}`, {
              method: 'DELETE',
            });
            await attached.reload();
          }}
          onClose={() => setDetaching(null)}
          pendingNotice="Removing the function from this agent."
        >
          <p>
            <strong>{detaching.name ?? 'This function'}</strong> will no longer be available
            to this agent.
          </p>
          <p className="mt-2">
            The definition stays in this workspace and can be attached again, here or to
            another agent.
          </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

function AttachFunctionModal({
  scope,
  base,
  onClose,
  onAttached,
}: {
  scope: string;
  base: string;
  onClose: () => void;
  onAttached: () => void;
}) {
  const api = useApi();
  const library = useLiveList<AgentFunction>(`${scope}/functions`, 'Could not load functions.');
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const attach = async (fn: AgentFunction) => {
    if (!fn.id) return;
    setPendingId(fn.id);
    setError(null);
    try {
      await api(`${base}/functions/${encodeURIComponent(fn.id)}`, { method: 'POST' });
      onAttached();
    } catch (err) {
      setError(userMessage(err, 'Could not attach that function.'));
      setPendingId(null);
    }
  };

  return (
    <FormModal title="Attach a function" onClose={onClose}>
      {library.loading ? <TabLoading what="your functions" /> : null}

      {library.error ? (
        <TabError
          title="Could not load your functions"
          message={library.error}
          onRetry={() => void library.reload()}
        />
      ) : null}

      {!library.loading && !library.error && (library.rows ?? []).length === 0 ? (
        <TabEmpty title="No functions defined yet">
          Create one first, then come back to attach it.
        </TabEmpty>
      ) : null}

      {(library.rows ?? []).length > 0 ? (
        <div className="overflow-hidden rounded-[var(--radius)] border border-[var(--border)]">
          {(library.rows ?? []).map((fn) => (
            <div
              key={fn.id ?? ''}
              className="flex items-center gap-3 border-b border-[var(--border)] px-3 py-2.5 last:border-b-0"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13.5px] font-medium">
                  {fn.name ?? <NotSet />}
                </span>
                {fn.url ? (
                  <span className="block truncate text-[12px] text-[var(--text-muted)]">
                    {fn.url}
                  </span>
                ) : null}
              </span>
              <Button
                loading={pendingId === fn.id}
                onClick={() => void attach(fn)}
                className="shrink-0"
              >
                Attach
              </Button>
            </div>
          ))}
        </div>
      ) : null}

      <FormError>{error}</FormError>
    </FormModal>
  );
}

/**
 * Defining a function.
 *
 * Header **values** are write-only upstream: they are sent here and never
 * returned, so an edit form cannot show them. Saying so beats rendering an
 * empty box that looks like the value was lost.
 */
function FunctionModal({
  scope,
  onClose,
  onSaved,
}: {
  scope: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const api = useApi();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [url, setUrl] = useState('');
  const [headerKey, setHeaderKey] = useState('');
  const [headerValue, setHeaderValue] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const snakeCase = /^[a-z][a-z0-9_]*$/;
  const nameValid = snakeCase.test(name);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await api(`${scope}/functions`, {
        method: 'POST',
        body: {
          name,
          description,
          url,
          ...(headerKey.trim() && headerValue
            ? { headers: [{ key: headerKey.trim(), value: headerValue }] }
            : {}),
        },
      });
      onSaved();
    } catch (err) {
      setError(userMessage(err, 'Could not save the function.'));
      setPending(false);
    }
  };

  return (
    <FormModal title="New function" onClose={onClose} dirty={name.length > 0 || url.length > 0}>
      <form onSubmit={(event) => void submit(event)}>
        <Field
          label="Name"
          htmlFor="function-name"
          hint="Lowercase, words joined by underscores — this is what the agent calls it."
        >
          <Input
            id="function-name"
            value={name}
            maxLength={50}
            autoFocus
            placeholder="check_availability"
            aria-invalid={name.length > 0 && !nameValid}
            aria-describedby={name && !nameValid ? 'function-name-error' : undefined}
            onChange={(event) => setName(event.target.value)}
          />
          {/* Described-by rather than a live region. `role="alert"` on a rule
              checked per keystroke interrupts and re-reads the whole message on
              every character typed, which makes the field unusable with a
              screen reader; `aria-invalid` + `aria-describedby` reports the
              same fact when the reader asks for it. */}
          {name && !nameValid ? (
            <p id="function-name-error" className="mt-1.5 text-[12.5px] text-[var(--danger)]">
              Use lowercase letters, numbers and underscores, starting with a letter.
            </p>
          ) : null}
        </Field>

        <Field
          label="When to use it"
          htmlFor="function-description"
          hint="The agent decides from this, so describe the situation, not the endpoint."
        >
          <Textarea
            rows={3}
            maxLength={500}
            value={description}
            placeholder="Look up open appointment slots when the caller asks about availability."
            onChange={(event) => setDescription(event.target.value)}
          />
        </Field>

        <Field label="Endpoint" htmlFor="function-url">
          <Input
            value={url}
            placeholder="https://api.example.com/slots"
            onChange={(event) => setUrl(event.target.value)}
          />
        </Field>

        <Field
          label="Auth header"
          htmlFor="function-header-key"
          hint="Optional. The value is stored securely and is never shown again."
        >
          <div className="flex gap-2">
            <Input
              value={headerKey}
              placeholder="X-Api-Key"
              onChange={(event) => setHeaderKey(event.target.value)}
            />
            <Input
              type="password"
              aria-label="Header value"
              value={headerValue}
              placeholder="Value"
              onChange={(event) => setHeaderValue(event.target.value)}
            />
          </div>
        </Field>

        <FormError>{error}</FormError>

        <ModalFooter
          onCancel={onClose}
          confirmLabel="Create function"
          pending={pending}
          disabled={!nameValid || !description.trim() || !/^https?:\/\//i.test(url.trim())}
        />
      </form>
    </FormModal>
  );
}

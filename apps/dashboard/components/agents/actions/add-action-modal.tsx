'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, Lock, X } from 'lucide-react';
import { ApiError, useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { FormError, FormModal, ModalFooter } from '@/components/agents/form-modal';
import { Field } from '@/components/agents/panel';
import { Button, Checkbox, Input, Select } from '@/components/ui/primitives';
import { actionSources, type ActionSource } from '@/lib/actions/catalog';
import { scopePaths, type ScopeGroup } from '@/lib/actions/scope';
import type { ActionStage } from '@/lib/actions/stage';
import { appliedWithoutMirror, UNAVAILABLE_MIRROR } from '@/lib/actions/mirror';
import {
  buildActionBody,
  buildPatchBody,
  CONDITIONS_MAX,
  defaultConditions,
  defaultTimeoutMs,
  fieldOfIssue,
  FREE_INPUT_KEY,
  googleLimitProblem,
  initialValues,
  issuesFrom,
  spreadsheetIdFrom,
  TIMEOUT_MS_MAX,
  TIMEOUT_MS_MIN,
  valuesFromInput,
  type FormValues,
  type MappingRow,
} from '@/lib/actions/form';
import type { AgentFunction, Connection, LifecycleHook } from '@/lib/types';
import { SourceFields } from './source-fields';
import { TemplateField } from './template-field';
import { useSheetColumns } from './use-sheet-columns';
import { useWorkspace } from '@/components/workspace-provider';

/**
 * Why a MEMBER cannot add a Google action.
 *
 * Every tool source runs on a Google account an admin connected, and deciding
 * what that account reads or writes is the admin's call: the backend answers a
 * MEMBER's create with 403. Function sources carry their own URL and stay
 * any member's to add.
 */
export const ADD_GOOGLE_ADMIN_ONLY =
  'Only workspace admins can add actions that use a connected Google account.';

/** A source that runs on a connected account rather than a function. */
export function isToolSource(source: ActionSource): boolean {
  return source.slug !== null;
}

/**
 * Adding an action to an agent, or editing one it already has.
 *
 * **Two steps, not one form.** The fields are entirely different per source —
 * a sheet lookup asks for a spreadsheet and a match column, an email asks for
 * a recipient and a subject — so one form showing every field is a form where
 * most of what is on screen does not apply to what is being made.
 *
 * Editing skips step one: the source of an existing action is not something
 * that can be changed into another, and offering the choice would suggest it
 * is. The platform has no "become a different hook" operation; that is a
 * delete and a create, which the list already offers as two separate acts.
 */
export function AddActionModal({
  base,
  query,
  stage,
  scope,
  boundSlugs,
  extractionKeys = [],
  editing,
  editingSource,
  onClose,
  onSaved,
}: {
  /** `/api/workspaces/:ws/agents/:id`. */
  base: string;
  /** `?side=inbound`, or empty for the agent's own configuration. */
  query: string;
  stage: ActionStage;
  /** What a template here may name. `null` while the actions read is in
   *  flight; the picker then offers nothing rather than a wrong list. */
  scope: ScopeGroup[] | null;
  /** Tool slugs already bound on this agent, which is what decides whether a
   *  connection has to be named. */
  boundSlugs: string[];
  /** The agent's extraction key names, which seed an append's columns. */
  extractionKeys?: string[];
  /**
   * The action being edited, if this is an edit.
   *
   * Its catalogue entry rides separately rather than on the row: `source` on a
   * `LifecycleHook` is the platform's rendered label (`google_sheets ·
   * lookup_row`), a different thing under the same name.
   */
  editing?: LifecycleHook;
  editingSource?: ActionSource | null;
  onClose: () => void;
  /** Handed the write's own response, which carries whether the agent's
   *  inbound face was kept in step. */
  onSaved: (result: unknown) => void;
}) {
  const api = useApi();
  const isAdmin = useWorkspace().activeWorkspace?.role === 'ADMIN';
  const [chosen, setChosen] = useState<ActionSource | null>(editingSource ?? null);
  const [connections, setConnections] = useState<Connection[] | null>(null);

  // The same currency guard every tab on this surface carries: switching
  // workspaces does not unmount this dialog's parent, so a response for the
  // agent the reader has left can land afterwards and populate this picker
  // with another workspace's connection id.
  const shownRef = useRef(base);
  shownRef.current = base;

  useEffect(() => {
    const path = `${base}/available-connections`;
    let current = true;

    // Only a tool source asks for a connection, and a MEMBER is offered none:
    // the list would be read for cards that are locked whatever it says, and
    // a function source never consults it.
    if (!isAdmin) return;

    void (async () => {
      try {
        const rows = await api<Connection[]>(path);
        if (current && shownRef.current === base) setConnections(rows);
      } catch {
        // A connection list that could not be read must not block the one
        // source that needs none. Reported per card instead, below.
        if (current && shownRef.current === base) setConnections([]);
      }
    })();

    return () => {
      current = false;
    };
  }, [api, base, isAdmin]);

  // A tool action reached by a MEMBER. The list offers them no way here, so
  // this is the guard behind it: a form whose save can only be a 403 is a
  // promise broken, and the reason is the whole content worth showing.
  if (!isAdmin && editing && editingSource && isToolSource(editingSource)) {
    return (
      <FormModal title={`Edit ${editing.name ?? 'action'}`} onClose={onClose}>
        <p className="flex items-start gap-1.5 text-[13px] text-[var(--text-muted)]">
          <Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          Only workspace admins can change actions that use a connected Google account.
        </p>
        <div className="mt-4 flex justify-end">
          <Button type="button" variant="ghost" onClick={onClose}>
            Close
          </Button>
        </div>
      </FormModal>
    );
  }

  // An owned row whose source this build does not draw. Not step one — the
  // row already HAS a source, and offering to pick another would suggest it
  // can be changed into one — and not a form it cannot draw. What it is, and
  // that a newer build will be able to edit it. Nothing else here can be
  // said truthfully.
  if (editing && !editingSource) {
    return (
      <FormModal title={`Edit ${editing.name ?? 'action'}`} onClose={onClose}>
        <p className="text-[13px] text-[var(--text-muted)]">
          This action{editing.source ? <> (<code>{editing.source}</code>)</> : null} was made
          with a newer version of this app and cannot be edited here yet. It still runs as
          configured; pausing and deleting it work from the list.
        </p>
        <div className="mt-4 flex justify-end">
          <Button type="button" variant="ghost" onClick={onClose}>
            Close
          </Button>
        </div>
      </FormModal>
    );
  }

  if (!chosen) {
    return (
      <FormModal title={stage === 'pre_call' ? 'Add a pre-call action' : 'Add a post-call action'} onClose={onClose}>
        <p className="mb-2 text-[13px] text-[var(--text-muted)]">
          {stage === 'pre_call'
            ? 'Runs just before each call, to gather what the agent should know.'
            : 'Runs after each call ends, on what the call produced.'}
        </p>
        <ul className="flex flex-col gap-2">
          {actionSources(stage).map((source) => {
            // Checked before the connection: "connect one" is advice a MEMBER
            // cannot act on, and an admin-only card is locked either way.
            const adminOnly = !isAdmin && isToolSource(source);
            const missing =
              !adminOnly &&
              source.needsConnection &&
              connections !== null &&
              !connections.some((connection) => connection.toolSlug === source.slug);
            const locked = adminOnly || missing;

            return (
              <li key={source.id}>
                <button
                  type="button"
                  // `aria-disabled` rather than `disabled`: a disabled button
                  // leaves the tab order, so a screen-reader user never
                  // reaches it and never hears why it cannot be used — and
                  // "why" is the whole content of this card.
                  aria-disabled={locked || undefined}
                  onClick={() => {
                    if (!locked) setChosen(source);
                  }}
                  className={`w-full rounded-[var(--radius)] border px-3 py-2.5 text-left ${
                    locked
                      ? 'cursor-default border-[var(--border)] text-[var(--text-faint)]'
                      : 'border-[var(--border-control)] hover:bg-[var(--surface)]'
                  }`}
                >
                  <span className="flex items-center gap-1.5 text-[13.5px] font-medium">
                    {locked ? <Lock aria-hidden className="size-3.5" /> : null}
                    {source.label}
                  </span>
                  <span className="mt-0.5 block text-[12.5px] text-[var(--text-muted)]">
                    {adminOnly
                      ? ADD_GOOGLE_ADMIN_ONLY
                      : missing
                        ? 'No Google account connected. Connect one in Settings → Integrations.'
                        : source.description}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </FormModal>
    );
  }

  return (
    <ActionForm
      api={api}
      base={base}
      query={query}
      stage={stage}
      scope={scope}
      source={chosen}
      extractionKeys={extractionKeys}
      connections={connections ?? []}
      bound={boundSlugs.includes(chosen.slug ?? '')}
      editing={editing}
      onBack={editing ? null : () => setChosen(null)}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
}

function ActionForm({
  api,
  base,
  query,
  stage,
  scope,
  source,
  extractionKeys,
  connections,
  bound,
  editing,
  onBack,
  onClose,
  onSaved,
}: {
  api: ReturnType<typeof useApi>;
  base: string;
  query: string;
  stage: ActionStage;
  scope: ScopeGroup[] | null;
  source: ActionSource;
  extractionKeys: string[];
  connections: Connection[];
  bound: boolean;
  editing?: LifecycleHook;
  onBack: (() => void) | null;
  onClose: () => void;
  onSaved: (result: unknown) => void;
}) {
  const [name, setName] = useState(editing?.name ?? '');
  const [values, setValues] = useState<FormValues>(() =>
    // Through `valuesFromInput` on an edit, never a spread: the platform keys
    // an append's rows differently from a lookup's, so a spread shows every
    // "what to write" box blank and saves the blanks over what was there.
    editing?.input
      ? valuesFromInput(source, editing.input)
      : initialValues(source, { extractionKeys }),
  );
  const [exposeAs, setExposeAs] = useState(editing?.expose_as ?? '');
  /**
   * `null` means "still following the key field" — the condition is derived
   * from whatever the start or the recipient is templated from, and moves with
   * it. The moment somebody edits the list themselves it becomes theirs, and
   * retyping the field must not overrule a decision they just made. Same rule
   * the transfer catalogue applies to a slug.
   */
  const [conditions, setConditions] = useState<string[] | null>(editing?.skip_unless ?? null);
  const [required, setRequired] = useState(editing?.required === true);
  // Held as typed, not as a number: an emptied box is on its way to being
  // retyped, and "the platform's default" is a state a number cannot hold.
  const [timeoutMs, setTimeoutMs] = useState(
    typeof editing?.timeout_ms === 'number' && editing.timeout_ms > 0
      ? String(editing.timeout_ms)
      : '',
  );
  const [connectionId, setConnectionId] = useState('');
  const [functionId, setFunctionId] = useState(editing?.function_id ?? '');
  const [functions, setFunctions] = useState<AgentFunction[] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  /**
   * Whether anything below the name has been edited. A flag rather than a
   * comparison against the starting values: the seeded values are the
   * reader's starting point, not their work, and a diff would call a form
   * they only opened "changed" the moment it seeded the append's columns.
   */
  const [touched, setTouched] = useState(false);

  const usable = connections.filter((connection) => connection.toolSlug === source.slug);
  // Unbound, the platform's own default would pick from the partner-wide pool
  // — somebody else's Google account. The same rule the tools tab already
  // holds: enabling without naming a connection is refused.
  const needsConnection = source.needsConnection && !bound;
  const exposeRequired = source.fn === 'lookup_row';
  // A pre-call function's result is exposed under a name the prompt can use.
  // After the call there is no prompt left to use one, so the platform ignores
  // it there and a field for it would be a control that does nothing.
  const exposeOffered = exposeRequired || (source.freeInput && stage === 'pre_call');

  const effectiveConditions = conditions ?? defaultConditions(source, values);

  // What the spreadsheet has, once there is one to read. The id is taken
  // out of the pasted link here as it is on submit, so the read asks for
  // what the save will send.
  const sheet = useSheetColumns({
    api,
    base,
    enabled: source.slug === 'google_sheets',
    bound,
    spreadsheetId:
      typeof values.spreadsheet_id === 'string' ? spreadsheetIdFrom(values.spreadsheet_id) : '',
    sheetName: typeof values.sheet_name === 'string' ? values.sheet_name : '',
  });
  // A required action blocks the call when it fails. After the call there is
  // no call left to block, so the platform ignores the flag there and a box
  // for it would be a control that does nothing.
  const requiredOffered = stage === 'pre_call';
  const timeout = timeoutMs.trim() === '' ? undefined : Number(timeoutMs);

  // Only for the one source that needs it. Every other form would be paying a
  // round trip for a list it never draws.
  useEffect(() => {
    if (!source.freeInput) return;
    let current = true;

    void (async () => {
      try {
        const rows = await api<AgentFunction[]>(`${base}/functions`);
        if (current) setFunctions(rows);
      } catch {
        // An unreadable list is reported by the field below rather than
        // blocking the dialog, and is never rendered as "this agent has none".
        if (current) setFunctions([]);
      }
    })();

    return () => {
      current = false;
    };
  }, [api, base, source.freeInput]);

  /** The keys this form has a control for, which is what decides whether a
   *  refusal can be attached to one. Keyed on what is actually ON SCREEN — the
   *  same flags that draw the controls — or a refusal lands on a field that is
   *  not there, and the reader sees no reason at all. */
  const drawn = new Set<string>([
    'name',
    'connection',
    'function_id',
    'timeout_ms',
    ...(requiredOffered ? ['required'] : []),
    ...(stage === 'post_call' ? ['skip_unless'] : []),
    ...(exposeOffered ? ['expose_as'] : []),
    ...source.fields.map((field) => field.key),
  ]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setFieldErrors({});

    const local = localProblems();
    if (local) {
      // Attached to the control and NOT also to the banner. A fact stated
      // twice is read twice by a screen reader and will eventually be stated
      // two different ways.
      setFieldErrors({ [local.field]: local.message });
      return;
    }

    // Two builders, because the two routes take two shapes. The edit route is
    // strict and refuses `stage` and `source` — the create body on it is a
    // save that fails every time.
    const body = editing?.id
      ? buildPatchBody({
          source,
          stage,
          name: name.trim(),
          values: normalised(values),
          // Emptied is CLEARED, not left alone: `null` is the only spelling
          // the edit route has for it. Only when the field is on screen —
          // a form that never drew it has nothing to say about it.
          exposeAs: exposeOffered ? exposeAs.trim() || null : undefined,
          required: requiredOffered ? required : undefined,
          timeoutMs: timeout,
          skipUnless: effectiveConditions,
        })
      : buildActionBody({
          source,
          stage,
          name: name.trim(),
          values: normalised(values),
          connectionId: needsConnection ? connectionId : undefined,
          functionId: source.freeInput ? functionId : undefined,
          exposeAs: exposeAs.trim() || undefined,
          required: requiredOffered ? required : undefined,
          timeoutMs: timeout,
          skipUnless: effectiveConditions,
        });

    setPending(true);
    try {
      const result = await api(
        `${base}/lifecycle-hooks${editing?.id ? `/${encodeURIComponent(editing.id)}` : ''}${query}`,
        { method: editing?.id ? 'PATCH' : 'POST', body },
      );
      onSaved(result);
    } catch (err) {
      // A 501 whose base half applied is a save that HAPPENED: the agent's
      // own action changed and only its inbound face could not follow.
      // "Could not save" would be false, and an open dialog invites a second
      // save of a change already made. Handed to the caller as the mirror
      // notice it already knows how to show. A plain 501 — a backend that
      // predates the flag — says nothing about the write, and stays a
      // failure.
      if (appliedWithoutMirror(err)) {
        onSaved(UNAVAILABLE_MIRROR);
        return;
      }

      // The platform names its own fields, which is what makes attaching them
      // possible without a second copy of its rules here. An issue naming a
      // field this form does not draw stays in the banner rather than being
      // attached to a guess.
      const issues = issuesFrom(err);
      const attached = issues.filter((issue) => drawn.has(fieldOfIssue(issue.field)));

      if (attached.length > 0) {
        setFieldErrors(
          Object.fromEntries(attached.map((issue) => [fieldOfIssue(issue.field), issue.message])),
        );
      }

      // The banner carries only what no control could. An issue naming a field
      // this form does not draw stays here rather than being attached to a
      // guess — and a refusal every field already shows is not repeated.
      const unattached = issues.filter((issue) => !drawn.has(fieldOfIssue(issue.field)));
      setError(
        issues.length === 0
          ? userMessage(err, 'Could not save this action.')
          : unattached.length > 0
            ? unattached.map((issue) => issue.message).join(' ')
            : null,
      );
    } finally {
      setPending(false);
    }
  };

  /** What this form can refuse before spending a round trip, and only what the
   *  platform would refuse too — a second, stricter validator here would block
   *  saves the API would have accepted. */
  function localProblems(): { field: string; message: string } | null {
    if (name.trim() === '') return { field: 'name', message: 'Give the action a name.' };

    if (needsConnection && connectionId === '') {
      return { field: 'connection', message: 'Choose the Google account this action should use.' };
    }

    if (source.freeInput && functionId === '') {
      return { field: 'function_id', message: 'Choose the function this action should call.' };
    }

    if (
      timeout !== undefined &&
      (!Number.isInteger(timeout) || timeout < TIMEOUT_MS_MIN || timeout > TIMEOUT_MS_MAX)
    ) {
      return {
        field: 'timeout_ms',
        message: `The timeout must be between ${TIMEOUT_MS_MIN} and ${TIMEOUT_MS_MAX.toLocaleString('en-US')} ms.`,
      };
    }

    if (exposeRequired && exposeAs.trim() === '') {
      return {
        field: 'expose_as',
        message: 'Give the row a name to expose it as, so the prompt can refer to it.',
      };
    }

    const limit = googleLimitProblem(source, values);
    if (limit) return limit;

    if (stage === 'post_call' && effectiveConditions.length > CONDITIONS_MAX) {
      return {
        field: 'skip_unless',
        message: `An action can wait for at most ${CONDITIONS_MAX} values. Remove ${
          effectiveConditions.length - CONDITIONS_MAX
        }.`,
      };
    }

    for (const field of source.fields) {
      if (!field.required) continue;
      const value = values[field.key];
      if (typeof value === 'string' && value.trim() === '') {
        return { field: field.key, message: `${field.label} is required.` };
      }
      if (Array.isArray(value) && value.length === 0) {
        return { field: field.key, message: `${field.label} is required.` };
      }
    }

    return null;
  }

  return (
    <FormModal
      title={editing ? `Edit ${editing.name ?? 'action'}` : source.label}
      onClose={onClose}
      // Every control, not two of them. A guard that watches the name and
      // discards an edit to the spreadsheet silently teaches the reader the
      // dialog asks, and then does not.
      dirty={name !== (editing?.name ?? '') || exposeAs !== (editing?.expose_as ?? '') || touched}
    >
      <form onSubmit={submit}>
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            className="mb-1 inline-flex items-center gap-1 text-[12.5px] text-[var(--text-muted)] hover:text-[var(--text)]"
          >
            <ChevronLeft aria-hidden className="size-3.5" />
            Choose a different source
          </button>
        ) : null}

        <Field label="Action name" htmlFor="action-name" error={fieldErrors.name}>
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={source.label}
            autoFocus
          />
        </Field>

        {needsConnection ? (
          <Field
            label="Google account"
            htmlFor="action-connection"
            error={fieldErrors.connection}
            hint="Which connected account this action runs as."
          >
            <Select
              value={connectionId}
              onChange={(event) => {
                setTouched(true);
                setConnectionId(event.target.value);
              }}
            >
              <option value="">Choose an account</option>
              {usable.map((connection) => (
                <option key={connection.id ?? ''} value={connection.id ?? ''}>
                  {connection.providerEmail ?? connection.toolName ?? connection.id}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}

        {source.freeInput ? (
          <>
            <Field
              label="Function"
              htmlFor="action-function"
              error={fieldErrors.function_id}
              hint={
                functions !== null && functions.length === 0
                  ? 'This agent has no functions attached. Attach one on the Functions tab first.'
                  : undefined
              }
            >
              <Select
                value={functionId}
                onChange={(event) => {
                  setTouched(true);
                  setFunctionId(event.target.value);
                }}
              >
                <option value="">Choose a function</option>
                {(functions ?? []).map((fn) => (
                  <option key={fn.id ?? ''} value={fn.id ?? ''}>
                    {fn.name ?? fn.id}
                  </option>
                ))}
              </Select>
            </Field>

            <FreeInput
              rows={(values[FREE_INPUT_KEY] as MappingRow[] | undefined) ?? []}
              scope={scope}
              error={fieldErrors[FREE_INPUT_KEY]}
              onChange={(next) => {
                setTouched(true);
                setValues((prev) => ({ ...prev, [FREE_INPUT_KEY]: next }));
              }}
            />
          </>
        ) : null}

        <SourceFields
          source={source}
          scope={scope}
          values={values}
          errors={fieldErrors}
          sheet={sheet}
          onChange={(key, value) => {
            setTouched(true);
            setValues((prev) => ({ ...prev, [key]: value }));
          }}
        />

        {/* Every post-call source, not only the ones with a key field. An
            append that should only write when the call produced something
            is as ordinary as a callback that should only book when a time
            was agreed; `conditionFrom` decides the DEFAULT, never whether
            the editor is drawn. */}
        {stage === 'post_call' ? (
          <Conditions
            paths={effectiveConditions}
            scope={scope}
            error={fieldErrors.skip_unless}
            onChange={(next) => {
              setTouched(true);
              setConditions(next);
            }}
          />
        ) : null}

        {exposeOffered ? (
          <Field
            label={source.freeInput ? 'Expose the result as' : 'Expose the row as'}
            htmlFor="action-expose-as"
            error={fieldErrors.expose_as}
            hint={
              source.freeInput
                ? 'The prompt refers to the result under this name.'
                : "The prompt refers to the row's values under this name."
            }
          >
            <Input value={exposeAs} onChange={(event) => setExposeAs(event.target.value)} />
          </Field>
        ) : null}

        {requiredOffered ? (
          <Field
            label="Required"
            htmlFor="action-required"
            error={fieldErrors.required}
            hint="If this action fails, the call does not go ahead."
          >
            <Checkbox
              checked={required}
              onChange={(event) => {
                setTouched(true);
                setRequired(event.target.checked);
              }}
            />
          </Field>
        ) : null}

        <Field
          label="Timeout (ms, optional)"
          htmlFor="action-timeout-ms"
          error={fieldErrors.timeout_ms}
          // Two endings, because two things are true. The edit route cannot
          // clear a timeout — the field is not nullable there — so on a row
          // that has one, an emptied box leaves it as it is, and the line
          // has to say so rather than promise a default the save will not
          // deliver.
          hint={`How long to wait for it, from ${TIMEOUT_MS_MIN} to ${TIMEOUT_MS_MAX.toLocaleString('en-US')} ms. ${
            typeof editing?.timeout_ms === 'number' && editing.timeout_ms > 0
              ? `Empty keeps the current timeout (${editing.timeout_ms.toLocaleString('en-US')} ms).`
              : `Empty uses ${defaultTimeoutMs(source) / 1000} s.`
          }`}
        >
          {/* No `min`/`max` on the element: the browser's own validation
              would then swallow the submit with a tooltip, and the bounds
              would be stated one way there and another way below. One check,
              on the field, in `localProblems`. */}
          <Input
            type="number"
            inputMode="numeric"
            value={timeoutMs}
            onChange={(event) => {
              setTouched(true);
              setTimeoutMs(event.target.value);
            }}
          />
        </Field>

        <FormError>{error}</FormError>
        <ModalFooter
          onCancel={onClose}
          confirmLabel={editing ? 'Save action' : 'Add action'}
          pending={pending}
          pendingNotice="Saving the action on the voice platform."
        />
      </form>
    </FormModal>
  );
}

/**
 * A function's input: the free object the platform hands straight to whatever
 * URL the function names.
 *
 * Key/template rows rather than named fields, because there is no shape to
 * draw — the function takes whatever it was written to take, and this app has
 * never seen its signature.
 */
function FreeInput({
  rows,
  scope,
  error,
  onChange,
}: {
  rows: MappingRow[];
  scope: ScopeGroup[] | null;
  error?: string;
  onChange: (next: MappingRow[]) => void;
}) {
  return (
    <div className="py-2.5">
      <p className="mb-1.5 text-[12px] font-medium text-[var(--text-muted)]">
        What to send (optional)
      </p>

      <ul aria-label="What to send" className="flex flex-col gap-2">
        {rows.map((row, index) => (
          <li key={index} className="flex items-start gap-2">
            {/* A fixed box around the key: a bare `Input` is `w-full`, and
                beside the `flex-1` value it took the whole row and left the
                value editor 0 px wide. */}
            <div className="w-40 shrink-0">
              <Input
                aria-label={`Field name ${index + 1}`}
                value={row.header}
                placeholder="Field name"
                onChange={(event) =>
                  onChange(
                    rows.map((r, at) => (at === index ? { ...r, header: event.target.value } : r)),
                  )
                }
              />
            </div>
            <div className="min-w-0 flex-1">
              <TemplateField
                id={`action-free-${index}`}
                label={`Value ${index + 1}`}
                value={row.variable}
                scope={scope}
                onChange={(next) =>
                  onChange(rows.map((r, at) => (at === index ? { ...r, variable: next } : r)))
                }
              />
            </div>
            <Button
              type="button"
              variant="ghost"
              aria-label={`Remove field ${index + 1}`}
              onClick={() => onChange(rows.filter((_, at) => at !== index))}
            >
              <X aria-hidden className="size-3.5" />
            </Button>
          </li>
        ))}
      </ul>

      <Button
        type="button"
        variant="ghost"
        className="mt-2"
        onClick={() => onChange([...rows, { header: '', variable: '' }])}
      >
        Add a field
      </Button>

      {error ? (
        <p role="alert" className="mt-1.5 text-[12.5px] text-[var(--danger)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * What this action waits for before it will run.
 *
 * On screen rather than a hidden default, because the reader has to be able to
 * see that an action will skip most calls — an action that silently skips is
 * indistinguishable from one that is broken, which is the confusion this whole
 * feature exists to remove.
 */
function Conditions({
  paths,
  scope,
  error,
  onChange,
}: {
  paths: string[];
  scope: ScopeGroup[] | null;
  /** A refusal the platform attached to the list (`skipUnless[1]`), shown
   *  beside the chips rather than in the banner. */
  error?: string;
  onChange: (next: string[]) => void;
}) {
  const offerable = scope
    ? [...scopePaths(scope)].filter((path) => !paths.includes(path)).sort()
    : [];

  return (
    <div className="py-2.5" data-conditions>
      <p className="mb-1.5 text-[12px] font-medium text-[var(--text-muted)]">Runs only when</p>

      {paths.length === 0 ? (
        <p className="text-[12.5px] text-[var(--text-muted)]">
          Runs after every call. Add a value to wait for if this action only applies to some.
        </p>
      ) : (
        <ul aria-label="Runs only when" className="flex flex-wrap items-center gap-1.5">
          {paths.map((path) => (
            <li key={path}>
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-strong)] py-0.5 pr-1 pl-2 font-mono text-[12px]">
                {path}
                <button
                  type="button"
                  aria-label={`Stop waiting for ${path}`}
                  onClick={() => onChange(paths.filter((entry) => entry !== path))}
                  className="rounded-full p-0.5 hover:bg-[var(--surface-hover)]"
                >
                  <X aria-hidden className="size-3" />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      {offerable.length > 0 ? (
        <Select
          aria-label="Wait for another value"
          value=""
          className="mt-2"
          onChange={(event) => {
            if (event.target.value) onChange([...paths, event.target.value]);
          }}
        >
          <option value="">Wait for another value…</option>
          {offerable.map((path) => (
            <option key={path} value={path}>
              {path}
            </option>
          ))}
        </Select>
      ) : null}

      {error ? (
        <p role="alert" className="mt-1.5 text-[12.5px] text-[var(--danger)]">
          {error}
        </p>
      ) : null}

      <p className="mt-1.5 text-[12px] text-[var(--text-faint)]">
        A call where one of these is empty is skipped, not failed.
      </p>
    </div>
  );
}

/**
 * The values, with the one field somebody pastes rather than types.
 *
 * Applied on the way out rather than as they type: rewriting the box under
 * somebody's cursor loses the caret, and a link they can still see is how they
 * check they pasted the right sheet.
 */
function normalised(values: FormValues): FormValues {
  const id = values.spreadsheet_id;
  if (typeof id !== 'string') return values;

  return { ...values, spreadsheet_id: spreadsheetIdFrom(id) };
}

'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { useWorkspace } from '@/components/workspace-provider';
import { ApiError, useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { useUnsavedGuard } from '@/lib/unsaved';
import { Button, Input } from '@/components/ui/primitives';
import { Panel, PanelBody, PanelHeader } from '@/components/agents/panel';
import { Frozen, PendingNotice } from '@/components/agents/tab-state';
import { VoicePicker } from '@/components/agents/voice-picker';
import { VariableMentionEditor } from '@/components/agents/variable-mention-editor';
import { buildRegistry } from '@/lib/variables/registry';
import { planDeclaration } from '@/lib/variables/declare';
import type { AgentDetail, CreateAgentInput, Voice } from '@/lib/types';

/**
 * Creating an agent.
 *
 * **A page, not a dialog.** Creating an agent is the start of writing its
 * prompt, and a dialog gives a prompt a five-row box with a Cancel button
 * beside it. The layout is deliberately the detail view's — identity and voice
 * on the left, the instructions as the body — so that creating and editing
 * read as one surface rather than two forms that happen to touch the same
 * record.
 *
 * The fields are exactly the platform's create contract and nothing more.
 * Extraction is absent because the create route does not read it: a control
 * here would report success and store nothing. It is configured on the agent's
 * own Extraction tab, the moment the agent exists.
 */
export default function NewAgentPage() {
  const { activeWorkspace } = useWorkspace();
  const api = useApi();
  const router = useRouter();

  const [values, setValues] = useState<CreateAgentInput>({
    agent_name: '',
    prompt: '',
    voice_id: '',
    // Every agent can be dialled; answering calls needs the inbound face,
    // which is a toggle on the agent once it exists. The platform requires
    // this field on create, so it is sent — as the thing a new agent can
    // actually do, rather than as a label claiming a capability it has not got.
    agent_type: 'outbound',
    intro_message: '',
  });
  const [voices, setVoices] = useState<Voice[] | null>(null);
  const [voicesError, setVoicesError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const workspaceId = activeWorkspace?.id;

  useEffect(() => {
    if (!workspaceId) return;
    let active = true;

    void (async () => {
      try {
        const data = await api<Voice[]>(
          `/api/workspaces/${encodeURIComponent(workspaceId)}/voices`,
        );
        if (active) setVoices(data);
      } catch (err) {
        // An unreachable catalogue is not an empty one. Saying so beats a
        // picker with no options and no explanation.
        if (active) setVoicesError(userMessage(err, 'Could not load the voice list.'));
      }
    })();

    return () => {
      active = false;
    };
  }, [api, workspaceId]);

  const dirty =
    values.agent_name.trim().length > 0 ||
    values.prompt.trim().length > 0 ||
    (values.intro_message ?? '').trim().length > 0;

  /**
   * A half-written prompt is the most expensive thing on this surface to lose,
   * and this is now a page a stray click on the sidebar can leave — where the
   * dialog it replaces at least had to be dismissed deliberately.
   */
  useUnsavedGuard(dirty && !pending);

  const ready =
    values.agent_name.trim().length > 0 &&
    values.prompt.trim().length > 0 &&
    values.voice_id.length > 0;

  const set = <K extends keyof CreateAgentInput>(key: K, value: CreateAgentInput[K]) =>
    setValues((current) => ({ ...current, [key]: value }));

  /**
   * A new agent has no pre-call actions — not "unknown", but none, because it
   * does not exist yet. So this is a real empty registry rather than `null`:
   * every flat placeholder in the draft genuinely resolves to nothing until
   * it is registered, and registering it is exactly what the save should do.
   */
  const registry = useMemo(() => buildRegistry({ variables: [], hooks: [] }), []);

  const plan = useMemo(
    () => planDeclaration([values.prompt, values.intro_message ?? ''], [], registry),
    [values.prompt, values.intro_message, registry],
  );

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!workspaceId || !ready || pending) return;

    setPending(true);
    setError(null);
    setNameError(null);

    try {
      const created = await api<AgentDetail>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/agents`,
        {
          method: 'POST',
          body: {
            ...values,
            // An empty greeting is "not set", not an empty line the agent says.
            intro_message: values.intro_message?.trim() ? values.intro_message.trim() : null,
            // The placeholders the draft already uses, registered as the agent
            // is created — so its first call fills them instead of rendering
            // them blank. Omitted when there are none rather than sent empty.
            ...(plan.added.length > 0 ? { variables: plan.variables } : {}),
          },
        },
      );

      // Straight into the new agent's instructions: creating one is the start
      // of writing its prompt, not the end of a task.
      router.push(`/agents/${created.id}?tab=instructions`);
    } catch (err) {
      // A taken name is a problem with one field, so it is reported on that
      // field rather than as a failure of the whole form.
      if (err instanceof ApiError && (err.code === 'NAME_TAKEN' || err.code === 'AGENT_NAME_TAKEN')) {
        // Not "an agent with that name exists" — the platform holds one
        // namespace for every workspace, so what is in the way may be another
        // customer's agent this reader is not entitled to know about.
        setNameError('That name is already in use. Choose another.');
      } else {
        setError(userMessage(err, 'Could not create the agent.'));
      }
      setPending(false);
    }
  };

  if (!activeWorkspace) return null;

  return (
    <div className="px-8 py-7">
      <Link
        href="/agents"
        className="inline-flex items-center gap-1.5 text-[13px] text-[var(--text-muted)] hover:text-[var(--text)]"
      >
        <ArrowLeft size={14} /> Agents
      </Link>

      <form onSubmit={(event) => void submit(event)}>
        <header className="mt-4 mb-5 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[17px] font-semibold tracking-[-0.01em]">New agent</h1>
            <p className="mt-1 max-w-[60ch] text-[13px] text-[var(--text-muted)]">
              It joins {activeWorkspace.name} straight away. Everything here stays editable
              afterwards, and there is more to configure once it exists.
            </p>
          </div>

          <Button type="submit" variant="primary" loading={pending} disabled={!ready}>
            {pending ? 'Creating…' : 'Create agent'}
          </Button>
        </header>

        {pending ? (
          <PendingNotice className="mb-4">
            Creating the agent on the voice platform. This can take a few seconds.
          </PendingNotice>
        ) : null}

        {error ? (
          <p
            role="alert"
            className="mb-4 rounded-[var(--radius)] border border-[var(--danger)] px-3.5 py-2.5 text-[13px] text-[var(--danger)]"
          >
            {error}
          </p>
        ) : null}

        {/* The detail view's proportions: a narrow rail for what the agent is,
            and the rest of the page for what it says. */}
        {/* Frozen while the create is in flight: what is typed after the press
            is not in the agent being created, and would be lost on the way
            into it with nothing said. */}
        <Frozen frozen={pending}>
          <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
            <div className="flex flex-col gap-5">
              <Panel>
                <PanelHeader title="Identity" />
                <PanelBody className="flex flex-col gap-3.5">
                  <Labelled id="agent-name" label="Name" error={nameError}>
                    <Input
                      id="agent-name"
                      value={values.agent_name}
                      maxLength={50}
                      autoFocus
                      placeholder="Reception"
                      aria-invalid={nameError ? true : undefined}
                      onChange={(event) => set('agent_name', event.target.value)}
                    />
                  </Labelled>

                  <Labelled
                    id="agent-greeting"
                    label="Greeting"
                    hint="Optional. Spoken first, every call."
                  >
                    <VariableMentionEditor
                      id="agent-greeting"
                      label="Greeting"
                      rows={2}
                      limit={500}
                      value={values.intro_message ?? ''}
                      onChange={(next) => set('intro_message', next)}
                      variables={[]}
                      registry={registry}
                      placeholder="Type @ to insert a variable."
                    />
                  </Labelled>
                </PanelBody>
              </Panel>

              <Panel>
                <PanelHeader title="Voice" />
                <PanelBody>
                  <p className="mb-3 text-[12.5px] text-[var(--text-muted)]">
                    The language the agent speaks follows the voice you pick.
                  </p>
                  <VoicePicker
                    voices={voices}
                    error={voicesError}
                    value={values.voice_id || null}
                    onChange={(voiceId) => set('voice_id', voiceId)}
                  />
                </PanelBody>
              </Panel>
            </div>

            <Panel>
              <PanelHeader title="Instructions" meta="How the agent handles a call." />
              <PanelBody>
                <label htmlFor="agent-prompt" className="sr-only">
                  Instructions
                </label>
                <VariableMentionEditor
                  id="agent-prompt"
                  label="Instructions"
                  rows={22}
                  limit={120_000}
                  value={values.prompt}
                  placeholder="You answer the phone for Acme. Type @ to insert a variable."
                  onChange={(next) => set('prompt', next)}
                  variables={[]}
                  registry={registry}
                />
                {plan.added.length > 0 ? (
                  <p role="status" className="mt-1.5 text-[12.5px] text-[var(--text-muted)]">
                    Creating will register{' '}
                    {plan.added.map((name, index) => (
                      <span key={name}>
                        {index > 0 ? ', ' : ''}
                        <span className="font-mono text-[var(--text)]">{name}</span>
                      </span>
                    ))}{' '}
                    as {plan.added.length === 1 ? 'a variable' : 'variables'} on this agent.
                  </p>
                ) : null}
                <p className="mt-1.5 text-[12px] text-[var(--text-faint)]">
                  You can keep editing this afterwards — it is the first thing the agent page
                  opens on.
                </p>
              </PanelBody>
            </Panel>
          </div>
        </Frozen>
      </form>
    </div>
  );
}

function Labelled({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string | null;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[12px] font-medium text-[var(--text-muted)]">
        {label}
      </label>
      {children}
      {error ? (
        <p role="alert" className="mt-1.5 text-[12.5px] text-[var(--danger)]">
          {error}
        </p>
      ) : null}
      {hint ? <p className="mt-1.5 text-[12px] text-[var(--text-faint)]">{hint}</p> : null}
    </div>
  );
}

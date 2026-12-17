'use client';

import { Panel, PanelBody, PanelHeader } from '@/components/agents/panel';
import { VariableMentionEditor } from '@/components/agents/variable-mention-editor';
import type { AgentFormValues } from '@/components/agents/agent-form';
import type { DeclarationPlan } from '@/lib/variables/declare';
import type { VariableRegistry } from '@/lib/variables/registry';
import { MAX_AGENT_VARIABLES } from '@/lib/variables/registry';

/**
 * The two fields this tab edits, narrowed so it serves an agent and its
 * inbound face alike — the two are the same shape here, and on a `BI` agent
 * the persona switcher decides which one is on screen.
 *
 * `set` is declared with method syntax for the reason `BehaviourForm`
 * documents: under `strictFunctionTypes` a property's parameters are
 * contravariant, and the real forms would not satisfy an arrow-typed one.
 */
export type PromptValues = Pick<AgentFormValues, 'prompt' | 'intro_message'>;

export interface PromptForm {
  values: PromptValues;
  set<K extends keyof PromptValues>(key: K, value: PromptValues[K]): void;
}

/** The platform's own limits, restated where the writer can see them. */
const GREETING_MAX = 500;
const PROMPT_MAX = 120_000;

/**
 * What the agent says, and how it decides what to do next.
 *
 * The primary job of this whole surface, so it gets the room: two panels, one
 * field each, and nothing else competing for attention. Saving is the shared
 * header control — never on blur, because a prompt is long-form writing and
 * autosaving a half-written sentence is worse than not saving at all.
 */
export function InstructionsTab({
  form,
  variables,
  registry,
  plan,
}: {
  form: PromptForm;
  /** The agent's declared per-call variables, offered by the `@` picker. */
  variables: string[];
  /** `null` while the agent's pre-call actions are unread — the pills then
   *  stay neutral rather than claiming a placeholder resolves to nothing. */
  registry: VariableRegistry | null;
  plan: DeclarationPlan;
}) {
  return (
    <div className="flex flex-col gap-5">
      <Panel>
        <PanelHeader title="Greeting" meta="Spoken first, every call." />
        <PanelBody>
          <VariableMentionEditor
            id="greeting"
            label="Greeting"
            value={form.values.intro_message}
            onChange={(next) => form.set('intro_message', next)}
            variables={variables}
            registry={registry}
            limit={GREETING_MAX}
            rows={2}
            placeholder="Write what the agent says first. Type @ to insert a variable."
          />
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader title="System prompt" meta="How the agent handles a call." />
        <PanelBody>
          {/* Rendered whole, never truncated — a shortened prompt looks
              complete and misleads the person about to edit it. */}
          <VariableMentionEditor
            id="prompt"
            label="System prompt"
            value={form.values.prompt}
            onChange={(next) => form.set('prompt', next)}
            variables={variables}
            registry={registry}
            limit={PROMPT_MAX}
            rows={18}
            placeholder="Describe the agent's role, what it should do, and what it must not do. Type @ to insert a variable."
          />

          <DeclarationNotice plan={plan} />
        </PanelBody>
      </Panel>
    </div>
  );
}

/**
 * What saving will register, said before the save rather than after it.
 *
 * A placeholder naming something undeclared is not an error anywhere — the
 * value renders as an empty string on every call, silently — so registering it
 * is the fix. But a declaration that happens invisibly is the same fault
 * wearing the other face: the writer has no way to know their `{{order_id}}`
 * became a variable, or that the ceiling left it out and it will render blank
 * forever. Both facts belong on screen while there is still something to do
 * about them.
 *
 * Nothing is said in the ordinary case. A line on every prompt edit announcing
 * that nothing happened is a line people stop reading.
 */
function DeclarationNotice({ plan }: { plan: DeclarationPlan }) {
  if (plan.added.length === 0 && plan.dropped.length === 0) return null;

  return (
    <div className="mt-2.5 flex flex-col gap-1.5">
      {plan.added.length > 0 ? (
        <p role="status" className="text-[12.5px] text-[var(--text-muted)]">
          Saving will register{' '}
          {plan.added.map((name, index) => (
            <span key={name}>
              {index > 0 ? ', ' : ''}
              <span className="font-mono text-[var(--text)]">{name}</span>
            </span>
          ))}{' '}
          as {plan.added.length === 1 ? 'a variable' : 'variables'} on this agent.
        </p>
      ) : null}

      {plan.dropped.length > 0 ? (
        <p role="alert" className="text-[12.5px] text-[var(--danger)]">
          This agent is at the {MAX_AGENT_VARIABLES}-variable limit, so{' '}
          {plan.dropped.map((name, index) => (
            <span key={name}>
              {index > 0 ? ', ' : ''}
              <span className="font-mono">{name}</span>
            </span>
          ))}{' '}
          {plan.dropped.length === 1 ? 'stays' : 'stay'} unregistered and will be blank on every
          call. Remove a variable you no longer use, or take{' '}
          {plan.dropped.length === 1 ? 'it' : 'them'} out of the prompt.
        </p>
      ) : null}
    </div>
  );
}

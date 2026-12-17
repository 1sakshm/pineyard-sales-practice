'use client';

import { Input } from '@/components/ui/primitives';
import { Panel, PanelBody, PanelHeader } from '@/components/agents/panel';
import { Row } from '@/components/agents/form-rows';
import { BehaviourPanels } from '@/components/agents/behaviour-panels';
import { VoiceCombobox } from '@/components/agents/voice-combobox';
import { useVoices } from '@/components/agents/use-voices';
import type { AgentFormValues } from '@/components/agents/agent-form';
import type { BehaviourForm, BehaviourValues } from '@/components/agents/behaviour-panels';

/** Everything this tab edits on either configuration: the behaviour groups
 *  plus the voice. The name is a prop, because the face has none. */
export type SettingsValues = BehaviourValues & Pick<AgentFormValues, 'voice_id'>;

export interface SettingsForm extends BehaviourForm {
  values: SettingsValues;
  set<K extends keyof SettingsValues>(key: K, value: SettingsValues[K]): void;
}

/**
 * Everything about an agent that is not what it says.
 *
 * The fields here are **exactly** those `PUT /agent/:id` accepts — nothing
 * invented. A control for a field the platform ignores would report success
 * and change nothing, which is worse than not offering it.
 *
 * **What is deliberately absent** matters as much as what is here, because
 * each removal was a row somebody had to read past:
 *
 * - *Status* is the pill beside the agent's name, directly above this tab. A
 *   fact stated twice will eventually be stated two different ways.
 * - *Knowledge sources* is a count of what the Knowledge base tab lists, on a
 *   tab that cannot change it.
 * - *Language* has no field to set — it follows the voice upstream, which the
 *   picker now shows by filtering on it rather than describing in a hint.
 * - The knowledge-base tuning controls are gone entirely. The backend no
 *   longer forwards them, so a control here would change nothing.
 * - *Post-call extraction* moved to its own tab, where it has something to
 *   configure beyond a switch.
 * - *Type* is gone. It was a free-text filing label whose own hint admitted it
 *   did not control call direction, sitting beside controls that do — and what
 *   an agent can actually answer is now the Inbound tab and the Direction
 *   column, both read from the inbound face. Two inbound/outbound values on
 *   one page will eventually be read as one.
 *
 * Every editable row carries a real `<label for>` and wires its hint to the
 * control with `aria-describedby`. The hints here are not decoration — "between
 * 60 and 3600", and the voice catalogue's own failure message — and an
 * `aria-label` alone would have left every one of them unread.
 */
export function SettingsTab({
  form,
  workspaceId,
  idPrefix = 'settings',
  name,
}: {
  form: SettingsForm;
  workspaceId: string;
  /** Two copies of these controls render on one route on a `BI` agent, and
   *  two controls sharing an `id` break every label on the second copy. */
  idPrefix?: string;
  /**
   * The Name row, present only for the agent itself.
   *
   * The inbound face has no name of its own — it tracks its parent's, and the
   * backend strips the field before the write — so rendering the row against
   * the face would offer a control that cannot save.
   */
  name?: { value: string; onChange: (next: string) => void };
}) {
  const { voices, voicesError } = useVoices(workspaceId);

  const { values, set } = form;

  return (
    <div className="flex flex-col gap-5">
      <Panel>
        <PanelHeader title="Identity" />
        <PanelBody className="divide-y divide-[var(--border)] py-0">
          {name ? (
            <Row label="Name" controlId={`${idPrefix}-name`}>
              <Input
                value={name.value}
                maxLength={50}
                onChange={(event) => name.onChange(event.target.value)}
              />
            </Row>
          ) : null}
          {/* The Voice Picker: the chosen voice as a flowing tile, the
              catalogue in a searchable list. Language is searchable rather
              than a control, because it follows the voice upstream. */}
          <Row
            label="Voice"
            controlId={`${idPrefix}-voice`}
            hint="The language the agent speaks follows the voice you pick — there is no separate setting for it."
          >
            <VoiceCombobox
              voices={voices}
              error={voicesError}
              value={values.voice_id}
              onChange={(voiceId) => set('voice_id', voiceId)}
            />
          </Row>
        </PanelBody>
      </Panel>

      <BehaviourPanels form={form} idPrefix={idPrefix} />

    </div>
  );
}

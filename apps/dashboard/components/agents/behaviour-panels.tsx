'use client';

import { Input, Textarea } from '@/components/ui/primitives';
import { Panel, PanelBody, PanelHeader } from '@/components/agents/panel';
import { Row, SwitchRow } from '@/components/agents/form-rows';
import { TransferDestinations } from '@/components/agents/transfer-destinations';
import { readDestinations, writeDestinations } from '@/components/agents/agent-form';
import type { AgentFormValues } from '@/components/agents/agent-form';

/**
 * How an agent behaves on a call, for either of its configurations.
 *
 * An agent and its inbound face take the **same update body** upstream — the
 * face's config endpoint is the agent's own PUT pointed at the face — so these
 * four panels are written once against the fields the two share and rendered
 * by both the Settings tab and the Inbound tab. Two copies would drift, and
 * the drift would be invisible: each tab would look right on its own.
 */

/** The fields both configurations carry. Identity (name, voice) is not here:
 *  the face has no name of its own, so the two tabs disagree about it. */
export type BehaviourValues = Pick<
  AgentFormValues,
  | 'enable_recording'
  | 'user_idle_enabled'
  | 'max_call_duration_secs'
  | 'end_call_enabled'
  | 'end_call_message'
  | 'end_call_instructions'
  | 'transfer_enabled'
  | 'transfer_number'
  | 'transfer_message'
  | 'transfer_instructions'
  | 'transfer_destinations'
  | 'voicemail_detection_enabled'
  | 'screener_handling_enabled'
  | 'voicemail_message'
>;

/**
 * Narrower than `DirtyForm<T>` on purpose.
 *
 * Both `DirtyForm<AgentFormValues>` and `DirtyForm<InboundFormValues>` satisfy
 * this structurally: a `set` accepting the wider key union is assignable to
 * one that only ever passes this subset, which is ordinary contravariance
 * rather than a cast. Asking for the whole `DirtyForm<T>` would drag `reset`
 * and `settle` in, whose parameter types are the wrong way round for that.
 */
export interface BehaviourForm {
  values: BehaviourValues;
  /**
   * Declared with **method syntax**, not as an arrow-typed property, and the
   * difference is load-bearing. Under `strictFunctionTypes` a property's
   * parameters are compared contravariantly, and TypeScript will not prove
   * that `AgentFormValues[K]` and `BehaviourValues[K]` agree for every `K` in
   * the narrower union — so the real form fails to satisfy this. A method is
   * compared bivariantly, which is sound here for the reason above: every key
   * this component passes is one both shapes hold at the same type.
   */
  set<K extends keyof BehaviourValues>(key: K, value: BehaviourValues[K]): void;
}

/**
 * `idPrefix` exists because these render on two tabs of one route. Two
 * controls sharing an `id` break every `<label for>` on the second copy, so
 * Settings passes `settings` and Inbound passes `inbound`.
 */
export function BehaviourPanels({
  form,
  idPrefix,
}: {
  form: BehaviourForm;
  idPrefix: string;
}) {
  const { values, set } = form;
  const id = (suffix: string) => `${idPrefix}-${suffix}`;

  return (
    <>
      <Panel>
        <PanelHeader title="Call behaviour" />
        <PanelBody className="divide-y divide-[var(--border)] py-0">
          <SwitchRow
            controlId={id('recording')}
            label="Record calls"
            hint="Stores audio for later review."
            value={values.enable_recording}
            onChange={(next) => set('enable_recording', next)}
          />
          <SwitchRow
            controlId={id('idle')}
            label="Respond to silence"
            hint="The agent speaks again when the caller goes quiet."
            value={values.user_idle_enabled}
            onChange={(next) => set('user_idle_enabled', next)}
          />
          <Row
            label="Maximum call length"
            controlId={id('max-duration')}
            hint="Seconds, between 60 and 3600. Empty uses the platform default."
          >
            <Input
              type="number"
              min={60}
              max={3600}
              value={values.max_call_duration_secs ?? ''}
              onChange={(event) =>
                set(
                  'max_call_duration_secs',
                  event.target.value === '' ? null : Number(event.target.value),
                )
              }
            />
          </Row>
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader title="Ending a call" />
        <PanelBody className="divide-y divide-[var(--border)] py-0">
          <SwitchRow
            controlId={id('end-call')}
            label="Let the agent end the call"
            value={values.end_call_enabled}
            onChange={(next) => set('end_call_enabled', next)}
          />
          <Row label="Farewell" controlId={id('farewell')} hint="Spoken before hanging up.">
            <Input
              maxLength={500}
              value={values.end_call_message}
              onChange={(event) => set('end_call_message', event.target.value)}
            />
          </Row>
          <Row
            label="When to end"
            controlId={id('end-instructions')}
            hint="Conditions, in your own words."
          >
            <Textarea
              rows={3}
              maxLength={2000}
              value={values.end_call_instructions}
              onChange={(event) => set('end_call_instructions', event.target.value)}
            />
          </Row>
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader title="Transfer" meta="Handing a live call to a person." />
        <PanelBody className="divide-y divide-[var(--border)] py-0">
          <SwitchRow
            controlId={id('transfer')}
            label="Allow transfer to a person"
            hint="Needs somewhere to transfer to, below."
            value={values.transfer_enabled}
            onChange={(next) => set('transfer_enabled', next)}
          />
          <Row
            label="Announcement"
            controlId={id('transfer-message')}
            hint="Spoken before the transfer."
          >
            <Input
              maxLength={500}
              value={values.transfer_message}
              onChange={(event) => set('transfer_message', event.target.value)}
            />
          </Row>
          <Row
            label="When to transfer"
            controlId={id('transfer-instructions')}
            hint="Conditions, in your own words."
          >
            <Textarea
              rows={3}
              maxLength={2000}
              value={values.transfer_instructions}
              onChange={(event) => set('transfer_instructions', event.target.value)}
            />
          </Row>
        </PanelBody>

        {/* Full width, like the voice picker and for the same reason: a list
            of destinations, each with three fields, is not a row control. */}
        <PanelBody className="border-t border-[var(--border)]">
          <TransferDestinations
            idPrefix={idPrefix}
            destinations={readDestinations(values)}
            onChange={(next) => set('transfer_destinations', writeDestinations(next))}
            number={values.transfer_number}
            onNumberChange={(next) => set('transfer_number', next)}
          />
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader title="Voicemail" />
        <PanelBody className="divide-y divide-[var(--border)] py-0">
          <SwitchRow
            controlId={id('voicemail-detect')}
            label="Detect voicemail"
            hint="Outbound calls only."
            value={values.voicemail_detection_enabled}
            onChange={(next) => set('voicemail_detection_enabled', next)}
          />
          <SwitchRow
            controlId={id('screener')}
            label="Handle phone screeners"
            hint="Needs voicemail detection on."
            value={values.screener_handling_enabled}
            onChange={(next) => set('screener_handling_enabled', next)}
          />
          <Row
            label="Message to leave"
            controlId={id('voicemail-message')}
            hint="Spoken after the beep."
          >
            <Textarea
              rows={2}
              maxLength={500}
              value={values.voicemail_message}
              onChange={(event) => set('voicemail_message', event.target.value)}
            />
          </Row>
        </PanelBody>
      </Panel>
    </>
  );
}

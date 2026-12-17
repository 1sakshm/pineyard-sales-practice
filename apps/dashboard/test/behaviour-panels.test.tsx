import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { BehaviourPanels } from '@/components/agents/behaviour-panels';
import type { BehaviourValues } from '@/components/agents/behaviour-panels';

/**
 * The four panels an agent and its inbound face share.
 *
 * `idPrefix` exists so the two copies can be rendered without colliding, and
 * the collision it prevents is silent: two controls sharing an `id` leave every
 * `<label for>` on the second copy pointing at the first, so clicking a label
 * focuses the wrong box and a screen reader announces the wrong name — on a
 * page that renders correctly and throws nothing.
 *
 * Nothing tested that. Dropping the prefix from every control left the suite
 * green, which made the mechanism deletable by anyone tidying up.
 */

const VALUES: BehaviourValues = {
  enable_recording: true,
  user_idle_enabled: false,
  max_call_duration_secs: 600,
  end_call_enabled: true,
  end_call_message: 'Goodbye.',
  end_call_instructions: 'When the caller says goodbye.',
  transfer_enabled: true,
  transfer_number: '+919876543210',
  transfer_message: 'Putting you through.',
  transfer_instructions: 'When they ask for a person.',
  transfer_destinations: '[]',
  voicemail_detection_enabled: true,
  screener_handling_enabled: false,
  voicemail_message: 'Please call back.',
};

function form() {
  return {
    values: { ...VALUES },
    set<K extends keyof BehaviourValues>(_key: K, _value: BehaviourValues[K]) {},
  };
}

/** Every id and every `for` target in the container, in document order. */
function ids(root: HTMLElement) {
  return [...root.querySelectorAll('[id]')].map((node) => node.id);
}

function labelTargets(root: HTMLElement) {
  return [...root.querySelectorAll('label[for]')].map((node) => node.getAttribute('for')!);
}

describe('the shared behaviour panels', () => {
  it('namespaces every id it mints', () => {
    const { container } = render(<BehaviourPanels form={form()} idPrefix="inbound" />);

    const minted = ids(container as HTMLElement);
    expect(minted.length).toBeGreaterThan(0);
    // Not "most of them" — one unprefixed id is the whole of the bug, and it
    // misbehaves only on the copy that is rendered second.
    expect(minted.filter((id) => !id.startsWith('inbound-'))).toEqual([]);
  });

  it('gives two copies disjoint ids, and every label a target in its own copy', () => {
    const { container: settings } = render(
      <BehaviourPanels form={form()} idPrefix="settings" />,
    );
    const { container: inbound } = render(<BehaviourPanels form={form()} idPrefix="inbound" />);

    const a = ids(settings as HTMLElement);
    const b = ids(inbound as HTMLElement);

    expect(a.length).toBe(b.length);
    expect(a.filter((id) => b.includes(id))).toEqual([]);

    // The property that actually breaks: a label must resolve inside its own
    // copy. Globally unique ids alone do not guarantee it — a prefix threaded
    // into the `id` but not into the `htmlFor` beside it passes the check
    // above and still points every label at the other copy.
    for (const [root, own] of [
      [settings as HTMLElement, a],
      [inbound as HTMLElement, b],
    ] as const) {
      for (const target of labelTargets(root)) {
        expect(own).toContain(target);
      }
    }
  });

  it('namespaces the transfer editor it wraps, not only the rows around it', () => {
    // The editor mints ids of its own — the single number field and one set
    // per destination row — and was the one component inside these panels that
    // did not take the prefix, so the mechanism had a hole in exactly the
    // place it was wrapping.
    const { container } = render(
      <BehaviourPanels
        form={{
          ...form(),
          values: {
            ...VALUES,
            transfer_destinations: JSON.stringify([
              { key: 'sales', label: 'Sales', number: '+919876543210', llmDescription: 'Sales.' },
            ]),
          },
        }}
        idPrefix="inbound"
      />,
    );

    const minted = ids(container as HTMLElement);
    expect(minted.some((id) => id.startsWith('inbound-destination-0'))).toBe(true);
    expect(minted.filter((id) => !id.startsWith('inbound-'))).toEqual([]);
  });
});

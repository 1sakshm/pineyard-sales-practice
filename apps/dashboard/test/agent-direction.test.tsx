import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AgentsList } from '@/components/agents/agents-list';
import { direction, readDirection } from '@/lib/agents/direction';
import type { Agent } from '@/lib/types';

/**
 * An agent has one persona or two. The dashboard ships ahead of the backend,
 * so for one release it must read that fact out of either vocabulary — the
 * new `UNI`/`BI` and the old `OUTBOUND`/`INBOUND`/`BOTH` — without the page
 * above it knowing which one answered.
 */

function agent(overrides: Partial<Agent> = {}): Agent {
  return {
    id: 'a1',
    name: 'Support',
    agent_type: 'outbound',
    status: 'active',
    voice: 'Anisha',
    language: 'en',
    document_count: 0,
    last_synced_at: null,
    ...overrides,
  };
}

describe('readDirection', () => {
  it('passes the two values the new backend speaks', () => {
    expect(readDirection('UNI')).toBe('UNI');
    expect(readDirection('BI')).toBe('BI');
  });

  /**
   * `BOTH` was the one mode with two personas, so it is the one mode that
   * becomes `BI`. Read as `UNI` it would hide a second configuration the
   * agent really has, and the next save from this page would mirror one over
   * the other.
   */
  it('reads the old BOTH as two personas', () => {
    expect(readDirection('BOTH')).toBe('BI');
  });

  /**
   * Both of the old uni modes collapse. They differed only in whether a face
   * existed upstream — the platform's fact, carried by `inbound_enabled` —
   * and never in how many configurations the reader edits.
   */
  it('reads both old uni modes as one persona', () => {
    expect(readDirection('OUTBOUND')).toBe('UNI');
    expect(readDirection('INBOUND')).toBe('UNI');
  });

  /**
   * The deploy-skew fallback. A backend that serves no `direction` at all can
   * still say whether a face exists, and an agent with one is the one that
   * might have two personas to edit — so it falls back to `BI` rather than
   * labelling a live inbound face as having a single configuration.
   */
  it('falls back to the face when the column has not been served yet', () => {
    expect(readDirection(undefined, true)).toBe('BI');
    expect(readDirection(undefined, false)).toBe('UNI');
    expect(readDirection(undefined)).toBe('UNI');
  });

  /** A value from a backend further ahead than this build is not a crash. */
  it('reads a value it does not recognise through the same fallback', () => {
    expect(readDirection('SOMETHING_NEW', true)).toBe('BI');
    expect(readDirection(null, false)).toBe('UNI');
  });
});

describe('direction', () => {
  it('labels the two personas', () => {
    expect(direction({ direction: 'UNI' })).toBe('Uni-directional');
    expect(direction({ direction: 'BI' })).toBe('Bi-directional');
  });

  /**
   * `agent_type` is a label for the workspace's own filing and controls
   * nothing about how many configurations an agent has. Reading it would
   * label an agent from a field nothing upstream honours.
   */
  it('never reads agent_type', () => {
    expect(direction({ direction: 'UNI', inbound_enabled: true })).toBe('Uni-directional');
    // The only inputs are the two above: a row whose filing label disagrees
    // with them is labelled by them, not by it.
    render(<AgentsList agents={[agent({ agent_type: 'inbound', direction: 'UNI' })]} />);
    expect(screen.getByText('Uni-directional')).toBeTruthy();
    expect(screen.queryByText('Bi-directional')).toBeNull();
  });
});

describe('the agents list states how many personas an agent has', () => {
  it('heads the column Direction', () => {
    render(<AgentsList agents={[agent()]} />);

    expect(screen.getByText('Direction')).toBeTruthy();
    expect(screen.queryByText('Type')).toBeNull();
  });

  it('renders both labels', () => {
    render(<AgentsList agents={[agent({ id: 'a1', direction: 'UNI' }), agent({ id: 'a2', name: 'Triage', direction: 'BI' })]} />);

    expect(screen.getByText('Uni-directional')).toBeTruthy();
    expect(screen.getByText('Bi-directional')).toBeTruthy();
  });

  /** The skew, at the surface a reader actually looks at. */
  it('renders a BOTH row from an older backend as bi-directional', () => {
    render(<AgentsList agents={[agent({ direction: 'BOTH' })]} />);

    expect(screen.getByText('Bi-directional')).toBeTruthy();
  });

  it('never renders the direction as unset', () => {
    render(<AgentsList agents={[agent({ agent_type: null, direction: undefined })]} />);

    // "Not set" is still the right rendering for a voice the platform has not
    // sent; it must never become the rendering for a direction.
    expect(screen.getByText('Uni-directional')).toBeTruthy();
  });

  /** The three-way vocabulary is gone from the surface, not merely unused. */
  it('never prints the retired three-way labels', () => {
    render(<AgentsList agents={[agent({ direction: 'BI' })]} />);

    expect(screen.queryByText('Inbound + Outbound')).toBeNull();
    expect(screen.queryByText('Outbound')).toBeNull();
    expect(screen.queryByText('Inbound')).toBeNull();
  });
});

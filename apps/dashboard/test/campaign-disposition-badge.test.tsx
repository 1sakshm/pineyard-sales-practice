import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { DispositionBadge } from '@/components/campaigns/disposition-badge';
import { StatusPill } from '@/app/(dash)/campaigns/status-pill';

/**
 * The two badges must not look like each other.
 *
 * They appear in adjacent columns and answer different questions — where the
 * contact is in the queue, versus what the network said about the last dial —
 * and a reader who takes one for the other concludes a campaign spoke to
 * people it never spoke to.
 */

afterEach(() => cleanup());

describe('disposition badge', () => {
  it('renders the outcome in the reader’s words, not the wire value', () => {
    render(<DispositionBadge disposition="user_hangup_no_speech" />);

    expect(screen.getByText('Hung up before speaking')).toBeTruthy();
    expect(screen.queryByText('user_hangup_no_speech')).toBeNull();
  });

  it('says a conversation happened rather than repeating "Completed"', () => {
    // The status pill beside it already says Completed. This column exists to
    // answer whether anybody was actually spoken to.
    render(<DispositionBadge disposition="completed" />);

    expect(screen.getByText('Conversation')).toBeTruthy();
  });

  it('renders a missing outcome as a sentence and not as an empty badge', () => {
    const { container } = render(<DispositionBadge disposition={null} />);

    expect(screen.getByText('No call outcome yet')).toBeTruthy();
    // An empty bordered box reads as a rendering fault, and this is the
    // ordinary state of every contact before its first call resolves.
    expect(container.querySelector('.border')).toBeNull();
  });

  it('treats blank text as no outcome at all', () => {
    render(<DispositionBadge disposition="   " />);

    expect(screen.getByText('No call outcome yet')).toBeTruthy();
  });

  it('shows an unrecognised outcome as itself, in neutral styling', () => {
    // The carrier vocabulary grows without this dashboard deploying. Hiding
    // the row would misreport a real contact; colouring it would claim we know
    // which tier it belongs to.
    const { container } = render(<DispositionBadge disposition="carrier_new_thing" />);

    expect(screen.getByText('Carrier new thing')).toBeTruthy();
    expect(container.innerHTML).not.toContain('--danger');
    expect(container.innerHTML).not.toContain('--success');
  });

  it('is outlined where the status pill is filled', () => {
    const badge = render(<DispositionBadge disposition="voicemail" />);
    const pill = render(<StatusPill status="COMPLETED" />);

    expect(badge.container.innerHTML).toContain('bg-transparent');
    expect(badge.container.innerHTML).not.toContain('rounded-full');
    expect(pill.container.innerHTML).toContain('bg-[var(--surface)]');
    expect(pill.container.innerHTML).toContain('rounded-full');
  });
});

describe('status pill', () => {
  it('names the new campaign and contact states', () => {
    render(
      <>
        <StatusPill status="CREDIT_EXHAUSTED" />
        <StatusPill status="SKIPPED" />
        <StatusPill status="EXCLUDED" />
        <StatusPill status="PENDING" />
      </>,
    );

    expect(screen.getByText('Out of credits')).toBeTruthy();
    expect(screen.getByText('Skipped')).toBeTruthy();
    expect(screen.getByText('Removed')).toBeTruthy();
    expect(screen.getByText('Waiting')).toBeTruthy();
  });

  it('carries a label beside every colour', () => {
    // Colour reinforces the state; it never carries it. Somebody who cannot
    // separate the hues still reads the word.
    const { container } = render(<StatusPill status="CREDIT_EXHAUSTED" />);

    expect(container.textContent?.trim()).toBe('Out of credits');
    expect(container.innerHTML).toContain('--danger');
  });
});

import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StatusPill } from '@/components/ui/status-pill';

/** The tone class a pill carries, for asserting colour without pinning hexes. */
const toneOf = (label: string) => screen.getByText(label).getAttribute('data-tone');

describe('StatusPill colours', () => {
  it('reads a call that connected as positive', () => {
    render(<StatusPill status="completed" />);
    expect(toneOf('Completed')).toBe('positive');
  });

  it('separates a call nobody picked up from one that failed', () => {
    // Both are "not a conversation", and they are not the same fact: nobody
    // answered is routine, and the carrier refusing the call is not.
    const { unmount } = render(<StatusPill status="no_answer" />);
    expect(toneOf('No answer')).toBe('caution');
    unmount();

    render(<StatusPill status="failed" />);
    expect(toneOf('Failed')).toBe('negative');
  });

  it('reads a call still in flight as in-progress rather than as an outcome', () => {
    render(<StatusPill status="in_progress" />);
    expect(toneOf('In progress')).toBe('active');
  });

  it('colours the outcomes a person cares about', () => {
    const { unmount } = render(<StatusPill status="interested" />);
    expect(toneOf('Interested')).toBe('positive');
    unmount();

    render(<StatusPill status="not_interested" />);
    expect(toneOf('Not interested')).toBe('negative');
  });

  it('leaves a value it does not recognise neutral rather than guessing a colour', () => {
    // The carrier vocabulary grows without this dashboard deploying. Forcing an
    // unknown value into a bucket would misreport it in colour, which is worse
    // than not colouring it at all.
    render(<StatusPill status="carrier_specific_thing" />);

    expect(toneOf('Carrier specific thing')).toBe('neutral');
  });

  it('never carries meaning in colour alone — the text is always there', () => {
    render(<StatusPill status="failed" />);

    // Somebody who cannot separate the hues still reads the word.
    expect(screen.getByText('Failed')).toBeTruthy();
  });

  it('matches case-insensitively, since carriers are not consistent about it', () => {
    render(<StatusPill status="COMPLETED" />);
    expect(toneOf('Completed')).toBe('positive');
  });

  it('still renders an em dash for an absent value rather than an empty pill', () => {
    render(<StatusPill status={null} />);
    expect(screen.getByText('—')).toBeTruthy();
  });

  it('keeps the statuses the agents surface already relies on', () => {
    const { unmount } = render(<StatusPill status="active" />);
    expect(toneOf('Active')).toBe('positive');
    unmount();

    render(<StatusPill status="removed" />);
    expect(toneOf('Removed')).toBe('muted');
  });
});

describe('StatusPill — how an action run ended', () => {
  /**
   * The third vocabulary this pill speaks, after call status and disposition.
   * It shares no words with either, which is why it can live in the same map:
   * an action that ran cleanly and a call that was answered are never the same
   * string.
   */
  it('reads a clean run as positive, and spells OK as OK', () => {
    render(<StatusPill status="OK" />);
    expect(toneOf('OK')).toBe('positive');
  });

  it('separates an action that stood down from one that broke', () => {
    // SKIPPED is a configured decision, not a fault. Coloured like a failure
    // it sends somebody hunting a broken integration that is working exactly
    // as it was set up to.
    const { unmount } = render(<StatusPill status="SKIPPED" />);
    expect(toneOf('Skipped')).toBe('muted');
    unmount();

    render(<StatusPill status="UPSTREAM_ERROR" />);
    expect(toneOf('Upstream error')).toBe('negative');
  });

  it('reads a refusal and a missing field as failures', () => {
    const { unmount } = render(<StatusPill status="DENIED" />);
    expect(toneOf('Denied')).toBe('negative');
    unmount();

    render(<StatusPill status="MISSING_REQUIRED_FIELDS" />);
    expect(toneOf('Missing required fields')).toBe('negative');
  });

  it('reads a throttled run as routine rather than broken', () => {
    // Nothing is wrong with the action; it will run next time.
    render(<StatusPill status="RATE_LIMITED" />);
    expect(toneOf('Rate limited')).toBe('caution');
  });
});

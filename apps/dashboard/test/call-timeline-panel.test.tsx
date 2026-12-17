import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CallTimeline } from '@/components/calls/timeline';

const EVENTS = [
  { kind: 'dialed' as const, at: '2026-08-20T10:00:00.000Z', detail: null },
  { kind: 'answered' as const, at: '2026-08-20T10:00:06.000Z', detail: null },
  { kind: 'ended' as const, at: '2026-08-20T10:00:44.000Z', detail: 'NORMAL_CLEARING' },
];

describe('CallTimeline', () => {
  it('names each event in the order it happened', () => {
    render(<CallTimeline events={EVENTS} source="attempt" />);

    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(items[0].textContent).toContain('Dialled');
    expect(items[1].textContent).toContain('Answered');
    expect(items[2].textContent).toContain('Ended');
  });

  it('shows the relative time with the absolute one available', () => {
    render(<CallTimeline events={EVENTS} source="attempt" />);

    // The absolute instant is the title, so the reader can get at it without
    // it competing with the sequence for attention.
    const stamps = screen.getAllByTitle(/2026/);
    expect(stamps.length).toBe(3);
  });

  it('carries the detail an event was given', () => {
    render(<CallTimeline events={EVENTS} source="attempt" />);

    expect(screen.getByText(/NORMAL_CLEARING/)).toBeTruthy();
  });

  it('says a charge was owed rather than reporting it as paid', () => {
    render(
      <CallTimeline
        events={[{ kind: 'charged', at: '2026-08-20T10:00:46.000Z', detail: 'shortfall' }]}
        source="attempt"
      />,
    );

    expect(screen.getByText(/could not be covered/i)).toBeTruthy();
  });

  it('says the timeline was not recorded, rather than rendering an empty list', () => {
    // An empty list reads as a call that did nothing. "Not recorded" is the
    // fact: this platform holds no attempt for inbound and hand-placed calls.
    render(<CallTimeline events={[]} source="none" />);

    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
    expect(screen.getByText(/no timeline was recorded/i)).toBeTruthy();
  });

  it('distinguishes an attempt that recorded nothing from one that was never made', () => {
    // `source: 'attempt'` with no events means the attempt exists and has not
    // been stamped yet — a dial in flight. That is not the same as no attempt.
    render(<CallTimeline events={[]} source="attempt" />);

    expect(screen.getByText(/nothing has been recorded yet/i)).toBeTruthy();
  });
});

describe('CallTimeline — deploy skew', () => {
  it('says not recorded rather than crashing when the field is absent entirely', () => {
    // The dashboard and the backend deploy independently. A dashboard that
    // ships first gets a response with no timeline on it, and a side panel
    // must not take the whole call detail down with it.
    render(<CallTimeline events={undefined} source={undefined} />);

    expect(screen.getByText(/no timeline was recorded/i)).toBeTruthy();
  });
});

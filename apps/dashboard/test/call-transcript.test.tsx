import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { CallTranscript } from '@/components/calls/transcript';
import type { Transcript } from '@/lib/types';

describe('CallTranscript', () => {
  it('renders a conversation with both speakers', () => {
    render(
      <CallTranscript
        transcript={{
          kind: 'turns',
          turns: [
            { role: 'bot', content: 'Hello, is this Priya?', timestamp: '2026-08-20T10:00:01.000Z' },
            { role: 'user', content: 'Yes, speaking.', timestamp: '2026-08-20T10:00:04.000Z' },
          ],
        }}
        processingComplete
      />,
    );

    expect(screen.getByText('Hello, is this Priya?')).toBeTruthy();
    expect(screen.getByText('Yes, speaking.')).toBeTruthy();
    expect(screen.getByText('Agent')).toBeTruthy();
    expect(screen.getByText('Caller')).toBeTruthy();
  });

  it('names an unrecognised speaker rather than guessing which side it was', () => {
    render(
      <CallTranscript
        transcript={{ kind: 'turns', turns: [{ role: 'supervisor', content: 'Hi', timestamp: null }] }}
        processingComplete
      />,
    );

    expect(screen.getByText('Supervisor')).toBeTruthy();
  });

  it('says a call did not connect, and shows no conversation', () => {
    const { container } = render(
      <CallTranscript transcript={{ kind: 'unavailable', reason: 'not_connected' }} processingComplete />,
    );

    expect(screen.getByText(/did not connect/i)).toBeTruthy();
    expect(container.querySelector('[data-turn]')).toBeNull();
  });

  it('says a transcript is simply absent when no reason was given', () => {
    render(<CallTranscript transcript={{ kind: 'unavailable', reason: null }} processingComplete />);

    expect(screen.getByText(/no transcript/i)).toBeTruthy();
  });

  it('says a transcript may still be coming while the call is being processed', () => {
    // "No transcript for this call" is a claim, and it is the wrong one while
    // post-call work is still running. The reader would stop coming back.
    render(
      <CallTranscript
        transcript={{ kind: 'unavailable', reason: null }}
        processingComplete={false}
      />,
    );

    expect(screen.getByText(/still being processed/i)).toBeTruthy();
  });

  it('is never an empty pane', () => {
    const cases: Transcript[] = [
      { kind: 'unavailable', reason: null },
      { kind: 'unavailable', reason: 'not_connected' },
      { kind: 'turns', turns: [] },
    ];

    for (const transcript of cases) {
      const { container, unmount } = render(
        <CallTranscript transcript={transcript} processingComplete />,
      );
      expect(container.textContent?.trim().length).toBeGreaterThan(0);
      unmount();
    }
  });
});

describe('CallTranscript — page affordances', () => {
  const CONVERSATION = {
    kind: 'turns' as const,
    turns: [
      { role: 'bot', content: 'Hello, is this Priya?', timestamp: '2026-08-20T10:00:01.000Z' },
      { role: 'user', content: 'Yes, speaking.', timestamp: '2026-08-20T10:00:04.000Z' },
    ],
  };

  it('distinguishes the speakers by alignment as well as by label', () => {
    // Never by colour alone. Alignment is the redundant cue for a reader who
    // cannot distinguish the two backgrounds; the label is the one that works
    // for a screen reader, and both are required.
    render(<CallTranscript transcript={CONVERSATION} processingComplete />);

    const turns = screen.getAllByTestId('turn');
    expect(turns[0].getAttribute('data-speaker')).toBe('agent');
    expect(turns[1].getAttribute('data-speaker')).toBe('caller');
    expect(turns[0].className).toContain('items-start');
    expect(turns[1].className).toContain('items-end');
  });

  it('copies the whole conversation as speaker-labelled plain text', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    render(<CallTranscript transcript={CONVERSATION} processingComplete />);
    fireEvent.click(screen.getByRole('button', { name: /copy transcript/i }));

    expect(writeText).toHaveBeenCalledWith(
      'Agent: Hello, is this Priya?\nCaller: Yes, speaking.',
    );
  });

  it('offers nothing to copy when there is no conversation', () => {
    render(
      <CallTranscript transcript={{ kind: 'unavailable', reason: null }} processingComplete />,
    );

    expect(screen.queryByRole('button', { name: /copy transcript/i })).toBeNull();
  });

  it('scrolls inside its own panel so a long call does not scroll the page', () => {
    render(<CallTranscript transcript={CONVERSATION} processingComplete />);

    expect(screen.getByTestId('transcript-scroll').className).toContain('overflow-y-auto');
  });
});

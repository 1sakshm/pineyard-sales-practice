import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { CallsTable } from '@/components/calls/calls-table';
import type { CallSummary } from '@/lib/types';

const call = (id: string): CallSummary => ({
  id,
  direction: 'outbound',
  fromNumber: '+919876543200',
  toNumber: '+919876543210',
  status: 'completed',
  disposition: 'voicemail',
  answeredBy: 'machine',
  durationSeconds: 42,
  startedAt: '2026-08-20T10:00:00.000Z',
  endedAt: '2026-08-20T10:00:42.000Z',
  agent: { id: 'agt_1', name: 'Support Bot' },
  campaign: null,
});

describe('opening a call from the table', () => {
  it('can be reached and activated with the keyboard', () => {
    // Opening a call is the only interaction on this page. A row with an
    // onClick and no tabIndex cannot be reached at all without a pointer.
    const onSelect = vi.fn();
    render(<CallsTable calls={[call('c1')]} selectedId={null} onSelect={onSelect} />);

    const opener = screen.getByRole('button', { name: /open call/i });
    opener.focus();
    expect(document.activeElement).toBe(opener);

    fireEvent.keyDown(opener, { key: 'Enter' });

    expect(onSelect).toHaveBeenCalledWith('c1');
  });

  it('opens on Space as well, the way a button does', () => {
    const onSelect = vi.fn();
    render(<CallsTable calls={[call('c2')]} selectedId={null} onSelect={onSelect} />);

    const opener = screen.getByRole('button', { name: /open call/i });
    fireEvent.keyDown(opener, { key: ' ' });

    expect(onSelect).toHaveBeenCalledWith('c2');
  });

  it('does not offer a row with no id as though it could be opened', () => {
    // Such a row cannot be fetched, so presenting it as clickable promises
    // something that silently does nothing.
    const onSelect = vi.fn();
    render(
      <CallsTable calls={[{ ...call('x'), id: null }]} selectedId={null} onSelect={onSelect} />,
    );

    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('CallsTable — the page link', () => {
  it('offers each row a link to the call as a page, beside the panel button', () => {
    // Two affordances on purpose. The button opens the panel, which costs no
    // second walk of the listing; the link is the addressable one, for a URL
    // somebody can send.
    render(
      <CallsTable
        calls={[
          {
            id: 'call-1',
            direction: 'outbound',
            fromNumber: '+919876543200',
            toNumber: '+919876543210',
            status: 'completed',
            disposition: 'voicemail',
            answeredBy: null,
            durationSeconds: 38,
            startedAt: '2026-08-20T10:00:00.000Z',
            endedAt: '2026-08-20T10:00:38.000Z',
            agent: null,
            campaign: null,
          },
        ]}
        selectedId={null}
        onSelect={() => {}}
      />,
    );

    expect(screen.getByRole('link', { name: /open call .* as a page/i }).getAttribute('href')).toBe(
      '/calls/call-1',
    );
  });

  it('offers no page link for a row upstream gave no id', () => {
    render(
      <CallsTable
        calls={[
          {
            id: null,
            direction: 'outbound',
            fromNumber: '+919876543200',
            toNumber: '+919876543210',
            status: 'completed',
            disposition: null,
            answeredBy: null,
            durationSeconds: null,
            startedAt: null,
            endedAt: null,
            agent: null,
            campaign: null,
          },
        ]}
        selectedId={null}
        onSelect={() => {}}
      />,
    );

    expect(screen.queryByRole('link', { name: /as a page/i })).toBeNull();
  });
});

describe('CallsTable — a call still running', () => {
  it('says so in words in the Duration cell, rather than "Not set"', () => {
    // The duration is not unknown the way a missing value is unknown; it is
    // not finished being measured. Text, so nothing rides on colour alone.
    render(
      <CallsTable
        calls={[{ ...call('c1'), status: 'in_progress', disposition: null, durationSeconds: null, endedAt: null }]}
        selectedId={null}
        onSelect={() => {}}
      />,
    );

    const durationCell = screen.getAllByRole('cell')[6];
    expect(within(durationCell).getByTestId('in-progress-marker').textContent).toBe('In progress');
    expect(within(durationCell).queryByText('Not set')).toBeNull();
  });

  it('keeps the duration for a finished call', () => {
    render(<CallsTable calls={[call('c1')]} selectedId={null} onSelect={() => {}} />);

    expect(screen.queryByTestId('in-progress-marker')).toBeNull();
    expect(screen.getByText('0:42')).toBeTruthy();
  });
});

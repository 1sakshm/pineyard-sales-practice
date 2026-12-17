import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CopyButton } from '@/components/calls/copy-button';
import { KeyValues } from '@/components/calls/key-values';

describe('CopyButton', () => {
  it('copies the value it was given and says it did', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    render(<CopyButton value="sess-abc" label="Copy session id" />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy session id' }));

    expect(writeText).toHaveBeenCalledWith('sess-abc');
    await waitFor(() => expect(screen.getByRole('button', { name: /copied/i })).toBeTruthy());
  });

  it('reports a clipboard the browser refused rather than claiming success', async () => {
    // A permissions failure that renders as "Copied" leaves the reader pasting
    // whatever was in the clipboard before.
    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    });

    render(<CopyButton value="sess-abc" label="Copy session id" />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy session id' }));

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /could not copy/i })).toBeTruthy(),
    );
  });
});

describe('KeyValues', () => {
  it('lists each key with its value', () => {
    render(<KeyValues values={{ brand_name: 'University Of Mumbai', tier: 'gold' }} />);

    expect(screen.getByText('brand_name')).toBeTruthy();
    expect(screen.getByText('University Of Mumbai')).toBeTruthy();
  });

  it('humanizes a callback time beside its raw value, never in place of it', () => {
    // The raw string is what the agent actually returned and what somebody
    // debugging needs. Replacing it loses the only evidence of what was said.
    render(<KeyValues values={{ callback_at: '2026-09-02T09:30:00.000Z' }} />);

    expect(screen.getByText('2026-09-02T09:30:00.000Z')).toBeTruthy();
    expect(screen.getByTestId('humanized-callback_at').textContent).toMatch(/2026/);
  });

  it('leaves a callback value it cannot read alone rather than inventing a date', () => {
    render(<KeyValues values={{ callback_at: 'next tuesday' }} />);

    expect(screen.getByText('next tuesday')).toBeTruthy();
    expect(screen.queryByTestId('humanized-callback_at')).toBeNull();
  });

  it('renders a nested value as JSON rather than as [object Object]', () => {
    render(<KeyValues values={{ answers: { interested: true } }} />);

    expect(screen.getByText('{"interested":true}')).toBeTruthy();
  });

  it('says there are none rather than rendering an empty list', () => {
    render(<KeyValues values={{}} empty="No variables were supplied for this call." />);

    expect(screen.getByText('No variables were supplied for this call.')).toBeTruthy();
  });
});

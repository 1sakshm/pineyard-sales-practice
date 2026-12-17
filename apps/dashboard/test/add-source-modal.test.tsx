import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ApiError } from '@/lib/api';

/**
 * Adding a knowledge source, while the platform takes it.
 *
 * An upload of a 25MB PDF, or a link the platform has to fetch and read, is
 * the slowest thing on the agent page. The dialog says what it is doing, holds
 * its fields and its exits until the answer, and lets go on a failure.
 */

let answer: { resolve: (value: unknown) => void; reject: (err: unknown) => void };
const pendingWrite = vi.fn(
  () =>
    new Promise((resolve, reject) => {
      answer = { resolve, reject };
    }),
);

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => pendingWrite, useUpload: () => pendingWrite };
});

const { AddSourceModal } = await import('@/components/agents/add-source-modal');

// Braced: a beforeEach that RETURNS the mock hands vitest a function it runs
// as teardown, and this one returns a promise that never settles.
beforeEach(() => {
  pendingWrite.mockClear();
});
afterEach(() => cleanup());

function openLink(onClose = vi.fn(), onAdded = vi.fn()) {
  render(
    <AddSourceModal kind="link" base="/api/w/ws-1/agents/a-1" onClose={onClose} onAdded={onAdded} />,
  );
  fireEvent.change(screen.getByPlaceholderText(/pricing page/i), { target: { value: 'Pricing' } });
  fireEvent.change(screen.getByPlaceholderText(/https:\/\//i), {
    target: { value: 'https://example.com/pricing' },
  });
  return { onClose, onAdded };
}

async function submit() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /add source/i }));
  });
}

describe('while a source is being added', () => {
  it('says what the platform is doing and freezes the fields', async () => {
    openLink();
    await submit();

    expect(screen.getByRole('status').textContent).toMatch(/reading the page/i);
    expect(screen.getByPlaceholderText(/pricing page/i).closest('[inert]')).not.toBeNull();
    expect((screen.getByRole('button', { name: /add source/i }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  /** Escape mid-upload used to close the dialog while the write went on,
   *  so the reader never learned whether it landed. */
  it('will not close until the answer', async () => {
    // Said yes to "discard?", so only the pending hold can keep it open.
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { onClose } = openLink();
    await submit();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it('lets go of the fields on a failure', async () => {
    openLink();
    await submit();

    await act(async () => {
      answer.reject(new ApiError('UPSTREAM_ERROR', 'down', 502));
    });

    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByPlaceholderText(/pricing page/i).closest('[inert]')).toBeNull();
    expect(screen.getByRole('alert')).toBeTruthy();
  });
});

describe('a file the proxy refuses as too large', () => {
  /** The picker accepts up to 25MB, so a refusal must not quote that limit
   *  back at a file that is under it. */
  it('does not claim the limit is 25MB', async () => {
    const { container } = render(
      <AddSourceModal kind="file" base="/api/w/ws-1/agents/a-1" onClose={vi.fn()} onAdded={vi.fn()} />,
    );
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['x'], 'manual.pdf', { type: 'application/pdf' });
    Object.defineProperty(file, 'size', { value: 6 * 1024 * 1024 });
    fireEvent.change(input, { target: { files: [file] } });
    await submit();

    await act(async () => {
      answer.reject(new ApiError('UPLOAD_TOO_LARGE', 'That file is too large to send.', 413));
    });

    const alert = screen.getByRole('alert').textContent ?? '';
    expect(alert).not.toContain('25MB');
    expect(alert).toMatch(/too large/i);
  });
});

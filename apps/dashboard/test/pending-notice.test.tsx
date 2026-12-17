import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Frozen, PendingNotice } from '@/components/agents/tab-state';
import { ConfirmDialog } from '@/components/agents/confirm-dialog';
import { FormModal, ModalFooter } from '@/components/agents/form-modal';

/**
 * What the reader sees while the server is working.
 *
 * A spinner on the pressed button says "something is happening"; it does not
 * say what, or that it is slow on purpose. Every write that can outlast a
 * couple of seconds says so in a sentence, and the part of the page it will
 * re-read is frozen until it has — so nothing typed in the meantime is wiped
 * without a word.
 */

afterEach(() => cleanup());

/** A promise the test settles by hand, so the pending state can be looked at. */
function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('PendingNotice', () => {
  it('says what is happening in a polite status line', () => {
    render(<PendingNotice>Uploading the file.</PendingNotice>);

    const status = screen.getByRole('status');
    expect(status.textContent).toMatch(/uploading the file/i);
  });
});

describe('Frozen', () => {
  it('makes its content inert and busy while frozen', () => {
    render(
      <Frozen frozen>
        <input aria-label="Prompt" />
      </Frozen>,
    );

    const wrapper = screen.getByLabelText('Prompt').parentElement as HTMLElement;
    expect(wrapper.hasAttribute('inert')).toBe(true);
    expect(wrapper.getAttribute('aria-busy')).toBe('true');
  });

  it('leaves its content alone otherwise', () => {
    render(
      <Frozen frozen={false}>
        <input aria-label="Prompt" />
      </Frozen>,
    );

    const wrapper = screen.getByLabelText('Prompt').parentElement as HTMLElement;
    expect(wrapper.hasAttribute('inert')).toBe(false);
    expect(wrapper.hasAttribute('aria-busy')).toBe(false);
  });
});

describe('ConfirmDialog while it confirms', () => {
  it('says what is happening until the action settles, then stops', async () => {
    const run = deferred();
    render(
      <ConfirmDialog
        title="Remove"
        confirmLabel="Remove"
        onConfirm={() => run.promise}
        onClose={vi.fn()}
        pendingNotice="Removing the agent."
      >
        <p>Sure?</p>
      </ConfirmDialog>,
    );

    expect(screen.queryByRole('status')).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    });

    expect(screen.getByRole('status').textContent).toMatch(/removing the agent/i);
    expect(screen.getByRole('button', { name: 'Remove' }).getAttribute('aria-busy')).toBe('true');

    await act(async () => {
      run.reject(new Error('no'));
    });
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove' }).hasAttribute('aria-busy')).toBe(false);
  });
});

describe('ModalFooter while it submits', () => {
  it('says what is happening beside the pending button', () => {
    render(
      <FormModal title="Add" onClose={vi.fn()}>
        <form>
          <ModalFooter
            onCancel={vi.fn()}
            confirmLabel="Add"
            pending
            pendingNotice="Adding the source."
          />
        </form>
      </FormModal>,
    );

    expect(screen.getByRole('status').textContent).toMatch(/adding the source/i);
    expect(screen.getByRole('button', { name: 'Add' }).getAttribute('aria-busy')).toBe('true');
  });

  it('says nothing when idle', () => {
    render(
      <FormModal title="Add" onClose={vi.fn()}>
        <form>
          <ModalFooter onCancel={vi.fn()} confirmLabel="Add" pendingNotice="Adding the source." />
        </form>
      </FormModal>,
    );

    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('the money-and-deletion ConfirmDialog while busy', () => {
  it('says what is happening only while busy', async () => {
    const { ConfirmDialog: MoneyDialog } = await import('@/components/ui/confirm-dialog');
    const { rerender } = render(
      <MoneyDialog
        title="Release"
        confirmLabel="Release"
        busy={false}
        error={null}
        busyNotice="Releasing the number."
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      >
        <p>Sure?</p>
      </MoneyDialog>,
    );
    expect(screen.queryByRole('status')).toBeNull();

    rerender(
      <MoneyDialog
        title="Release"
        confirmLabel="Release"
        busy
        error={null}
        busyNotice="Releasing the number."
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      >
        <p>Sure?</p>
      </MoneyDialog>,
    );
    expect(screen.getByRole('status').textContent).toMatch(/releasing the number/i);
  });
});

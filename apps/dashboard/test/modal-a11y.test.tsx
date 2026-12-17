import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FormModal } from '@/components/agents/form-modal';
import { ConfirmDialog } from '@/components/agents/confirm-dialog';

/**
 * What a dialog has to do besides look like one.
 *
 * Every claim here is one a sighted mouse user never notices being broken,
 * which is exactly why none of them survived review by eye.
 */

afterEach(() => cleanup());

function openModal(children: React.ReactNode, onClose = vi.fn()) {
  const result = render(
    <FormModal title="A dialog" onClose={onClose}>
      {children}
    </FormModal>,
  );
  return { ...result, onClose };
}

describe('focus containment', () => {
  it('cycles Tab from the last control back to the first', () => {
    openModal(
      <>
        <button>one</button>
        <button>two</button>
      </>,
    );

    const two = screen.getByRole('button', { name: 'two' });
    two.focus();
    fireEvent.keyDown(document, { key: 'Tab' });

    // Without the trap, Tab here walks out into the page behind the dialog,
    // with nothing to tell the reader they have left it.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }));
  });

  it('cycles Shift+Tab from the first control back to the last', () => {
    openModal(
      <>
        <button>one</button>
        <button>two</button>
      </>,
    );

    const close = screen.getByRole('button', { name: 'Close' });
    close.focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'two' }));
  });

  it('pulls focus back in if it is outside the dialog', () => {
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    openModal(<button>one</button>);

    outside.focus();
    fireEvent.keyDown(document, { key: 'Tab' });

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }));
    outside.remove();
  });
});

describe('the page behind the dialog', () => {
  it('stops scrolling while the dialog is open and scrolls again after', () => {
    const { unmount } = openModal(<button>one</button>);
    expect(document.body.style.overflow).toBe('hidden');

    unmount();
    // Restored rather than cleared, so a dialog opened over another dialog
    // cannot leave the page permanently frozen.
    expect(document.body.style.overflow).toBe('');
  });
});

describe('where focus lands and stays', () => {
  it('respects a field that asked for focus', () => {
    openModal(<input aria-label="Name" autoFocus />);

    // `autoFocus` runs during commit, before the dialog's own effect. The
    // effect used to focus the box unconditionally and silently defeat it.
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Name' }));
  });

  it('lands on the dialog, never the confirming action, when nothing asked', () => {
    render(
      <ConfirmDialog
        title="Delete source"
        confirmLabel="Delete source"
        tone="danger"
        onConfirm={() => Promise.resolve()}
        onClose={vi.fn()}
      >
        This cannot be undone.
      </ConfirmDialog>,
    );

    // Focusing the destructive button would arm Enter to do the very thing
    // the dialog exists to ask about.
    expect(document.activeElement).toBe(screen.getByRole('dialog'));
    expect(document.activeElement).not.toBe(
      screen.getByRole('button', { name: 'Delete source' }),
    );
  });

  it('does not steal focus back when the parent re-renders', () => {
    function Host() {
      const [n, setN] = useState(0);
      // A fresh arrow every render, which is how every caller writes it.
      return (
        <>
          <button onClick={() => setN(n + 1)}>bump</button>
          <FormModal title="A dialog" onClose={() => setN(-1)}>
            <input aria-label="Prompt" />
          </FormModal>
        </>
      );
    }
    render(<Host />);

    const field = screen.getByRole('textbox', { name: 'Prompt' });
    field.focus();
    fireEvent.click(screen.getByRole('button', { name: 'bump' }));

    // Keyed on `onClose`, the focus effect re-ran on every parent render and
    // yanked the caret out of whatever was being typed into.
    expect(document.activeElement).toBe(field);
  });

  it('returns focus to whatever opened it', () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();

    const { unmount } = openModal(<button>one</button>);
    unmount();

    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});

describe('Escape', () => {
  it('closes the dialog', () => {
    const onClose = vi.fn();
    render(
      <FormModal title="A dialog" onClose={onClose}>
        <input aria-label="Name" />
      </FormModal>,
    );

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(onClose).toHaveBeenCalled();
  });

  it('calls the latest handler, not the one captured on mount', () => {
    const stale = vi.fn();
    const fresh = vi.fn();

    const { rerender } = render(
      <FormModal title="A dialog" onClose={stale}>
        <input aria-label="Name" />
      </FormModal>,
    );
    rerender(
      <FormModal title="A dialog" onClose={fresh}>
        <input aria-label="Name" />
      </FormModal>,
    );

    fireEvent.keyDown(document, { key: 'Escape' });

    // The effect runs once now, so the handler has to read through a ref —
    // otherwise closing a pending dialog would call a handler that no longer
    // reflects whether the action is still in flight.
    expect(fresh).toHaveBeenCalled();
    expect(stale).not.toHaveBeenCalled();
  });
});

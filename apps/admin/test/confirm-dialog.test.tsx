import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';

/**
 * The one step between deciding and doing, used by every consequential control
 * in the console. What is pinned here is the part a misaimed click has to get
 * past: the typed confirmation, the escape routes, and the fact that the
 * destructive button is never what gets focus.
 */

afterEach(cleanup);

const props = {
  open: true,
  title: 'Take this tier out of service?',
  consequence: 'Studio loses its list price.',
  confirmLabel: 'Clear the price',
};

describe('ConfirmDialog', () => {
  it('renders nothing at all when closed', () => {
    const { container } = render(
      <ConfirmDialog {...props} open={false} onConfirm={vi.fn()} onCancel={vi.fn()} />,
    );

    expect(container.firstChild).toBeNull();
  });

  it('announces itself as an alert dialog, labelled and described', () => {
    render(<ConfirmDialog {...props} onConfirm={vi.fn()} onCancel={vi.fn()} />);

    const dialog = screen.getByRole('alertdialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    // The consequence is the description, so a screen reader reads it without
    // being asked — it is the whole reason the dialog exists.
    const describedBy = dialog.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy!)?.textContent).toMatch(/loses its list price/);
  });

  it('confirms in one click when no word is required', () => {
    const onConfirm = vi.fn();
    render(<ConfirmDialog {...props} onConfirm={onConfirm} onCancel={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: /clear the price/i }));

    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('stays inert until the required word is typed exactly', () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog {...props} confirmWord="Studio" onConfirm={onConfirm} onCancel={vi.fn()} />,
    );

    const confirm = screen.getByRole('button', { name: /clear the price/i });

    fireEvent.click(confirm);
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'studio' } });
    fireEvent.click(confirm);
    // Case matters. Half-remembering the name is not the same as reading it.
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Studio' } });
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  /**
   * Opt-in, and only for a word whose own convention is case-insensitive. An
   * email is one: `Alice@Pineyard.test` and `alice@pineyard.test` are the same mailbox,
   * so a confirm button left silently inert on the second teaches the reader
   * that the dialog is broken rather than that they mistyped. A workspace name
   * is not one, which is why the default above does not move.
   */
  it('accepts a differently-cased word only when the caller opts in', () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog
        {...props}
        confirmWord="Alice@Pineyard.test"
        caseSensitive={false}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );

    const confirm = screen.getByRole('button', { name: /clear the price/i });

    fireEvent.change(screen.getByRole('textbox'), { target: { value: ' alice@pineyard.test ' } });
    expect(confirm.getAttribute('aria-disabled')).toBe('false');
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);

    // Still the whole word, though: a looser match is not what was asked for.
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'alice' } });
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  /**
   * The typed word goes to the caller, because for the super admin grant the
   * caller sends it on to the server action — where the account is re-read and
   * the comparison is made again. A confirmation the mutation never sees is a
   * claim about safety that only the UI is making.
   */
  it('hands the typed word to the caller', () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog {...props} confirmWord="Studio" onConfirm={onConfirm} onCancel={vi.fn()} />,
    );

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Studio' } });
    fireEvent.click(screen.getByRole('button', { name: /clear the price/i }));

    expect(onConfirm).toHaveBeenCalledWith('Studio');
  });

  /**
   * `aria-disabled`, not `disabled`. A button that leaves the tab order is a
   * button a screen-reader user never reaches, and never learns why.
   */
  it('keeps the unarmed confirm button reachable by keyboard', () => {
    render(
      <ConfirmDialog {...props} confirmWord="Studio" onConfirm={vi.fn()} onCancel={vi.fn()} />,
    );

    const confirm = screen.getByRole('button', { name: /clear the price/i });
    expect(confirm.getAttribute('aria-disabled')).toBe('true');
    expect(confirm.hasAttribute('disabled')).toBe(false);
  });

  it('cancels on Escape', () => {
    const onCancel = vi.fn();
    render(<ConfirmDialog {...props} onConfirm={vi.fn()} onCancel={onCancel} />);

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('ignores Escape while the write is in flight, like every other dismissal', () => {
    const onCancel = vi.fn();
    render(<ConfirmDialog {...props} busy onConfirm={vi.fn()} onCancel={onCancel} />);

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(onCancel).not.toHaveBeenCalled();
  });

  /**
   * Some callers render the dialog inside their own <form>. Enter in the typed
   * field must confirm this dialog — never fall through as an implicit
   * submission of that form, which is a different mutation than the one the
   * dialog is asking about.
   */
  it('makes Enter in the typed field confirm once armed, never submit an enclosing form', () => {
    const onConfirm = vi.fn();
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <ConfirmDialog {...props} confirmWord="Studio" onConfirm={onConfirm} onCancel={vi.fn()} />
      </form>,
    );

    const input = screen.getByRole('textbox');

    fireEvent.keyDown(input, { key: 'Enter' });
    // Not armed yet: Enter is swallowed, not forwarded anywhere.
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: 'Studio' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  /**
   * A parent that re-renders while the dialog is open — setting `error` after
   * a refused confirm is the ordinary case — must not reset the dialog. The
   * typed word is exactly what the user needs to keep on the retry path.
   */
  it('keeps the typed word when the parent re-renders while open', () => {
    const { rerender } = render(
      <ConfirmDialog {...props} confirmWord="Studio" onConfirm={vi.fn()} onCancel={() => {}} />,
    );

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Studio' } });

    // A fresh inline `onCancel`, as every call site passes.
    rerender(
      <ConfirmDialog
        {...props}
        confirmWord="Studio"
        error="The price did not change."
        onConfirm={vi.fn()}
        onCancel={() => {}}
      />,
    );

    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('Studio');
  });

  /**
   * Focus lands on Cancel, never on the destructive button — a stray Enter
   * arriving with the dialog would otherwise fire the thing it was opened to
   * ask about.
   */
  it('does not put focus on the destructive action', async () => {
    render(<ConfirmDialog {...props} destructive onConfirm={vi.fn()} onCancel={vi.fn()} />);

    await new Promise((resolve) => requestAnimationFrame(resolve));

    expect(document.activeElement?.textContent).toBe('Cancel');
  });

  it('will not act, or be dismissed by the backdrop, while the write is in flight', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmDialog {...props} busy onConfirm={onConfirm} onCancel={onCancel} />,
    );

    fireEvent.click(screen.getByRole('button', { name: /clear the price/i }));
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.mouseDown(screen.getByRole('alertdialog').parentElement!);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('shows a refusal from the API rather than closing as though it worked', () => {
    render(
      <ConfirmDialog
        {...props}
        error="The price did not change."
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByRole('alert').textContent).toMatch(/did not change/i);
  });
});

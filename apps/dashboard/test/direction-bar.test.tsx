import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { DirectionBar, type PreviewAnswer, type Side } from '@/components/agents/direction-bar';
import { ApiError } from '@/lib/api';
import type { AgentDirection, DirectionPreview } from '@/lib/types';

/**
 * One question about an agent: one persona or two.
 *
 * Going up to two never loses anything — the face is a deep copy of the base,
 * so both sides start identical — and is not confirmed. Coming back down
 * keeps one persona and replaces the other with it, so the reader is asked
 * which one to keep before it is done.
 *
 * **Nothing here ever disables a face**, which is why the platform's own
 * `CONFIRM_REQUIRED` two-step no longer arises: numbers stay linked and
 * inbound campaigns keep running through both moves.
 */

function Harness({
  direction = 'UNI' as AgentDirection,
  onChange = vi.fn().mockResolvedValue(undefined),
  blockedReason = undefined as string | undefined,
  loadPreview = undefined as (() => Promise<PreviewAnswer>) | undefined,
}) {
  const [side, setSide] = useState<Side>('outbound');
  return (
    <DirectionBar
      direction={direction}
      side={side}
      onSide={setSide}
      onChange={onChange}
      blockedReason={blockedReason}
      loadPreview={loadPreview}
    />
  );
}

/** Two personas that genuinely differ — the 21 Sep shape. */
const DIFFERENT: DirectionPreview = {
  identical: false,
  keep_outbound: {
    fingerprint: 'fp-out',
    replaced: 'inbound',
    fields: [
      {
        field: 'prompt',
        label: 'System prompt',
        current: 'Answer the support line.',
        incoming: 'Sell the upgrade.',
      },
      { field: 'intro_message', label: 'Greeting', current: 'Thanks for calling.', incoming: 'Hi there.' },
    ],
    actions: {
      removed: [{ stage: 'pre_call', name: 'Look up ticket', source: 'google_sheets' }],
      added: [],
      changed: [],
    },
  },
  keep_inbound: {
    fingerprint: 'fp-in',
    replaced: 'outbound',
    fields: [
      {
        field: 'prompt',
        label: 'System prompt',
        current: 'Sell the upgrade.',
        incoming: 'Answer the support line.',
      },
    ],
    actions: {
      removed: [],
      added: [{ stage: 'post_call', name: 'Log ticket', source: 'google_sheets' }],
      changed: [{ stage: 'pre_call', name: 'Fetch customer', source: 'function' }],
    },
  },
};

const IDENTICAL: DirectionPreview = {
  identical: true,
  keep_outbound: { ...DIFFERENT.keep_outbound, fingerprint: 'same-out', fields: [], actions: { removed: [], added: [], changed: [] } },
  keep_inbound: { ...DIFFERENT.keep_inbound, fingerprint: 'same-in', fields: [], actions: { removed: [], added: [], changed: [] } },
};

const previewOf = (preview: DirectionPreview) => vi.fn().mockResolvedValue(preview);

/** The option a radio belongs to, which holds the list of what that choice
 *  replaces. */
const optionOf = (radio: HTMLInputElement) => radio.closest('[data-keep-option]') as HTMLElement;

const modeSelect = () => screen.getByRole('combobox');

async function choose(value: AgentDirection) {
  await act(async () => {
    fireEvent.change(modeSelect(), { target: { value } });
  });
}

/** A promise the test settles by hand, so the in-flight state can be read. */
function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const HELPER = /one configuration, used whether the agent dials out or answers/i;

const confirmButton = () => screen.getByRole('button', { name: /change direction/i });

describe('the control', () => {
  it('offers exactly the two personas', () => {
    render(<Harness direction="UNI" />);

    const options = screen.getAllByRole('option').map((option) => option.textContent);
    expect(options).toEqual(['Uni-directional', 'Bi-directional']);
  });

  it('asks what the agent is, not which direction it faces', () => {
    render(<Harness direction="UNI" />);

    expect(screen.getByLabelText(/this agent is/i)).toBeTruthy();
  });

  /**
   * The helper is what makes the two words mean something. "Uni-directional"
   * on its own is a term about the product's own model; the sentence under it
   * is the decision the reader is actually making.
   */
  it('says what each choice means', () => {
    render(<Harness direction="UNI" />);

    expect(screen.getByText(/one configuration, used whether the agent dials out or answers/i)).toBeTruthy();
    expect(screen.getByText(/separate outbound and inbound configurations/i)).toBeTruthy();
  });

  /**
   * One sentence under the control, not two. While the dropdown is dead the
   * reason it is dead is the thing to read; the explanation of the two
   * choices returns when a choice can be made.
   */
  it('shows why the control is blocked in place of the choice helper', () => {
    render(<Harness direction="BI" blockedReason="Save your changes before changing the direction." />);

    expect(screen.getByText(/save your changes before changing the direction/i)).toBeTruthy();
    expect(screen.queryByText(/one configuration, used whether the agent dials out or answers/i)).toBeNull();
  });
});

describe('the switcher', () => {
  it('is absent on a uni-directional agent: there is nothing to switch between', () => {
    render(<Harness direction="UNI" />);

    expect(screen.queryByRole('tab')).toBeNull();
  });

  it('offers both personas once the agent is bi-directional', () => {
    render(<Harness direction="BI" />);

    expect(screen.getByRole('tab', { name: 'outbound' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'inbound' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'outbound' }).getAttribute('aria-selected')).toBe('true');
  });

  /** An inert switcher over a tab the persona does not scope still asserts
   *  the tab has two versions. */
  it('is hidden over a tab the persona does not scope', () => {
    const noop = vi.fn();
    render(
      <DirectionBar direction="BI" side="outbound" scoped={false} onSide={noop} onChange={noop} />,
    );

    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.getByRole('combobox')).toBeTruthy();
  });
});

describe('becoming bi-directional', () => {
  /**
   * The face is enabled if there is none, as a deep copy of the base, so the
   * two sides start identical. Nothing is lost and nothing is asked.
   */
  it('goes straight through with no confirmation', async () => {
    const onChange = vi.fn().mockResolvedValue(undefined);

    render(<Harness direction="UNI" onChange={onChange} />);
    await choose('BI');

    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(onChange).toHaveBeenCalledWith('BI', undefined));
  });

  it('reports a failure rather than leaving the dropdown looking changed', async () => {
    const onChange = vi
      .fn()
      .mockRejectedValueOnce(new ApiError('UPSTREAM_ERROR', 'The platform is down.', 502));

    render(<Harness direction="UNI" onChange={onChange} />);
    await choose('BI');

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  /**
   * The platform builds the whole inbound face as a deep copy, and that takes
   * long enough that a dropdown which merely went grey was reported as the
   * screen not responding. So the wait is said, in place of the helper, for
   * exactly as long as it lasts.
   */
  it('says what it is doing for as long as the move takes', async () => {
    const move = deferred();
    render(<Harness direction="UNI" onChange={vi.fn(() => move.promise)} />);
    await choose('BI');

    const status = screen.getByRole('status');
    expect(status.textContent).toMatch(/making this agent bi-directional/i);
    expect(status.textContent).toMatch(/setting up its inbound side/i);
    expect(status.textContent).toMatch(/up to a minute/i);
    expect(modeSelect().getAttribute('aria-busy')).toBe('true');
    expect((modeSelect() as HTMLSelectElement).disabled).toBe(true);
    // In place of the helper, not beside it: one sentence under the control.
    expect(screen.queryByText(HELPER)).toBeNull();

    await act(async () => {
      move.resolve();
    });

    expect(screen.queryByRole('status')).toBeNull();
    expect(modeSelect().hasAttribute('aria-busy')).toBe(false);
    expect((modeSelect() as HTMLSelectElement).disabled).toBe(false);
    expect(screen.getByText(HELPER)).toBeTruthy();
  });

  it('stops saying so when the move fails', async () => {
    const move = deferred();
    render(<Harness direction="UNI" onChange={vi.fn(() => move.promise)} />);
    await choose('BI');
    expect(screen.getByRole('status')).toBeTruthy();

    await act(async () => {
      move.reject(new ApiError('UPSTREAM_ERROR', 'The platform is down.', 502));
    });

    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(modeSelect().hasAttribute('aria-busy')).toBe(false);
  });
});

describe('becoming uni-directional', () => {
  /**
   * The one move that loses something: one configuration is kept and the
   * other is overwritten by it. On 21 Sep a confirm that warned in general
   * terms overwrote a completely different inbound persona, so the dialog now
   * shows exactly what each choice replaces — read from the backend's preview —
   * and, when the two sides differ, chooses nothing on the reader's behalf.
   */
  const keepOutbound = () =>
    screen.getByRole('radio', { name: /keep the outbound persona/i }) as HTMLInputElement;
  const keepInbound = () =>
    screen.getByRole('radio', { name: /keep the inbound persona/i }) as HTMLInputElement;

  async function pick(which: 'outbound' | 'inbound') {
    await act(async () => {
      fireEvent.click(which === 'outbound' ? keepOutbound() : keepInbound());
    });
  }

  async function press() {
    await act(async () => {
      fireEvent.click(confirmButton());
    });
  }

  async function openDialog(props: Partial<Parameters<typeof Harness>[0]> = {}) {
    render(<Harness direction="BI" loadPreview={props.loadPreview ?? previewOf(DIFFERENT)} {...props} />);
    await choose('UNI');
  }

  describe('while the move is in flight', () => {
    /**
     * The dialog's own button spins, but the dialog is what the reader is
     * looking at and the bar sits behind it: both say what is happening, and
     * the bar keeps saying it if the dialog is the thing that closes first.
     */
    it('says what it is doing in the dialog and under the control', async () => {
      const move = deferred();
      await openDialog({ onChange: vi.fn(() => move.promise), loadPreview: previewOf(IDENTICAL) });
      await screen.findByText(/both sides are the same/i);
      await press();

      const saying = screen
        .getAllByRole('status')
        .filter((status) => /making this agent uni-directional/i.test(status.textContent ?? ''));
      expect(saying).toHaveLength(2);
      expect(within(screen.getByRole('dialog')).getByRole('status')).toBeTruthy();
      expect(modeSelect().getAttribute('aria-busy')).toBe('true');

      await act(async () => {
        move.resolve();
      });

      expect(screen.queryByText(/making this agent uni-directional/i)).toBeNull();
      expect(modeSelect().hasAttribute('aria-busy')).toBe(false);
    });
  });

  describe('while the preview loads', () => {
    it('says it is checking and offers nothing to confirm', async () => {
      await openDialog({ loadPreview: () => new Promise(() => {}) });

      const dialog = screen.getByRole('dialog');
      expect(dialog.textContent).toMatch(/checking what will change/i);
      expect(screen.queryByRole('radio')).toBeNull();
      expect((confirmButton() as HTMLButtonElement).disabled).toBe(true);
    });

    it('asks for the preview once, on open', async () => {
      const loadPreview = previewOf(DIFFERENT);
      await openDialog({ loadPreview });

      await screen.findAllByRole('radio');
      expect(loadPreview).toHaveBeenCalledTimes(1);
    });
  });

  describe('when both sides are the same', () => {
    it('says nothing is lost and offers no choice', async () => {
      await openDialog({ loadPreview: previewOf(IDENTICAL) });

      expect(await screen.findByText(/both sides are the same, so nothing is lost/i)).toBeTruthy();
      expect(screen.queryByRole('radio')).toBeNull();
      expect((confirmButton() as HTMLButtonElement).disabled).toBe(false);
    });

    it('keeps the outbound persona with its fingerprint', async () => {
      const onChange = vi.fn().mockResolvedValue({ direction: 'UNI', kept: 'outbound' });
      await openDialog({ onChange, loadPreview: previewOf(IDENTICAL) });
      await screen.findByText(/both sides are the same/i);
      await press();

      await waitFor(() =>
        expect(onChange).toHaveBeenCalledWith('UNI', true, 'outbound', 'same-out'),
      );
    });
  });

  describe('when the two sides differ', () => {
    it('selects nothing and will not confirm until a persona is picked', async () => {
      const onChange = vi.fn().mockResolvedValue(undefined);
      await openDialog({ onChange });

      await screen.findAllByRole('radio');
      expect(keepOutbound().checked).toBe(false);
      expect(keepInbound().checked).toBe(false);
      expect((confirmButton() as HTMLButtonElement).disabled).toBe(true);

      await pick('inbound');
      expect((confirmButton() as HTMLButtonElement).disabled).toBe(false);
      expect(onChange).not.toHaveBeenCalled();
    });

    it('names the side each choice replaces', async () => {
      await openDialog();
      await screen.findAllByRole('radio');

      const outbound = within(optionOf(keepOutbound()));
      const inbound = within(optionOf(keepInbound()));
      expect(outbound.getByText('The inbound setup below will be replaced.')).toBeTruthy();
      expect(inbound.getByText('The outbound setup below will be replaced.')).toBeTruthy();
    });

    it('lists each field it replaces, from what it is to what it becomes', async () => {
      await openDialog();
      await screen.findAllByRole('radio');

      const outbound = within(optionOf(keepOutbound()));
      const prompt = outbound.getByText('System prompt').closest('li') as HTMLElement;
      expect(prompt.textContent).toContain('Answer the support line.');
      expect(prompt.textContent).toContain('Sell the upgrade.');
      // current → incoming, in that order.
      expect(prompt.textContent!.indexOf('Answer the support line.')).toBeLessThan(
        prompt.textContent!.indexOf('Sell the upgrade.'),
      );
      expect(outbound.getByText('Greeting')).toBeTruthy();

      const inbound = within(optionOf(keepInbound()));
      expect(inbound.queryByText('Greeting')).toBeNull();
    });

    it('lists the actions each choice removes, adds and changes, with their stage', async () => {
      await openDialog();
      await screen.findAllByRole('radio');

      const outbound = optionOf(keepOutbound());
      expect(within(outbound).getByText(/removed/i).closest('li')?.textContent).toMatch(
        /before the call.*look up ticket/i,
      );

      const inbound = optionOf(keepInbound());
      expect(within(inbound).getByText(/^added/i).closest('li')?.textContent).toMatch(
        /after the call.*log ticket/i,
      );
      expect(within(inbound).getByText(/^changed/i).closest('li')?.textContent).toMatch(
        /before the call.*fetch customer/i,
      );
    });

    it('says so when a choice replaces no actions', async () => {
      const noActions = {
        ...DIFFERENT,
        keep_outbound: {
          ...DIFFERENT.keep_outbound,
          actions: { removed: [], added: [], changed: [] },
        },
      };
      await openDialog({ loadPreview: previewOf(noActions) });
      await screen.findAllByRole('radio');

      expect(within(optionOf(keepOutbound())).getByText(/no actions change/i)).toBeTruthy();
    });

    it('clamps a long value and lets it be read whole', async () => {
      const long = 'x'.repeat(300);
      const wordy = {
        ...DIFFERENT,
        keep_outbound: {
          ...DIFFERENT.keep_outbound,
          fields: [{ field: 'prompt', label: 'System prompt', current: long, incoming: 'Short.' }],
        },
      };
      await openDialog({ loadPreview: previewOf(wordy) });
      await screen.findAllByRole('radio');

      const option = within(optionOf(keepOutbound()));
      expect(option.queryByText(long)).toBeNull();
      await act(async () => {
        fireEvent.click(option.getByRole('button', { name: /show all/i }));
      });
      expect(option.getByText(long)).toBeTruthy();
    });

    it.each([
      ['outbound', 'fp-out'],
      ['inbound', 'fp-in'],
    ] as const)('sends keep: %s with that side’s fingerprint', async (which, fingerprint) => {
      const onChange = vi.fn().mockResolvedValue({ direction: 'UNI', kept: which });
      await openDialog({ onChange });
      await screen.findAllByRole('radio');
      await pick(which);
      await press();

      await waitFor(() => expect(onChange).toHaveBeenCalledWith('UNI', true, which, fingerprint));
      expect(onChange).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });
  });

  it('abandons the move when the dialog is dismissed', async () => {
    const onChange = vi.fn().mockResolvedValue(undefined);
    await openDialog({ onChange });
    await screen.findAllByRole('radio');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    });

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  describe('a preview that no longer holds', () => {
    /**
     * The agent was edited between opening the dialog and pressing Confirm, so
     * what the reader chose against is no longer what would be replaced. The
     * fresh preview arrives with the refusal; the choice is cleared, because a
     * choice made against a different list is not a choice about this one.
     */
    it.each([
      ['DIRECTION_PREVIEW_STALE', /the agent changed while this was open; review again/i],
      ['OVERWRITE_CONFIRM_REQUIRED', /review what will be replaced/i],
    ])('%s swaps in the fresh preview and clears the choice', async (code, message) => {
      const fresh = {
        ...DIFFERENT,
        keep_outbound: {
          ...DIFFERENT.keep_outbound,
          fingerprint: 'fp-out-2',
          fields: [
            { field: 'prompt', label: 'System prompt', current: 'Edited just now.', incoming: 'Sell the upgrade.' },
          ],
        },
      };
      const onChange = vi
        .fn()
        .mockRejectedValueOnce(new ApiError(code, 'Refused.', 409, fresh))
        .mockResolvedValueOnce({ direction: 'UNI', kept: 'outbound' });
      await openDialog({ onChange });
      await screen.findAllByRole('radio');
      await pick('outbound');
      await press();

      expect(await screen.findByText(message)).toBeTruthy();
      expect(screen.getByRole('dialog')).toBeTruthy();
      expect(screen.getByText('Edited just now.')).toBeTruthy();
      expect(keepOutbound().checked).toBe(false);
      expect((confirmButton() as HTMLButtonElement).disabled).toBe(true);

      await pick('outbound');
      await press();
      await waitFor(() =>
        expect(onChange).toHaveBeenLastCalledWith('UNI', true, 'outbound', 'fp-out-2'),
      );
    });

    /**
     * A dialog that opened with nothing to compare — a backend that cannot
     * preview, or a face staff turned off upstream — can still be answered
     * with one of these when the backend's view has moved on since. The fresh
     * preview is adopted the same way: the reader is shown what would be
     * replaced and chooses, rather than being handed the raw refusal.
     */
    it.each([
      ['a backend that cannot preview', null],
      ['an agent with no inbound setup', 'no-inbound' as const],
    ])('adopts the preview a refusal carries when the dialog opened on %s', async (_, answer) => {
      const onChange = vi
        .fn()
        .mockRejectedValueOnce(
          new ApiError('OVERWRITE_CONFIRM_REQUIRED', 'Choose which persona to keep.', 409, DIFFERENT),
        )
        .mockResolvedValueOnce({ direction: 'UNI', kept: 'inbound' });
      await openDialog({ onChange, loadPreview: vi.fn().mockResolvedValue(answer) });
      await waitFor(() => expect(screen.queryByText(/checking what will change/i)).toBeNull());
      await press();

      expect(await screen.findByText(/review what will be replaced/i)).toBeTruthy();
      expect(screen.getByRole('dialog')).toBeTruthy();
      expect(keepOutbound().checked).toBe(false);
      expect(keepInbound().checked).toBe(false);
      expect((confirmButton() as HTMLButtonElement).disabled).toBe(true);

      await pick('inbound');
      await press();
      await waitFor(() => expect(onChange).toHaveBeenLastCalledWith('UNI', true, 'inbound', 'fp-in'));
    });

    it('adopts a DIRECTION_PREVIEW_STALE preview on the no-inbound path too', async () => {
      const onChange = vi
        .fn()
        .mockRejectedValueOnce(new ApiError('DIRECTION_PREVIEW_STALE', 'Stale.', 409, DIFFERENT));
      await openDialog({ onChange, loadPreview: vi.fn().mockResolvedValue('no-inbound') });
      await screen.findByText(/no inbound setup to replace/i);
      await press();

      expect(await screen.findByText(/the agent changed while this was open/i)).toBeTruthy();
      expect(await screen.findAllByRole('radio')).toHaveLength(2);
      expect(keepOutbound().checked).toBe(false);
    });

    it('reads the preview again when the refusal carries none it can read', async () => {
      const loadPreview = vi
        .fn()
        .mockResolvedValueOnce(DIFFERENT)
        .mockResolvedValueOnce({
          ...DIFFERENT,
          keep_inbound: { ...DIFFERENT.keep_inbound, fingerprint: 'fp-in-2' },
        });
      const onChange = vi
        .fn()
        .mockRejectedValueOnce(new ApiError('DIRECTION_PREVIEW_STALE', 'Stale.', 409, { nope: 1 }));
      await openDialog({ onChange, loadPreview });
      await screen.findAllByRole('radio');
      await pick('inbound');
      await press();

      await waitFor(() => expect(loadPreview).toHaveBeenCalledTimes(2));
      expect(keepInbound().checked).toBe(false);
    });
  });

  /**
   * Each of these is the backend's own sentence, and the reader's next step
   * is in the dialog: pick the other persona, or look at what moved. So the
   * dialog stays open and says it verbatim.
   */
  it.each([
    [
      'the current setup could not be saved first',
      new ApiError(
        'SNAPSHOT_FAILED',
        'Nothing was changed: the current setup could not be saved first.',
        502,
      ),
      /nothing was changed: the current setup could not be saved first/i,
    ],
    [
      'keeping the inbound persona is not available yet',
      new ApiError(
        'KEEP_INBOUND_UNAVAILABLE',
        'Keeping the inbound persona is not available yet. Keep the outbound persona instead.',
        501,
      ),
      /keeping the inbound persona is not available yet/i,
    ],
    [
      'the face cannot be read',
      new ApiError('KEEP_INBOUND_UNREADABLE', 'The inbound persona came back empty.', 422),
      /inbound persona came back empty/i,
    ],
    [
      'the move half landed',
      new ApiError(
        'KEEP_INBOUND_PARTIAL',
        'The outbound setup was changed but not completed. Restore the outbound setup saved just now.',
        502,
      ),
      /restore the outbound setup saved just now/i,
    ],
    [
      'the move failed and was rolled back',
      new ApiError(
        'KEEP_INBOUND_FAILED',
        'Nothing was changed: the inbound persona could not be copied over the outbound one.',
        502,
      ),
      /nothing was changed: the inbound persona could not be copied/i,
    ],
    [
      'the platform refused some inbound fields',
      new ApiError(
        'KEEP_INBOUND_FIELDS_REFUSED',
        'Nothing was changed: the voice platform refused System prompt, Greeting.',
        422,
        { fields: ['System prompt', 'Greeting'] },
      ),
      /nothing was changed: the voice platform refused system prompt, greeting/i,
    ],
    [
      'the inbound persona is empty',
      new ApiError('KEEP_INBOUND_EMPTY', 'The inbound persona has no prompt to keep.', 422),
      /the inbound persona has no prompt to keep/i,
    ],
  ])('keeps the dialog open with the message when %s', async (_, err, message) => {
    const onChange = vi.fn().mockRejectedValue(err);
    await openDialog({ onChange });
    await screen.findAllByRole('radio');
    await pick('inbound');
    await press();

    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
    // Still answerable: the reader can switch to the outbound persona and go.
    expect(keepInbound().checked).toBe(true);
    await pick('outbound');
    expect(keepOutbound().checked).toBe(true);
  });

  /** A second pick mid-request would say one persona while the other is being
   *  written, so the choice is frozen until the answer arrives. */
  it('freezes the choice while the move is in flight', async () => {
    let answer: (value: unknown) => void = () => {};
    const onChange = vi.fn().mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    await openDialog({ onChange });
    await screen.findAllByRole('radio');
    await pick('inbound');
    await press();

    expect(keepOutbound().disabled).toBe(true);
    expect(keepInbound().disabled).toBe(true);

    await act(async () => {
      answer({ direction: 'UNI', kept: 'inbound' });
    });
  });

  it('reports a refusal once, without asking again', async () => {
    const onChange = vi
      .fn()
      .mockRejectedValue(new ApiError('DIRECTION_CHANGED', 'Somebody else changed it.', 409));
    await openDialog({ onChange });
    await screen.findAllByRole('radio');
    await pick('outbound');
    await press();

    expect(await screen.findByText(/somebody else changed it/i)).toBeTruthy();
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
  });

  describe('a preview that could not be read', () => {
    it('says so, offers another try, and will not confirm blind', async () => {
      const loadPreview = vi
        .fn()
        .mockRejectedValueOnce(new ApiError('UPSTREAM_ERROR', 'down', 502))
        .mockResolvedValueOnce(DIFFERENT);
      await openDialog({ loadPreview });

      expect(await screen.findByText(/could not check what will change/i)).toBeTruthy();
      expect((confirmButton() as HTMLButtonElement).disabled).toBe(true);
      expect(screen.queryByRole('radio')).toBeNull();

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /try again/i }));
      });
      expect(await screen.findAllByRole('radio')).toHaveLength(2);
    });
  });

  describe('a bi-directional agent with no inbound setup to replace', () => {
    /**
     * Staff can turn a face off upstream while the column still says BI. The
     * preview then has no second side to compare and the move overwrites
     * nothing, so there is nothing to choose — and a dialog that waited for a
     * preview would never let the reader leave BI at all.
     */
    it('says nothing is replaced and keeps the outbound persona with no fingerprint', async () => {
      const onChange = vi.fn().mockResolvedValue({ direction: 'UNI' });
      await openDialog({ onChange, loadPreview: vi.fn().mockResolvedValue('no-inbound') });

      expect(await screen.findByText(/no inbound setup to replace/i)).toBeTruthy();
      expect(screen.queryByRole('radio')).toBeNull();
      await press();

      await waitFor(() => expect(onChange).toHaveBeenCalledWith('UNI', true, 'outbound'));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });
  });

  describe('a backend that cannot preview', () => {
    /**
     * The dashboard deploys ahead of the backend. A 404 on the preview route
     * means the backend cannot say what will change, so it cannot be asked to
     * keep the inbound persona safely either: the choice is withdrawn and the
     * general warning comes back, saying plainly that it is general.
     */
    it('does not offer the inbound persona and says it cannot show what changes', async () => {
      await openDialog({ loadPreview: vi.fn().mockResolvedValue(null) });

      expect(await screen.findByText(/cannot show exactly what will change/i)).toBeTruthy();
      const dialog = screen.getByRole('dialog');
      expect(dialog.textContent).toMatch(/inbound persona is replaced/i);
      expect(screen.queryByRole('radio', { name: /keep the inbound persona/i })).toBeNull();
      expect(dialog.textContent).not.toMatch(/keep the inbound persona/i);
    });

    it('keeps the outbound persona, with no fingerprint to send', async () => {
      const onChange = vi.fn().mockResolvedValue({ direction: 'UNI' });
      await openDialog({ onChange, loadPreview: vi.fn().mockResolvedValue(null) });
      await screen.findByText(/cannot show exactly what will change/i);
      await press();

      await waitFor(() => expect(onChange).toHaveBeenCalledWith('UNI', true, 'outbound'));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(screen.queryByText(/this backend kept/i)).toBeNull();
    });

    it('treats a bar given no preview at all the same way', async () => {
      render(<Harness direction="BI" />);
      await choose('UNI');

      expect(await screen.findByText(/cannot show exactly what will change/i)).toBeTruthy();
      expect(screen.queryByRole('radio', { name: /keep the inbound persona/i })).toBeNull();
    });
  });

  /**
   * A backend that ignores `keep` always keeps the outbound persona. The move
   * succeeded, so it is not an error — but the reader asked for the other one
   * and must be told.
   */
  it('says the outbound persona was kept when a backend that ignores keep answers', async () => {
    const onChange = vi.fn().mockResolvedValue({ direction: 'UNI' });
    await openDialog({ onChange });
    await screen.findAllByRole('radio');
    await pick('inbound');
    await press();

    expect(await screen.findByText('This backend kept the outbound persona.')).toBeTruthy();
  });

  it('says nothing of the kind when the backend kept what was asked', async () => {
    const onChange = vi.fn().mockResolvedValue({ direction: 'UNI', kept: 'inbound' });
    await openDialog({ onChange });
    await screen.findAllByRole('radio');
    await pick('inbound');
    await press();

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByText(/this backend kept/i)).toBeNull();
  });

  it('shows the actions notice when the inbound actions did not follow', async () => {
    const onChange = vi.fn().mockResolvedValue({
      direction: 'UNI',
      kept: 'outbound',
      inboundActionsSynced: false,
      inboundActionsError: 'The platform refused the copy.',
    });
    await openDialog({ onChange });
    await screen.findAllByRole('radio');
    await pick('outbound');
    await press();

    expect(
      await screen.findByText(
        'Saved, but the inbound copy was not updated: The platform refused the copy. ' +
          'The next successful change tries again.',
      ),
    ).toBeTruthy();
  });

  it('shows no actions notice when they followed', async () => {
    const onChange = vi.fn().mockResolvedValue({
      direction: 'UNI',
      kept: 'outbound',
      inboundActionsSynced: true,
    });
    await openDialog({ onChange });
    await screen.findAllByRole('radio');
    await pick('outbound');
    await press();

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByText(/inbound copy was not updated/i)).toBeNull();
  });

  /** A read that answers after the dialog it was for has closed must not land
   *  in the next one: its fingerprint names a state that may have moved. */
  it('drops a preview that answers after its dialog closed', async () => {
    let answerLate: (value: DirectionPreview) => void = () => {};
    const late = { ...DIFFERENT, keep_outbound: { ...DIFFERENT.keep_outbound, fingerprint: 'fp-late' } };
    const loadPreview = vi
      .fn()
      .mockImplementationOnce(() => new Promise<DirectionPreview>((resolve) => (answerLate = resolve)))
      .mockResolvedValueOnce(DIFFERENT);
    const onChange = vi.fn().mockResolvedValue({ direction: 'UNI', kept: 'outbound' });
    await openDialog({ onChange, loadPreview });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    });
    await choose('UNI');
    await screen.findAllByRole('radio');

    await act(async () => {
      answerLate(late);
    });
    await pick('outbound');
    await press();

    await waitFor(() => expect(onChange).toHaveBeenCalledWith('UNI', true, 'outbound', 'fp-out'));
  });

  it('asks afresh each time the dialog opens', async () => {
    const loadPreview = previewOf(DIFFERENT);
    await openDialog({ loadPreview });
    await screen.findAllByRole('radio');
    await pick('inbound');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    });
    await choose('UNI');

    await screen.findAllByRole('radio');
    expect(loadPreview).toHaveBeenCalledTimes(2);
    expect(keepInbound().checked).toBe(false);
  });
});

describe('the copy button', () => {
  /**
   * The bar only DRAWS the button; the page decides whether there is anything
   * to copy and what the label says. What the bar owns is the same rule the
   * switcher keeps: on a uni-directional agent there is no second persona, and
   * over an unscoped tab there is nothing per-persona to copy.
   */
  const copy = { label: 'Copy outbound instructions', onCopy: vi.fn() };
  const noop = vi.fn();

  it('sits beside the switcher on a bi-directional agent', () => {
    render(
      <DirectionBar direction="BI" side="inbound" copy={copy} onSide={noop} onChange={noop} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Copy outbound instructions' }));
    expect(copy.onCopy).toHaveBeenCalledTimes(1);
  });

  /** The page holds it while a persona is being rewritten: copying into a
   *  form that is about to be re-read would be wiped with nothing said. */
  it('is held while the bar is disabled', () => {
    render(
      <DirectionBar
        direction="BI"
        side="inbound"
        copy={copy}
        onSide={noop}
        onChange={noop}
        disabled
      />,
    );

    expect(
      (screen.getByRole('button', { name: 'Copy outbound instructions' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it('is absent over a tab the persona does not scope', () => {
    render(
      <DirectionBar
        direction="BI"
        side="inbound"
        scoped={false}
        copy={copy}
        onSide={noop}
        onChange={noop}
      />,
    );

    expect(screen.queryByRole('button', { name: /copy/i })).toBeNull();
  });

  it('is absent on a uni-directional agent even when offered', () => {
    render(
      <DirectionBar direction="UNI" side="outbound" copy={copy} onSide={noop} onChange={noop} />,
    );

    expect(screen.queryByRole('button', { name: /copy/i })).toBeNull();
  });
});

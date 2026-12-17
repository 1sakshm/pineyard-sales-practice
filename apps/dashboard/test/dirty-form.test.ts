import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useDirtyForm } from '@/components/agents/use-dirty-form';

/**
 * The rule this hook exists to enforce: **dirtiness is computed against the
 * loaded value, never tracked with a flag.** A flag left Save armed after a
 * change was typed and deleted, which teaches people to ignore it.
 */

describe('useDirtyForm', () => {
  it('starts clean', () => {
    const { result } = renderHook(() => useDirtyForm({ name: 'Reception', prompt: 'Hi' }));

    expect(result.current.dirty).toBe(false);
    expect(result.current.patch()).toEqual({});
  });

  it('becomes dirty on a change', () => {
    const { result } = renderHook(() => useDirtyForm({ name: 'Reception', prompt: 'Hi' }));

    act(() => result.current.set('name', 'Front desk'));

    expect(result.current.dirty).toBe(true);
    expect(result.current.values.name).toBe('Front desk');
  });

  it('becomes clean again when the change is undone', () => {
    const { result } = renderHook(() => useDirtyForm({ name: 'Reception', prompt: 'Hi' }));

    act(() => result.current.set('name', 'Front desk'));
    act(() => result.current.set('name', 'Reception'));

    // A flag would still say dirty here, and Save would stay armed with
    // nothing to save.
    expect(result.current.dirty).toBe(false);
  });

  it('patches only the keys that actually changed', () => {
    const { result } = renderHook(() =>
      useDirtyForm({ name: 'Reception', prompt: 'Hi', recording: false }),
    );

    act(() => result.current.set('prompt', 'Hello there'));

    // Sending the whole form would make every save a full overwrite, and two
    // people editing different fields a lost update.
    expect(result.current.patch()).toEqual({ prompt: 'Hello there' });
  });

  it('treats a null and an empty string as different values', () => {
    const { result } = renderHook(() => useDirtyForm({ message: null as string | null }));

    act(() => result.current.set('message', ''));

    expect(result.current.dirty).toBe(true);
    expect(result.current.patch()).toEqual({ message: '' });
  });

  it('compares array values by content, not identity', () => {
    const { result } = renderHook(() => useDirtyForm({ languages: ['en'] }));

    act(() => result.current.set('languages', ['en']));

    expect(result.current.dirty).toBe(false);
  });

  it('re-baselines on reset, so a saved form is clean against what was saved', () => {
    const { result } = renderHook(() => useDirtyForm({ name: 'Reception' }));

    act(() => result.current.set('name', 'Front desk'));
    act(() => result.current.reset({ name: 'Front desk' }));

    expect(result.current.dirty).toBe(false);
    expect(result.current.values.name).toBe('Front desk');
  });

  it('discards edits when reset is given a different value', () => {
    const { result } = renderHook(() => useDirtyForm({ name: 'Reception' }));

    act(() => result.current.set('name', 'Front desk'));
    act(() => result.current.reset({ name: 'Renamed elsewhere' }));

    expect(result.current.values.name).toBe('Renamed elsewhere');
    expect(result.current.dirty).toBe(false);
  });
});

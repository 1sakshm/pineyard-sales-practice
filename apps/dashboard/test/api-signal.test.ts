import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

vi.mock('@clerk/nextjs', () => ({ useAuth: () => ({ getToken: async () => 'token' }) }));

const { ApiError, useApi } = await import('@/lib/api');

/**
 * `useApi`'s optional `signal`, which is the one request option that can make
 * the hook lie about what happened.
 *
 * Every other failure `useApi` catches is a fact about the network or the
 * backend, and it dresses each one in a sentence a surface can render. A
 * caller's own abort is neither: the caller asked for it, one line earlier,
 * and a surface that renders every rejection would paint "Could not reach the
 * API" onto a request it cancelled itself. The two tests here pin the two
 * halves of getting that right — the abort comes back raw, and composing it
 * with the timeout does not lose the timeout.
 */

/**
 * A `fetch` that never answers, and rejects the way the platform's does when
 * whichever signal it was handed aborts — with that signal's own reason, so a
 * timeout is a `TimeoutError` and a caller's abort is an `AbortError`.
 */
function hangingFetch() {
  return vi.fn((_input: unknown, init?: { signal?: AbortSignal }) => {
    return new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (!signal) return;
      if (signal.aborted) {
        reject(signal.reason);

        return;
      }
      signal.addEventListener('abort', () => reject(signal.reason));
    });
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a request the caller aborts', () => {
  /**
   * Raw, not wrapped.
   *
   * Wrapped in `ApiError('NETWORK_ERROR')` it is indistinguishable from the
   * backend being unreachable — and the callers that pass a signal are
   * exactly the ones that abort routinely: an effect whose subject changed, a
   * dialog that closed. Every one of them would have to learn to tell an
   * abort it caused from an outage it did not, off a sentence that says the
   * same thing for both.
   */
  it('rejects with the abort itself, never as a network failure', async () => {
    vi.stubGlobal('fetch', hangingFetch());

    const { result } = renderHook(() => useApi());
    const controller = new AbortController();
    const pending = result.current('/api/thing', { signal: controller.signal });

    // After the token await, so the request is genuinely on the wire.
    await Promise.resolve();
    controller.abort();

    await expect(pending).rejects.toBeInstanceOf(DOMException);
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await expect(pending).rejects.not.toBeInstanceOf(ApiError);
  });
});

describe('a request that carries a signal and hangs', () => {
  /**
   * The caller's signal is combined with the timeout, not substituted for it.
   *
   * A caller that wants to cancel is not thereby asking to wait forever, and
   * `TIMEOUT_MS` exists because a stalled connection with no deadline left
   * the surfaces that block on a request — the confirmation dialog, which
   * refuses Escape mid-flight — with a reload as the only way out.
   *
   * It also pins which signal the rethrow above consults: the caller's, not
   * the composed one. Read off the composed signal, a timeout would look like
   * an abort the caller asked for and come back as a bare `TimeoutError` that
   * no surface has a sentence for.
   */
  it('still times out, and says so as a fact about the request', async () => {
    vi.useFakeTimers();
    const fetched = hangingFetch();
    vi.stubGlobal('fetch', fetched);

    const { result } = renderHook(() => useApi());
    // Never aborted: the only thing that can end this request is the deadline.
    const controller = new AbortController();
    const pending = result.current('/api/thing', { signal: controller.signal });

    const settled = expect(pending).rejects.toMatchObject({
      code: 'TIMEOUT',
      message: expect.stringContaining('took too long'),
    });

    await vi.advanceTimersByTimeAsync(20_001);
    await settled;
    await expect(pending).rejects.toBeInstanceOf(ApiError);

    // Composed, not substituted: handing the caller's signal straight to
    // `fetch` would satisfy the abort test above and quietly drop the
    // deadline, which is the failure this assertion is here to catch.
    expect(fetched.mock.calls[0]?.[1]?.signal).not.toBe(controller.signal);
  });
});

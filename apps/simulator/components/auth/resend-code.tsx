'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export const RESEND_COOLDOWN_SECS = 30;

/**
 * Seconds left before another code may be sent. Counted against the wall
 * clock, not by decrementing, so a background tab that throttles timers still
 * shows the right number when it comes back.
 */
export function useCooldown(secs: number = RESEND_COOLDOWN_SECS) {
  const [until, setUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (until === null) return;
    const tick = () => {
      const t = Date.now();
      setNow(t);
      if (t >= until) setUntil(null);
    };
    tick();
    const id = setInterval(tick, 500);
    return () => clearInterval(id);
  }, [until]);

  const start = useCallback(() => {
    const t = Date.now();
    setNow(t);
    setUntil(t + secs * 1000);
  }, [secs]);

  const left = until === null ? 0 : Math.max(0, Math.ceil((until - now) / 1000));
  return { left, start };
}

/**
 * "Didn't get it? Resend code" with a 30-second cooldown. The parent's
 * `onResend` does the Clerk call; this only paces it and guards double clicks.
 * Start the cooldown with `cooldown.start()` when the first code goes out.
 */
export function ResendCode({
  cooldown,
  onResend,
  disabled,
}: {
  cooldown: { left: number; start: () => void };
  onResend: () => Promise<boolean>;
  disabled?: boolean;
}) {
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const sendingRef = useRef(false);

  const click = async () => {
    if (sendingRef.current || cooldown.left > 0 || disabled) return;
    sendingRef.current = true;
    setSending(true);
    setSent(false);
    try {
      const ok = await onResend();
      if (ok) {
        cooldown.start();
        setSent(true);
      }
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const waiting = cooldown.left > 0;
  return (
    <p className="mt-3 text-center text-[13px] text-[var(--text-muted)]">
      <span aria-live="polite">{sent && waiting ? 'New code sent. ' : null}</span>
      Didn&apos;t get it?{' '}
      <button
        type="button"
        onClick={() => void click()}
        disabled={sending || waiting || disabled}
        className="rounded-sm font-medium text-[var(--text)] underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:font-normal disabled:text-[var(--text-faint)] disabled:no-underline"
      >
        {sending ? 'Sending…' : waiting ? `Resend in ${cooldown.left}s` : 'Resend code'}
      </button>
    </p>
  );
}

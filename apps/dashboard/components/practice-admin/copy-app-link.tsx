'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/primitives';
import { safePracticeAppUrl } from '@/lib/practice/access';
import { usePracticeContext } from './practice-context';

/** The practice app's address for this section, only if it is a plain http(s) URL. */
export function usePracticeAppUrl(): string | null {
  return safePracticeAppUrl(usePracticeContext()?.practiceAppUrl ?? null);
}

/**
 * Copies the practice app's link, so a lead can paste it into the team's
 * WhatsApp group: the invite email is one way in, and the link is what a rep
 * whose invite went to spam asks for. "Copied" is said in words (and to a
 * screen reader) for two seconds. When the clipboard is refused — an
 * insecure origin, a denied permission — the link is shown to copy by hand
 * rather than the button silently doing nothing.
 */
export function CopyAppLinkButton({
  url,
  label = 'Copy practice app link',
  variant = 'secondary',
}: {
  url: string | null;
  label?: string;
  variant?: 'primary' | 'secondary' | 'ghost';
}) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  if (!url) return null;

  const copy = async () => {
    let next: 'copied' | 'failed' = 'copied';
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      next = 'failed';
    }
    setState(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState('idle'), next === 'failed' ? 8000 : 2000);
  };

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <Button variant={variant} type="button" onClick={() => void copy()}>
        {state === 'copied' ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
        {state === 'copied' ? 'Copied' : label}
      </Button>
      <span role="status" className="sr-only">
        {state === 'copied' ? 'Practice app link copied' : ''}
      </span>
      {state === 'failed' ? (
        <span className="text-[12px] text-[var(--text-muted)]">
          Couldn&apos;t copy. The link is <span className="select-all font-mono text-[var(--text)]">{url}</span>
        </span>
      ) : null}
    </span>
  );
}

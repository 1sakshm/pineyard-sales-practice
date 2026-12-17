'use client';

import { useEffect, useRef } from 'react';
import { clamp01 } from '@/lib/audio-level';

/**
 * A simple loudness bar driven by Web Audio. Written straight to the DOM on
 * each animation frame — a React state update sixty times a second is a
 * re-render nobody needs.
 */
export function LevelBar({ getLevel, tone = 'accent' }: { getLevel: () => number; tone?: 'accent' | 'success' }) {
  const fillRef = useRef<HTMLDivElement | null>(null);
  const getLevelRef = useRef(getLevel);

  useEffect(() => {
    getLevelRef.current = getLevel;
  }, [getLevel]);

  useEffect(() => {
    if (typeof requestAnimationFrame === 'undefined') return;
    let frame = 0;
    const draw = () => {
      if (fillRef.current) {
        fillRef.current.style.width = `${Math.round(clamp01(getLevelRef.current()) * 100)}%`;
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <div aria-hidden className="h-2 w-full overflow-hidden rounded-full bg-[var(--chart-track)]">
      <div
        ref={fillRef}
        className={`h-full w-0 rounded-full transition-[width] duration-75 ${tone === 'success' ? 'bg-[var(--success)]' : 'bg-[var(--accent)]'}`}
      />
    </div>
  );
}

'use client';

import { useState } from 'react';
import { FlowField, type Palette8 } from '@/components/ui/flow-tile';
import { VOICE_PALETTES } from './voice-palettes';

/**
 * The ElevenLabs voice tile with its play button. The colour field itself,
 * `FlowField`, moved to components/ui/flow-tile.tsx when the Voice Picker
 * shipped; it is re-exported here so the labs keep their old import path.
 * The play button is inert: the catalogue carries no clip URL.
 */

export { FlowField, type Palette8 };

/** Kept for compatibility; the palettes now live in components/ui/voice-palettes.ts. */
export const HUSKY_STORYTELLER: Palette8 = VOICE_PALETTES['husky-storyteller'].colors;

const NOISE =
  "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='128' height='128'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0.5 0 0 0 0 0.5 0 0 0 0 0.5 0 0 0 1 0'/></filter><rect width='128' height='128' filter='url(%23n)'/></svg>\")";

const SHADOW = '0 0 1px rgba(0,0,0,0.4), 0 1px 1px rgba(0,0,0,0.04), 0 2px 4px rgba(0,0,0,0.04)';

export function FlowTile({
  palette,
  size = 256,
  label,
  grain = true,
}: {
  palette: Palette8;
  size?: number;
  label: string;
  grain?: boolean;
}) {
  const [playing, setPlaying] = useState(false);
  const button = size >= 200 ? 56 : Math.max(28, Math.round(size * 0.22));
  const icon = Math.round(button * 0.36);

  return (
    <div className="group relative" style={{ width: size, height: size }}>
      <button
        type="button"
        aria-label={`${playing ? 'Pause' : 'Play'} ${label} preview`}
        aria-pressed={playing}
        onClick={() => setPlaying((p) => !p)}
        className="absolute inset-0 z-10 cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-1 scale-[0.985] rounded-full border-4 border-[var(--border)] opacity-0 transition duration-200 group-hover:scale-100 group-hover:opacity-100"
      />
      <div className="relative size-full overflow-hidden rounded-full ring-1 ring-inset ring-black/10">
        <FlowField palette={palette} size={size} className="absolute inset-0" speed={playing ? 2.2 : 1} active={playing} />
        {grain ? (
          <div
            aria-hidden="true"
            className="absolute inset-0 mix-blend-overlay opacity-50"
            style={{ backgroundImage: NOISE, backgroundSize: '128px 128px', imageRendering: 'pixelated' }}
          />
        ) : null}
      </div>
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <div
          className="flex items-center justify-center rounded-full bg-white text-[var(--text)] transition-transform group-active:scale-[0.98]"
          style={{ width: button, height: button, boxShadow: SHADOW }}
        >
          {playing ? (
            <svg viewBox="0 0 24 24" width={icon} height={icon} aria-hidden="true">
              <rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" />
              <rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" width={icon} height={icon} aria-hidden="true">
              <path fill="currentColor" d="M9.244 2.368C7.414 1.184 5 2.497 5 4.676v14.648c0 2.18 2.414 3.493 4.244 2.309l11.318-7.324c1.675-1.084 1.675-3.534 0-4.618z" />
            </svg>
          )}
        </div>
      </div>
    </div>
  );
}

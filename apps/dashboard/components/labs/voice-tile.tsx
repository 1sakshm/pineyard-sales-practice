'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import type { AgentState } from '@/components/ui/orb';
// The sphere and its grain live in components/ui/sphere.tsx now, since the
// agents list takes the sphere for rows past the WebGL cap; re-exported so
// the labs keep importing it from here.
import { NOISE, Sphere } from '@/components/ui/sphere';

export { Sphere };

const OrbInner = dynamic(() => import('@/components/ui/orb').then((m) => m.Orb), { ssr: false });
let mountIndex = 0;
/** Staggered mount; see orb-study.tsx for why. */
function Orb(props: React.ComponentProps<typeof OrbInner>) {
  const [index] = useState(() => mountIndex++);
  const [show, setShow] = useState(false);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    // Warm the shared noise texture first; the first Orb to request it cold
    // comes back blank (see the note above).
    import('@react-three/drei').then(({ useTexture }) => {
      useTexture.preload('/orb-perlin-noise.png');
      t = setTimeout(() => setShow(true), 400 + index * 180);
    });
    return () => clearTimeout(t);
  }, [index]);
  return show ? <OrbInner {...props} /> : null;
}

/**
 * A study of the ElevenLabs voice-preview tile: a circle with a soft colour
 * field, the Orb animating behind it, a film-grain overlay in overlay blend,
 * a hover ring, and a white play button in the centre. Their tile uses a
 * blurred photograph for the colour field; this one uses the tinted token
 * pair, so nothing on it is a colour the token block does not own.
 */

export function VoiceTile({
  colors,
  seed,
  size = 256,
  label,
  agentState = null,
  grain = true,
  showPlay = true,
  variant = 'orb',
}: {
  colors: [string, string];
  seed: number;
  size?: number;
  label: string;
  agentState?: AgentState;
  grain?: boolean;
  showPlay?: boolean;
  variant?: 'orb' | 'sphere';
}) {
  const [playing, setPlaying] = useState(false);
  const button = Math.max(28, Math.round(size * 0.22));
  const icon = Math.round(button * 0.36);

  return (
    <div className="group relative" style={{ width: size, height: size }}>
      {showPlay ? <button
        type="button"
        aria-label={`${playing ? 'Pause' : 'Play'} ${label} preview`}
        aria-pressed={playing}
        onClick={() => setPlaying((p) => !p)}
        className="absolute inset-0 z-10 cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2"
      /> : null}
      {/* Hover ring: outside the circle, fades and scales in. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-1 scale-[0.985] rounded-full border-4 border-[var(--border)] opacity-0 transition duration-200 group-hover:scale-100 group-hover:opacity-100"
      />
      <div className="relative size-full overflow-hidden rounded-full ring-1 ring-inset ring-black/10">
        {/* Colour field: two tinted tokens, blurred to a soft wash. */}
        {variant === 'sphere' ? (
          <Sphere colors={colors} size={size} className="absolute inset-0" />
        ) : (
          <div
            className="absolute -inset-4"
            style={{
              background: `radial-gradient(circle at 35% 30%, ${colors[1]}, ${colors[0]} 70%)`,
              filter: 'blur(12px)',
            }}
          />
        )}
        {/* The Orb, animating behind the grain; over a sphere it only moves the light. */}
        <div className={variant === 'sphere' ? 'absolute inset-0 opacity-40 mix-blend-multiply' : 'absolute inset-0'}>
          <Orb
            colors={colors}
            seed={seed}
            agentState={playing ? 'talking' : agentState}
            volumeMode="manual"
            manualInput={0}
            manualOutput={playing ? 0.7 : 0.25}
          />
        </div>
        {grain && variant !== 'sphere' ? (
          <div
            aria-hidden="true"
            className="absolute inset-0 mix-blend-overlay opacity-50"
            style={{ backgroundImage: NOISE, backgroundSize: '128px 128px', imageRendering: 'pixelated' }}
          />
        ) : null}
      </div>
      {/* Play button, centred, white, soft shadow; hidden by the pointer target above. */}
      {showPlay ? <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <div
          className="flex items-center justify-center rounded-full bg-white text-[var(--text)] shadow-[0_0_1px_rgba(0,0,0,0.4),0_1px_1px_rgba(0,0,0,0.04),0_2px_4px_rgba(0,0,0,0.04)] transition-transform group-active:scale-[0.98]"
          style={{ width: button, height: button }}
        >
          {playing ? (
            <svg viewBox="0 0 24 24" width={icon} height={icon} aria-hidden="true">
              <rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" />
              <rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" width={icon} height={icon} aria-hidden="true">
              <path
                fill="currentColor"
                d="M9.244 2.368C7.414 1.184 5 2.497 5 4.676v14.648c0 2.18 2.414 3.493 4.244 2.309l11.318-7.324c1.675-1.084 1.675-3.534 0-4.618z"
              />
            </svg>
          )}
        </div>
      </div> : null}
    </div>
  );
}

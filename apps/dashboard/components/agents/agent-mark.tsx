'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import { Sphere } from '@/components/ui/sphere';

/**
 * P1: the 22px mark before an agent's name in the list. The idle Orb
 * (ElevenLabs UI, vendored) with its manual volumes at zero, coloured by a
 * free hue from the agent id, so two agents never share a mark.
 *
 * Decision recorded in docs/plans/2026-09-02-dashboard-component-wave-design.md;
 * the approved composition is the agents surface lab
 * (components/labs/surfaces/agents.tsx).
 */

/** Live WebGL marks stop here; Chrome drops contexts past 16 per page, and strict mode doubles them. */
export const ORB_ROWS = 12;

/* ------------------------------------------------------------------------ */
/* Colour                                                                     */
/* ------------------------------------------------------------------------ */

/**
 * RECORDED EXCEPTION to the token block (CLAUDE.md, "Theme: light only"):
 * the mark's hue comes from the agent id, not from `app/globals.css`, because
 * the point of the mark is that every agent gets a colour of its own and the
 * token block owns far fewer than a workspace has agents. The lightness and
 * saturation are fixed; only the hue varies. Nothing else in the list may
 * take a colour from here.
 */
export function hueOf(id: string): number {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
}

/** The pale pair the Orb shader takes; it darkens what it is given. */
export function orbColors(id: string): [string, string] {
  const h = hueOf(id) % 360;
  return [`hsl(${h}, 55%, 70%)`, `hsl(${h}, 65%, 88%)`];
}

/** The deeper pair the CSS sphere takes, since it carries colour itself. */
export function sphereColors(id: string): [string, string] {
  const h = hueOf(id) % 360;
  return [`hsl(${h}, 55%, 42%)`, `hsl(${h}, 60%, 70%)`];
}

/* ------------------------------------------------------------------------ */
/* The Orb, preloaded and staggered                                           */
/* ------------------------------------------------------------------------ */

const Orb = dynamic(() => import('@/components/ui/orb').then((m) => m.Orb), { ssr: false });

const NOISE_TEXTURE = '/orb-perlin-noise.png';

let warm: Promise<void> | null = null;

/**
 * Several Orbs mounting in the same tick race the shared noise-texture load:
 * the ones that suspend on the first request come back blank. The texture is
 * preloaded once per page and the mounts staggered 180ms apart, exactly as
 * the lab (and components/labs/orb-study.tsx) does.
 */
function warmTexture(): Promise<void> {
  warm ??= import('@react-three/drei').then(({ useTexture }) => {
    useTexture.preload(NOISE_TEXTURE);
  });
  return warm;
}

function StaggeredOrb({ id, index }: { id: string; index: number }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    warmTexture().then(() => {
      if (gone) return;
      t = setTimeout(() => setShow(true), 400 + index * 180);
    });
    return () => {
      gone = true;
      clearTimeout(t);
    };
  }, [index]);
  if (!show) return null;
  return (
    <Orb
      colors={orbColors(id)}
      seed={hueOf(id)}
      agentState={null}
      volumeMode="manual"
      manualInput={0}
      manualOutput={0}
    />
  );
}

/* ------------------------------------------------------------------------ */
/* Motion preference                                                          */
/* ------------------------------------------------------------------------ */

/**
 * null until the preference has been read on the client. The sphere is drawn
 * until then, so no WebGL context is ever requested — on the server, on the
 * first paint, or for a reader who asked for reduced motion.
 */
function useReducedMotion(): boolean | null {
  const [reduced, setReduced] = useState<boolean | null>(null);
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const apply = () => setReduced(mq?.matches ?? false);
    apply();
    mq?.addEventListener?.('change', apply);
    return () => mq?.removeEventListener?.('change', apply);
  }, []);
  return reduced;
}

/* ------------------------------------------------------------------------ */
/* The mark                                                                   */
/* ------------------------------------------------------------------------ */

/**
 * A 22px round clip before the agent's name. Decorative: the name beside it
 * is the accessible handle, so the mark is hidden from the tree.
 *
 * The first `ORB_ROWS` rows take the live Orb; past that, and under
 * prefers-reduced-motion, every row takes the CSS sphere, which costs nothing
 * and reads the same at 22px.
 */
export function AgentMark({ id, index }: { id: string; index: number }) {
  const reduced = useReducedMotion();
  const live = reduced === false && index < ORB_ROWS;
  return (
    <span
      aria-hidden="true"
      data-testid={live ? 'agent-mark-orb' : 'agent-mark-sphere'}
      className="h-[22px] w-[22px] shrink-0 overflow-hidden rounded-full"
    >
      {live ? <StaggeredOrb id={id} index={index} /> : <Sphere colors={sphereColors(id)} size={22} />}
    </span>
  );
}

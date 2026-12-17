'use client';

import { useEffect, useMemo, useRef } from 'react';
import type { Voice } from '@/lib/types';
import { VOICE_PALETTES } from './voice-palettes';

/**
 * The voice tile's colour field: an 8×8 pixel image blurred up to the tile
 * and kept slowly moving. The 8×8 image is drawn bilinear-scaled on a 2D
 * canvas in two layers that rotate and breathe in opposite directions, which
 * gives a flowing field without WebGL.
 *
 * Under prefers-reduced-motion the field renders one frame and stops. With
 * `static` it renders one frame and never starts the loop at all — that is
 * how a list of forty tiles costs forty draws rather than forty animations.
 *
 * The palettes are per-voice artwork, not UI colour: the recorded exception
 * to the token block. See components/ui/voice-palettes.ts.
 */

/** 64 hex colours, row-major: any 8×8 image's pixels, top-left first. */
export type Palette8 = string[];

export function FlowField({
  palette,
  size,
  speed = 1,
  className = '',
  active = false,
  static: isStatic = false,
}: {
  palette: Palette8;
  size: number;
  /** 1 is the resting drift; a live session can push it up. */
  speed?: number;
  className?: string;
  /** Adds a slow breathing pulse, for a playing preview or a live call. */
  active?: boolean;
  /** Draw one frame and never animate. For rows in a list, where a live
   *  canvas per row would be a live canvas per voice in the catalogue. */
  static?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const speedRef = useRef(speed);
  const activeRef = useRef(active);
  useEffect(() => {
    speedRef.current = speed;
  }, [speed]);
  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // The 8×8 source, once.
    const src = document.createElement('canvas');
    src.width = 8;
    src.height = 8;
    const sctx = src.getContext('2d');
    if (!sctx) return;
    palette.forEach((hex, i) => {
      sctx.fillStyle = hex;
      sctx.fillRect(i % 8, Math.floor(i / 8), 1, 1);
    });

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0;
    let t = 0;
    const draw = () => {
      const s = size * dpr;
      const c = s / 2;
      ctx.clearRect(0, 0, s, s);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      // Blur is the whole trick: 8 pixels become a soft field.
      ctx.filter = `blur(${Math.round(s / 24)}px)`;

      const breathe = activeRef.current ? 1 + 0.04 * Math.sin(t * 2.2) : 1;
      const layer = (angle: number, scale: number, alpha: number, dx: number, dy: number) => {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(c + dx, c + dy);
        ctx.rotate(angle);
        const w = s * 1.9 * scale * breathe; // oversize so the rotated square always covers the circle
        ctx.drawImage(src, -w / 2, -w / 2, w, w);
        ctx.restore();
      };
      layer(t * 0.11, 1.0, 1, Math.sin(t * 0.35) * s * 0.05, Math.cos(t * 0.27) * s * 0.05);
      layer(-t * 0.07 + 1.3, 0.85, 0.55, Math.cos(t * 0.31) * s * 0.07, Math.sin(t * 0.23) * s * 0.06);
      ctx.filter = 'none';
    };

    draw();
    if (isStatic || reduce) return;
    let last = performance.now();
    const loop = (now: number) => {
      t += ((now - last) / 1000) * speedRef.current;
      last = now;
      draw();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [palette, size, isStatic]);

  return (
    <canvas
      ref={ref}
      className={className}
      style={{ width: size, height: size }}
      data-static={isStatic ? 'true' : undefined}
      aria-hidden="true"
    />
  );
}

/* ------------------------------------------------------------------------ */
/* Which palette a voice gets                                                 */
/* ------------------------------------------------------------------------ */

function hash(text: string): number {
  let h = 0;
  for (const c of text) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
}

function hsl(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] =
    h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  const hex = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

/**
 * An 8×8 field from the name hash: one hue, drifting lightness, a second hue
 * in one corner. Deterministic, so a voice keeps its colours across renders,
 * sessions and machines.
 */
export function generatedPalette(name: string): Palette8 {
  const seed = hash(name);
  const h1 = seed % 360;
  const h2 = (h1 + 40 + (seed % 60)) % 360;
  const out: string[] = [];
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const t = (x + y) / 14;
      const corner = Math.max(0, 1 - Math.hypot(x - 6.5, y - 1.5) / 4);
      const h = corner > 0.3 ? h2 : h1;
      out.push(hsl(h, 0.55 + 0.15 * Math.sin(seed + x * 1.3), 0.5 + 0.28 * t - 0.12 * corner));
    }
  }
  return out;
}

function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** Slugged palette names ("James — Husky Storyteller" → "james-husky-storyteller") → key. */
const PALETTE_BY_NAME: Record<string, string> = Object.fromEntries(
  Object.entries(VOICE_PALETTES).map(([key, entry]) => [slug(entry.name), key]),
);

/**
 * The palette for a catalogue voice.
 *
 * A voice whose name slugs to a decoded palette's key, or to its full name,
 * gets that artwork. Every other voice — which today is every real one, the
 * catalogue carrying no artwork ("Endpoints wanted" in the design doc) — gets
 * a palette generated from its name, so the same voice always looks the same
 * and two voices rarely look alike.
 */
export function voicePalette(voice: Pick<Voice, 'id' | 'name'>): Palette8 {
  const name = voice.name ?? voice.id ?? 'voice';
  const slugged = slug(name);
  const key = PALETTE_BY_NAME[slugged] ?? (slugged in VOICE_PALETTES ? slugged : undefined);
  return key ? VOICE_PALETTES[key].colors : generatedPalette(name);
}

/* ------------------------------------------------------------------------ */
/* The 40px mark                                                              */
/* ------------------------------------------------------------------------ */

const GRAIN =
  "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='128' height='128'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0.5 0 0 0 0 0.5 0 0 0 0 0.5 0 0 0 1 0'/></filter><rect width='128' height='128' filter='url(%23n)'/></svg>\")";

/**
 * A voice as a round flowing tile: the field in a circular clip with a 1px
 * inset ring. The trigger of the Voice Picker uses it live with grain; its
 * list rows use it static.
 */
export function FlowMark({
  voice,
  size = 40,
  grain = false,
  static: isStatic = false,
  className = '',
}: {
  voice: Pick<Voice, 'id' | 'name'>;
  size?: number;
  grain?: boolean;
  static?: boolean;
  className?: string;
}) {
  // Memoised on the voice's identity: a fresh array each render would re-run
  // the field's effect and restart its animation loop on every parent render.
  const palette = useMemo(() => voicePalette(voice), [voice.id, voice.name]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <span
      data-testid="flow-mark"
      className={`relative block shrink-0 overflow-hidden rounded-full ring-1 ring-inset ring-[var(--border-strong)] ${className}`}
      style={{ width: size, height: size }}
    >
      <FlowField palette={palette} size={size} className="absolute inset-0" static={isStatic} />
      {grain ? (
        <span
          aria-hidden="true"
          className="absolute inset-0 mix-blend-overlay opacity-50"
          style={{ backgroundImage: GRAIN, backgroundSize: '128px 128px', imageRendering: 'pixelated' }}
        />
      ) : null}
    </span>
  );
}

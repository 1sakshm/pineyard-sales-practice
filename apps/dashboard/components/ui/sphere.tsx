/**
 * The soft sphere from the agents demo: a blurred colour field lit from the
 * upper right, with grain. Pure CSS, so it costs no WebGL; the Orb can sit
 * over it at low opacity when a live signal exists.
 *
 * Lives here rather than in the labs because the agents list takes it as the
 * mark for rows past the WebGL cap (see components/agents/agent-mark.tsx).
 */

/** A 128px tile of SVG turbulence, the same trick as a noise PNG without shipping one. */
export const NOISE =
  "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='128' height='128'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0.5 0 0 0 0 0.5 0 0 0 0 0.5 0 0 0 1 0'/></filter><rect width='128' height='128' filter='url(%23n)'/></svg>\")";

export function Sphere({ colors, size, className = '' }: { colors: [string, string]; size: number; className?: string }) {
  return (
    <div className={`relative overflow-hidden rounded-full ${className}`} style={{ width: size, height: size }}>
      <div
        className="absolute -inset-[12%]"
        style={{
          background: [
            `radial-gradient(circle at 78% 42%, #ffffff 0%, rgba(255,255,255,0.85) 8%, rgba(255,255,255,0) 32%)`,
            `radial-gradient(circle at 30% 22%, ${colors[0]} 0%, rgba(0,0,0,0) 55%)`,
            `radial-gradient(circle at 70% 88%, ${colors[1]} 0%, rgba(0,0,0,0) 60%)`,
            `linear-gradient(160deg, ${colors[0]} 0%, ${colors[1]} 100%)`,
          ].join(', '),
          filter: `blur(${Math.max(2, size / 32)}px)`,
        }}
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 mix-blend-overlay opacity-60"
        style={{ backgroundImage: NOISE, backgroundSize: '128px 128px', imageRendering: 'pixelated' }}
      />
      <div className="absolute inset-0 rounded-full ring-1 ring-inset ring-black/[0.06]" />
    </div>
  );
}

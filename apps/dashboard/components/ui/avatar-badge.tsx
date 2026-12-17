const PALETTE = [
  '#6366f1', '#8b5cf6', '#ec4899', '#ef4444',
  '#f59e0b', '#10b981', '#06b6d4', '#3b82f6',
];

function fallbackColor(seed: string): string {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return PALETTE[hash % PALETTE.length];
}

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/**
 * Colours arrive from the backend, so the chip picks whichever ink reads
 * better on them. Above this luminance, white text drops under 3:1 — amber
 * and cyan chips in particular need dark ink.
 */
function inkFor(background: string): string {
  const hex = background.replace('#', '');
  if (hex.length !== 6) return '#ffffff';

  const n = Number.parseInt(hex, 16);
  if (Number.isNaN(n)) return '#ffffff';

  const luminance =
    0.2126 * channel((n >> 16) & 255) +
    0.7152 * channel((n >> 8) & 255) +
    0.0722 * channel(n & 255);

  return luminance > 0.1845 ? '#1b1b1f' : '#ffffff';
}

/** Square colour chip with the name's initial — the workspace's visual identity. */
export function AvatarBadge({
  name,
  color,
  size = 20,
}: {
  name: string;
  color?: string | null;
  size?: number;
}) {
  const background = color ?? fallbackColor(name);

  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-[5px] font-semibold"
      style={{
        background,
        color: inkFor(background),
        width: size,
        height: size,
        fontSize: Math.round(size * 0.52),
        lineHeight: 1,
      }}
    >
      {(name.trim()[0] ?? '?').toUpperCase()}
    </span>
  );
}

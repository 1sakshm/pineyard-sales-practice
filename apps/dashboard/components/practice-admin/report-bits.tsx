import Link from 'next/link';
import { ArrowDown, ArrowRight, ArrowUp, type LucideIcon } from 'lucide-react';
import { GridCell, GridList, GridRow, type GridColumn } from '@/components/agents/grid-list';
import { Skeleton } from '@/components/evals/states';
import { DifficultyBadge } from './marks';
import { formatPercent, formatScore } from '@/lib/practice/format';
import { practicePath } from '@/lib/practice/api';
import type { PersonaStats } from '@/lib/practice/types';

/**
 * A change against the previous period of the same length, in words. The
 * backend sends absolute differences (calls, reps, score points, percentage
 * points), never a percentage, so none is invented here. `null` means there
 * was nothing to compare against, and says so. Score and pass-rate changes
 * both read in "pts": a score is out of 100 and a pass rate is a percentage,
 * so a point on either is one point on the figure beside it.
 */
export function changeNote(
  change: number | null | undefined,
  days: number,
  unit: 'count' | 'points' | 'pp',
): string {
  if (change === null || change === undefined) return `No previous ${days} days to compare`;
  if (change === 0) return `Same as previous ${days} days`;
  const amount = Math.abs(Math.round(change * 10) / 10);
  const suffix = unit === 'count' ? '' : ' pts';
  return `${change > 0 ? 'Up' : 'Down'} ${amount}${suffix} vs previous ${days} days`;
}

/**
 * The change itself as a pill beside the figure — the analytics DeltaPill's
 * look, but absolute: "+3 pts", "−2". A percentage of a score is not a
 * number anybody reads. Renders nothing when there is nothing to compare
 * against (the tile's note says so instead). Direction is the arrow and the
 * sign as well as the colour, and the accessible name is the whole sentence.
 */
export function ChangePill({
  change,
  unit,
  days,
  label,
}: {
  change: number | null | undefined;
  unit: 'count' | 'points' | 'pp';
  days: number;
  label: string;
}) {
  if (change === null || change === undefined || !Number.isFinite(change)) return null;
  const amount = Math.abs(Math.round(change * 10) / 10);
  const flat = amount === 0;
  const up = change > 0;
  const Arrow = flat ? ArrowRight : up ? ArrowUp : ArrowDown;
  const ink = flat ? 'var(--text-muted)' : up ? 'var(--delta-up)' : 'var(--delta-down)';
  const unitText = unit === 'count' ? '' : ' pts';
  const spoken = unit === 'points' ? 'points' : unit === 'pp' ? 'percentage points' : '';
  const sign = flat ? '' : up ? '+' : '−';
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full border px-1.5 py-px text-[11.5px] font-medium tabular-nums"
      style={{ color: ink, borderColor: 'var(--border)' }}
      aria-label={
        flat
          ? `${label} unchanged from the previous ${days} days`
          : `${label} ${up ? 'up' : 'down'} ${amount}${spoken ? ` ${spoken}` : ''} from the previous ${days} days`
      }
      title={`vs previous ${days} days`}
    >
      <Arrow size={11} aria-hidden strokeWidth={2.5} />
      <span aria-hidden>
        {sign}
        {amount}
        {unitText}
      </span>
    </span>
  );
}

/**
 * The practice report's tile: the analytics StatTile's look, with an
 * absolute ChangePill in place of a percentage delta.
 */
export function PracticeTile({
  label,
  value,
  note,
  icon: Icon,
  accent,
  change,
  href,
}: {
  label: string;
  /** `null` renders an em dash and no change. */
  value: string | null;
  note?: React.ReactNode;
  icon?: LucideIcon;
  accent?: string;
  change?: { value: number | null | undefined; unit: 'count' | 'points' | 'pp'; days: number } | null;
  /** Makes the label a link to where the figure comes from. */
  href?: string;
}) {
  return (
    <div role="group" aria-label={label} className="bg-[var(--bg)] px-4 py-3.5">
      <div className="flex items-center gap-2">
        {Icon ? (
          <span
            aria-hidden
            className="inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[6px]"
            style={{
              background: accent ? `color-mix(in srgb, ${accent} 13%, transparent)` : 'var(--surface-hover)',
              color: accent ?? 'var(--text-muted)',
            }}
          >
            <Icon size={13} strokeWidth={2.25} />
          </span>
        ) : null}
        {href ? (
          <Link href={href} className="text-[12px] text-[var(--text-muted)] hover:text-[var(--text)] hover:underline">
            {label}
          </Link>
        ) : (
          <p className="text-[12px] text-[var(--text-muted)]">{label}</p>
        )}
      </div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <p className="text-[24px] font-semibold leading-[1.1] tabular-nums tracking-[-0.02em]">{value ?? '—'}</p>
        {value !== null && change ? <ChangePill change={change.value} unit={change.unit} days={change.days} label={label} /> : null}
      </div>
      {note ? <p className="mt-0.5 text-[12px] text-[var(--text-faint)]">{note}</p> : null}
    </div>
  );
}

/**
 * Column classes by tile count, spelled out so Tailwind sees each literal. A
 * grid whose gaps are painted by its background shows a column with no tile
 * as a grey slab (B22: five tiles in six columns), so every count lands on
 * full rows at every width.
 */
const TILE_COLUMNS: Record<number, string> = {
  2: 'grid-cols-2',
  3: 'grid-cols-1 sm:grid-cols-3',
  4: 'grid-cols-2 lg:grid-cols-4',
  5: 'grid-cols-2 lg:grid-cols-5',
  6: 'grid-cols-2 lg:grid-cols-3 xl:grid-cols-6',
  8: 'grid-cols-2 lg:grid-cols-4',
};

function tileColumns(count: number): string {
  return TILE_COLUMNS[count] ?? 'grid-cols-2 lg:grid-cols-3 xl:grid-cols-6';
}

export function TilesSkeleton({ count = 6, label }: { count?: number; label: string }) {
  return (
    <div role="status" aria-label={label} className={`grid gap-px overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--border)] ${tileColumns(count)}`}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="bg-[var(--bg)] px-4 py-3.5">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="mt-2 h-6 w-16" />
        </div>
      ))}
    </div>
  );
}

/**
 * A grid of tiles with hairline gaps, the analytics strip's look. Pass
 * `count` (the number of tiles) so the columns fit it with no empty cell;
 * without it the six-column layout is kept for callers that draw six.
 */
export function TileGrid({ children, count = 6 }: { children: React.ReactNode; count?: number }) {
  return (
    <div className={`grid gap-px overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--border)] ${tileColumns(count)}`}>
      {children}
    </div>
  );
}

const PERSONA_COLUMNS: GridColumn[] = [
  { key: 'persona', label: 'Persona' },
  { key: 'difficulty', label: 'Difficulty' },
  { key: 'calls', label: 'Calls', align: 'end' },
  { key: 'avg', label: 'Avg score', align: 'end' },
  { key: 'pass', label: 'Pass rate', align: 'end' },
];
const PERSONA_TEMPLATE = 'minmax(160px,1.6fr) 100px 70px 90px 90px';

export function PersonaStatsTable({
  rows,
  label,
  workspaceId,
}: {
  rows: PersonaStats[];
  label: string;
  workspaceId: string;
}) {
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[560px]">
        <GridList columns={PERSONA_COLUMNS} template={PERSONA_TEMPLATE} label={label}>
          {rows.map((row) => (
            <GridRow key={row.personaId} template={PERSONA_TEMPLATE}>
              <GridCell>
                <Link
                  href={practicePath(workspaceId, `personas/${encodeURIComponent(row.personaId)}?tab=performance`)}
                  className="font-medium hover:underline"
                >
                  {row.personaName}
                </Link>
              </GridCell>
              <GridCell>
                <DifficultyBadge difficulty={row.difficulty} />
              </GridCell>
              <GridCell align="end" className="tabular-nums">
                {row.testCalls.toLocaleString()}
              </GridCell>
              <GridCell align="end" className="tabular-nums">
                {formatScore(row.averageScore)}
              </GridCell>
              <GridCell align="end" className="tabular-nums">
                {formatPercent(row.passRate)}
              </GridCell>
            </GridRow>
          ))}
        </GridList>
      </div>
    </div>
  );
}

/** A horizontal share bar with the percentage in text beside it. */
export function ShareBar({ value, label }: { value: number | null; label: string }) {
  const width = value === null ? 0 : Math.max(0, Math.min(100, value));
  return (
    <span className="flex items-center gap-2">
      <span
        role="img"
        aria-label={`${label}: ${formatPercent(value)}`}
        className="relative h-2 w-full max-w-[140px] overflow-hidden rounded-full bg-[var(--surface-hover)]"
      >
        <span className="absolute inset-y-0 left-0 rounded-full bg-[var(--accent)]" style={{ width: `${width}%` }} />
      </span>
      <span className="w-10 shrink-0 text-right tabular-nums" aria-hidden>
        {formatPercent(value)}
      </span>
    </span>
  );
}

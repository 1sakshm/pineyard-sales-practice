/**
 * A row of labelled figures — the Overview's metric strip, and now the inbound
 * Overview's too. Extracted so the two cannot drift into two spellings of one
 * tile.
 *
 * The grid lays down one track per figure drawn. It is `gap-px` over a
 * container whose background paints the gaps, so a column with no tile in it
 * is not empty space but a grey rectangle the width of a tile; `TRACKS` maps
 * the count to a literal class (Tailwind cannot see one it does not find
 * spelled out), and an odd count spans its last tile across the two-column
 * mobile row, which has the same hole.
 */

export interface FigureProps {
  label: string;
  /** `null` renders "Not available" in the faint tone — never a zero. */
  value: string | null;
  hint?: string;
  /**
   * A second faint line under the hint, for a figure whose caption alone
   * cannot keep it honest — a credits total whose denominator is not the count
   * beside it, say. Absent on almost every figure, and deliberately so: a
   * strip where every tile carries two lines of prose is a strip nobody reads.
   */
  note?: string;
}

const TRACKS: Record<number, string> = {
  1: 'sm:grid-cols-1',
  2: 'sm:grid-cols-2',
  3: 'sm:grid-cols-3',
  4: 'sm:grid-cols-4',
  5: 'sm:grid-cols-5',
};

export function FigureStrip({ figures }: { figures: FigureProps[] }) {
  return (
    // A definition list, the idiom the contact panels use for a labelled
    // figure — so a `dt` count is what "how many figures" means on every
    // surface of the page.
    <dl
      className={`grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--border)] ${TRACKS[figures.length] ?? 'sm:grid-cols-4'}`}
    >
      {figures.map((figure, index) => (
        <Figure
          key={figure.label}
          {...figure}
          wide={figures.length % 2 === 1 && index === figures.length - 1}
        />
      ))}
    </dl>
  );
}

function Figure({ label, value, hint, note, wide = false }: FigureProps & { wide?: boolean }) {
  return (
    <div className={`bg-[var(--bg)] px-4 py-3.5 ${wide ? 'col-span-2 sm:col-span-1' : ''}`}>
      <dt className="text-[12px] text-[var(--text-muted)]">{label}</dt>
      <dd
        className={`mt-0.5 tracking-[-0.01em] ${
          value === null
            ? 'text-[13px] text-[var(--text-faint)]'
            : 'text-[20px] font-semibold tabular-nums'
        }`}
      >
        {value ?? 'Not available'}
      </dd>
      {hint ? <dd className="mt-0.5 text-[11.5px] text-[var(--text-faint)]">{hint}</dd> : null}
      {note ? <dd className="mt-0.5 text-[11.5px] text-[var(--text-faint)]">{note}</dd> : null}
    </div>
  );
}

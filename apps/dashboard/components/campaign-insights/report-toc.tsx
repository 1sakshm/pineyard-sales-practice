import { SECTIONS, sectionAnchor } from './sections';

/**
 * The table of contents, pinned to the top of the viewport while the report
 * scrolls under it. Plain in-page anchors: each section is a place on the
 * page, and a link to one works in a new tab and survives a copy.
 */
export function ReportToc() {
  return (
    <nav
      aria-label="Report sections"
      className="sticky top-0 z-[5] mb-3.5 flex flex-wrap gap-0.5 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[color-mix(in_srgb,var(--bg)_92%,transparent)] p-1.5 backdrop-blur-[6px]"
    >
      {SECTIONS.map((s, i) => (
        <a
          key={s.id}
          href={`#${sectionAnchor(s.id)}`}
          className="whitespace-nowrap rounded-[6px] px-2 py-1 text-[12.5px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
        >
          <b className="mr-1.5 font-semibold tabular-nums text-[var(--text-faint)]">{i + 1}</b>
          {s.title}
        </a>
      ))}
    </nav>
  );
}

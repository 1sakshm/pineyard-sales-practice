/**
 * The report's sections, in order. The table of contents, each section's
 * number and each section's heading are all read from this one list, so a
 * section added, dropped or moved renumbers everything at once — two lists
 * that have to agree are two lists that eventually do not.
 */
export const SECTIONS = [
  { id: 'summary', title: 'Summary' },
  { id: 'funnel', title: 'Funnel' },
  { id: 'cohorts', title: 'Cohorts & days' },
  { id: 'segments', title: 'Who converts' },
  { id: 'voice', title: 'Customer voice' },
  { id: 'retry', title: 'Retry & timing' },
  { id: 'signals', title: 'Signals' },
  { id: 'actions', title: 'Action lists' },
] as const;

export type SectionId = (typeof SECTIONS)[number]['id'];

/** The DOM id a section is reached by. Prefixed, because `#summary` is a common word. */
export const sectionAnchor = (id: SectionId) => `ci-${id}`;

export const sectionNumber = (id: SectionId) => SECTIONS.findIndex((s) => s.id === id) + 1;

export const sectionTitle = (id: SectionId) => SECTIONS.find((s) => s.id === id)!.title;

import type { AgentStatus, AgentWithTotals } from './types';

/**
 * The Reps table's rules, pure so they are tested without a DOM: what the
 * search matches, how each column sorts, and which rows may be selected.
 */

export type TeamSortKey = 'rep' | 'status' | 'calls' | 'avg' | 'best' | 'pass' | 'credits' | 'lastActive';
export type SortDir = 'asc' | 'desc';

export interface TeamSort {
  key: TeamSortKey;
  dir: SortDir;
}

/** The direction a column sorts in first: figures high-first, names A–Z. */
export const FIRST_DIR: Record<TeamSortKey, SortDir> = {
  rep: 'asc',
  status: 'asc',
  calls: 'desc',
  avg: 'desc',
  best: 'desc',
  pass: 'desc',
  credits: 'desc',
  lastActive: 'desc',
};

export function nextSort(current: TeamSort | null, key: TeamSortKey): TeamSort {
  if (current?.key === key) return { key, dir: current.dir === 'asc' ? 'desc' : 'asc' };
  return { key, dir: FIRST_DIR[key] };
}

const STATUS_ORDER: Record<AgentStatus, number> = { ACTIVE: 0, INVITED: 1, REMOVED: 2 };

function lastActive(agent: AgentWithTotals): number | null {
  const iso = agent.lastActiveAt ?? agent.totals?.lastActiveAt ?? null;
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : t;
}

function value(agent: AgentWithTotals, key: TeamSortKey): string | number | null {
  switch (key) {
    case 'rep':
      return (agent.name?.trim() || agent.email).toLowerCase();
    case 'status':
      return STATUS_ORDER[agent.status] ?? 3;
    case 'calls':
      return agent.totals?.testCalls ?? 0;
    case 'avg':
      return agent.totals?.averageScore ?? null;
    case 'best':
      return agent.totals?.bestScore ?? null;
    case 'pass':
      return agent.totals?.passRate ?? null;
    case 'credits': {
      const n = Number(agent.totals?.credits ?? NaN);
      return Number.isFinite(n) ? n : null;
    }
    case 'lastActive':
      return lastActive(agent);
  }
}

/**
 * Sorted copy. A missing figure (no scored calls, never active) sorts LAST in
 * both directions — "no average" is not the lowest average, and putting the
 * reps who never practised at the top of a high-first sort buries the
 * answer. Ties fall back to the name, so the order is stable.
 */
export function sortAgents(rows: AgentWithTotals[], sort: TeamSort | null): AgentWithTotals[] {
  if (!sort) return rows;
  const sign = sort.dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const va = value(a, sort.key);
    const vb = value(b, sort.key);
    if (va === null && vb !== null) return 1;
    if (vb === null && va !== null) return -1;
    if (va !== null && vb !== null && va !== vb) {
      return (typeof va === 'string' ? va.localeCompare(vb as string) : (va as number) - (vb as number)) * sign;
    }
    return (a.name?.trim() || a.email).toLowerCase().localeCompare((b.name?.trim() || b.email).toLowerCase());
  });
}

export interface TeamFilter {
  search: string;
  status: AgentStatus | '';
  showRemoved: boolean;
}

/** Search matches the name or the email, case-insensitively. Removed reps are hidden unless asked for. */
export function filterAgents(rows: AgentWithTotals[], filter: TeamFilter): AgentWithTotals[] {
  const needle = filter.search.trim().toLowerCase();
  return rows.filter((agent) => {
    if (filter.status && agent.status !== filter.status) return false;
    if (!filter.status && !filter.showRemoved && agent.status === 'REMOVED') return false;
    if (!needle) return true;
    return agent.email.toLowerCase().includes(needle) || (agent.name ?? '').toLowerCase().includes(needle);
  });
}

/** A removed rep cannot be reminded, assigned or moved, so it cannot be selected. */
export function isSelectable(agent: Pick<AgentWithTotals, 'status' | 'erasedAt'>): boolean {
  return agent.status !== 'REMOVED' && !agent.erasedAt;
}

/** The selection kept to rows still on screen and still selectable. */
export function pruneSelection(selected: Set<string>, rows: AgentWithTotals[]): Set<string> {
  const allowed = new Set(rows.filter(isSelectable).map((a) => a.id));
  const next = new Set([...selected].filter((id) => allowed.has(id)));
  return next.size === selected.size ? selected : next;
}

/**
 * Whether a leaderboard's ranked reps practised mostly at different
 * difficulties — then an average score ranks the rep who stuck to Easy above
 * the one who took on Hard, and the page says the ranks are not like for
 * like. Reps with no mix (an older backend) are left out of the question.
 */
export function mixDiffers(rows: Array<{ mix?: Record<'EASY' | 'MEDIUM' | 'HARD', number> }>): boolean {
  const dominant = new Set<string>();
  for (const row of rows) {
    if (!row.mix) continue;
    const entries = Object.entries(row.mix) as Array<[string, number]>;
    const total = entries.reduce((sum, [, n]) => sum + n, 0);
    if (total === 0) continue;
    const [top] = [...entries].sort((a, b) => b[1] - a[1]);
    dominant.add(top[0]);
  }
  return dominant.size > 1;
}

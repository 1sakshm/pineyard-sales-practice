import { AlertTriangle, CreditCard, PauseCircle, Wrench } from 'lucide-react';
import { formatCredits } from '@/lib/practice/format';
import type { PracticeContext } from '@/lib/practice/types';

/**
 * The Sales Practice section's own chrome: its tabs and the banners that are
 * true of the whole section. Kept out of the route's layout file, which may
 * only export the page itself.
 *
 * Tab order follows how a lead works: how is the team doing (Overview,
 * Leaderboard, Gaps), what happened (Calls, Review), then the people and the
 * material (Reps, Assignments, Personas), then Settings. The word is "Rep"
 * for a human salesperson everywhere in this section — "Agent" means an AI
 * voice agent in the rest of the dashboard — while the URL keeps `/agents`.
 */
export const PRACTICE_TABS = [
  { sub: '', label: 'Overview' },
  { sub: 'leaderboard', label: 'Leaderboard' },
  { sub: 'gaps', label: 'Gaps' },
  { sub: 'calls', label: 'Calls' },
  { sub: 'review', label: 'Review' },
  { sub: 'agents', label: 'Reps' },
  { sub: 'assignments', label: 'Assignments' },
  { sub: 'personas', label: 'Personas' },
  { sub: 'settings', label: 'Settings' },
] as const;

export function activeTab(pathname: string, root: string): string {
  const rest = pathname.startsWith(root) ? pathname.slice(root.length).replace(/^\/+/, '') : '';
  const first = rest.split('/')[0] ?? '';
  return PRACTICE_TABS.some((t) => t.sub === first) ? first : '';
}

function Banner({
  tone,
  icon: Icon,
  title,
  children,
}: {
  tone: 'danger' | 'warning' | 'info';
  icon: typeof AlertTriangle;
  title: string;
  children?: React.ReactNode;
}) {
  const colour = tone === 'danger' ? 'var(--danger)' : tone === 'warning' ? 'var(--warning)' : 'var(--accent)';
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className="mb-4 flex gap-2.5 rounded-[var(--radius-lg)] border px-3.5 py-2.5 text-[13px]"
      style={{
        borderColor: `color-mix(in srgb, ${colour} 35%, transparent)`,
        background: `color-mix(in srgb, ${colour} 7%, transparent)`,
      }}
    >
      <Icon size={15} aria-hidden className="mt-0.5 shrink-0" style={{ color: colour }} />
      <div className="min-w-0">
        <p className="font-medium" style={{ color: tone === 'info' ? 'var(--text)' : colour }}>
          {title}
        </p>
        {children ? <div className="mt-0.5 text-[var(--text-muted)]">{children}</div> : null}
      </div>
    </div>
  );
}

/**
 * What is true of the whole section right now, each in its own sentence
 * because each wants something different done: setup mode is a stage, a
 * platform pause is Pineyard's and needs nothing from the lead, and running out of
 * credits stops every rep's calls until somebody tops up.
 */
export function PracticeBanners({ context }: { context: PracticeContext }) {
  const refused = context.credits?.refusedStarts24h ?? 0;
  const outOfCredits = refused > 0;
  const low = context.credits?.low === true;
  return (
    <>
      {context.status === 'SETUP' ? (
        <Banner tone="info" icon={Wrench} title="Sales Practice is in setup">
          Build and test your personas and add your reps. Reps can&apos;t start calls yet, and their invites are held
          until Pineyard switches Sales Practice on.
        </Banner>
      ) : null}
      {context.platform?.practicePaused ? (
        <Banner tone="warning" icon={PauseCircle} title="Practice calls are paused">
          Pineyard has paused practice calls for now. Reps see that practice is paused; nothing needs doing on your side.
        </Banner>
      ) : null}
      {outOfCredits ? (
        <Banner tone="danger" icon={CreditCard} title="Reps can't start practice calls: out of credits">
          {refused.toLocaleString()} {refused === 1 ? 'call was' : 'calls were'} refused in the last 24 hours because
          the workspace&apos;s credits ran out
          {context.credits.balance !== null ? ` (balance ${formatCredits(context.credits.balance)})` : ''}. Ask the
          workspace owner or Pineyard to add credits.
        </Banner>
      ) : low ? (
        <Banner tone="warning" icon={AlertTriangle} title="Credits are running low">
          {context.credits.balance !== null ? `${formatCredits(context.credits.balance)} credits left — ` : ''}
          less than about 30 minutes of practice. Ask the workspace owner or Pineyard to add credits before reps are
          refused.
        </Banner>
      ) : null}
    </>
  );
}


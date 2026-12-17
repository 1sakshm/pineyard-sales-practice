'use client';

import { ChevronDown } from 'lucide-react';
import { useId } from 'react';
import { DifficultyBadge } from './ui';
import { capLabel } from '@/lib/format';
import { CONSENT } from '@/lib/messages';
import type { Persona } from '@/lib/types';

/**
 * What the agent reads before calling: who the customer is, the situation,
 * the agent's goal and who speaks first. Only the brief the lead wrote for
 * agents — never the hidden prompt, never the scorecard.
 */
function BriefBody({ persona }: { persona: Persona }) {
  const brief = persona.brief;
  return (
    <dl className="grid gap-3 text-[13.5px] sm:grid-cols-[120px_1fr] sm:gap-x-4 sm:gap-y-2.5">
      {brief?.roleCompany ? (
        <>
          <dt className="text-[var(--text-faint)]">Who</dt>
          <dd>{brief.roleCompany}</dd>
        </>
      ) : null}
      <dt className="text-[var(--text-faint)]">Situation</dt>
      <dd>{brief?.scenario || 'No brief for this customer yet. Treat it as a first call.'}</dd>
      {brief?.goal ? (
        <>
          <dt className="text-[var(--text-faint)]">Your goal</dt>
          <dd className="font-medium">{brief.goal}</dd>
        </>
      ) : null}
      {brief ? (
        <>
          <dt className="text-[var(--text-faint)]">Who speaks first</dt>
          <dd>{brief.opener === 'REP' ? 'You open the call.' : 'The customer answers first, then you.'}</dd>
        </>
      ) : null}
      <dt className="text-[var(--text-faint)]">Length</dt>
      <dd>{capLabel(persona.callCapSecs)}</dd>
    </dl>
  );
}

/** Before Start: the full card, with the recording notice. */
export function BriefCard({ persona }: { persona: Persona }) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] px-4 py-4 sm:px-5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={headingId} className="text-[15px] font-semibold">
          {persona.name}
        </h3>
        <DifficultyBadge difficulty={persona.difficulty} />
      </div>
      <div className="mt-3">
        <BriefBody persona={persona} />
      </div>
      <p className="mt-3 border-t border-[var(--border)] pt-3 text-[12.5px] text-[var(--text-muted)]">{CONSENT}</p>
    </section>
  );
}

/** During the call: the same brief, folded away until asked for. */
export function BriefPanel({ persona }: { persona: Persona }) {
  return (
    <details className="group rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)]">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 text-[13.5px] font-medium sm:min-h-9 [&::-webkit-details-marker]:hidden">
        Brief
        <ChevronDown aria-hidden className="h-4 w-4 transition-transform group-open:rotate-180" />
      </summary>
      <div className="border-t border-[var(--border)] px-3 py-3">
        <BriefBody persona={persona} />
      </div>
    </details>
  );
}

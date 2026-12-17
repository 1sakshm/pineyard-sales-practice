import { Handshake } from 'lucide-react';
import { formatPercent } from '@/lib/practice/format';
import type { Agreement } from '@/lib/practice/types';
import { PracticeTile, TileGrid } from './report-bits';

/**
 * How often leads agree with the AI's scoring — the PRD's success metric
 * (target 80%) and release gate. Measured over calls a lead reviewed: a
 * reviewed answer left alone is agreement, a changed one is not. With nothing
 * reviewed there is nothing to measure, and the tile says so rather than
 * showing 100%.
 */

export function agreementNote(agreement: Agreement): string {
  if (agreement.reviewedCriteria === 0) return 'Review calls to measure this';
  const pct = agreement.criteriaAgreementPct;
  if (pct === null) return `${agreement.reviewedCriteria} answers reviewed`;
  const met = pct >= agreement.target;
  return `${met ? 'At or above' : 'Below'} the ${agreement.target}% target · ${agreement.reviewedCriteria.toLocaleString()} answers reviewed`;
}

/** One tile, for the Overview's strip. */
export function AgreementTile({ agreement, href }: { agreement: Agreement | null | undefined; href?: string }) {
  return (
    <PracticeTile
      label="AI agreement"
      icon={Handshake}
      accent="var(--chart-4)"
      href={href}
      value={agreement && agreement.criteriaAgreementPct !== null ? formatPercent(agreement.criteriaAgreementPct) : null}
      note={agreement ? agreementNote(agreement) : 'Not measured yet'}
    />
  );
}

/** The full strip, for the Review page. */
export function AgreementStrip({ agreement }: { agreement: Agreement }) {
  return (
    <TileGrid count={4}>
      <AgreementTile agreement={agreement} />
      <PracticeTile
        label="Calls agreed in full"
        value={agreement.callAgreementPct === null ? null : formatPercent(agreement.callAgreementPct)}
        note={
          agreement.reviewedCalls === 0
            ? 'No reviewed calls yet'
            : `${(agreement.reviewedCalls - agreement.overriddenCalls).toLocaleString()} of ${agreement.reviewedCalls.toLocaleString()} reviewed calls unchanged`
        }
      />
      <PracticeTile label="Calls reviewed" value={agreement.reviewedCalls.toLocaleString()} />
      <PracticeTile
        label="Answers changed"
        value={agreement.overriddenCriteria.toLocaleString()}
        note={agreement.reviewedCriteria ? `of ${agreement.reviewedCriteria.toLocaleString()} reviewed` : null}
      />
    </TileGrid>
  );
}

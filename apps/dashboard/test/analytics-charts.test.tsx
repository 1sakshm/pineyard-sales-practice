import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { BarChart } from '@/components/analytics/bar-chart';
import { Funnel } from '@/components/analytics/funnel';
import { StatTile } from '@/components/analytics/stat-tile';
import type { AnalyticsPoint } from '@/lib/types';

/**
 * A chart carries an authority a table does not: a reader scans a list of rows
 * and forms an impression, and looks at a number in 28px type and forms a
 * belief. Every test here is about not rendering an absence as a measurement,
 * or a picture nobody can read.
 */

const points = (...counts: number[]): AnalyticsPoint[] =>
  counts.map((calls, i) => ({
    date: `2026-08-0${i + 1}`,
    calls,
    connected: Math.floor(calls / 2),
  }));

describe('BarChart', () => {
  it('draws one bar per point', () => {
    const { container } = render(<BarChart points={points(1, 5, 3)} label="Daily calls" />);

    expect(container.querySelectorAll('[data-bar-slot]')).toHaveLength(3);
    // The filled part of each bar is the calls that connected, so a day with
    // connections has one.
    expect(container.querySelectorAll('[data-bar-connected]').length).toBeGreaterThan(0);
  });

  it('is an image with a summarising name', () => {
    render(<BarChart points={points(2, 8, 4)} label="Daily calls" />);

    const chart = screen.getByRole('img', { name: /daily calls/i });
    // The peak belongs in the name: a screen-reader user hearing only "daily
    // calls" has been told the chart exists and nothing about what it says.
    expect(chart.getAttribute('aria-label')).toContain('8');
  });

  it('carries every value in a table, not only in the geometry', () => {
    // A chart whose values exist only as rectangles is a chart blind readers
    // cannot read. The summary is a courtesy; the table is the data.
    render(<BarChart points={points(7, 11)} label="Daily calls" />);

    const table = screen.getByRole('table', { name: /daily calls/i });
    expect(within(table).getByText('7')).toBeTruthy();
    expect(within(table).getByText('11')).toBeTruthy();
    expect(within(table).getByText('2026-08-01')).toBeTruthy();
  });

  it('renders an all-zero series as bars of no height, not as an empty chart', () => {
    // Zero calls every day is a real answer and looks different from a chart
    // that failed to draw. Dividing by a zero maximum must not erase it.
    const { container } = render(<BarChart points={points(0, 0, 0)} label="Daily calls" />);

    // Three days' slots, each holding no segment. Not three missing days.
    expect(container.querySelectorAll('[data-bar-slot]')).toHaveLength(3);
    expect(container.querySelectorAll('[data-bar-connected]')).toHaveLength(0);
    expect(screen.getByRole('img', { name: /daily calls/i })).toBeTruthy();
  });

  it('renders nothing rather than an axis when there are no points at all', () => {
    const { container } = render(<BarChart points={[]} label="Daily calls" />);

    // The absence of a chart, not a chart of nothing. The caller renders its
    // own empty state around this.
    expect(container.querySelector('[data-bar-slot]')).toBeNull();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('shares the container between bars rather than fixing their width', () => {
    // The reason this file stopped asserting a viewBox: a stretched SVG made a
    // bar as wide as the panel divided by the day count, so seven days in a
    // wide panel drew slabs. The bars now flex, capped, so the same component
    // is readable at seven days and at ninety.
    const { container } = render(<BarChart points={points(1, 2)} label="Daily calls" />);
    const slot = container.querySelector('[data-bar-slot]')!;

    expect(slot.className).toContain('flex-1');
    expect(slot.className).toContain('min-w-0');
  });
});

describe('StatTile', () => {
  it('renders a value', () => {
    render(<StatTile label="Calls" value="1,204" />);

    expect(screen.getByText('1,204')).toBeTruthy();
    expect(screen.getByText('Calls')).toBeTruthy();
  });

  it('renders an unmeasured value as a dash with its reason, never as zero', () => {
    // The rule this component exists for. `0` is a measurement; "not measured"
    // is the absence of one, and a reader acts on them differently.
    render(<StatTile label="Credits" value={null} note="Not metered yet" />);

    expect(screen.getByText('—')).toBeTruthy();
    expect(screen.getByText('Not metered yet')).toBeTruthy();
    expect(screen.queryByText('0')).toBeNull();
  });

  it('shows a supporting fraction beside a rate', () => {
    // A percentage with no denominator is unreadable at small n: 100% of two
    // calls must not look like 100% of two thousand.
    render(<StatTile label="Answer rate" value="42%" note="210 of 500" />);

    expect(screen.getByText('210 of 500')).toBeTruthy();
  });
});

describe('Funnel', () => {
  const stages = [
    { label: 'Contacts', value: 100 },
    { label: 'Attempted', value: 60 },
    { label: 'Connected', value: 25 },
    { label: 'Completed', value: 0 },
  ];

  it('labels every stage in text, never by colour alone', () => {
    render(<Funnel stages={stages} />);

    for (const stage of stages) {
      expect(screen.getByText(stage.label)).toBeTruthy();
    }
  });

  it('renders a zero stage rather than hiding it', () => {
    // A stage can legitimately be zero while a later one is not — a contact
    // excluded mid-flight, an outcome arriving after an attempt count moved.
    // Hiding it makes the funnel look like it has fewer steps than it has.
    render(<Funnel stages={stages} />);

    expect(screen.getByText('Completed')).toBeTruthy();
    expect(screen.getByText('0')).toBeTruthy();
  });

  it('takes its percentages from the first stage and says so', () => {
    render(<Funnel stages={stages} />);

    // 60 of 100 and 25 of 100 — not 60% then 42%, which reads as a
    // stage-over-stage conversion rate this campaign is not measuring.
    expect(screen.getByText('60% of contacts')).toBeTruthy();
    expect(screen.getByText('25% of contacts')).toBeTruthy();
  });

  it('shows no percentage at all when the first stage is zero', () => {
    render(
      <Funnel
        stages={[
          { label: 'Contacts', value: 0 },
          { label: 'Attempted', value: 0 },
        ]}
      />,
    );

    expect(screen.queryByText(/% of contacts/)).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RunPanel } from '@/components/evals/run-panel';
import { FailingCriteria } from '@/components/evals/failing-criteria';
import { ResultPill, ScoreBadge } from '@/components/evals/score';
import type { Run, Scenario } from '@/lib/evals/types';

const scenarios: Scenario[] = ['Price objection', 'Wrong number', 'Callback request'].map((name, i) => ({
  id: `s${i}`,
  name,
  persona: 'A caller',
  goal: 'Something',
  success_criteria: ['Stays polite'],
}));

const baseRun: Run = {
  id: 'r1',
  suite_id: 'suite',
  status: 'running',
  progress: { done: 1, total: 3 },
  passed: 1,
  failed: 0,
  not_run: 0,
  results: [
    {
      scenario_id: 's0',
      scenario_name: 'Price objection',
      status: 'passed',
      checks: [{ criterion: 'Stays polite', passed: true, reason: 'It did' }],
      transcript: [],
      duration_seconds: 42,
    },
  ],
  created_at: '2026-10-19T10:00:00Z',
  completed_at: null,
};

describe('a live test run', () => {
  it('marks only the next scenario as calling and the rest as waiting', () => {
    render(<RunPanel run={baseRun} scenarios={scenarios} />);
    expect(screen.getAllByText('Passed').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Calling')).toHaveLength(1);
    expect(screen.getAllByText('Waiting')).toHaveLength(1);
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('1');
  });

  it('reads an unfinished scenario of a completed run as not run, never as running', () => {
    render(<RunPanel run={{ ...baseRun, status: 'completed' }} scenarios={scenarios} />);
    expect(screen.queryByText('Calling')).toBeNull();
    expect(screen.getAllByText('Not run')).toHaveLength(2);
  });
});

describe('score marks', () => {
  it('says a must-pass failure in words', () => {
    render(<ResultPill row={{ passed: false, fatal_failed: true, status: 'completed' }} />);
    expect(screen.getByText('Must-pass failed')).toBeTruthy();
  });

  it('never prints a zero for a call still being scored', () => {
    render(<ScoreBadge row={{ score: null, passed: null, fatal_failed: false, status: 'pending' }} />);
    expect(screen.getByText('Scoring')).toBeTruthy();
    expect(screen.queryByText('0')).toBeNull();
  });
});

describe('where calls fail', () => {
  it('lists failing questions worst first with their fraction, and drops ones that never failed', () => {
    render(
      <FailingCriteria
        rows={[
          { key: 'a', question: 'Agreed a next step?', section: 'Closing', fail_rate: 0.5, evaluated: 20 },
          { key: 'b', question: 'Greeted?', section: 'Opening', fail_rate: 0, evaluated: 20 },
        ]}
      />,
    );
    expect(screen.getByText('Agreed a next step?')).toBeTruthy();
    expect(screen.getByText(/failed on 10 of 20 calls/)).toBeTruthy();
    expect(screen.queryByText('Greeted?')).toBeNull();
  });
});

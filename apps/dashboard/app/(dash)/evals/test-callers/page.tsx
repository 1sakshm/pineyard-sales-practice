'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Bot, FlaskConical, PencilLine, Play, Plus, Trash2 } from 'lucide-react';
import { Button, Input, Select, buttonClass } from '@/components/ui/primitives';
import { FormError, FormModal, ModalFooter } from '@/components/agents/form-modal';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { toast } from '@/components/ui/toast';
import { useWorkspaceAgents } from '@/components/evals/use-references';
import { useLoad } from '@/components/evals/use-load';
import { useRunPolling } from '@/components/evals/use-run-polling';
import { EmptyState, LoadError, Skeleton, SkeletonRows } from '@/components/evals/states';
import { Pill } from '@/components/evals/score';
import { RunPanel } from '@/components/evals/run-panel';
import { ScenarioModal } from '@/components/evals/scenario-modal';
import { useCanManageEvals, useEvalsApi } from '@/lib/evals/api';
import { userMessage } from '@/lib/errors';
import { callTime } from '@/lib/evals/format';
import type { Run, Scenario, ScenarioDraft, Suite } from '@/lib/evals/types';

/**
 * Test callers: scripted callers that ring an agent before it goes live.
 *
 * Pick an agent, and its suites are listed with their scenarios: who calls,
 * what they want, and the checks the agent has to pass. "Run tests" starts a
 * run, and the page follows it every two seconds while it is running, so each
 * scenario flips to its verdict as it finishes. Any member may run a suite;
 * writing one is an admin's.
 *
 * `?agent=`, `?suite=` and `?run=` are the view, so a run is a link.
 */

function ScenarioCard({
  scenario,
  lastStatus,
  canManage,
  onEdit,
  onDelete,
}: {
  scenario: Scenario;
  lastStatus: 'passed' | 'failed' | 'not_run' | null;
  canManage: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <li className="flex flex-col rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg)] p-4">
      <div className="flex items-start justify-between gap-2">
        <h4 className="text-[13.5px] font-medium">{scenario.name}</h4>
        {lastStatus ? (
          <Pill tone={lastStatus === 'passed' ? 'positive' : lastStatus === 'failed' ? 'negative' : 'muted'}>
            {lastStatus === 'passed' ? 'Passed' : lastStatus === 'failed' ? 'Failed' : 'Not run'}
          </Pill>
        ) : null}
      </div>
      <dl className="mt-2.5 space-y-2 text-[12.5px]">
        <div>
          <dt className="text-[11px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase">Caller</dt>
          <dd className="mt-0.5 line-clamp-3 text-[var(--text-muted)]">{scenario.persona}</dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase">Wants to</dt>
          <dd className="mt-0.5 line-clamp-2 text-[var(--text-muted)]">{scenario.goal}</dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase">
            Passes if the agent
          </dt>
          <dd>
            <ul className="mt-0.5 list-disc space-y-0.5 pl-4 text-[var(--text)]">
              {scenario.success_criteria.slice(0, 4).map((criterion, i) => (
                <li key={i}>{criterion}</li>
              ))}
              {scenario.success_criteria.length > 4 ? (
                <li className="list-none text-[var(--text-faint)]">+{scenario.success_criteria.length - 4} more</li>
              ) : null}
            </ul>
          </dd>
        </div>
      </dl>
      {canManage ? (
        <div className="mt-auto flex gap-1 pt-3">
          <button
            type="button"
            onClick={onEdit}
            className="inline-flex items-center gap-1.5 rounded-[var(--radius)] px-1.5 py-1 text-[12.5px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
          >
            <PencilLine size={13} aria-hidden />
            Edit
          </button>
          <button
            type="button"
            onClick={onDelete}
            className="inline-flex items-center gap-1.5 rounded-[var(--radius)] px-1.5 py-1 text-[12.5px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--danger)]"
          >
            <Trash2 size={13} aria-hidden />
            Remove
          </button>
        </div>
      ) : null}
    </li>
  );
}

function NewSuiteModal({ onClose, onCreate }: { onClose: () => void; onCreate: (name: string) => Promise<void> }) {
  const [name, setName] = useState('Pre-launch checks');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <FormModal title="New test suite" onClose={onClose}>
      <form
        noValidate
        onSubmit={async (event) => {
          event.preventDefault();
          if (!name.trim()) {
            setError('Name the suite.');
            return;
          }
          setSaving(true);
          setError(null);
          try {
            await onCreate(name.trim());
            onClose();
          } catch (err) {
            setError(err instanceof Error ? err.message : 'The suite could not be created.');
            setSaving(false);
          }
        }}
      >
        <label htmlFor="suite-name" className="mb-1.5 block text-[12px] font-medium text-[var(--text-muted)]">
          Suite name
        </label>
        <Input id="suite-name" autoFocus maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
        <p className="mt-2 text-[12px] text-[var(--text-faint)]">
          A suite is a set of scenarios you run together, such as before every prompt change.
        </p>
        <FormError>{error}</FormError>
        <ModalFooter onCancel={onClose} confirmLabel="Create suite" pending={saving} />
      </form>
    </FormModal>
  );
}

function TestCallersInner() {
  const evals = useEvalsApi();
  const canManage = useCanManageEvals();
  const agents = useWorkspaceAgents();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname() ?? '/evals/test-callers';

  const usable = (agents.data ?? []).filter((a) => (a.status ?? '').toLowerCase() !== 'removed');
  const agentId = params?.get('agent') || usable[0]?.id || '';
  const suitesKey = evals.workspaceId && agentId ? `suites|${evals.workspaceId}|${agentId}` : null;
  const suites = useLoad<Suite[]>(suitesKey, () => evals.listSuites(agentId));

  const suiteParam = params?.get('suite');
  const suite = suites.data?.find((s) => s.id === suiteParam) ?? suites.data?.[0] ?? null;

  const runId = params?.get('run') || suite?.last_run?.id || null;
  const runKey = evals.workspaceId && runId ? `run|${evals.workspaceId}|${runId}` : null;
  const run = useLoad<Run>(runKey, () => evals.getRun(runId!));
  useRunPolling(run.data?.status === 'running', run.refresh);

  const historyKey = evals.workspaceId && suite ? `runs|${evals.workspaceId}|${suite.id}` : null;
  const history = useLoad<Run[]>(historyKey, () => evals.listRuns(suite!.id));

  // A run that just finished refreshes the history and the suite's last run.
  const finished = run.data?.status === 'completed' ? run.data.id : null;
  const { refresh: refreshHistory } = history;
  const { refresh: refreshSuites } = suites;
  useEffect(() => {
    if (!finished) return;
    void refreshHistory();
    void refreshSuites();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finished]);

  const [starting, setStarting] = useState(false);
  const [editing, setEditing] = useState<ScenarioDraft | null | 'new'>(null);
  const [creatingSuite, setCreatingSuite] = useState(false);
  const [removing, setRemoving] = useState<Scenario | 'suite' | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const setView = (mutate: (search: URLSearchParams) => void) => {
    const search = new URLSearchParams(params?.toString() ?? '');
    mutate(search);
    const text = search.toString();
    router.replace(text ? `${pathname}?${text}` : pathname, { scroll: false });
  };

  const startRun = async () => {
    if (!suite) return;
    setStarting(true);
    try {
      const started = await evals.startRun(suite.id);
      setView((search) => {
        search.set('suite', suite.id);
        search.set('run', started.id);
      });
      void history.refresh();
    } catch (err) {
      toast.danger('The tests could not start', userMessage(err, 'Try again in a moment.'));
    } finally {
      setStarting(false);
    }
  };

  const saveScenarios = async (scenarios: ScenarioDraft[], success: string) => {
    if (!suite) return;
    try {
      await evals.updateSuite(suite.id, { scenarios });
      await suites.refresh();
      toast.success(success);
    } catch (err) {
      throw new Error(userMessage(err, 'The scenario could not be saved.'));
    }
  };

  const lastResult = (scenarioId: string) => {
    if (!run.data || run.data.suite_id !== suite?.id) return null;
    return run.data.results?.find((r) => r.scenario_id === scenarioId)?.status ?? null;
  };

  if (agents.error) return <LoadError error={agents.error} what="agents" onRetry={agents.reload} />;
  if (agents.loading || !agents.data) return <SkeletonRows rows={3} label="Loading agents" />;
  if (usable.length === 0) {
    return (
      <EmptyState
        icon={Bot}
        title="Create an agent to test"
        action={
          <Link href="/agents/new" className={buttonClass('primary')}>
            New agent
          </Link>
        }
      >
        Test callers ring an agent with scripted scenarios before it takes real calls.
      </EmptyState>
    );
  }

  return (
    <>
      <div className="mb-5 flex flex-col gap-3 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-3 sm:flex-row sm:items-center">
        <label htmlFor="tc-agent" className="text-[12.5px] font-medium text-[var(--text-muted)]">
          Agent
        </label>
        <Select
          id="tc-agent"
          value={agentId}
          onChange={(event) => setView((search) => {
            search.set('agent', event.target.value);
            search.delete('suite');
            search.delete('run');
          })}
          className="sm:w-[240px]"
        >
          {usable.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agent.name}
            </option>
          ))}
        </Select>
        {suites.data && suites.data.length > 1 ? (
          <>
            <label htmlFor="tc-suite" className="text-[12.5px] font-medium text-[var(--text-muted)] sm:ml-3">
              Suite
            </label>
            <Select
              id="tc-suite"
              value={suite?.id ?? ''}
              onChange={(event) => setView((search) => {
                search.set('suite', event.target.value);
                search.delete('run');
              })}
              className="sm:w-[220px]"
            >
              {suites.data.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </>
        ) : null}
        {canManage && suites.data && suites.data.length > 0 ? (
          <button
            type="button"
            onClick={() => setCreatingSuite(true)}
            className="inline-flex items-center gap-1.5 self-start rounded-[var(--radius)] px-2 py-1.5 text-[12.5px] font-medium text-[var(--accent)] hover:bg-[var(--surface-hover)] sm:ml-auto sm:self-center"
          >
            <Plus size={14} aria-hidden />
            New suite
          </button>
        ) : null}
      </div>

      {suites.error ? (
        <LoadError error={suites.error} what="test suites" onRetry={suites.reload} />
      ) : suites.loading || !suites.data ? (
        <div role="status" aria-label="Loading test suites" className="grid gap-3 sm:grid-cols-2">
          <Skeleton className="h-[180px] rounded-[var(--radius-lg)]" />
          <Skeleton className="h-[180px] rounded-[var(--radius-lg)]" />
        </div>
      ) : !suite ? (
        <EmptyState
          icon={FlaskConical}
          title="No test suite for this agent yet"
          action={
            canManage ? (
              <Button variant="primary" onClick={() => setCreatingSuite(true)}>
                <Plus size={15} aria-hidden />
                Create a test suite
              </Button>
            ) : undefined
          }
        >
          {canManage
            ? 'Write the callers your agent should handle, such as a price objection or a wrong number, and run them before every change goes live.'
            : 'A workspace admin writes the test scenarios. Once there is a suite, anyone can run it.'}
        </EmptyState>
      ) : (
        <div className="flex flex-col gap-6">
          <section>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-[15px] font-semibold">{suite.name}</h3>
                <p className="mt-0.5 text-[12.5px] text-[var(--text-muted)]">
                  {suite.scenarios.length} {suite.scenarios.length === 1 ? 'scenario' : 'scenarios'}
                  {suite.last_run?.created_at ? ` · last run ${callTime(suite.last_run.created_at)}` : ' · never run'}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {canManage ? (
                  <>
                    <Button onClick={() => setEditing('new')}>
                      <Plus size={14} aria-hidden />
                      Add scenario
                    </Button>
                    <Button variant="ghost" onClick={() => { setRemoveError(null); setRemoving('suite'); }}>
                      Delete suite
                    </Button>
                  </>
                ) : null}
                <Button
                  variant="primary"
                  loading={starting}
                  disabled={suite.scenarios.length === 0 || run.data?.status === 'running'}
                  onClick={() => void startRun()}
                >
                  {starting ? null : <Play size={14} aria-hidden />}
                  {run.data?.status === 'running' ? 'Running…' : 'Run tests'}
                </Button>
              </div>
            </div>

            {suite.scenarios.length === 0 ? (
              <EmptyState
                title="Add the first scenario"
                action={
                  canManage ? (
                    <Button variant="primary" onClick={() => setEditing('new')}>
                      <Plus size={15} aria-hidden />
                      Add scenario
                    </Button>
                  ) : undefined
                }
              >
                A scenario is one caller: who they are, what they want, and what the agent must do for
                the test to pass.
              </EmptyState>
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {suite.scenarios.map((scenario) => (
                  <ScenarioCard
                    key={scenario.id}
                    scenario={scenario}
                    lastStatus={lastResult(scenario.id)}
                    canManage={canManage}
                    onEdit={() => setEditing(scenario)}
                    onDelete={() => {
                      setRemoveError(null);
                      setRemoving(scenario);
                    }}
                  />
                ))}
              </ul>
            )}
          </section>

          {runId ? (
            run.error ? (
              <LoadError error={run.error} what="this test run" onRetry={run.reload} />
            ) : run.loading || !run.data ? (
              <SkeletonRows rows={Math.max(2, suite.scenarios.length)} label="Loading the test run" />
            ) : (
              <RunPanel run={run.data} scenarios={suite.scenarios} />
            )
          ) : null}

          <section aria-labelledby="run-history">
            <h3 id="run-history" className="mb-2 text-[11.5px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase">
              Run history
            </h3>
            {history.error ? (
              <LoadError error={history.error} what="run history" onRetry={history.reload} />
            ) : history.loading || !history.data ? (
              <SkeletonRows rows={2} label="Loading run history" />
            ) : history.data.length === 0 ? (
              <p className="rounded-[var(--radius-lg)] border border-[var(--border)] px-4 py-5 text-center text-[13px] text-[var(--text-muted)]">
                This suite has not been run yet. Press Run tests to call the agent with every scenario.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border)] overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)]">
                {history.data.map((past) => {
                  const current = past.id === run.data?.id;
                  return (
                    <li key={past.id}>
                      <button
                        type="button"
                        aria-current={current || undefined}
                        onClick={() => setView((search) => {
                          search.set('suite', suite.id);
                          search.set('run', past.id);
                        })}
                        className={`flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-left text-[13px] transition-colors hover:bg-[var(--surface)] ${current ? 'bg-[var(--surface)]' : ''}`}
                      >
                        <span className="min-w-[140px] font-medium">{callTime(past.created_at) ?? 'Run'}</span>
                        {past.status === 'running' ? (
                          <Pill tone="active">Running</Pill>
                        ) : (
                          <span className="flex flex-wrap gap-1.5">
                            <Pill tone="positive">{past.passed} passed</Pill>
                            <Pill tone={past.failed > 0 ? 'negative' : 'muted'}>{past.failed} failed</Pill>
                            {past.not_run > 0 ? <Pill tone="muted">{past.not_run} not run</Pill> : null}
                          </span>
                        )}
                        {current ? <span className="ml-auto text-[12px] text-[var(--text-faint)]">Showing</span> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}

      {editing && suite ? (
        <ScenarioModal
          initial={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSave={(scenario) =>
            scenario.id
              ? saveScenarios(
                  suite.scenarios.map((s) => (s.id === scenario.id ? { ...s, ...scenario } : s)),
                  'Scenario saved',
                )
              : saveScenarios([...suite.scenarios, scenario], 'Scenario added')
          }
        />
      ) : null}

      {creatingSuite ? (
        <NewSuiteModal
          onClose={() => setCreatingSuite(false)}
          onCreate={async (name) => {
            try {
              const created = await evals.createSuite({ agent_id: agentId, name, scenarios: [] });
              await suites.refresh();
              setView((search) => {
                search.set('agent', agentId);
                search.set('suite', created.id);
                search.delete('run');
              });
              toast.success('Test suite created', 'Add the scenarios it should run.');
            } catch (err) {
              throw new Error(userMessage(err, 'The suite could not be created.'));
            }
          }}
        />
      ) : null}

      {removing && suite ? (
        <ConfirmDialog
          title={removing === 'suite' ? `Delete “${suite.name}”?` : `Remove “${removing.name}”?`}
          confirmLabel={removing === 'suite' ? 'Delete suite' : 'Remove scenario'}
          tone="danger"
          busy={removeBusy}
          error={removeError}
          onCancel={() => setRemoving(null)}
          onConfirm={async () => {
            setRemoveBusy(true);
            setRemoveError(null);
            try {
              if (removing === 'suite') {
                await evals.deleteSuite(suite.id);
                setView((search) => {
                  search.delete('suite');
                  search.delete('run');
                });
                await suites.refresh();
                toast.success('Test suite deleted');
              } else {
                await evals.updateSuite(suite.id, {
                  scenarios: suite.scenarios.filter((s) => s.id !== removing.id),
                });
                await suites.refresh();
                toast.success('Scenario removed');
              }
              setRemoving(null);
            } catch (err) {
              setRemoveError(userMessage(err, 'That could not be removed.'));
            } finally {
              setRemoveBusy(false);
            }
          }}
        >
          <p>
            {removing === 'suite'
              ? 'Its scenarios and every run are deleted. This cannot be undone.'
              : 'Past runs keep their results for it. Future runs skip it.'}
          </p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

export default function TestCallersPage() {
  return (
    <Suspense fallback={<SkeletonRows rows={3} label="Loading test callers" />}>
      <TestCallersInner />
    </Suspense>
  );
}

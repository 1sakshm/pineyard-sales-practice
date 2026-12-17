'use client';

import { useState } from 'react';
import { Eye, Mail, Plus, Send } from 'lucide-react';
import { Button } from '@/components/ui/primitives';
import { OverflowMenu } from '@/components/ui/overflow-menu';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { FormModal } from '@/components/agents/form-modal';
import { Switch } from '@/components/agents/switch';
import { toast } from '@/components/ui/toast';
import { useScorecards, useWorkspaceAgents } from '@/components/evals/use-references';
import { useLoad } from '@/components/evals/use-load';
import { EmptyState, LoadError, Skeleton, SkeletonRows } from '@/components/evals/states';
import { Pill } from '@/components/evals/score';
import { ReportForm } from '@/components/evals/report-form';
import { useApi } from '@/lib/api';
import { useCanManageEvals, useEvalsApi } from '@/lib/evals/api';
import { userMessage } from '@/lib/errors';
import { absoluteTime, relativeTime } from '@/lib/format';
import { callTime, scheduleSentence } from '@/lib/evals/format';
import type { MemberList } from '@/lib/types';
import type { Report, ReportInput, ReportPreview } from '@/lib/evals/types';

/**
 * Scheduled email reports: a digest of how calls scored, sent to the team
 * daily or weekly.
 *
 * Preview renders the exact email in a sandboxed frame (no scripts, no
 * same-origin access), so what is seen here is what recipients get. Send now
 * delivers it immediately, and says plainly when this environment cannot send
 * email at all rather than reporting a failure the reader can fix.
 */

function When({ iso, empty }: { iso: string | null; empty: string }) {
  if (!iso) return <span className="text-[var(--text-faint)]">{empty}</span>;
  return <span title={absoluteTime(iso)}>{callTime(iso)} <span className="text-[var(--text-faint)]">({relativeTime(iso)})</span></span>;
}

function PreviewModal({ report, onClose }: { report: Report; onClose: () => void }) {
  const evals = useEvalsApi();
  const preview = useLoad<ReportPreview>(
    evals.workspaceId ? `preview|${evals.workspaceId}|${report.id}|${report.updated_at}` : null,
    () => evals.previewReport(report.id),
  );
  return (
    <FormModal title={`Preview: ${report.name}`} onClose={onClose} size="wide">
      {preview.error ? (
        <LoadError error={preview.error} what="the preview" onRetry={preview.reload} />
      ) : preview.loading || !preview.data ? (
        <div role="status" aria-label="Loading the preview">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="mt-3 h-[420px] rounded-[var(--radius)]" />
        </div>
      ) : (
        <div>
          <dl className="mb-3 space-y-1 text-[12.5px]">
            <div className="flex gap-2">
              <dt className="w-[56px] shrink-0 text-[var(--text-faint)]">Subject</dt>
              <dd className="font-medium">{preview.data.subject}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="w-[56px] shrink-0 text-[var(--text-faint)]">To</dt>
              <dd className="text-[var(--text-muted)]">{report.recipients.join(', ')}</dd>
            </div>
          </dl>
          <iframe
            title={`Email preview: ${preview.data.subject}`}
            // Empty sandbox: no scripts, no forms, no same-origin access. The
            // email is rendered as a document and nothing else.
            sandbox=""
            // An image in the email (built upstream from call data) still
            // loads; it must not carry this page's address with it.
            referrerPolicy="no-referrer"
            srcDoc={preview.data.html}
            className="h-[min(60vh,560px)] w-full rounded-[var(--radius)] border border-[var(--border)] bg-white"
          />
        </div>
      )}
    </FormModal>
  );
}

export default function ReportsPage() {
  const evals = useEvalsApi();
  const api = useApi();
  const canManage = useCanManageEvals();
  const agents = useWorkspaceAgents();
  const scorecards = useScorecards();
  const reports = useLoad<Report[]>(evals.workspaceId ? `reports|${evals.workspaceId}` : null, () =>
    evals.listReports(),
  );
  // Suggestions for the recipients box. Best-effort: a failure leaves typing.
  const members = useLoad<MemberList>(
    evals.workspaceId && canManage ? `members|${evals.workspaceId}` : null,
    () => api<MemberList>(`/api/workspaces/${evals.workspaceId}/members`),
  );

  const [editing, setEditing] = useState<Report | 'new' | null>(null);
  const [previewing, setPreviewing] = useState<Report | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const [toggling, setToggling] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Report | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const usableAgents = (agents.data ?? []).filter((a) => (a.status ?? '').toLowerCase() !== 'removed');
  const agentName = (id: string | null) => (id ? (agents.data?.find((a) => a.id === id)?.name ?? null) : null);
  const scorecardName = (id: string | null) => (id ? (scorecards.data?.find((c) => c.id === id)?.name ?? null) : null);

  const save = async (input: ReportInput, existing: Report | null) => {
    try {
      if (existing) await evals.updateReport(existing.id, input);
      else await evals.createReport(input);
      await reports.refresh();
      toast.success(existing ? 'Report saved' : 'Report scheduled', scheduleSentence({ ...input, day_of_week: input.day_of_week ?? null, timezone: input.timezone ?? 'Asia/Kolkata' }) + '.');
    } catch (err) {
      throw new Error(userMessage(err, 'The report could not be saved.'));
    }
  };

  const sendNow = async (report: Report) => {
    setSending(report.id);
    try {
      const result = await evals.sendReportNow(report.id);
      if (result.sent) {
        toast.success(
          'Report sent',
          `Sent to ${result.recipients.length} ${result.recipients.length === 1 ? 'person' : 'people'}.`,
        );
        void reports.refresh();
      } else if (result.reason === 'not_configured') {
        toast.danger('Not sent', "Email sending isn't set up on this environment yet. Preview shows exactly what recipients will get.");
      } else {
        toast.danger('Not sent', 'The report could not be sent. Try again in a moment.');
      }
    } catch (err) {
      toast.danger('Not sent', userMessage(err, 'The report could not be sent. Try again in a moment.'));
    } finally {
      setSending(null);
    }
  };

  const toggle = async (report: Report, next: boolean) => {
    setToggling(report.id);
    try {
      await evals.updateReport(report.id, { enabled: next });
      await reports.refresh();
      toast.success(next ? 'Report turned on' : 'Report paused', next ? scheduleSentence(report) + '.' : 'It will not be sent until you turn it back on.');
    } catch (err) {
      toast.danger('Could not change the report', userMessage(err, 'Try again in a moment.'));
    } finally {
      setToggling(null);
    }
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-[64ch] text-[13px] text-[var(--text-muted)]">
          A digest of how calls scored: totals, pass rate, the questions failing most and the lowest
          scoring calls, emailed to your team on a schedule.
        </p>
        {canManage ? (
          <Button variant="primary" onClick={() => setEditing('new')} disabled={!agents.data}>
            <Plus size={15} aria-hidden />
            New report
          </Button>
        ) : null}
      </div>

      {reports.error ? (
        <LoadError error={reports.error} what="reports" onRetry={reports.reload} />
      ) : reports.loading || !reports.data ? (
        <SkeletonRows rows={2} label="Loading reports" />
      ) : reports.data.length === 0 ? (
        <EmptyState
          icon={Mail}
          title="No reports scheduled"
          action={
            canManage ? (
              <Button variant="primary" onClick={() => setEditing('new')} disabled={!agents.data}>
                <Plus size={15} aria-hidden />
                Schedule a report
              </Button>
            ) : undefined
          }
        >
          {canManage
            ? 'Send the week’s scores to your team leads every Monday morning, or a daily summary at close of business.'
            : 'A workspace admin can schedule a report to be emailed to your team.'}
        </EmptyState>
      ) : (
        <ul className="flex flex-col gap-3">
          {reports.data.map((report) => {
            const agent = agentName(report.agent_id);
            const card = scorecardName(report.scorecard_id);
            return (
              <li
                key={report.id}
                className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg)] px-4 py-3.5"
              >
                <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
                  <div className="min-w-[220px] flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-[14px] font-medium">{report.name}</h3>
                      {report.enabled ? null : <Pill tone="muted">Paused</Pill>}
                    </div>
                    <p className="mt-0.5 text-[12.5px] text-[var(--text-muted)]">
                      {scheduleSentence(report)} · {agent ?? 'Agent not in this workspace'}
                      {card ? ` · ${card}` : ''}
                    </p>
                    <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Recipients">
                      {report.recipients.map((email) => (
                        <li key={email} className="rounded-full bg-[var(--surface-hover)] px-2 py-0.5 text-[12px]">
                          {email}
                        </li>
                      ))}
                    </ul>
                  </div>

                  <dl className="grid min-w-[200px] grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12.5px]">
                    <dt className="text-[var(--text-faint)]">Last sent</dt>
                    <dd>
                      <When iso={report.last_sent_at} empty="Not sent yet" />
                    </dd>
                    <dt className="text-[var(--text-faint)]">Next</dt>
                    <dd>{report.enabled ? <When iso={report.next_run_at} empty="Not scheduled" /> : <span className="text-[var(--text-faint)]">Paused</span>}</dd>
                  </dl>

                  <div className="flex flex-wrap items-center gap-2">
                    {canManage ? (
                      <Switch
                        label={`Send ${report.name} on schedule`}
                        checked={report.enabled}
                        pending={toggling === report.id}
                        onChange={(next) => void toggle(report, next)}
                      />
                    ) : null}
                    <Button onClick={() => setPreviewing(report)}>
                      <Eye size={14} aria-hidden />
                      Preview
                    </Button>
                    {canManage ? (
                      <>
                        <Button loading={sending === report.id} onClick={() => void sendNow(report)}>
                          {sending === report.id ? null : <Send size={14} aria-hidden />}
                          Send now
                        </Button>
                        <OverflowMenu
                          label={`More actions for ${report.name}`}
                          items={[
                            { key: 'edit', label: 'Edit', onSelect: () => setEditing(report) },
                            { key: 'sep', separator: true },
                            {
                              key: 'delete',
                              label: 'Delete',
                              destructive: true,
                              onSelect: () => {
                                setDeleteError(null);
                                setDeleting(report);
                              },
                            },
                          ]}
                        />
                      </>
                    ) : null}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {editing ? (
        <ReportForm
          initial={editing === 'new' ? null : editing}
          agents={usableAgents}
          scorecards={scorecards.data ?? []}
          memberEmails={(members.data?.members ?? []).map((m) => m.account.email).filter(Boolean)}
          onClose={() => setEditing(null)}
          onSave={(input) => save(input, editing === 'new' ? null : editing)}
        />
      ) : null}

      {previewing ? <PreviewModal report={previewing} onClose={() => setPreviewing(null)} /> : null}

      {deleting ? (
        <ConfirmDialog
          title={`Delete “${deleting.name}”?`}
          confirmLabel="Delete report"
          tone="danger"
          busy={deleteBusy}
          error={deleteError}
          onCancel={() => setDeleting(null)}
          onConfirm={async () => {
            setDeleteBusy(true);
            setDeleteError(null);
            try {
              await evals.deleteReport(deleting.id);
              await reports.refresh();
              toast.success('Report deleted');
              setDeleting(null);
            } catch (err) {
              setDeleteError(userMessage(err, 'The report could not be deleted.'));
            } finally {
              setDeleteBusy(false);
            }
          }}
        >
          <p>Its recipients stop getting it. Emails already sent are not affected.</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

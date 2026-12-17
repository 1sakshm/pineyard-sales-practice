import { Worker } from 'bullmq';
import { createWorkerConnection } from '../connection.js';
import { QUEUE_NAMES, type PracticeJobData } from '../types.js';
import { runInviteJob } from '../../../services/practiceInvites.js';

/**
 * Sales Practice invitations (docs/plans/2026-11-24-sales-practice-v2.md §7.1).
 *
 * Concurrency 2: Clerk and the mail provider are both rate limited, and a
 * thousand-agent import is not urgent to the second. A job's last attempt is
 * told it is final so it records FAILED with the provider's error code; the
 * earlier ones throw and BullMQ retries them with the row still QUEUED.
 */
export function createPracticeWorker(): Worker<PracticeJobData> {
  const worker = new Worker<PracticeJobData>(
    QUEUE_NAMES.PRACTICE,
    async (job) => {
      if (job.data.kind !== 'invite') return;
      const attempts = job.opts.attempts ?? 1;
      await runInviteJob(job.data, { final: job.attemptsMade + 1 >= attempts });
    },
    { connection: createWorkerConnection(), concurrency: 2 },
  );

  worker.on('failed', (job, err) => {
    // Never the address: the job carries only the row id.
    console.warn(
      `[queue:${QUEUE_NAMES.PRACTICE}] ${job?.data?.target ?? 'unknown'} invite ${job?.data?.id ?? 'unknown'} ` +
        `attempt ${job?.attemptsMade ?? 0} failed: ${err.message}`,
    );
  });

  return worker;
}

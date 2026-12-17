import type { PhoneNumberReleaseReason, Prisma } from '@prisma/client';

/**
 * The `PhoneNumberRental` history: one row per (number, workspace) tenancy.
 *
 * Both helpers take the caller's transaction and must run AFTER that
 * transaction's conditional write on `PhoneNumber` succeeded, so a history row
 * exists exactly when the tenancy change it describes committed. A rolled-back
 * rent leaves no open row; a release that matched nothing closes nothing.
 */
type Tx = Prisma.TransactionClient;

/**
 * Closes any tenancy still open on these numbers before a new one opens.
 *
 * Every caller has just won a conditional claim on the number, so an open row
 * here is stale by proof: a release served by a build that did not write
 * history (the deploy window, while the migration's backfill already exists)
 * left it behind. Without this the partial unique index
 * `PhoneNumberRental_open_key` turned every later rent of that number into a
 * 500. Closed as STAFF: nobody on the workspace side recorded giving it back.
 */
async function closeStaleOpen(tx: Tx, phoneNumberIds: string[], at: Date): Promise<void> {
  await tx.phoneNumberRental.updateMany({
    where: { phoneNumberId: { in: phoneNumberIds }, releasedAt: null },
    data: { releasedAt: at, reason: 'STAFF' },
  });
}

/** Starts a tenancy, after closing any stale open row on the number. */
export async function openRental(
  tx: Tx,
  phoneNumberId: string,
  workspaceId: string,
  at: Date,
): Promise<void> {
  await closeStaleOpen(tx, [phoneNumberId], at);
  await tx.phoneNumberRental.create({
    data: { phoneNumberId, workspaceId, rentedAt: at },
  });
}

/** `openRental` for many numbers in two statements (bulk rent). */
export async function openRentals(
  tx: Tx,
  phoneNumberIds: string[],
  workspaceId: string,
  at: Date,
): Promise<void> {
  await closeStaleOpen(tx, phoneNumberIds, at);
  await tx.phoneNumberRental.createMany({
    data: phoneNumberIds.map((phoneNumberId) => ({ phoneNumberId, workspaceId, rentedAt: at })),
  });
}

/** Ends the open tenancy of this number in this workspace. */
export async function closeRental(
  tx: Tx,
  phoneNumberId: string,
  workspaceId: string,
  reason: PhoneNumberReleaseReason,
  at: Date,
): Promise<void> {
  const closed = await tx.phoneNumberRental.updateMany({
    where: { phoneNumberId, workspaceId, releasedAt: null },
    data: { releasedAt: at, reason },
  });

  // No open row: a tenancy that began outside every path that opens one (a
  // row written by hand, or a gap around the backfill). The release still
  // happened and still belongs in the history, just without a known start.
  if (closed.count === 0) {
    await tx.phoneNumberRental.create({
      data: { phoneNumberId, workspaceId, rentedAt: null, releasedAt: at, reason },
    });
  }
}

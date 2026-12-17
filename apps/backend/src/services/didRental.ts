import type { PhoneNumber, Prisma, Workspace } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { env } from '../lib/env.js';
import { addOneMonth } from '../lib/billingCycle.js';
import { closeRental, openRental, openRentals } from '../lib/rentalHistory.js';

/**
 * Renting and releasing DIDs, and the only module in this service that moves
 * credits.
 *
 * Renting is internal. Nothing is bought upstream, no DID is mapped to a
 * client, no routing is created: a rented DID is a row with a `workspaceId` on
 * it and a charge in the ledger. Making it ring is a later slice.
 *
 * Every balance change is a **conditional write** inside a transaction, never
 * a read followed by a write. That distinction is the whole safety argument
 * here: Postgres runs READ COMMITTED, so two transactions can both read
 * "unowned" or both read "can afford it" and both proceed. A conditional write
 * takes a row lock and matches nothing when the precondition has already been
 * consumed, which is what makes a double rental and a negative balance
 * unreachable rather than merely unlikely.
 */

/** The DID was gone by the time the claim ran — already rented, or never there. */
export class PhoneNumberTakenError extends Error {
  constructor() {
    super('That number is no longer available.');
    this.name = 'PhoneNumberTakenError';
  }
}

/** Bulk rent: these ids were not free (rented, released upstream, or never
 *  there). A subclass, so a caller that only knows the single-rent error still
 *  catches it. */
export class PhoneNumbersTakenError extends PhoneNumberTakenError {
  constructor(readonly ids: string[]) {
    super();
    this.name = 'PhoneNumbersTakenError';
  }
}

/** Bulk rent by count: the pool holds fewer rentable numbers than asked for. */
export class NotEnoughNumbersError extends Error {
  constructor(readonly available: number) {
    super('Not enough numbers are available.');
    this.name = 'NotEnoughNumbersError';
  }
}

/** The owner's balance did not cover the price. Bulk rent fills in what was
 *  required and the balance it was judged against; the single rent does not. */
export class InsufficientCreditsError extends Error {
  constructor(
    readonly required?: bigint,
    readonly balance?: bigint,
  ) {
    super('Not enough credits to rent this number.');
    this.name = 'InsufficientCreditsError';
  }
}

/** Rentable means unowned, not released upstream, and not reserved: a number
 *  VoiceLink has given up is in nobody's hands but cannot ring for anybody,
 *  and a reserved one is handed out by staff only. Both are refused as
 *  "taken", so a workspace learns nothing about which it was. */
export const RENTABLE = {
  workspaceId: null,
  status: { not: 'RELEASED_UPSTREAM' },
  reservedAt: null,
} satisfies Prisma.PhoneNumberWhereInput;

/** Staff assign: the number's tenancy changed between the read and the
 *  write. Nothing was written; retrying reads the new state. */
export class PhoneNumberChangedError extends Error {
  constructor() {
    super('That number changed hands while it was being assigned. Try again.');
    this.name = 'PhoneNumberChangedError';
  }
}

/** Staff assign: VoiceLink released this number, so it can ring for nobody. */
export class PhoneNumberReleasedUpstreamError extends Error {
  constructor() {
    super('VoiceLink has released that number; it cannot be assigned.');
    this.name = 'PhoneNumberReleasedUpstreamError';
  }
}

/** The workspace does not hold this DID — another workspace's, or nobody's. */
export class PhoneNumberNotHeldError extends Error {
  constructor() {
    super('This workspace does not hold that number.');
    this.name = 'PhoneNumberNotHeldError';
  }
}

/** The DID is rented by a workspace, and the caller asked for something that
 *  only makes sense on an idle one. */
export class PhoneNumberInUseError extends Error {
  constructor() {
    super('That number is currently rented by a workspace.');
    this.name = 'PhoneNumberInUseError';
  }
}

/**
 * The CATALOG price: what this DID costs to rent from today.
 *
 * `null` means "staff did not price this one", so the configured global
 * default applies. It never means free — an explicit `0n` does, and the
 * nullish coalescing keeps the two distinguishable.
 *
 * This is the price a prospective renter is quoted. It is **not** what an
 * existing rental is charged; see `chargePriceOf`.
 */
export function priceOf(number: Pick<PhoneNumber, 'monthlyPriceCredits'>): bigint {
  return number.monthlyPriceCredits ?? env.didDefaultMonthlyPriceCredits;
}

/**
 * What an existing rental is charged: the price the workspace agreed to when
 * it took the number.
 *
 * Renewals used to read the catalog price, which made a rental's cost a live
 * value — re-pricing a DID, or correcting the global default, silently
 * re-billed every customer already renting one at a number they never agreed
 * to. The snapshot is the fix, and this is the only function renewals may use.
 *
 * The fallback covers rentals taken before the snapshot column existed, whose
 * catalog price is by definition still the one they agreed to.
 */
export function chargePriceOf(
  number: Pick<PhoneNumber, 'rentedPriceCredits' | 'monthlyPriceCredits'>,
): bigint {
  return number.rentedPriceCredits ?? priceOf(number);
}

export interface RentalRequest {
  phoneNumberId: string;
  workspace: Pick<Workspace, 'id' | 'ownerAccountId'>;
}

/**
 * Charges the workspace owner and assigns the DID, atomically.
 *
 * The owner pays, not the caller: an ADMIN who is not the owner may rent, but
 * the credits belong to the account that owns the workspace.
 *
 * Full price at the start of the month, no proration. Renting on the 28th
 * costs what renting on the 1st costs — a proration rule nobody has decided
 * would otherwise be invented here and live in the ledger forever.
 */
export async function rentPhoneNumber({
  phoneNumberId,
  workspace,
}: RentalRequest): Promise<PhoneNumber> {
  return prisma.$transaction(async (tx) => {
    // Read for the price only. Safety comes from the claim below, not from
    // this — anything decided here can be stale by the next statement.
    const candidate = await tx.phoneNumber.findFirst({
      where: { id: phoneNumberId, ...RENTABLE },
    });

    if (!candidate) throw new PhoneNumberTakenError();

    const price = priceOf(candidate);
    const now = new Date();

    // Claim: compare-and-set on "still unowned". Of two simultaneous rentals
    // exactly one matches; the other sees zero rows and is told the number is
    // taken. A released-for-non-payment DID is unowned too, and renting it
    // clears the marker.
    const claimed = await tx.phoneNumber.updateMany({
      where: { id: phoneNumberId, ...RENTABLE },
      data: {
        workspaceId: workspace.id,
        status: 'ASSIGNED',
        // The price is captured here, with the claim, and every renewal reads
        // it back. What the customer agreed to at this moment is what they
        // keep paying, whatever staff or the configured default do later.
        rentedPriceCredits: price,
        rentedAt: now,
        nextRenewalAt: addOneMonth(now),
        // A number renting out of the released pool starts clean.
        pastDueSince: null,
      },
    });

    if (claimed.count === 0) throw new PhoneNumberTakenError();

    // Debit: compare-and-set on "can still afford it". The `gte` guard is what
    // makes a negative balance unreachable — there is no window between
    // checking the balance and spending it. A miss throws, which rolls the
    // claim above back, so a DID is never held without a charge behind it.
    const debited = await tx.account.updateMany({
      where: { id: workspace.ownerAccountId, credits: { gte: price } },
      data: { credits: { decrement: price } },
    });

    if (debited.count === 0) throw new InsufficientCreditsError();

    await tx.creditTransaction.create({
      data: {
        accountId: workspace.ownerAccountId,
        workspaceId: workspace.id,
        phoneNumberId,
        amount: -price,
        type: 'DID_PURCHASE',
      },
    });

    await openRental(tx, phoneNumberId, workspace.id, now);

    return tx.phoneNumber.findUniqueOrThrow({ where: { id: phoneNumberId } });
  });
}

export interface BulkRentalRequest {
  ids?: string[];
  count?: number;
  workspace: Pick<Workspace, 'id' | 'ownerAccountId'>;
}

export interface BulkRentalResult {
  rented: PhoneNumber[];
  totalCredits: bigint;
}

/** Thrown inside the transaction so the claims roll back; translated outside
 *  it, where the balance can be read without the failed write in the way. */
class BulkShortfall extends Error {
  constructor(readonly required: bigint) {
    super('bulk rent shortfall');
  }
}

/**
 * Rents many DIDs in ONE transaction: all of them or none.
 *
 * Exactly one of `ids` (those numbers) or `count` (the first N rentable
 * numbers by `did`). Each number is claimed with the same conditional write
 * the single rent uses, because each needs its own price snapshot; any claim
 * that matches nothing throws and rolls back every claim before it. Then one
 * conditional debit of the sum — the owner either covers the whole order or
 * gets none of it, never a partial set they did not choose.
 *
 * A `count` order that loses a race for one of its candidates is refused as
 * taken rather than topped up from further down the pool: the client retries,
 * and the rule stays one sentence.
 */
export async function rentPhoneNumbers({
  ids,
  count,
  workspace,
}: BulkRentalRequest): Promise<BulkRentalResult> {
  try {
    return await prisma.$transaction(async (tx) => {
      let candidates: PhoneNumber[];

      // Both modes claim in `did` order: two bulk rents overlapping on a set
      // of numbers then lock them in the same order and cannot deadlock.
      if (ids) {
        candidates = await tx.phoneNumber.findMany({
          where: { id: { in: ids }, ...RENTABLE },
          orderBy: { did: 'asc' },
        });
        const found = new Set(candidates.map((n) => n.id));
        const missing = ids.filter((id) => !found.has(id));
        if (missing.length) throw new PhoneNumbersTakenError(missing);
      } else {
        const wanted = count ?? 0;
        candidates = await tx.phoneNumber.findMany({
          where: RENTABLE,
          orderBy: { did: 'asc' },
          take: wanted,
        });
        if (candidates.length < wanted) throw new NotEnoughNumbersError(candidates.length);
      }

      const now = new Date();
      let total = 0n;

      for (const candidate of candidates) {
        const price = priceOf(candidate);
        total += price;

        // Same compare-and-set as `rentPhoneNumber`; see the comments there.
        const claimed = await tx.phoneNumber.updateMany({
          where: { id: candidate.id, ...RENTABLE },
          data: {
            workspaceId: workspace.id,
            status: 'ASSIGNED',
            rentedPriceCredits: price,
            rentedAt: now,
            nextRenewalAt: addOneMonth(now),
            pastDueSince: null,
          },
        });

        if (claimed.count === 0) throw new PhoneNumbersTakenError([candidate.id]);
      }

      const debited = await tx.account.updateMany({
        where: { id: workspace.ownerAccountId, credits: { gte: total } },
        data: { credits: { decrement: total } },
      });

      if (debited.count === 0) throw new BulkShortfall(total);

      // Batched: at 100 numbers, a statement per row is 200 round trips
      // inside a transaction holding every claimed row's lock.
      await tx.creditTransaction.createMany({
        data: candidates.map((candidate) => ({
          accountId: workspace.ownerAccountId,
          workspaceId: workspace.id,
          phoneNumberId: candidate.id,
          amount: -priceOf(candidate),
          type: 'DID_PURCHASE' as const,
        })),
      });
      await openRentals(
        tx,
        candidates.map((n) => n.id),
        workspace.id,
        now,
      );

      const rented = await tx.phoneNumber.findMany({
        where: { id: { in: candidates.map((n) => n.id) } },
        orderBy: { did: 'asc' },
      });

      return { rented, totalCredits: total };
      // 100 claims run sequentially; Prisma's 5s default is too tight for that.
    }, { timeout: 30_000 });
  } catch (err) {
    if (err instanceof BulkShortfall) {
      // Read after the rollback: informational only, and possibly already
      // stale — the refusal itself was decided by the conditional debit.
      const owner = await prisma.account.findUnique({
        where: { id: workspace.ownerAccountId },
        select: { credits: true },
      });
      throw new InsufficientCreditsError(err.required, owner?.credits ?? 0n);
    }
    throw err;
  }
}

/**
 * Returns a DID to the pool.
 *
 * **No refund**, and the absence of any credit statement below is what
 * enforces it: the month was paid in full at its start, and handing the number
 * back partway through does not un-spend it. The UI says so before the click
 * rather than leaving it to be discovered in the ledger.
 */
export async function releasePhoneNumber({
  phoneNumberId,
  workspace,
}: RentalRequest): Promise<PhoneNumber> {
  return prisma.$transaction(async (tx) => {
    // Scoped to the workspace, so releasing another workspace's number finds
    // nothing rather than needing an ownership check somebody can forget.
    const released = await tx.phoneNumber.updateMany({
      where: { id: phoneNumberId, workspaceId: workspace.id },
      data: {
        workspaceId: null,
        status: 'UNASSIGNED',
        rentedPriceCredits: null,
        rentedAt: null,
        nextRenewalAt: null,
        pastDueSince: null,
      },
    });

    if (released.count === 0) throw new PhoneNumberNotHeldError();

    // Zero-amount marker. It carries the workspace it left, so the record
    // survives on that workspace's ledger after the DID is gone from it.
    await tx.creditTransaction.create({
      data: {
        accountId: workspace.ownerAccountId,
        workspaceId: workspace.id,
        phoneNumberId,
        amount: 0n,
        type: 'DID_RELEASE',
      },
    });

    await closeRental(tx, phoneNumberId, workspace.id, 'RELEASED_BY_WORKSPACE', new Date());

    return tx.phoneNumber.findUniqueOrThrow({ where: { id: phoneNumberId } });
  });
}

/**
 * Takes a DID back from its renter because VoiceLink reports it released.
 *
 * The workspace did not give it back and did not fail to pay; the carrier
 * took it, so it lands as `RELEASED_UPSTREAM` rather than in the rentable
 * pool, and billing stops with it. No refund, as with every release: what was
 * paid covered the time it was held.
 *
 * Conditional on the renter the caller saw, so a number the workspace released
 * (or staff moved) in the meantime is left to whoever now has it. Returns
 * whether this call took it.
 */
export async function releaseUpstreamPhoneNumber(
  phoneNumberId: string,
  workspaceId: string,
): Promise<boolean> {
  const now = new Date();

  return prisma.$transaction(async (tx) => {
    const released = await tx.phoneNumber.updateMany({
      where: { id: phoneNumberId, workspaceId },
      data: {
        workspaceId: null,
        status: 'RELEASED_UPSTREAM',
        rentedPriceCredits: null,
        rentedAt: null,
        nextRenewalAt: null,
        pastDueSince: null,
      },
    });

    if (released.count === 0) return false;

    const owner = await tx.workspace.findUnique({
      where: { id: workspaceId },
      select: { ownerAccountId: true },
    });

    // Zero-amount marker on the workspace's ledger, like the other releases:
    // a purchase with no counterpart would say they still hold the number.
    if (owner) {
      await tx.creditTransaction.create({
        data: {
          accountId: owner.ownerAccountId,
          workspaceId,
          phoneNumberId,
          amount: 0n,
          type: 'DID_RELEASE_UPSTREAM',
        },
      });
    }

    await closeRental(tx, phoneNumberId, workspaceId, 'RELEASED_UPSTREAM', now);

    return true;
  });
}

/**
 * Moves a DID between workspaces, or back to the pool, **without charging**.
 *
 * A staff override — correcting a mistake, seeding a workspace — not a sale.
 * No credits move, so no charge row is written: manufacturing a transaction
 * for a credit movement that did not happen puts fiction in the audit trail.
 *
 * Taking a number **away** from a workspace is a different matter. This used
 * to be an unconditional update: staff could reassign a DID a workspace had
 * paid for and the losing workspace's ledger would show a `DID_PURCHASE` with
 * no counterpart — the history asserting they still held a number that was
 * gone. The renewal path argues its own marker exists because it is "the only
 * durable record that this workspace ever held this number and how it lost
 * it"; the same is owed here. So:
 *
 * - Taking a DID from a workspace requires `force`, because it is not
 *   something to do by pasting the wrong id into a field.
 * - When it happens, the losing workspace gets a zero-amount `DID_RELEASE`
 *   row, so the number's departure is on the ledger that recorded its arrival.
 *
 * Assigning starts a billing cycle: the DID renews normally from here, at the
 * catalog price snapshotted now, and the receiving workspace's owner is
 * charged from the next renewal on. That is why a typo'd `workspaceId` is not
 * a harmless mistake, and why the route resolves the workspace before calling.
 */
export async function assignPhoneNumber(
  phoneNumberId: string,
  workspaceId: string | null,
  { force = false }: { force?: boolean } = {},
): Promise<PhoneNumber> {
  const now = new Date();

  return prisma.$transaction(async (tx) => {
    const current = await tx.phoneNumber.findUnique({ where: { id: phoneNumberId } });
    if (!current) throw new PhoneNumberNotHeldError();
    if (current.status === 'RELEASED_UPSTREAM') throw new PhoneNumberReleasedUpstreamError();

    const heldBy = current.workspaceId;
    const takingItAway = heldBy !== null && heldBy !== workspaceId;

    if (takingItAway && !force) throw new PhoneNumberInUseError();

    const data: Prisma.PhoneNumberUncheckedUpdateManyInput = workspaceId
      ? {
          workspaceId,
          status: 'ASSIGNED',
          rentedPriceCredits: priceOf(current),
          // Same workspace, same tenancy: keep its start so the number and
          // its open rental row agree on when it began.
          rentedAt: workspaceId === heldBy ? (current.rentedAt ?? now) : now,
          nextRenewalAt: addOneMonth(now),
          pastDueSince: null,
        }
      : {
          workspaceId: null,
          status: 'UNASSIGNED',
          rentedPriceCredits: null,
          rentedAt: null,
          nextRenewalAt: null,
          pastDueSince: null,
        };

    // Conditional on the holder read above, like every other tenancy write:
    // a rent, release or sync landing in between makes this match nothing,
    // and the whole assignment rolls back rather than overwriting it.
    const claimed = await tx.phoneNumber.updateMany({
      where: { id: phoneNumberId, workspaceId: heldBy, status: { not: 'RELEASED_UPSTREAM' } },
      data,
    });
    if (claimed.count === 0) throw new PhoneNumberChangedError();

    if (takingItAway) {
      const owner = await tx.workspace.findUnique({
        where: { id: heldBy },
        select: { ownerAccountId: true },
      });

      if (owner) {
        await tx.creditTransaction.create({
          data: {
            accountId: owner.ownerAccountId,
            workspaceId: heldBy,
            phoneNumberId,
            amount: 0n,
            type: 'DID_RELEASE',
          },
        });
      }
      // Outside the owner check: the tenancy ended whatever became of the
      // ledger's account, and an open row would block the next opener.
      await closeRental(tx, phoneNumberId, heldBy, 'STAFF', now);
    }

    const updated = await tx.phoneNumber.findUniqueOrThrow({ where: { id: phoneNumberId } });

    // Only a new tenancy opens a row. Re-assigning to the workspace already
    // holding the number restarts its billing cycle but is the same tenancy.
    if (workspaceId && workspaceId !== heldBy) {
      await openRental(tx, phoneNumberId, workspaceId, now);
    }

    return updated;
  });
}

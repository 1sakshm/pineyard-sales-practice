import { prisma } from './prisma.js';
import type { ParsedContactRow } from './contacts-csv.js';

/**
 * Rows per statement. A CSV upload carries up to ten thousand rows and as many
 * metadata columns as the operator's export had, so one statement for the
 * whole file is a parameter list and a payload no driver enjoys. Kept small
 * because the query engine holds its own copy of each chunk's payload, and the
 * API runs in 512 MB.
 */
const WRITE_CHUNK_SIZE = 500;

/** What one phone's rows add up to, after folding repeats within the file. */
interface FoldedRow {
  phone: string;
  name?: string;
  email?: string;
  tags: string[];
  metadata: Record<string, string>;
}

/**
 * Upserts a parsed CSV into a workspace's contact library and answers the
 * contact id for every row, in row order — so a phone repeated in the file
 * appears twice and the top-up core counts the repeat as a duplicate.
 *
 * Set-based rather than row by row. The row-at-a-time loop this replaces made
 * two sequential round trips per row, and at ten thousand rows on the
 * production database that ran for minutes and died before the campaign link
 * — the one step that makes the upload visible — was ever reached.
 *
 * The merge rule is the loop's, unchanged:
 *
 * - **A later file updates the columns it carries and leaves the rest.**
 *   Metadata merges key by key, and `name`/`email` are written only when the
 *   row has one. Replacing the whole object would let a narrower export drop
 *   variables the dispatcher needs.
 * - **Tags are replaced, not merged, when the row carries any**: they are a
 *   segmentation the operator maintains, and a union would make removing one
 *   impossible through the only door that sets them.
 * - **Repeats within one file fold in file order**, which is what the loop
 *   produced by applying them one after another.
 *
 * The update is one SQL statement per chunk with the merge done by Postgres
 * (`metadata || incoming`), so a concurrent write to the same contact cannot
 * be lost between a read here and a write back.
 *
 * **Every multi-row write takes its locks in one fixed order** (phones sorted
 * for the inserts, ids locked in order before each update). Two uploads that
 * share phones in different orders — overlapping exports, a re-sorted
 * re-export — would otherwise each hold rows the other waits on and deadlock.
 *
 * Not one transaction. Each chunk commits on its own, as each row did before:
 * a failure part-way leaves what was written in the library, and re-uploading
 * the file reuses it rather than duplicating it.
 */
export async function upsertContactRows(
  workspaceId: string,
  rows: readonly ParsedContactRow[],
): Promise<string[]> {
  const folded = foldByPhone(rows);
  const phones = [...folded.keys()].sort();
  const idByPhone = new Map<string, string>();

  for (const chunk of chunks(phones)) {
    const existing = await prisma.contact.findMany({
      where: { workspaceId, phone: { in: chunk } },
      select: { id: true, phone: true },
    });
    for (const row of existing) idByPhone.set(row.phone, row.id);
  }

  const fresh = phones.filter((phone) => !idByPhone.has(phone));
  // Phones this upload must merge into a row it did not create: the ones
  // already in the library, plus any a concurrent upload created under us.
  const toMerge = new Set(phones.filter((phone) => idByPhone.has(phone)));

  for (const chunk of chunks(fresh)) {
    const created = await prisma.contact.createManyAndReturn({
      data: chunk.map((phone) => {
        const row = folded.get(phone)!;
        return {
          workspaceId,
          phone,
          name: row.name,
          email: row.email,
          tags: row.tags,
          metadata: row.metadata,
        };
      }),
      // Another upload into this workspace may have created one of these
      // phones since the lookup. Skipped here, then merged into below.
      skipDuplicates: true,
      select: { id: true, phone: true },
    });
    for (const row of created) idByPhone.set(row.phone, row.id);

    if (created.length < chunk.length) {
      const lost = chunk.filter((phone) => !idByPhone.has(phone));
      const theirs = await prisma.contact.findMany({
        where: { workspaceId, phone: { in: lost } },
        select: { id: true, phone: true },
      });
      for (const row of theirs) {
        idByPhone.set(row.phone, row.id);
        toMerge.add(row.phone);
      }
    }
  }

  const mergeIds = [...toMerge].map((phone) => idByPhone.get(phone)!).sort();
  const phoneById = new Map([...idByPhone].map(([phone, id]) => [id, phone]));

  for (const chunk of chunks(mergeIds)) {
    const payload = chunk.map((id) => {
      const phone = phoneById.get(id)!;
      const row = folded.get(phone)!;
      return {
        id,
        name: row.name ?? null,
        email: row.email ?? null,
        tags: row.tags,
        metadata: row.metadata,
      };
    });

    await prisma.$transaction(
      async (tx) => {
        // An UPDATE ... FROM locks rows in whatever order its join plan
        // visits them, so lock them in id order first.
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "Contact"
          WHERE id = ANY(${chunk}::text[]) AND "workspaceId" = ${workspaceId}
          ORDER BY id
          FOR UPDATE`;
        if (locked.length !== chunk.length) {
          // A contact deleted between the lookup and here. Refusing beats
          // linking a list one contact short with nothing saying so.
          throw new Error(
            `[contacts] ${chunk.length - locked.length} contact(s) disappeared mid-upload`,
          );
        }

        await tx.$executeRaw`
          UPDATE "Contact" AS c SET
            name       = COALESCE(v.name, c.name),
            email      = COALESCE(v.email, c.email),
            tags       = CASE WHEN cardinality(v.tags) > 0 THEN v.tags ELSE c.tags END,
            metadata   = c.metadata || v.metadata,
            "updatedAt" = NOW()
          FROM jsonb_to_recordset(${JSON.stringify(payload)}::jsonb)
            AS v(id text, name text, email text, tags text[], metadata jsonb)
          WHERE c.id = v.id AND c."workspaceId" = ${workspaceId}`;
      },
      // Waits behind another upload's chunk of the same contacts, not just
      // its own two statements.
      { timeout: 30_000, maxWait: 10_000 },
    );
  }

  return rows.map((row) => {
    const id = idByPhone.get(row.phone);
    // Unreachable: every folded phone was found, created or re-read above.
    if (!id) throw new Error(`[contacts] no contact id for row ${row.row} after upsert`);
    return id;
  });
}

function foldByPhone(rows: readonly ParsedContactRow[]): Map<string, FoldedRow> {
  const folded = new Map<string, FoldedRow>();

  for (const row of rows) {
    const prior = folded.get(row.phone);
    folded.set(
      row.phone,
      prior
        ? {
            phone: row.phone,
            name: row.name ?? prior.name,
            email: row.email ?? prior.email,
            tags: row.tags.length > 0 ? row.tags : prior.tags,
            metadata: { ...prior.metadata, ...row.metadata },
          }
        : {
            phone: row.phone,
            name: row.name,
            email: row.email,
            tags: row.tags,
            metadata: row.metadata,
          },
    );
  }

  return folded;
}

function* chunks<T>(items: readonly T[]): Generator<T[]> {
  for (let start = 0; start < items.length; start += WRITE_CHUNK_SIZE) {
    yield items.slice(start, start + WRITE_CHUNK_SIZE);
  }
}

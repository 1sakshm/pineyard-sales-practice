/**
 * Email lists as admins paste them: separated by commas, semicolons, new
 * lines or spaces, possibly with `Name <a@b.c>` wrappers. Validation stays
 * the server's job (it reports each rejection with a reason); this only
 * splits and de-duplicates, case-insensitively, keeping the first spelling.
 */
export function splitEmails(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[\s,;]+/)) {
    const token = raw.replace(/^[<"'(]+|[>"')]+$/g, '').trim();
    if (!token) continue;
    const key = token.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(token);
  }
  return out;
}

const EMAIL_LIKE = /[^\s@,;<>"']+@[^\s@,;<>"']+\.[^\s@,;<>"']+/g;

/** The largest file the picker reads: a team list is kilobytes, and reading is synchronous. */
export const MAX_CSV_BYTES = 1_000_000;

/**
 * Lines longer than this are not scanned for emails beyond the first column:
 * EMAIL_LIKE retries from every position of a line with no `@`, which is
 * quadratic and freezes the tab on one long line.
 */
const MAX_SCANNED_LINE = 2_000;

/**
 * The emails in a CSV file: the first column of every row, plus anything else
 * on the row that looks like an email. A header row ("email") is dropped
 * because it does not look like one.
 */
export function emailsFromCsv(text: string): string[] {
  return emailsFromCsvLines(text);
}

/**
 * An address the server will take, checked the way it checks: one `@`, no
 * spaces or brackets, a dot in the domain and a TLD of two letters or more.
 * Used to count as the lead types; the server still has the last word and
 * reports each refusal with a reason.
 */
const VALID_EMAIL = /^[^\s@<>"',;()]+@[^\s@<>"',;()]+\.[A-Za-z]{2,}$/;

export function isValidEmail(value: string): boolean {
  return value.length <= 254 && VALID_EMAIL.test(value);
}

export interface RepEntry {
  email: string;
  name?: string;
}

export interface ParsedEntries {
  /** Valid, de-duplicated (case-insensitively, first spelling and first name kept). */
  entries: RepEntry[];
  /** Tokens that are not an email the server would take, as typed. */
  invalid: string[];
  /** Valid addresses listed more than once. */
  duplicates: number;
}

const MAX_NAME = 80;
const HEADER_WORDS = new Set(['email', 'e-mail', 'email address', 'name', 'full name', 'rep', 'agent']);

function cleanToken(raw: string): string {
  return raw.replace(/^[<"'(\s]+|[>"')\s]+$/g, '').trim();
}

function cleanName(raw: string): string | undefined {
  const name = raw.replace(/[<>"']/g, ' ').replace(/\s+/g, ' ').trim();
  if (!name || name.includes('@') || HEADER_WORDS.has(name.toLowerCase())) return undefined;
  return name.slice(0, MAX_NAME);
}

/** One line's entries: "Name, email", "email, Name", "Name <email>", or several emails. */
function lineEntries(line: string): Array<{ token: string; name?: string }> {
  const trimmed = line.trim();
  if (!trimmed) return [];
  // A header row ("name,email") is not an entry.
  const cells = trimmed.split(/[,;\t]/).map((cell) => cell.replace(/^["']|["']$/g, '').trim());
  if (cells.every((cell) => !cell || HEADER_WORDS.has(cell.toLowerCase()))) return [];

  const withAt = cells.filter((cell) => cell.includes('@'));
  if (withAt.length === 0) return [{ token: trimmed }];
  if (withAt.length === 1 && (withAt[0].match(/@/g)?.length ?? 0) === 1) {
    const cell = withAt[0];
    const angle = cell.match(/^(.*)<([^>]+)>\s*$/);
    if (angle) return [{ token: cleanToken(angle[2]), name: cleanName(angle[1]) }];
    const parts = cell.split(/\s+/);
    if (parts.length > 1) {
      // "Priya Sharma priya@acme.com": the token with the @ is the address.
      const email = parts.find((p) => p.includes('@')) ?? '';
      const rest = parts.filter((p) => p !== email).join(' ');
      const others = cells.filter((c) => c !== cell && c).join(' ');
      return [{ token: cleanToken(email), name: cleanName(`${rest} ${others}`) }];
    }
    const name = cleanName(cells.filter((c) => c !== cell && c).join(' '));
    return [{ token: cleanToken(cell), name }];
  }
  // Several addresses on one line: each stands alone, "Name <email>" kept.
  const out: Array<{ token: string; name?: string }> = [];
  for (const cell of cells) {
    if (!cell) continue;
    const angle = cell.match(/^(.*)<([^>]+)>\s*$/);
    if (angle) {
      out.push({ token: cleanToken(angle[2]), name: cleanName(angle[1]) });
      continue;
    }
    for (const part of cell.split(/\s+/)) if (part) out.push({ token: cleanToken(part) });
  }
  return out;
}

/**
 * What a lead pasted or uploaded, as reps to add: an email each, with a name
 * when the line carries one ("Priya Sharma, priya@acme.com", "Priya Sharma
 * <priya@acme.com>", or a CSV with name and email columns in either order).
 * Invalid tokens and repeats are counted, so the dialog can say "12 valid,
 * 2 not valid, 1 listed twice" while the lead is still typing.
 */
export function parseEntries(text: string): ParsedEntries {
  const seen = new Map<string, RepEntry>();
  const invalid: string[] = [];
  let duplicates = 0;
  for (const line of text.split(/\r?\n/)) {
    // A pathological line is read for its first column only (see MAX_SCANNED_LINE).
    const source = line.length > MAX_SCANNED_LINE ? (line.split(/[,;\t]/)[0] ?? '') : line;
    for (const { token, name } of lineEntries(source)) {
      if (!token) continue;
      if (!isValidEmail(token)) {
        invalid.push(token.length > 60 ? `${token.slice(0, 57)}…` : token);
        continue;
      }
      const key = token.toLowerCase();
      const existing = seen.get(key);
      if (existing) {
        duplicates += 1;
        if (!existing.name && name) existing.name = name;
        continue;
      }
      seen.set(key, name ? { email: token, name } : { email: token });
    }
  }
  return { entries: [...seen.values()], invalid, duplicates };
}

/**
 * The rows of an uploaded CSV as text lines for the paste box ("Name, email"
 * or just the email), so what the file contributed is visible and editable
 * before anything is sent.
 */
export function csvToEntryLines(text: string): string[] {
  return parseEntries(text).entries.map((entry) => (entry.name ? `${entry.name}, ${entry.email}` : entry.email));
}

function emailsFromCsvLines(text: string): string[] {
  const found: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const first = line.split(/[,;\t]/)[0]?.replace(/^["']|["']$/g, '').trim() ?? '';
    if (first.includes('@')) found.push(first);
    if (line.length > MAX_SCANNED_LINE || !line.includes('@')) continue;
    for (const match of line.match(EMAIL_LIKE) ?? []) found.push(match);
  }
  return splitEmails(found.join('\n'));
}

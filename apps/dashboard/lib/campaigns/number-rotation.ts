/**
 * The rotation a campaign dials from, as pure list edits.
 *
 * The order **is** the rotation: the dispatcher walks the list in the order it
 * was saved, so moving a row changes which number a contact sees. Kept out of
 * the component for the reason `lib/dialing-window.ts` records — a rule inside
 * JSX is only reachable through a render, which is how it acquires a second,
 * different copy.
 *
 * Every helper returns a new array. Editing in place would move a row before
 * React had been told anything changed.
 */

/** The backend's own ceiling on a campaign's rotation. */
export const MAX_CAMPAIGN_PHONE_NUMBERS = 100;

/** Swap a row with its neighbour. Past either end this is a no-op rather than
 *  a wrap: the arrows are disabled there, and a wrap would silently send the
 *  first number to the back of the rotation. */
export function move(list: readonly string[], index: number, delta: 1 | -1): string[] {
  const to = index + delta;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return list.slice();

  const next = list.slice();
  [next[index], next[to]] = [next[to]!, next[index]!];

  return next;
}

/**
 * Add a number to the end of the rotation.
 *
 * Appended rather than inserted anywhere else, because the end is where a new
 * number takes its turn last — the least surprising place for one to arrive.
 * A duplicate is refused: a number listed twice would take two turns in three,
 * which the control cannot express and nobody asked for.
 */
export function insert(list: readonly string[], phoneNumberId: string): string[] {
  if (!phoneNumberId) return list.slice();
  if (list.includes(phoneNumberId)) return list.slice();
  if (list.length >= MAX_CAMPAIGN_PHONE_NUMBERS) return list.slice();

  return [...list, phoneNumberId];
}

/**
 * Add several numbers to the end of the rotation, in the order given.
 *
 * Same rules as `insert`, applied one by one: duplicates and blanks are
 * skipped, and anything past the cap is dropped rather than half-added.
 */
export function insertMany(list: readonly string[], phoneNumberIds: readonly string[]): string[] {
  return phoneNumberIds.reduce<string[]>((next, id) => insert(next, id), list.slice());
}

export function removeAt(list: readonly string[], index: number): string[] {
  if (index < 0 || index >= list.length) return list.slice();

  return list.filter((_, at) => at !== index);
}

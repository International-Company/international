/**
 * Where a conversation on a teller's number stands, and since when the
 * customer has waited for an answer. Kept apart from the store so it is tested
 * without a database.
 *
 * OPEN    — being dealt with.
 * PENDING — answered; the office waits for the customer (a photo, a name).
 * DONE    — finished: out of the list until the customer writes again.
 */
export const CHAT_STATUSES = ['OPEN', 'PENDING', 'DONE'] as const;
export type ChatStatus = (typeof CHAT_STATUSES)[number];

export const isChatStatus = (value: unknown): value is ChatStatus =>
  typeof value === 'string' && (CHAT_STATUSES as readonly string[]).includes(value);

/**
 * What a new message changes. A customer writing opens the conversation again
 * and starts the wait, unless one is running already; anything sent from the
 * number answers them and ends it. A group's talk changes neither.
 */
export function afterMessage(
  current: { status: string; waitingSince: Date | null },
  message: { fromMe: boolean; group: boolean; at: Date },
): { status?: ChatStatus; waitingSince?: Date | null } {
  if (message.group) return {};
  if (message.fromMe) return current.waitingSince ? { waitingSince: null } : {};
  return {
    ...(current.status !== 'OPEN' ? { status: 'OPEN' as const } : {}),
    ...(current.waitingSince ? {} : { waitingSince: message.at }),
  };
}

/**
 * Since when the customer has waited, for the list: kept since this was added;
 * before it, a conversation whose last word is theirs waits since that word.
 */
export function waitingSinceOf(row: {
  waitingSince: Date | null;
  awaiting: boolean;
  lastMessageAt: Date;
}): Date | null {
  if (!row.awaiting) return null;
  return row.waitingSince ?? row.lastMessageAt;
}

/** The words around what was found, so a long message shows where it is. */
export function snippetAround(text: string, term: string, room = 40): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  // The first word looked for, however its letters are cased: the others may be spelt otherwise.
  const word = term.trim().split(/\s+/)[0] ?? '';
  const at = word ? flat.toLowerCase().indexOf(word.toLowerCase()) : -1;
  if (at < 0 || flat.length <= room * 2 + word.length) return flat.slice(0, room * 2 + word.length);
  const start = Math.max(0, at - room);
  const end = Math.min(flat.length, at + word.length + room);
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
}

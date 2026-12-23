/**
 * The office can link two WhatsApp numbers. Each writes to the groups it is a
 * member of, so a message goes out from whichever number is in its group, and
 * the manager only ever chooses groups.
 */

export const ACCOUNTS = ['main', 'second', 'private'] as const;
export type Account = (typeof ACCOUNTS)[number];

/** The numbers the office's deals depend on. The private number writes only to groups it is in. */
export const GROUP_ACCOUNTS = ['main', 'second'] as const satisfies readonly Account[];

/** A chat with one person: not a group, a status or a channel. */
export const isPrivateChat = (jid: string): boolean =>
  ['@s.whatsapp.net', '@lid', '@hosted', '@hosted.lid'].some((server) => jid.endsWith(server));

/** Where an account's session is kept: the first as it always was, the second apart. */
/** Where a teller's own number is kept, apart from the office's numbers. */
export const TELLER_SESSION_PREFIX = 'teller:';
export const tellerSessionPrefix = (userId: string) => `${TELLER_SESSION_PREFIX}${userId}:`;

/**
 * The company's number, answered from the inbox by everyone with it. Kept as
 * a teller's number is, under this owner in place of a person.
 */
export const OFFICE_OWNER = 'office';

export const SESSION_PREFIX: Record<Account, string> = {
  main: '',
  second: 'second:',
  private: 'private:',
};

/**
 * The number to write to a chat with. A group goes to a number that is in it,
 * in the order they are listed; anything else, or a group none is known to be
 * in, to the first group number linked, never the private one. Null when none is.
 */
export function chooseAccount(
  jid: string,
  live: readonly Account[],
  memberOf: Partial<Record<Account, ReadonlySet<string>>>,
): Account | null {
  if (live.length === 0) return null;
  if (jid.endsWith('@g.us')) {
    const member = live.find((account) => memberOf[account]?.has(jid));
    if (member) return member;
  }
  return live.find((account) => account !== 'private') ?? null;
}

/**
 * A group as listed. WhatsApp can hand back a group with no subject or member
 * list, and one such group must not stop the rest being listed.
 */
export function groupEntry(
  group: { id: string; subject?: string | null; participants?: unknown[] | null },
  account: Account,
): { id: string; name: string; size: number; account: Account } {
  return {
    id: group.id,
    name: group.subject?.trim() || 'مجموعة بدون اسم',
    size: group.participants?.length ?? 0,
    account,
  };
}

/** Whether a message has already been handled, when both numbers are in the chat it came to. */
export function firstSighting(seen: string[], key: string, keep = 500): boolean {
  if (seen.includes(key)) return false;
  seen.push(key);
  if (seen.length > keep) seen.splice(0, seen.length - keep);
  return true;
}

/** WhatsApp refusing the number itself (403): a restricted or banned account, not a dropped line. */
export const REFUSED_CODE = 403;

/**
 * How long to wait before asking again after the number was refused this many
 * times in a row: 5 minutes, then 15, then every 30. Asking every few seconds,
 * from each account on the phone, is what makes a restriction worse.
 */
export function refusedWait(tries: number): number {
  const minutes = [5, 15, 30][Math.min(Math.max(tries, 1), 3) - 1]!;
  return minutes * 60_000;
}

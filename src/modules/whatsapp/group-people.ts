/**
 * Putting people in a WhatsApp group: what is asked of WhatsApp, and what it
 * answers of each of them.
 *
 * WhatsApp does not take everyone it is given. A person whose privacy settings
 * keep groups to their contacts is refused, and so is one who left not long
 * ago; they can only be invited, by the group's link. Each is told apart here,
 * so the screen says who was not added and why.
 *
 * Free of the database and of the library's own types: tested with a stand-in.
 */

export type Refusal = 'privacy' | 'left' | 'noWhatsapp' | 'manager' | 'failed';

/** Who can still be sent the group's link. */
export const canInvite = (reason: Refusal): boolean => reason === 'privacy' || reason === 'left' || reason === 'failed';

/** One of the group's members as WhatsApp names them: by number, by hidden id, or by both. */
export interface Member {
  id: string;
  phoneNumber?: string;
  lid?: string;
}

export interface AddAnswer {
  status: string;
  jid?: string;
  content?: { attrs?: Record<string, string | undefined> };
}

/** The calls a group is made and filled with. */
export interface GroupSocket {
  groupCreate(subject: string, participants: string[]): Promise<{ id: string }>;
  groupMetadata(jid: string): Promise<{ participants: Member[] }>;
  groupParticipantsUpdate(jid: string, participants: string[], action: 'add'): Promise<AddAnswer[]>;
}

/** An address without the device written in it: 970…:12@s.whatsapp.net is 970…@s.whatsapp.net. */
export const plainJid = (jid: string | null | undefined): string | null => {
  if (!jid?.includes('@')) return null;
  const [user, server] = jid.split('@') as [string, string];
  return `${user.split(':')[0]}@${server}`;
};

/** Every address a member is known by. */
export const addressesOf = (member: Member): string[] =>
  [member.id, member.phoneNumber, member.lid].map(plainJid).filter((jid): jid is string => Boolean(jid));

/** WhatsApp's answer for one person: null when they are in the group. */
export function refusalFrom(status: string): Refusal | null {
  // 409: already in it, which is what was asked for.
  if (status === '200' || status === '409') return null;
  if (status === '403') return 'privacy';
  if (status === '408') return 'left';
  return 'failed';
}

/**
 * Which answer is whose. WhatsApp may answer under a person's hidden id when
 * asked by their number; such an answer is theirs by its place, when there is
 * one for each person asked about.
 */
export function refusals(asked: readonly string[], answers: readonly AddAnswer[]): Map<string, Refusal> {
  const refused = new Map<string, Refusal>();
  asked.forEach((jid, index) => {
    const named = answers.find((answer) =>
      [answer.jid, answer.content?.attrs?.phone_number, answer.content?.attrs?.lid].some((one) => plainJid(one) === jid),
    );
    const answer = named ?? (answers.length === asked.length ? answers[index] : undefined);
    const reason = answer ? refusalFrom(answer.status) : 'failed';
    if (reason) refused.set(jid, reason);
  });
  return refused;
}

/** Adds people to a group, and says who was not taken. */
export async function addTo(sock: GroupSocket, chat: string, jids: readonly string[]): Promise<Map<string, Refusal>> {
  if (jids.length === 0) return new Map();
  return refusals(jids, await sock.groupParticipantsUpdate(chat, [...jids], 'add'));
}

/**
 * Makes a group with these people in it. WhatsApp makes it without those it
 * refuses and does not say why, so whoever is not found in it is asked for
 * again: the answer to that says. The group is made by then, and nothing that
 * goes wrong afterwards is told as the group not being made.
 */
export async function makeGroup(
  sock: GroupSocket,
  name: string,
  jids: readonly string[],
): Promise<{ chat: string; refused: Map<string, Refusal> }> {
  const { id: chat } = await sock.groupCreate(name, [...jids]);
  const inside = new Set(
    await sock
      .groupMetadata(chat)
      .then((meta) => meta.participants.flatMap(addressesOf))
      .catch(() => []),
  );
  const missing = jids.filter((jid) => !inside.has(jid));
  const refused = await addTo(sock, chat, missing).catch(
    () => new Map(missing.map((jid): [string, Refusal] => [jid, 'failed'])),
  );
  return { chat, refused };
}

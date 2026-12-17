/**
 * People mentioned in a group, as «@name».
 *
 * WhatsApp writes a mention as an @ and the digits of the person's address, the
 * addresses beside the words; each phone draws the name it knows. The inbox
 * keeps the words with the names in them — read, searched and copied as they
 * are — and who each name stands for beside them, and turns one into the other
 * on the way out and in.
 */

export interface Mention {
  /** Their address in the group: a number's, or a hidden id. */
  jid: string;
  /** What is written after the @. */
  name: string;
  /** The number the inbox answers from. */
  me?: boolean;
}

/** As many as one message mentions. */
export const MAX_MENTIONS = 30;
export const MENTION_JID = /^\d{5,20}@(s\.whatsapp\.net|lid)$/;

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const userOf = (jid: string) => jid.split('@')[0]!.split(':')[0]!;

/** A name fit to stand after an @: on one line, with no @ of its own. */
export const mentionName = (name: string): string => name.replace(/[@\s]+/g, ' ').trim().slice(0, 60).trim();

/** Finds «@name» for any of these names, the longest first: «@أحمد الخليلي» is not «@أحمد» with a word after it. */
function finder(names: readonly string[]): RegExp | null {
  const each = [...new Set(names)].filter(Boolean).sort((a, b) => b.length - a.length);
  return each.length ? new RegExp(`@(${each.map(escaped).join('|')})(?![\\p{L}\\p{N}])`, 'gu') : null;
}

/** The words as WhatsApp takes them, and whom they mention: only those still written in them. */
export function toWhatsapp(text: string, mentions: readonly Mention[]): { text: string; jids: string[]; kept: Mention[] } {
  const find = finder(mentions.map((one) => one.name));
  if (!find) return { text, jids: [], kept: [] };
  const kept: Mention[] = [];
  const words = text.replace(find, (whole, name: string) => {
    const person = mentions.find((one) => one.name === name);
    if (!person) return whole;
    if (!kept.includes(person)) kept.push(person);
    return `@${userOf(person.jid)}`;
  });
  return { text: words, jids: [...new Set(kept.map((one) => one.jid))], kept };
}

/** WhatsApp's words with the names put in for the digits. */
export function fromWhatsapp(text: string, mentions: readonly Mention[]): string {
  return text.replace(/@(\d{5,20})(?!\d)/g, (whole, digits: string) => {
    const person = mentions.find((one) => userOf(one.jid) === digits);
    return person ? `@${person.name}` : whole;
  });
}

/** Two of one name in a group are told apart by the end of their numbers. */
export function distinct<T extends Mention>(people: readonly T[]): T[] {
  const count = new Map<string, number>();
  for (const person of people) count.set(person.name, (count.get(person.name) ?? 0) + 1);
  return people.map((person) =>
    count.get(person.name)! > 1 ? { ...person, name: `${person.name} ${userOf(person.jid).slice(-4)}` } : person,
  );
}

export const writeMentions = (mentions: readonly Mention[]): string | null =>
  mentions.length ? JSON.stringify(mentions.slice(0, MAX_MENTIONS)) : null;

export function readMentions(raw: string | null | undefined): Mention[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((one): one is Mention => typeof one?.jid === 'string' && typeof one?.name === 'string')
      : [];
  } catch {
    return [];
  }
}

/** The words cut where the mentions are, to be drawn in their colour. */
export function withMentions(text: string, mentions: readonly Mention[]): { text: string; mention?: Mention }[] {
  const find = finder(mentions.map((one) => one.name));
  if (!find) return [{ text }];
  const parts: { text: string; mention?: Mention }[] = [];
  let from = 0;
  for (const match of text.matchAll(find)) {
    if (match.index > from) parts.push({ text: text.slice(from, match.index) });
    parts.push({ text: match[0], mention: mentions.find((one) => one.name === match[1])! });
    from = match.index + match[0].length;
  }
  if (from < text.length || parts.length === 0) parts.push({ text: text.slice(from) });
  return parts;
}

/**
 * The @ being typed at the cursor, and what follows it so far: null when there
 * is none. An @ inside a word is an e-mail's, and one already chosen is done.
 */
export function typingMention(text: string, cursor: number, chosen: readonly Mention[]): { at: number; query: string } | null {
  const before = text.slice(0, cursor);
  const at = before.lastIndexOf('@');
  if (at < 0 || (at > 0 && /[\p{L}\p{N}._-]/u.test(before[at - 1]!))) return null;
  const query = before.slice(at + 1);
  if (query.length > 40 || query.includes('\n') || /^\s/.test(query)) return null;
  // With the cursor back inside one chosen already, too: it is written whole after the @.
  const whole = text.slice(at + 1);
  if (chosen.some((one) => whole.startsWith(one.name) && /^[^\p{L}\p{N}]/u.test(whole.slice(one.name.length)))) return null;
  return { at, query };
}

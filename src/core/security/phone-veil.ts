import { createCipheriv, createDecipheriv, createHash } from 'node:crypto';
import { VEIL } from '@/lib/veiled-phone';

/**
 * The customers' numbers kept from whoever may not see them.
 *
 * Done once, to everything the inbox answers with, rather than in each of the
 * thirty places a number is written: a new screen hides them without being
 * told. A number leaves as its last two digits and a sealed copy; sent back by
 * the screen — a person put in a group, someone mentioned, a conversation said
 * to be open — it is opened again here before anything reads it.
 *
 * Sealed the same way each time, so the same customer is the same text and two
 * screens agree on who is who. What a customer writes in a message is theirs
 * and is left as written: an account to send to is often a phone.
 */
let sealing: Buffer | null = null;
const key = () => (sealing ??= createHash('sha256').update(`ifms:phone-veil:${process.env.AUTH_SECRET ?? ''}`).digest());

function seal(digits: string): string {
  const cipher = createCipheriv('aes-256-ecb', key(), null);
  return Buffer.concat([cipher.update(digits, 'utf8'), cipher.final()]).toString('base64url');
}

function unseal(token: string): string | null {
  try {
    const opener = createDecipheriv('aes-256-ecb', key(), null);
    const digits = Buffer.concat([opener.update(Buffer.from(token, 'base64url')), opener.final()]).toString('utf8');
    return /^\d{5,15}$/.test(digits) ? digits : null;
  } catch {
    return null;
  }
}

const PHONE_KEYS = new Set(['phone', 'customerPhone', 'altPhone', 'counterpartyPhone']);
const NAME_KEYS = new Set(['name', 'authorName', 'lastAuthor', 'customerName', 'customer', 'agentName', 'author', 'by', 'fullNameAr', 'fullNameEn']);
const ADDRESS = /^(\d{6,15})(?::\d+)?@(s\.whatsapp\.net|c\.us)$/;
/** A number written as a name: nine digits or more, spaced or not. */
const IN_NAME = /\+?\d(?:[\s-]?\d){8,14}/g;

const short = (text: string) => `${VEIL}${text.replace(/\D/g, '').slice(-2)}`;

function veilPhone(value: string): string {
  const digits = value.replace(/\D/g, '');
  return digits.length >= 5 && digits.length <= 15 && !value.startsWith(VEIL) ? `${short(digits)}~${seal(digits)}` : value;
}

function veilName(value: string): string {
  const bare = value.trim();
  const whole = bare.match(IN_NAME);
  if (whole?.length === 1 && whole[0] === bare) return `زبون ${short(bare)}`;
  return value.replace(IN_NAME, short);
}

interface Mentioned {
  jid: string;
  name: string;
}
const isMention = (value: unknown): value is Mentioned =>
  Boolean(value) && typeof (value as Mentioned).jid === 'string' && typeof (value as Mentioned).name === 'string';

/** Everything in it that says a customer's number, hidden. */
export function veilNumbers<T>(value: T): T {
  // Two people who end alike are still two names, or one would be mentioned for the other.
  const named = new Map<string, string>();
  const mentionName = (one: Mentioned): string => {
    const veiled = veilName(one.name);
    if (veiled === one.name) return one.name;
    for (let count = 1; ; count += 1) {
      const name = count === 1 ? veiled : `${veiled} (${count})`;
      const owner = named.get(name);
      if (owner === undefined || owner === one.jid) {
        named.set(name, one.jid);
        return name;
      }
    }
  };

  const walk = (item: unknown, at: string): unknown => {
    if (typeof item === 'string') {
      const address = ADDRESS.exec(item);
      if (address) return `v${seal(address[1]!)}@${address[2]}`;
      if (PHONE_KEYS.has(at)) return veilPhone(item);
      if (NAME_KEYS.has(at)) return veilName(item);
      // A mention WhatsApp wrote as digits, of someone it has no name for: not words the customer typed.
      return item.replace(/@(\d{9,15})(?!\d)/g, (_, digits: string) => `@${short(digits)}`);
    }
    if (Array.isArray(item)) return item.map((entry) => walk(entry, at));
    if (!item || typeof item !== 'object') return item;
    const proto = Object.getPrototypeOf(item) as unknown;
    if (proto !== Object.prototype && proto !== null) return item;

    const source = item as Record<string, unknown>;
    if (isMention(source)) {
      const name = mentionName(source);
      return { ...(Object.fromEntries(Object.entries(source).map(([field, entry]) => [field, walk(entry, field)])) as object), name };
    }
    const out: Record<string, unknown> = {};
    for (const [field, entry] of Object.entries(source)) {
      let next = entry;
      // The words carry the mentioned person's name: changed there as it is beside them.
      if (field === 'text' && typeof entry === 'string' && Array.isArray(source.mentions)) {
        next = source.mentions.filter(isMention).reduce((words, one) => {
          const name = mentionName(one);
          return name === one.name ? words : words.split(`@${one.name}`).join(`@${name}`);
        }, entry);
      }
      out[field] = walk(next, field);
    }
    return out;
  };
  return walk(value, '') as T;
}

/** What the screen sends back, with the numbers it was never shown put in again. */
export function unveilNumbers<T>(value: T): T {
  const walk = (item: unknown): unknown => {
    if (typeof item === 'string') {
      const phone = /^••\d{2}~([\w-]{22})$/.exec(item);
      if (phone) return unseal(phone[1]!) ?? item;
      const address = /^v([\w-]{22})@(s\.whatsapp\.net|c\.us)$/.exec(item);
      const digits = address && unseal(address[1]!);
      return digits ? `${digits}@${address[2]}` : item;
    }
    if (Array.isArray(item)) return item.map(walk);
    if (item && typeof item === 'object') {
      return Object.fromEntries(Object.entries(item as Record<string, unknown>).map(([field, entry]) => [field, walk(entry)]));
    }
    return item;
  };
  return walk(value) as T;
}

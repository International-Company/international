/**
 * How the bot answers in the groups once a transfer is sent — the words, the
 * receipts under them, the marks on the message, the note of a part paid, and
 * the question it asks after a slow one. The office sets them on the bank
 * page; until it does, each is what the bot always did.
 *
 * Pure, so pinned by tests and read the same by every place that answers.
 */

export const RECEIPT_CHOICES = ['all', 'first', 'none'] as const;
export type ReceiptChoice = (typeof RECEIPT_CHOICES)[number];

export interface SentReply {
  /** Answer under the transfer at all once it is sent. */
  reply: boolean;
  /** Its receipts under the words: every one, the first only, or none — the words alone. */
  receipts: ReceiptChoice;
  /** The words, with {الحساب} and {المبلغ} filled in. */
  words: string;
  /** ✅ on the transfer's message once sent, 👍 once its receipt is there. */
  marks: boolean;
  /** Told in the group what a part paid came to and what is left. */
  partNotice: boolean;
  /** What the bot writes under a slow transfer when it asks after it. */
  inquiry: string;
  /** In the groups a transfer was passed on to for carrying out, once its receipt comes. */
  forward: ForwardReply;
  /** A group of its own way, by its id: one not here follows the one for every group. */
  forwardGroups: Record<string, ForwardReply>;
}

/** How the bot answers under a transfer's copy in a group it was passed on to. */
export interface ForwardReply {
  /** Answer under the transfer's copy there at all. */
  reply: boolean;
  /** With the receipt's photo, or the words alone. */
  withReceipt: boolean;
  /** The words, with {الحساب} and {المبلغ} filled in. */
  words: string;
  /** ✅ on the copy there. */
  marks: boolean;
}

export const DEFAULT_WORDS = '{الحساب}\n✅ تم التحويل';
export const DEFAULT_INQUIRY = '❓ استعلام: هل تم تنفيذ هذا التحويل؟';

export const DEFAULT_SENT_REPLY: SentReply = {
  reply: true,
  receipts: 'all',
  words: DEFAULT_WORDS,
  marks: true,
  partNotice: true,
  inquiry: DEFAULT_INQUIRY,
  forward: { reply: true, withReceipt: true, words: DEFAULT_WORDS, marks: true },
  forwardGroups: {},
};

/** One group's way, read: what is unreadable is as the default. */
function parseForward(raw: unknown): ForwardReply {
  const forward = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    reply: forward.reply !== false,
    withReceipt: forward.withReceipt !== false,
    words: typeof forward.words === 'string' && forward.words.trim() ? forward.words.trim().slice(0, 1000) : DEFAULT_WORDS,
    marks: forward.marks !== false,
  };
}

/** The way the bot answers in this group: its own, or the one for every group. */
export function forwardFor(reply: SentReply, chat: string): ForwardReply {
  return reply.forwardGroups[chat] ?? reply.forward;
}

/** What the office stored, every part it did not set left as the bot always had it. */
export function parseSentReply(raw: unknown): SentReply {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_SENT_REPLY, forward: { ...DEFAULT_SENT_REPLY.forward }, forwardGroups: {} };
  }
  const entry = raw as Record<string, unknown>;
  const text = (value: unknown, fallback: string) =>
    typeof value === 'string' && value.trim() ? value.trim().slice(0, 1000) : fallback;
  return {
    reply: entry.reply !== false,
    receipts: RECEIPT_CHOICES.includes(entry.receipts as ReceiptChoice) ? (entry.receipts as ReceiptChoice) : 'all',
    words: text(entry.words, DEFAULT_WORDS),
    marks: entry.marks !== false,
    partNotice: entry.partNotice !== false,
    inquiry: text(entry.inquiry, DEFAULT_INQUIRY),
    forward: parseForward(entry.forward),
    forwardGroups: Object.fromEntries(
      Object.entries(entry.forwardGroups && typeof entry.forwardGroups === 'object' && !Array.isArray(entry.forwardGroups) ? (entry.forwardGroups as Record<string, unknown>) : {})
        .filter(([id]) => id.endsWith('@g.us'))
        .slice(0, 60)
        .map(([id, value]) => [id, parseForward(value)]),
    ),
  };
}

/**
 * The words with the transfer's own filled in: {الحساب} the number it went to,
 * {المبلغ} what it came to. A line left empty for want of one is dropped; words
 * left with nothing say «✅ تم التحويل».
 */
export function renderWords(template: string, values: { account?: string | null; amount?: string | null }): string {
  const lines = template
    .split('\n')
    .map((line) =>
      line
        .replace(/\{الحساب\}/g, values.account?.trim() ?? '')
        .replace(/\{المبلغ\}/g, values.amount?.trim() ?? '')
        .trim(),
    )
    .filter(Boolean);
  return lines.length ? lines.join('\n') : '✅ تم التحويل';
}

/** The receipts that go under the words, as the office chose. */
export function pickReceipts<T>(files: T[], choice: ReceiptChoice): T[] {
  return choice === 'none' ? [] : choice === 'first' ? files.slice(0, 1) : files;
}

/** "1,250.5 ILS": a sum as the words show it. */
export function sumWords(scaled: bigint | null | undefined, currency: string | null | undefined): string | null {
  if (scaled === null || scaled === undefined) return null;
  const value = Number(scaled) / 1e8;
  return `${value.toLocaleString('en-US', { maximumFractionDigits: 2 })}${currency ? ` ${currency}` : ''}`;
}

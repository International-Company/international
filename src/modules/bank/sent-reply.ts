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
  /** The marks the bot puts on messages, event by event. */
  markSet: MarkSet;
  /** What the bot writes under a request the desk took off its list. Off unless the office turns it on. */
  dismissReply: DismissReply;
  /** A group of its own marks and words for a request taken off, by its id; one not here follows the above. */
  groupWays: Record<string, GroupWay>;
}

/**
 * The marks, one per event. ❤️ (passed on) and 👍 (receipt attached) are read
 * back by the system when people put them, so only whether they are put is
 * chosen; the others may be any of their own short list.
 */
export interface MarkSet {
  sent: { on: boolean; emoji: string };
  receipt: boolean;
  dismissed: { on: boolean; emoji: string };
  forwarded: boolean;
  inquired: { on: boolean; emoji: string };
  cancelled: { on: boolean; emoji: string };
}

export interface DismissReply {
  on: boolean;
  /** The words, with {الحساب}, {المبلغ} and {السبب} filled in. */
  words: string;
}

export interface GroupWay {
  marks: MarkSet;
  dismissReply: DismissReply;
}

export type MarkEvent = 'sent' | 'receipt' | 'dismissed' | 'forwarded' | 'inquired' | 'cancelled';

/** The fixed marks, and the ones each choosable mark may be. Never ❤️ or 👍: those mean something when read back. */
export const FORWARD_MARK = '❤️';
export const RECEIPT_EMOJI = '👍';
export const MARK_CHOICES = {
  sent: ['✅', '✔️', '☑️', '💯', '🆗', '🟢'],
  dismissed: ['❌', '✖️', '🚫', '⛔', '🔴'],
  inquired: ['❓', '❔', '⏳', '🔍', '⁉️'],
  cancelled: ['❌', '✖️', '🚫', '⛔', '🔴'],
} as const;

export const DEFAULT_MARK_SET: MarkSet = {
  sent: { on: true, emoji: '✅' },
  receipt: true,
  dismissed: { on: true, emoji: '❌' },
  forwarded: true,
  inquired: { on: true, emoji: '❓' },
  cancelled: { on: true, emoji: '❌' },
};

export const DEFAULT_DISMISS_WORDS = '❌ لن يتم تنفيذ هذا الطلب\nالسبب: {السبب}';
export const DEFAULT_DISMISS_REPLY: DismissReply = { on: false, words: DEFAULT_DISMISS_WORDS };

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
  markSet: DEFAULT_MARK_SET,
  dismissReply: DEFAULT_DISMISS_REPLY,
  groupWays: {},
};

function record(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

/** One choosable mark, read: on unless turned off, its emoji only from its own list. */
function parseChoosable(raw: unknown, event: keyof typeof MARK_CHOICES): { on: boolean; emoji: string } {
  const entry = record(raw);
  const list = MARK_CHOICES[event] as readonly string[];
  return {
    on: entry.on !== false,
    emoji: typeof entry.emoji === 'string' && list.includes(entry.emoji) ? entry.emoji : list[0]!,
  };
}

export function parseMarkSet(raw: unknown): MarkSet {
  const entry = record(raw);
  return {
    sent: parseChoosable(entry.sent, 'sent'),
    receipt: entry.receipt !== false,
    dismissed: parseChoosable(entry.dismissed, 'dismissed'),
    forwarded: entry.forwarded !== false,
    inquired: parseChoosable(entry.inquired, 'inquired'),
    cancelled: parseChoosable(entry.cancelled, 'cancelled'),
  };
}

export function parseDismissReply(raw: unknown): DismissReply {
  const entry = record(raw);
  return {
    // Off unless turned on: a new thing the bot writes in a group.
    on: entry.on === true,
    words: typeof entry.words === 'string' && entry.words.trim() ? entry.words.trim().slice(0, 1000) : DEFAULT_DISMISS_WORDS,
  };
}

/** The marks and words in force in a group: its own, or the ones for every group. */
export function wayFor(reply: SentReply, chat: string | null | undefined): GroupWay {
  return (chat && reply.groupWays[chat]) || { marks: reply.markSet, dismissReply: reply.dismissReply };
}

/**
 * The mark to put for an event in a group, or none. The request's own marks —
 * sent, receipt, taken off — follow the office's one switch for them as they
 * always did; the others their own. A receipt with 👍 turned off keeps the
 * sent mark.
 */
export function markFor(reply: SentReply, event: MarkEvent, chat?: string | null): string | null {
  const marks = wayFor(reply, chat).marks;
  if ((event === 'sent' || event === 'receipt' || event === 'dismissed') && !reply.marks) return null;
  switch (event) {
    case 'sent':
      return marks.sent.on ? marks.sent.emoji : null;
    case 'receipt':
      return marks.receipt ? RECEIPT_EMOJI : marks.sent.on ? marks.sent.emoji : null;
    case 'dismissed':
      return marks.dismissed.on ? marks.dismissed.emoji : null;
    case 'forwarded':
      return marks.forwarded ? FORWARD_MARK : null;
    case 'inquired':
      return marks.inquired.on ? marks.inquired.emoji : null;
    case 'cancelled':
      return marks.cancelled.on ? marks.cancelled.emoji : null;
  }
}

/** The sent mark a group's copies get when the office keeps marks there. */
export function sentEmoji(reply: SentReply, chat: string | null | undefined): string {
  return wayFor(reply, chat).marks.sent.emoji;
}

/**
 * The words under a request taken off the list: {السبب} the reason given, when
 * one was; a line left empty for want of one is dropped.
 */
export function renderDismiss(
  template: string,
  values: { account?: string | null; amount?: string | null; reason?: string | null },
): string {
  const lines = template
    .split('\n')
    .map((line) => {
      const needs = /\{السبب\}/.test(line) && !values.reason?.trim();
      if (needs) return '';
      return line
        .replace(/\{الحساب\}/g, values.account?.trim() ?? '')
        .replace(/\{المبلغ\}/g, values.amount?.trim() ?? '')
        .replace(/\{السبب\}/g, values.reason?.trim() ?? '')
        .trim();
    })
    .filter((line) => line && !/^[^\p{L}\p{N}]*:\s*$/u.test(line));
  return lines.length ? lines.join('\n') : '❌ لن يتم تنفيذ هذا الطلب';
}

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
    return { ...DEFAULT_SENT_REPLY, forward: { ...DEFAULT_SENT_REPLY.forward }, forwardGroups: {}, groupWays: {} };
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
    markSet: parseMarkSet(entry.markSet),
    dismissReply: parseDismissReply(entry.dismissReply),
    groupWays: Object.fromEntries(
      Object.entries(record(entry.groupWays))
        .filter(([id]) => id.endsWith('@g.us'))
        .slice(0, 60)
        .map(([id, value]) => [id, { marks: parseMarkSet(record(value).marks), dismissReply: parseDismissReply(record(value).dismissReply) }]),
    ),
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

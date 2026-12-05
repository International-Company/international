import { toDecimalString } from '@/core/money/money';

/**
 * A Jawwal Pay wallet's statement, as it is written to the wallet's group:
 * what it held when the period began, every top-up and every transfer sent
 * from it — to which account, whose, how much, when — the totals, and what it
 * holds now. Written for the wallet's owner to match line by line against the
 * statement the Jawwal Pay app gives.
 *
 * Pure: the figures in, the words out.
 */

export interface StatementLine {
  at: Date;
  amount: bigint;
  account?: string | null;
  name?: string | null;
  note?: string | null;
}

export interface StatementInput {
  walletName: string;
  currency: string;
  /** How the period reads: «الجمعة 5 ديسمبر 2026», or «من … إلى …». */
  period: string;
  opening: bigint;
  toppedUp: StatementLine[];
  withdrawn: StatementLine[];
  /** Paid into the wallet, written in its group as «استلام 500». */
  received?: StatementLine[];
  sent: StatementLine[];
  /** A count's difference: what the app showed against the books, signed — short is negative. */
  counted: StatementLine[];
  /** Anything else that moved it — a failed send given back — as one net figure. */
  other: bigint;
  closing: bigint;
  /** A period of more than a day: each line says its day too. */
  withDates?: boolean;
  /** Sent in place of one already sent: said, so nobody matches against the old. */
  corrects?: string | null;
}

const SYMBOL: Record<string, string> = { ILS: '₪', USD: '$', JOD: 'JD', EUR: '€' };

/** A sum with its thousands grouped and two places: «-4,072.00». */
export function money(value: bigint): string {
  const [whole, fraction] = toDecimalString(value, 2).split('.');
  return `${whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${fraction}`;
}

const clock = (at: Date) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Hebron', hour: '2-digit', minute: '2-digit', hour12: false }).format(at);

const dayAndClock = (at: Date) =>
  `${new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Hebron', day: '2-digit', month: '2-digit' }).format(at)} ${clock(at)}`;

const sum = (lines: StatementLine[]) => lines.reduce((total, line) => total + line.amount, 0n);

/** Under WhatsApp's comfortable length: a long day goes as several messages, never cut mid-line. */
const MAX_MESSAGE = 3500;

/** The statement as the messages it is sent in, in order. */
export function statementMessages(input: StatementInput): string[] {
  const unit = SYMBOL[input.currency] ?? input.currency;
  const amount = (value: bigint) => `${money(value)} ${unit}`;
  const time = input.withDates ? dayAndClock : clock;
  // «مطابقة محفظة جوال باي»: the word once, when the wallet's own name already says it.
  const title = /محفظ/.test(input.walletName) ? `مطابقة ${input.walletName}` : `مطابقة محفظة ${input.walletName}`;
  const head = [
    `📒 *${title}*`,
    ...(input.corrects ? [`✏️ *مطابقة مصحّحة* — تحلّ محل المرسلة ${input.corrects}`] : []),
    `🗓️ ${input.period}`,
    '',
    `الرصيد في بداية الفترة: *${amount(input.opening)}*`,
  ];

  const body: string[] = [];
  if (input.toppedUp.length > 0) {
    body.push('', `➕ *التغذية (${input.toppedUp.length})*`);
    for (const line of input.toppedUp) body.push(`• ${time(line.at)} — ${amount(line.amount)}${line.note ? ` — ${line.note}` : ''}`);
  }
  const received = input.received ?? [];
  if (received.length > 0) {
    body.push('', `📥 *المستلم على المحفظة (${received.length})*`);
    for (const line of received) body.push(`• ${time(line.at)} — ${amount(line.amount)}${line.note ? ` — ${line.note}` : ''}`);
  }
  if (input.withdrawn.length > 0) {
    body.push('', `↩️ *السحب من المحفظة (${input.withdrawn.length})*`);
    for (const line of input.withdrawn) body.push(`• ${time(line.at)} — ${amount(line.amount)}${line.note ? ` — ${line.note}` : ''}`);
  }
  if (input.counted.length > 0) {
    body.push('', `⚖️ *فروقات الجرد (${input.counted.length})*`);
    for (const line of input.counted) body.push(`• ${time(line.at)} — ${amount(line.amount)}${line.note ? ` — ${line.note}` : ''}`);
  }
  body.push('', `➖ *الحركات المنفّذة (${input.sent.length})*`);
  if (input.sent.length === 0) body.push('لا حركات في هذه الفترة');
  for (const [index, line] of input.sent.entries()) {
    const who = [line.account, line.name].filter(Boolean).join(' — ');
    body.push(`${index + 1}) ${time(line.at)} — ${who || '—'} — *${amount(line.amount)}*`);
  }

  const foot = [
    '',
    '━━━━━━━━━━',
    `مجموع التغذية: ${amount(sum(input.toppedUp))}`,
    ...(received.length > 0 ? [`مجموع المستلم: ${amount(sum(received))}`] : []),
    ...(input.withdrawn.length > 0 ? [`مجموع السحب: ${amount(sum(input.withdrawn))}`] : []),
    `مجموع الحركات المنفّذة: ${amount(sum(input.sent))}`,
    ...(input.counted.length > 0 ? [`فروقات الجرد: ${amount(sum(input.counted))}`] : []),
    ...(input.other !== 0n ? [`تسويات أخرى: ${amount(input.other)}`] : []),
    `💰 *الرصيد المتبقي: ${amount(input.closing)}*`,
  ];

  // Cut between lines, the totals always together at the end.
  const messages: string[] = [];
  let current = head.join('\n');
  for (const line of body) {
    if (current.length + line.length + 1 > MAX_MESSAGE) {
      messages.push(current);
      current = `📒 *${title}* (تابع)`;
    }
    current += `\n${line}`;
  }
  const tail = foot.join('\n');
  if (current.length + tail.length + 1 > MAX_MESSAGE) {
    messages.push(current);
    current = `📒 *مطابقة محفظة ${input.walletName}* (تابع)`;
  }
  messages.push(`${current}\n${tail}`);
  return messages;
}

/** A daily time «HH:MM», or null for none. */
export function cleanTime(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/** Palestine's clock now, «HH:MM», to compare with a daily time. */
export function nowClock(now = new Date()): string {
  return clock(now);
}

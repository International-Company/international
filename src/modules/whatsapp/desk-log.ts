/**
 * One person's work on the customers' conversations, worked out from the
 * messages: whom they answered, how long each had waited, and the stretches
 * without a reply.
 *
 * Pure: the messages in, the figures out, so it is tested without a database.
 */

export type InboxEvent = 'DONE' | 'PENDING' | 'OPEN' | 'EDITED' | 'DELETED' | 'CHECKED' | 'CONFIRMED' | 'REJECTED' | 'GROUP_MADE' | 'GROUP_ADDED';

export interface LogMessage {
  chatId: string;
  fromMe: boolean;
  /** Written from the system by the person the log is of. */
  mine: boolean;
  at: Date;
}

/** Their replies to one customer, one after another, as one line. */
export interface ReplyLine {
  chatId: string;
  at: Date;
  messages: number;
  /** How long the customer had waited, in milliseconds; null when nobody was waiting. */
  waited: number | null;
  /** The customer wrote before this person's work began that day: told, not measured. */
  beforeWork: boolean;
}

export interface DayLine {
  day: string;
  messages: number;
  customers: number;
  first: Date;
  last: Date;
  /** The longest stretch between two replies of the day. */
  gap: { from: Date; to: Date } | null;
}

export interface DeskFigures {
  messages: number;
  customers: number;
  /** The replies measured, and what they came to. */
  measured: number;
  averageWait: number | null;
  longestWait: { waited: number; chatId: string; at: Date } | null;
  late: number;
  /** The conversations they answered in which the customer wrote last. */
  unanswered: string[];
  replies: ReplyLine[];
  days: DayLine[];
}

const SAME_REPLY = 10 * 60_000;

export function deskFigures(input: {
  /** Every message of the conversations they wrote in, the oldest first, from some days before the period to its end. */
  messages: LogMessage[];
  /** When they did something else — signed in, wrote a note — which also says the day began. */
  acts: Date[];
  from: Date;
  lateAfter: number;
  dayOf: (at: Date) => string;
}): DeskFigures {
  const { messages, from, dayOf } = input;
  const own = messages.filter((message) => message.mine && message.at >= from);

  const began = new Map<string, number>();
  for (const at of [...own.map((message) => message.at), ...input.acts]) {
    const day = dayOf(at);
    began.set(day, Math.min(began.get(day) ?? Infinity, at.getTime()));
  }

  const waiting = new Map<string, Date>();
  const open = new Map<string, { line: ReplyLine; last: Date }>();
  const answered = new Set<string>();
  const replies: ReplyLine[] = [];
  for (const message of messages) {
    const { chatId, at } = message;
    if (!message.fromMe) {
      if (!waiting.has(chatId)) waiting.set(chatId, at);
      open.delete(chatId);
      continue;
    }
    const since = waiting.get(chatId) ?? null;
    waiting.delete(chatId);
    if (!message.mine || at < from) {
      // Someone else's word, the phone's or the bot's: it ends the wait, and is nobody's here.
      open.delete(chatId);
      continue;
    }
    answered.add(chatId);
    const running = open.get(chatId);
    if (running && at.getTime() - running.last.getTime() <= SAME_REPLY && dayOf(at) === dayOf(running.last)) {
      running.line.messages += 1;
      running.last = at;
      continue;
    }
    const line: ReplyLine = {
      chatId,
      at,
      messages: 1,
      waited: since ? at.getTime() - since.getTime() : null,
      beforeWork: Boolean(since && since.getTime() < (began.get(dayOf(at)) ?? 0)),
    };
    replies.push(line);
    open.set(chatId, { line, last: at });
  }

  const measured = replies.filter((line): line is ReplyLine & { waited: number } => line.waited !== null && !line.beforeWork);
  const longest = measured.reduce<(typeof measured)[number] | null>((most, line) => (!most || line.waited > most.waited ? line : most), null);

  const byDay = new Map<string, LogMessage[]>();
  for (const message of own) {
    const day = dayOf(message.at);
    const list = byDay.get(day);
    if (list) list.push(message);
    else byDay.set(day, [message]);
  }
  const days = [...byDay].map(([day, list]): DayLine => {
    let gap: DayLine['gap'] = null;
    for (let index = 1; index < list.length; index++) {
      const stretch = { from: list[index - 1]!.at, to: list[index]!.at };
      if (!gap || stretch.to.getTime() - stretch.from.getTime() > gap.to.getTime() - gap.from.getTime()) gap = stretch;
    }
    return {
      day,
      messages: list.length,
      customers: new Set(list.map((message) => message.chatId)).size,
      first: list[0]!.at,
      last: list[list.length - 1]!.at,
      gap,
    };
  });

  return {
    messages: own.length,
    customers: answered.size,
    measured: measured.length,
    averageWait: measured.length ? Math.round(measured.reduce((sum, line) => sum + line.waited, 0) / measured.length) : null,
    longestWait: longest ? { waited: longest.waited, chatId: longest.chatId, at: longest.at } : null,
    late: measured.filter((line) => line.waited > input.lateAfter).length,
    unanswered: [...waiting].filter(([chatId, since]) => answered.has(chatId) && since >= from).map(([chatId]) => chatId),
    replies,
    days: days.sort((a, b) => a.day.localeCompare(b.day)),
  };
}

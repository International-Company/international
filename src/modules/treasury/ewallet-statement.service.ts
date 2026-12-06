import 'server-only';
import { prisma } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { createLogger } from '@/core/logger/logger';
import * as settings from '@/modules/settings/settings.service';
import { dayRange, today } from '@/modules/internal-audit/review.service';
import { cleanTime, nowClock, statementMessages, type StatementInput } from './ewallet-statement';

const log = createLogger('treasury:ewallet-statement');

/**
 * Each Jawwal Pay wallet linked to a WhatsApp group of the office's number —
 * the wallet's owner's — and its statement sent there: by the daily clock at
 * the time set, or from the button for any days chosen.
 */

export const EWALLET_GROUPS_SETTING = 'ewallet.groups';

export interface WalletLink {
  chat: string;
  name: string;
  /** «HH:MM» Palestine time, or null for no daily statement. */
  dailyAt: string | null;
}

interface Actor {
  id: string;
  name: string;
  permissions: string[];
}

function requireManager(actor: Actor) {
  if (!actor.permissions.includes('treasury.handover.manage')) throw errors.forbidden('treasury.handover.manage');
}

function parseLinks(raw: unknown): Record<string, WalletLink> {
  const links: Record<string, WalletLink> = {};
  if (!raw || typeof raw !== 'object') return links;
  for (const [drawerId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const row = value as Record<string, unknown>;
    if (typeof row.chat !== 'string' || !row.chat.endsWith('@g.us')) continue;
    links[drawerId] = {
      chat: row.chat,
      name: typeof row.name === 'string' ? row.name.slice(0, 120) : '',
      dailyAt: cleanTime(row.dailyAt),
    };
  }
  return links;
}

export async function walletLinks(): Promise<Record<string, WalletLink>> {
  return parseLinks(await settings.get(EWALLET_GROUPS_SETTING).catch(() => ({})));
}

/** A wallet linked to its group, with its daily time — or unlinked, given no group. */
export async function linkWallet(drawerId: string, input: { chat: string | null; name?: string | null; dailyAt?: string | null }, actor: Actor) {
  requireManager(actor);
  const wallet = await prisma.drawer.findUnique({ where: { id: drawerId }, select: { kind: true } });
  if (!wallet || wallet.kind !== 'EWALLET') throw errors.notFound('Ewallet', drawerId);
  const links = await walletLinks();
  if (!input.chat) {
    delete links[drawerId];
  } else {
    if (!input.chat.endsWith('@g.us')) throw errors.validation([{ path: 'chat', message: 'Choose a group' }]);
    links[drawerId] = { chat: input.chat, name: input.name?.trim().slice(0, 120) || '', dailyAt: cleanTime(input.dailyAt) };
  }
  await settings.set(EWALLET_GROUPS_SETTING, links, actor);
  return links[drawerId] ?? null;
}

/** The groups the office's own numbers are in, to link a wallet to — never the tellers' numbers'. */
export async function groupChoices(actor: Actor): Promise<{ chat: string; name: string }[]> {
  requireManager(actor);
  const { groups } = await import('@/modules/whatsapp/whatsapp.service');
  const found = await groups();
  return found.map((group) => ({ chat: group.id, name: group.name })).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
}

const DAY_WORDS = new Intl.DateTimeFormat('ar-u-nu-latn', { timeZone: 'Asia/Hebron', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const SHORT_DAY = new Intl.DateTimeFormat('ar-u-nu-latn', { timeZone: 'Asia/Hebron', day: 'numeric', month: 'long' });

/** What the wallet did between two moments, as the statement reads it. */
export async function statementOf(
  drawerId: string,
  from: Date,
  to: Date,
  period: string,
  withDates = false,
): Promise<StatementInput & { chat: string | null }> {
  const wallet = await prisma.drawer.findUnique({ where: { id: drawerId }, select: { kind: true, nameAr: true, currencyCode: true, balance: true } });
  if (!wallet || wallet.kind !== 'EWALLET') throw errors.notFound('Ewallet', drawerId);
  /*
   * Every movement up to the period's end, less the ones entered by mistake
   * and cancelled — and their cancellations, whenever those were written. The
   * two together moved nothing, so the balances are summed without them: a
   * mistake cancelled today is gone from yesterday's statement too.
   */
  const [all, cancellations, sent] = await Promise.all([
    prisma.drawerMovement.findMany({
      where: { drawerId, createdAt: { lt: to } },
      orderBy: { createdAt: 'asc' },
      select: { id: true, direction: true, amount: true, reason: true, note: true, createdAt: true, cancelsId: true },
    }),
    prisma.drawerMovement.findMany({ where: { drawerId, cancelsId: { not: null } }, select: { cancelsId: true } }),
    prisma.ewalletAssignment.findMany({
      where: { drawerId, status: 'DONE', doneAt: { gte: from, lt: to } },
      orderBy: { doneAt: 'asc' },
      select: { account: true, name: true, amount: true, sentAmount: true, doneAt: true },
    }),
  ]);
  const cancelled = new Set(cancellations.map((row) => row.cancelsId));
  const live = all.filter((row) => !row.cancelsId && !cancelled.has(row.id));
  const signed = (row: (typeof live)[number]) => (row.direction === 'IN' ? row.amount : -row.amount);
  const opening = live.filter((row) => row.createdAt < from).reduce((total, row) => total + signed(row), 0n);
  const movements = live.filter((row) => row.createdAt >= from);
  const closing = movements.reduce((total, row) => total + signed(row), opening);
  const shortNote = (note: string | null, prefix: RegExp) => note?.replace(prefix, '').replace(/^[\s—:-]+/, '').trim().slice(0, 50) || null;
  const toppedUp = movements
    .filter((row) => row.direction === 'IN' && row.reason === 'TRANSFER' && (row.note ?? '').startsWith('تغذية'))
    .map((row) => ({ at: row.createdAt, amount: row.amount, note: null }));
  // A count confirmed with a gap: short is money gone from it, over is money found.
  const counted = movements
    .filter((row) => row.reason === 'DIFFERENCE')
    .map((row) => ({ at: row.createdAt, amount: row.direction === 'OUT' ? -row.amount : row.amount, note: shortNote(row.note, /^$/) }));
  const withdrawn = movements
    .filter((row) => row.direction === 'OUT' && row.reason === 'TRANSFER' && (row.note ?? '').startsWith('سحب من محفظة'))
    .map((row) => ({ at: row.createdAt, amount: row.amount, note: null }));
  const received = movements
    .filter((row) => row.direction === 'IN' && row.reason === 'TRANSFER' && (row.note ?? '').startsWith('استلام على المحفظة'))
    .map((row) => ({ at: row.createdAt, amount: row.amount, note: shortNote(row.note, /^استلام على المحفظة/) }));
  const sentLines = sent.map((row) => ({ at: row.doneAt!, amount: row.sentAmount ?? row.amount, account: row.account, name: row.name }));
  const total = (lines: { amount: bigint }[]) => lines.reduce((sum, line) => sum + line.amount, 0n);
  // Whatever else moved it — a count's difference, a failed send given back — so the figures always meet.
  const other = closing - opening - total(toppedUp) - total(received) + total(withdrawn) + total(sentLines) - total(counted);
  const links = await walletLinks();
  return {
    walletName: links[drawerId]?.name || wallet.nameAr,
    currency: wallet.currencyCode,
    period,
    opening,
    toppedUp,
    withdrawn,
    received,
    sent: sentLines,
    counted,
    other,
    closing,
    withDates,
    chat: links[drawerId]?.chat ?? null,
  };
}

/** Days chosen on the screen — «YYYY-MM-DD» to «YYYY-MM-DD», both included — as moments and words. */
function periodOf(fromDay: string, toDay: string): { from: Date; to: Date; words: string; days: number } {
  const valid = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day);
  if (!valid(fromDay) || !valid(toDay) || fromDay > toDay) throw errors.validation([{ path: 'from', message: 'Choose the days' }]);
  const from = dayRange(fromDay).from;
  const end = dayRange(toDay).to;
  const to = end.getTime() > Date.now() ? new Date() : end;
  const words = fromDay === toDay ? DAY_WORDS.format(from) : `من ${SHORT_DAY.format(from)} إلى ${DAY_WORDS.format(new Date(end.getTime() - 1))}`;
  return { from, to, words, days: Math.round((end.getTime() - from.getTime()) / 86_400_000) };
}

/** The statement as it would go, for the manager to read before sending. */
export async function previewStatement(drawerId: string, fromDay: string, toDay: string, actor: Actor) {
  requireManager(actor);
  const period = periodOf(fromDay, toDay);
  const statement = await statementOf(drawerId, period.from, period.to, period.words, period.days > 1);
  return { messages: statementMessages(statement), linked: Boolean(statement.chat), closing: statement.closing.toString() };
}

async function send(
  drawerId: string,
  kind: 'DAILY' | 'MANUAL',
  period: { from: Date; to: Date; words: string; days: number },
  byName: string | null,
  corrects: string | null = null,
) {
  const statement = { ...(await statementOf(drawerId, period.from, period.to, period.words, period.days > 1)), corrects };
  if (!statement.chat) throw errors.precondition('This wallet is not linked to a group', 'errors.walletNoGroup');
  const messages = statementMessages(statement);
  const row = await prisma.ewalletStatement.create({
    data: {
      drawerId,
      chat: statement.chat,
      kind,
      periodFrom: period.from,
      periodTo: period.to,
      closing: statement.closing,
      text: messages.join('\n\n'),
      sentByName: byName,
    },
  });
  const ids: string[] = [];
  try {
    const { sendText } = await import('@/modules/whatsapp/whatsapp.service');
    for (const message of messages) {
      const sent = await sendText(statement.chat, message);
      if (sent?.key.id) ids.push(sent.key.id);
    }
  } catch (error) {
    // Not sent: not written down as sent, so the daily clock tries again.
    await prisma.ewalletStatement.delete({ where: { id: row.id } }).catch(() => undefined);
    throw error;
  }
  await prisma.ewalletStatement.update({ where: { id: row.id }, data: { status: 'SENT', messageIds: JSON.stringify(ids) } });
  log.info('A wallet statement was sent to its group', { kind, messages: messages.length });
  return { sent: messages.length, id: row.id };
}

const WHEN = new Intl.DateTimeFormat('ar-u-nu-latn', { timeZone: 'Asia/Hebron', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const DAY_KEY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hebron' });

/**
 * A statement already sent, replaced by a corrected one for the same days:
 * its messages taken back from the group for everyone — WhatsApp allows it
 * for about two days — and the corrected one sent, saying it replaces the
 * old. The old stays in the history, marked replaced.
 */
export async function replaceStatement(statementId: string, actor: Actor) {
  requireManager(actor);
  const old = await prisma.ewalletStatement.findUnique({ where: { id: statementId } });
  if (!old || old.status !== 'SENT') throw errors.notFound('EwalletStatement', statementId);
  if (old.replacedAt) throw errors.conflict('Already replaced', 'errors.statementReplaced');
  const period = periodOf(DAY_KEY.format(old.periodFrom), DAY_KEY.format(new Date(old.periodTo.getTime() - 1)));

  // Taken back first: should WhatsApp refuse, the corrected one still goes, saying what it replaces.
  let taken = 0;
  let ids: string[] = [];
  try {
    ids = JSON.parse(old.messageIds ?? '[]');
  } catch {
    ids = [];
  }
  const { deleteSent } = await import('@/modules/whatsapp/whatsapp.service');
  for (const id of ids) {
    await deleteSent(old.chat, id)
      .then(() => {
        taken += 1;
      })
      .catch((error) => log.warn('Could not take a wallet statement back from its group', { error }));
  }

  const name = (await prisma.user.findUnique({ where: { id: actor.id }, select: { fullNameAr: true } }))?.fullNameAr || actor.name;
  const result = await send(old.drawerId, 'MANUAL', period, name, WHEN.format(old.createdAt));
  await prisma.ewalletStatement.update({ where: { id: old.id }, data: { replacedAt: new Date(), replacedById: result.id } });
  log.info('A wallet statement was replaced by a corrected one', { taken, of: ids.length });
  return { ...result, taken, of: ids.length };
}

/** When each group last asked: a second «مطابقة» within this long is the same request. */
const asked: Map<string, number> = ((globalThis as { __walletStatementAsked?: Map<string, number> }).__walletStatementAsked ??= new Map());
const ASK_GAP_MS = 20_000;

/**
 * «مطابقة» written in a wallet's group, answered there under it: the
 * statement as pictures, then as the text the daily one sends — for today,
 * yesterday or the last seven days. Whoever in the group asks; only in a
 * group a wallet is linked to. Not written down as a sent statement: it is
 * an answer, and the daily one still goes at its time.
 */
export async function answerStatementAsk(input: {
  chat: string;
  waId: string;
  fromMe: boolean;
  author: string | null;
  ask: 'today' | 'yesterday' | 'week';
}): Promise<boolean> {
  const drawerId = Object.entries(await walletLinks()).find(([, link]) => link.chat === input.chat)?.[0];
  if (!drawerId) return false;
  const last = asked.get(input.chat) ?? 0;
  if (Date.now() - last < ASK_GAP_MS) return false;
  asked.set(input.chat, Date.now());

  const day = today();
  const start = dayRange(day).from;
  const dayBefore = (days: number) => DAY_KEY.format(new Date(start.getTime() - days * 86_400_000 + 3_600_000));
  const [fromDay, toDay] = input.ask === 'today' ? [day, day] : input.ask === 'yesterday' ? [dayBefore(1), dayBefore(1)] : [dayBefore(6), day];
  const period = periodOf(fromDay, toDay);
  const statement = await statementOf(drawerId, period.from, period.to, period.words, period.days > 1);
  const messages = statementMessages(statement);

  const { answerInGroup, sendImage, sendText } = await import('@/modules/whatsapp/whatsapp.service');
  const quote = { id: input.waId, author: input.fromMe ? null : input.author, text: '' };
  let pictures: Buffer[] = [];
  try {
    const { statementImages } = await import('./ewallet-statement-image');
    pictures = statementImages(statement, nowClock());
  } catch (error) {
    // No picture drawn: the text still answers.
    log.warn('Could not draw a wallet statement', { error });
  }
  if (pictures.length > 0) {
    await answerInGroup(input.chat, quote, { image: pictures[0]!, mimetype: 'image/png', caption: '' });
    for (const picture of pictures.slice(1)) await sendImage(input.chat, picture, '');
    for (const message of messages) await sendText(input.chat, message);
  } else {
    await answerInGroup(input.chat, quote, { text: messages[0]! });
    for (const message of messages.slice(1)) await sendText(input.chat, message);
  }
  log.info('A wallet statement was asked for in its group and answered', { ask: input.ask, pictures: pictures.length });
  return true;
}

/** From the button: the days chosen, sent now. */
export async function sendStatement(drawerId: string, fromDay: string, toDay: string, actor: Actor) {
  requireManager(actor);
  const name = (await prisma.user.findUnique({ where: { id: actor.id }, select: { fullNameAr: true } }))?.fullNameAr || actor.name;
  return send(drawerId, 'MANUAL', periodOf(fromDay, toDay), name);
}

/** The statements a wallet's group was sent, newest first. */
export async function sentStatements(drawerId: string, actor: Actor) {
  requireManager(actor);
  const rows = await prisma.ewalletStatement.findMany({
    where: { drawerId, status: 'SENT' },
    orderBy: { createdAt: 'desc' },
    take: 30,
    select: { id: true, kind: true, periodFrom: true, periodTo: true, closing: true, sentByName: true, createdAt: true, text: true, replacedAt: true },
  });
  return rows.map((row) => ({ ...row, closing: row.closing.toString() }));
}

/**
 * The daily clock: run every few minutes. Each linked wallet with a time is
 * sent today's statement once its time has come — once a day, written down
 * as sent so a restart or a second run never sends it twice.
 */
export async function sendDailyStatements(): Promise<number> {
  const links = await walletLinks();
  const due = Object.entries(links).filter(([, link]) => link.dailyAt && nowClock() >= link.dailyAt);
  if (due.length === 0) return 0;
  const { isLinked } = await import('@/modules/whatsapp/whatsapp.service');
  if (!isLinked()) return 0;
  const day = today();
  const period = periodOf(day, day);
  let sent = 0;
  for (const [drawerId] of due) {
    const already = await prisma.ewalletStatement.findFirst({
      where: {
        drawerId,
        kind: 'DAILY',
        periodFrom: period.from,
        // One still going, started in the last few minutes, is not sent again beside it.
        OR: [{ status: 'SENT' }, { createdAt: { gte: new Date(Date.now() - 10 * 60_000) } }],
      },
      select: { id: true },
    });
    if (already) continue;
    try {
      await send(drawerId, 'DAILY', period, null);
      sent += 1;
    } catch (error) {
      log.warn('Could not send a wallet’s daily statement', { error });
    }
  }
  return sent;
}

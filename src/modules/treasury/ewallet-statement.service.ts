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
  const [before, movements, sent, last] = await Promise.all([
    prisma.drawerMovement.findFirst({ where: { drawerId, createdAt: { lt: from } }, orderBy: { createdAt: 'desc' }, select: { balanceAfter: true } }),
    prisma.drawerMovement.findMany({
      where: { drawerId, createdAt: { gte: from, lt: to } },
      orderBy: { createdAt: 'asc' },
      select: { direction: true, amount: true, reason: true, note: true, createdAt: true },
    }),
    prisma.ewalletAssignment.findMany({
      where: { drawerId, status: 'DONE', doneAt: { gte: from, lt: to } },
      orderBy: { doneAt: 'asc' },
      select: { account: true, name: true, amount: true, sentAmount: true, doneAt: true },
    }),
    prisma.drawerMovement.findFirst({ where: { drawerId, createdAt: { lt: to } }, orderBy: { createdAt: 'desc' }, select: { balanceAfter: true } }),
  ]);
  const opening = before?.balanceAfter ?? 0n;
  const closing = last?.balanceAfter ?? opening;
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
  const sentLines = sent.map((row) => ({ at: row.doneAt!, amount: row.sentAmount ?? row.amount, account: row.account, name: row.name }));
  const total = (lines: { amount: bigint }[]) => lines.reduce((sum, line) => sum + line.amount, 0n);
  // Whatever else moved it — a count's difference, a failed send given back — so the figures always meet.
  const other = closing - opening - total(toppedUp) + total(withdrawn) + total(sentLines) - total(counted);
  const links = await walletLinks();
  return {
    walletName: links[drawerId]?.name || wallet.nameAr,
    currency: wallet.currencyCode,
    period,
    opening,
    toppedUp,
    withdrawn,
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

async function send(drawerId: string, kind: 'DAILY' | 'MANUAL', period: { from: Date; to: Date; words: string; days: number }, byName: string | null) {
  const statement = await statementOf(drawerId, period.from, period.to, period.words, period.days > 1);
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
  try {
    const { sendText } = await import('@/modules/whatsapp/whatsapp.service');
    for (const message of messages) await sendText(statement.chat, message);
  } catch (error) {
    // Not sent: not written down as sent, so the daily clock tries again.
    await prisma.ewalletStatement.delete({ where: { id: row.id } }).catch(() => undefined);
    throw error;
  }
  await prisma.ewalletStatement.update({ where: { id: row.id }, data: { status: 'SENT' } });
  log.info('A wallet statement was sent to its group', { kind, messages: messages.length });
  return { sent: messages.length };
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
    select: { id: true, kind: true, periodFrom: true, periodTo: true, closing: true, sentByName: true, createdAt: true, text: true },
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

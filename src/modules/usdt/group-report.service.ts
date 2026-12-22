import 'server-only';
import { prisma } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { createLogger } from '@/core/logger/logger';
import * as settings from '@/modules/settings/settings.service';
import { parseRoutes } from '@/modules/whatsapp/group-routes';
import {
  keepAmountsWhole,
  lastPeriod,
  openPeriod,
  parseGroupReport,
  reportText,
  retotal,
  sumCoins,
  type GroupReportSettings,
  type ReportPeriod,
} from './group-report';

const log = createLogger('usdt:group-report');

export const GROUP_REPORT_SETTING = 'usdt.groupReport';
const STATE_SETTING = 'usdt.groupReportState';
const SYSTEM = { id: 'system', name: 'System' };

/** Left for the last transfers of the day to be read off their networks. */
const GRACE_MS = 5 * 60_000;
/** A group that refuses is not written to all night. */
const MOST_TRIES = 5;

type Actor = { id: string; name: string; ip?: string | null; sessionId?: string };

interface ReportState {
  /** The end of the last day reported, or let pass. */
  done: string | null;
  sentAt: string | null;
  /** The day now being tried, how often, and why it did not go. */
  trying: { end: string; tries: number; error: string } | null;
}

async function readState(): Promise<ReportState> {
  const raw = (await settings.get(STATE_SETTING)) as Partial<ReportState> | null;
  return { done: raw?.done ?? null, sentAt: raw?.sentAt ?? null, trying: raw?.trying ?? null };
}

/** The addresses a customer may be given: what the report can name. */
export function reportAddresses() {
  return prisma.wallet.findMany({
    where: { isActive: true, isCounterAddress: true },
    orderBy: [{ counterSortOrder: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, label: true, labelAr: true, network: true, address: true, lastSyncedAt: true, lastSyncStatus: true },
  });
}

async function reportGroup(): Promise<{ id: string; name: string } | null> {
  return parseRoutes(await settings.getString('whatsapp.groupRoutes')).USDT_DAILY ?? null;
}

/**
 * What the tellers recorded in the period from each address, and the message that says it.
 *
 * Counted by when the deal was recorded, not when the coins arrived, so a
 * transfer that came just before the day ended and was recorded just after is
 * in the next day's report rather than in neither. A deal taken back is not
 * counted; money that arrived and was not recorded is not either.
 */
export async function buildReport(
  period: ReportPeriod,
  options: GroupReportSettings,
): Promise<{ text: string }> {
  const wallets = (await reportAddresses()).filter((wallet) => !options.excluded.includes(wallet.id));
  const deals = await prisma.transaction.findMany({
    where: { createdAt: { gte: period.from, lt: period.to }, status: { not: 'REVERSED' } },
    select: { id: true },
  });
  const recorded = new Set(deals.map((deal) => deal.id));
  const ids = [...recorded];
  const rows =
    ids.length === 0
      ? []
      : await prisma.chainTransaction.findMany({
          where: {
            walletId: { in: wallets.map((wallet) => wallet.id) },
            direction: 'IN',
            OR: [
              { linkedTransactionId: { in: ids } },
              { mergedTransactionId: { in: ids } },
              { splitTransactionId: { in: ids } },
            ],
          },
          select: {
            walletId: true,
            amount: true,
            tokenSymbol: true,
            splitSettled: true,
            linkedTransactionId: true,
            mergedTransactionId: true,
            splitTransactionId: true,
          },
        });

  // A transfer paid for in parts: the first part by the deal that took it, the rest by the one that closed it.
  const parts = rows.map((row) => {
    const of = (id: string | null) => Boolean(id && recorded.has(id));
    let amount = 0n;
    if (of(row.linkedTransactionId) || of(row.mergedTransactionId)) amount += row.amount - row.splitSettled;
    if (of(row.splitTransactionId)) amount += row.splitSettled;
    return { walletId: row.walletId, coin: row.tokenSymbol, amount };
  }).filter((part) => part.amount > 0n);

  // Sold by «بيع (تسجيل)»: sent by the teller from wherever, so from the total and not from an address.
  const sales = await prisma.transaction.findMany({
    where: { type: 'USDT_SALE', createdAt: { gte: period.from, lt: period.to }, status: { not: 'REVERSED' } },
    select: { toAmount: true },
  });
  const sold = { count: sales.length, usdt: sales.reduce((sum, sale) => sum + sale.toAmount, 0n) };

  const text = reportText(
    period,
    wallets.map((wallet) => {
      const mine = parts.filter((part) => part.walletId === wallet.id);
      return { label: wallet.labelAr || wallet.label, network: wallet.network, count: mine.length, coins: sumCoins(mine) };
    }),
    options,
    sold,
  );
  return { text };
}

/** What the settings page shows. */
export async function groupReportPage() {
  const [group, stored, state, addresses] = await Promise.all([
    reportGroup(),
    settings.get(GROUP_REPORT_SETTING),
    readState(),
    reportAddresses(),
  ]);
  const options = parseGroupReport(stored);
  return {
    group,
    options,
    sentAt: state.sentAt,
    error: state.trying?.error ?? null,
    addresses: addresses.map(({ id, label, labelAr, network, address }) => ({ id, label, labelAr, network, address })),
  };
}

export async function saveGroupReport(next: GroupReportSettings, actor: Actor, now = new Date()): Promise<GroupReportSettings> {
  const known = new Set((await reportAddresses()).map((wallet) => wallet.id));
  const options = { ...next, excluded: next.excluded.filter((id) => known.has(id)) };
  if (known.size > 0 && options.excluded.length === known.size) {
    throw errors.validation([{ path: 'excluded', message: 'اختر عنواناً واحداً على الأقل' }]);
  }
  const before = parseGroupReport(await settings.get(GROUP_REPORT_SETTING));
  await settings.set(GROUP_REPORT_SETTING, options, actor);

  // Switched on, or given another time: it begins with the day now running, not with one already past.
  if (options.enabled && (!before.enabled || before.time !== options.time)) {
    const state = await readState();
    const past = lastPeriod(now, options.time).to.toISOString();
    await settings.set(STATE_SETTING, { ...state, done: state.done && state.done > past ? state.done : past, trying: null }, SYSTEM);
  }
  return options;
}

export function periodFor(which: 'LAST' | 'NOW', time: string, now = new Date()): ReportPeriod {
  return which === 'LAST' ? lastPeriod(now, time) : openPeriod(now, time);
}

/** The part of WhatsApp used, so when a day goes can be tried without a number. */
interface Messenger {
  isLinked: () => boolean;
  sendText: (group: string, text: string) => Promise<unknown>;
}

const whatsapp = (): Promise<Messenger> => import('@/modules/whatsapp/whatsapp.service');

/**
 * The manager's button. The last day sent by hand is not sent again by itself.
 * The manager may send the words as they edited them: they go as the bot's own,
 * and nothing anywhere keeps that they were changed.
 */
export async function sendReportNow(which: 'LAST' | 'NOW', edited?: string): Promise<string> {
  const group = await reportGroup();
  if (!group) throw errors.precondition('Choose a group first', 'errors.whatsappNoGroup');
  const options = parseGroupReport(await settings.get(GROUP_REPORT_SETTING));
  if (edited?.trim() && !options.allowEdit) {
    throw errors.precondition('Editing the message is switched off', 'errors.forbidden');
  }
  const period = periodFor(which, options.time);
  const text = edited?.trim() ? keepAmountsWhole(retotal(edited)) : (await buildReport(period, options)).text;
  await (await whatsapp()).sendText(group.id, text);

  const state = await readState();
  const end = period.to.toISOString();
  const closes = !period.open && (!state.done || state.done < end);
  const sentAt = new Date().toISOString();
  await settings.set(STATE_SETTING, closes ? { done: end, sentAt, trying: null } : { ...state, sentAt }, SYSTEM);
  return sentAt;
}

/** Run every few minutes: sends the day that ended, once. */
export async function sendDueReport(now = new Date(), messenger?: Messenger): Promise<boolean> {
  const options = parseGroupReport(await settings.get(GROUP_REPORT_SETTING));
  if (!options.enabled || !(await settings.getBoolean('whatsapp.enabled').catch(() => false))) return false;
  const group = await reportGroup();
  if (!group) return false;

  const period = lastPeriod(now, options.time);
  const end = period.to.toISOString();
  const since = now.getTime() - period.to.getTime();
  const state = await readState();
  if (since < GRACE_MS || (state.done && state.done >= end)) return false;
  const tries = state.trying?.end === end ? state.trying.tries : 0;
  if (tries >= MOST_TRIES) return false;

  const through = messenger ?? (await whatsapp());
  if (!through.isLinked()) return false;

  const { text } = await buildReport(period, options);
  try {
    await through.sendText(group.id, text);
  } catch (error) {
    log.warn('Could not send the day’s USDT receipts', { error, tries: tries + 1 });
    const why = error instanceof Error ? error.message.slice(0, 200) : 'error';
    await settings.set(STATE_SETTING, { ...state, trying: { end, tries: tries + 1, error: why } }, SYSTEM);
    return false;
  }
  await settings.set(STATE_SETTING, { done: end, sentAt: new Date().toISOString(), trying: null }, SYSTEM);
  log.info('The day’s USDT receipts were sent', { day: period.day });
  return true;
}

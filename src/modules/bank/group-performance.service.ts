import 'server-only';
import { prisma } from '@/core/db/prisma';
import * as settings from '@/modules/settings/settings.service';
import { executorGroups } from './group-feed.service';

/**
 * How each group transfers are passed on to has done: how many it sent and
 * what they came to, how long it took from being passed on to being sent, how
 * many took longer than the office allows, and what it holds now. Read from
 * the forwards themselves, so a transfer passed on twice counts for the group
 * that sent it — the latest one it was passed on to.
 */

export interface GroupPerformance {
  name: string;
  /** Sent through it in the period. */
  done: number;
  /** What those came to, by currency, the largest first. */
  sums: { currency: string; amount: string }[];
  /** Average minutes from passed on to sent, over those sent. */
  avgMinutes: number | null;
  /** Sent later than the office allows, or waiting longer than it now. */
  late: number;
  /** Passed on and not sent yet. */
  waiting: number;
  waitingSums: { currency: string; amount: string }[];
}

export interface Resolved {
  key: string;
  amount: bigint;
  currency: string;
  sentAt: Date | null;
  waiting: boolean;
}

/** The transfers behind these messages, found in three reads rather than one a message. */
export async function resolve(places: { chat: string; waId: string }[]): Promise<Map<string, Resolved>> {
  const found = new Map<string, Resolved>();
  if (places.length === 0) return found;
  const key = (chat: string | null, waId: string | null) => `${chat}|${waId}`;
  const or = places.map((place) => ({ chat: place.chat, waId: place.waId }));
  const [requests, tiktoks, deals] = await Promise.all([
    prisma.bankRequest.findMany({
      where: { OR: or, status: { not: 'DISMISSED' } },
      select: { id: true, chat: true, waId: true, amount: true, currency: true, status: true, sentAt: true },
    }),
    prisma.tiktokWithdrawal.findMany({
      where: {
        deletedAt: null,
        OR: places.flatMap((place) => [
          { bankChat: place.chat, bankMessageId: place.waId },
          { announcedChat: place.chat, announcedMessageId: place.waId },
        ]),
      },
      select: {
        id: true,
        bankChat: true,
        bankMessageId: true,
        announcedChat: true,
        announcedMessageId: true,
        payoutAmount: true,
        cashAmount: true,
        sentAt: true,
      },
    }),
    prisma.transaction.findMany({
      where: {
        payoutBankAmount: { gt: 0n },
        OR: places.flatMap((place) => [
          { copyChat: place.chat, copyMessageId: place.waId },
          { announcedChat: place.chat, announcedMessageId: place.waId },
        ]),
      },
      select: {
        id: true,
        copyChat: true,
        copyMessageId: true,
        announcedChat: true,
        announcedMessageId: true,
        payoutBankAmount: true,
        toCurrency: true,
        status: true,
        transferConfirmedAt: true,
      },
    }),
  ]);
  for (const row of requests) {
    found.set(key(row.chat, row.waId), {
      key: `request:${row.id}`,
      amount: row.amount,
      currency: row.currency,
      sentAt: row.sentAt,
      waiting: row.status === 'PENDING',
    });
  }
  for (const row of tiktoks) {
    const resolved = {
      key: `tiktok:${row.id}`,
      amount: row.payoutAmount - row.cashAmount,
      currency: 'ILS',
      sentAt: row.sentAt,
      waiting: !row.sentAt,
    };
    found.set(key(row.bankChat, row.bankMessageId), resolved);
    found.set(key(row.announcedChat, row.announcedMessageId), resolved);
  }
  for (const row of deals) {
    if (row.status === 'REVERSED') continue;
    const resolved = {
      key: `deal:${row.id}`,
      amount: row.payoutBankAmount,
      currency: row.toCurrency,
      sentAt: row.transferConfirmedAt,
      waiting: row.status === 'PENDING_TRANSFER',
    };
    found.set(key(row.copyChat, row.copyMessageId), resolved);
    found.set(key(row.announcedChat, row.announcedMessageId), resolved);
  }
  return found;
}

const bySum = (sums: Map<string, bigint>) =>
  [...sums.entries()]
    .sort((a, b) => (a[1] > b[1] ? -1 : 1))
    .map(([currency, amount]) => ({ currency, amount: amount.toString() }));

/** Each group's work between these two moments, the busiest first. */
export async function groupPerformance(from: Date, to: Date): Promise<{ groups: GroupPerformance[]; lateMinutes: number }> {
  const lateMinutes = (await settings.getNumber('bank.lateAlertMinutes').catch(() => 40)) || 40;
  const executors = await executorGroups();
  const executorIds = new Set(executors.map((group) => group.id));
  const forwards = await prisma.groupForward.findMany({
    where: { createdAt: { gte: from, lte: to } },
    orderBy: { createdAt: 'asc' },
    select: { sourceChat: true, sourceWaId: true, targetChat: true, targetName: true, auto: true, createdAt: true },
  });
  // Passed on by hand, or to a group that carries transfers out; a rule's copy elsewhere is not.
  const chosen = forwards.filter((entry) => !entry.auto || executorIds.has(entry.targetChat));
  const transfers = await resolve(chosen.map((entry) => ({ chat: entry.sourceChat, waId: entry.sourceWaId })));

  // The latest group each transfer was passed on to is the one that carried it out.
  const last = new Map<string, { name: string; at: Date; transfer: Resolved }>();
  for (const entry of chosen) {
    const transfer = transfers.get(`${entry.sourceChat}|${entry.sourceWaId}`);
    if (!transfer) continue;
    const name = entry.targetName?.trim() || executors.find((group) => group.id === entry.targetChat)?.name || entry.targetChat;
    last.set(transfer.key, { name, at: entry.createdAt, transfer });
  }

  const rows = new Map<string, { done: number; sums: Map<string, bigint>; minutes: number[]; late: number; waiting: number; waitingSums: Map<string, bigint> }>();
  const of = (name: string) => {
    let row = rows.get(name);
    if (!row) rows.set(name, (row = { done: 0, sums: new Map(), minutes: [], late: 0, waiting: 0, waitingSums: new Map() }));
    return row;
  };
  for (const group of executors) of(group.name);
  const now = Date.now();
  for (const { name, at, transfer } of last.values()) {
    const row = of(name);
    if (transfer.waiting) {
      row.waiting += 1;
      row.waitingSums.set(transfer.currency, (row.waitingSums.get(transfer.currency) ?? 0n) + transfer.amount);
      if ((now - at.getTime()) / 60_000 > lateMinutes) row.late += 1;
      continue;
    }
    if (!transfer.sentAt) continue;
    row.done += 1;
    row.sums.set(transfer.currency, (row.sums.get(transfer.currency) ?? 0n) + transfer.amount);
    const minutes = Math.max(0, (transfer.sentAt.getTime() - at.getTime()) / 60_000);
    row.minutes.push(minutes);
    if (minutes > lateMinutes) row.late += 1;
  }

  const groups = [...rows.entries()]
    .map(([name, row]) => ({
      name,
      done: row.done,
      sums: bySum(row.sums),
      avgMinutes: row.minutes.length ? Math.round(row.minutes.reduce((sum, value) => sum + value, 0) / row.minutes.length) : null,
      late: row.late,
      waiting: row.waiting,
      waitingSums: bySum(row.waitingSums),
    }))
    .sort((a, b) => b.done - a.done || b.waiting - a.waiting || a.name.localeCompare(b.name, 'ar'));
  return { groups, lateMinutes };
}

/** The start of today, as Palestine counts it. */
export function startOfToday(): Date {
  const now = new Date();
  const local = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Hebron' }));
  const offset = local.getTime() - now.getTime();
  local.setHours(0, 0, 0, 0);
  return new Date(local.getTime() - offset);
}

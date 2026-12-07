import 'server-only';
import { prisma } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import type { Actor } from '@/modules/exchange/transaction.service';
import { bankGroup, executorGroups, watched } from './group-feed.service';

export const ACTIVITY_SHOWS = ['all', 'marks', 'messages', 'failed'] as const;
export type ActivityShow = (typeof ACTIVITY_SHOWS)[number];

const MARK_KINDS = ['REACT', 'UNREACT'];

/**
 * What the bot did in the groups, newest first: a day's worth (or the days
 * asked for), with each group named as the desk knows it and a count of each
 * kind for the day. Reading only.
 */
export async function botActivity(actor: Actor, input: { show: ActivityShow; day?: string | null; group?: string | null }) {
  if (!['bank.execute', 'exchange.transfer.confirm'].some((key) => actor.permissions.includes(key))) {
    throw errors.forbidden('bank.execute');
  }
  // The day asked for, as Palestine counts it; today when none.
  const now = new Date();
  const local = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Hebron' }));
  const offset = local.getTime() - now.getTime();
  const base = input.day && /^\d{4}-\d{2}-\d{2}$/.test(input.day) ? new Date(`${input.day}T00:00:00`) : local;
  base.setHours(0, 0, 0, 0);
  const from = new Date(base.getTime() - offset);
  const to = new Date(from.getTime() + 24 * 3_600_000);

  const day = { createdAt: { gte: from, lt: to }, ...(input.group ? { chat: input.group } : {}) };
  const where =
    input.show === 'marks'
      ? { ...day, kind: { in: MARK_KINDS } }
      : input.show === 'messages'
        ? { ...day, kind: { notIn: MARK_KINDS } }
        : input.show === 'failed'
          ? { ...day, ok: false }
          : day;
  const [rows, kinds, failed, groups] = await Promise.all([
    prisma.botGroupAction.findMany({ where, orderBy: { createdAt: 'desc' }, take: 400 }),
    prisma.botGroupAction.groupBy({ by: ['kind'], where: day, _count: { _all: true } }),
    prisma.botGroupAction.count({ where: { ...day, ok: false } }),
    Promise.all([bankGroup(), watched(), executorGroups()]),
  ]);
  const [bank, followed, executors] = groups;
  const names = new Map<string, string>();
  for (const group of [...followed, ...executors, ...(bank ? [bank] : [])]) if (group.name) names.set(group.id, group.name);
  // A group the desk does not list: named as the office's forwards named it.
  const unknown = [...new Set(rows.map((row) => row.chat).filter((chat) => !names.has(chat)))];
  if (unknown.length) {
    const named = await prisma.groupForward.findMany({
      where: { targetChat: { in: unknown }, targetName: { not: null } },
      select: { targetChat: true, targetName: true },
      distinct: ['targetChat'],
    });
    for (const entry of named) if (entry.targetName) names.set(entry.targetChat, entry.targetName);
  }
  const count = (list: string[]) => kinds.filter((row) => list.includes(row.kind)).reduce((sum, row) => sum + row._count._all, 0);
  return {
    day: { from, to },
    totals: {
      all: kinds.reduce((sum, row) => sum + row._count._all, 0),
      marks: count(MARK_KINDS),
      messages: kinds.filter((row) => !MARK_KINDS.includes(row.kind)).reduce((sum, row) => sum + row._count._all, 0),
      failed,
    },
    groups: [...new Set([...rows.map((row) => row.chat), ...names.keys()])]
      .filter((chat) => names.has(chat))
      .map((chat) => ({ id: chat, name: names.get(chat)! })),
    actions: rows.map((row) => ({
      id: row.id,
      at: row.createdAt,
      chat: row.chat,
      group: names.get(row.chat) ?? null,
      kind: row.kind,
      detail: row.detail,
      ok: row.ok,
      error: row.error,
    })),
  };
}

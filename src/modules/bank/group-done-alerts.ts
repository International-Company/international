import 'server-only';
import { prisma } from '@/core/db/prisma';
import { createLogger } from '@/core/logger/logger';
import * as notifications from '@/modules/notifications/notifications.service';
import { executorGroups, watched } from './group-feed.service';

const log = createLogger('bank:group-done');

/**
 * A transfer passed on to a group and carried out there — its receipt sent
 * under it, or a 👍 put on it — told to the bank desk on whatever page they
 * are: which group, how much, to which account and whom, and how it was done.
 * Written as a notification, so it is said once and stays in the books.
 */

export const GROUP_DONE_EVENT = 'bank.groupDone';
/** How far back the screen asks: a card for anything older was missed, not just done. */
const WINDOW_MS = 30 * 60_000;

export interface GroupDone {
  id: string;
  at: string;
  group: string;
  kind: 'deal' | 'request' | 'tiktok';
  amount: string | null;
  currency: string | null;
  account: string | null;
  name: string | null;
  reference: string | null;
  how: 'receipt' | 'like';
  who: string | null;
}

/** The group's name as the office knows it: a pinned group, a followed one, or the name it was passed on under. */
async function groupName(chat: string): Promise<string> {
  const pinned = (await executorGroups().catch(() => [])).find((group) => group.id === chat)?.name;
  if (pinned) return pinned;
  const followed = (await watched().catch(() => [])).find((group) => group.id === chat)?.name;
  if (followed) return followed;
  const forwarded = await prisma.groupForward.findFirst({
    where: { targetChat: chat, targetName: { not: null } },
    orderBy: { createdAt: 'desc' },
    select: { targetName: true },
  });
  return forwarded?.targetName ?? 'مجموعة';
}

export async function tellGroupDone(input: {
  kind: 'deal' | 'request' | 'tiktok';
  id: string;
  chat: string;
  who: string;
  how: '👍' | '📎';
}): Promise<void> {
  try {
    const { transferFacts } = await import('@/modules/treasury/ewallet.service');
    const facts = await transferFacts(input.kind, input.id).catch(() => null);
    const reference =
      input.kind === 'deal'
        ? ((await prisma.transaction.findUnique({ where: { id: input.id }, select: { reference: true } }))?.reference ?? null)
        : null;
    const group = await groupName(input.chat);
    const amount = facts ? `${(Number(facts.amount) / 1e8).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${facts.currency}` : '';
    const how = input.how === '📎' ? 'receipt' : 'like';
    await notifications.notify(
      {
        severity: 'SUCCESS',
        eventKey: GROUP_DONE_EVENT,
        module: 'bank',
        titleAr: `${group} نفّذت حركة`,
        titleEn: `${group} carried out a transfer`,
        bodyAr: [amount, facts?.account, facts?.name].filter(Boolean).join(' — '),
        bodyEn: [amount, facts?.account, facts?.name].filter(Boolean).join(' — '),
        entityType: 'GroupDone',
        entityId: `${input.kind}:${input.id}`,
        link: '/bank',
        payload: {
          group,
          kind: input.kind,
          amount: facts ? facts.amount.toString() : null,
          currency: facts?.currency ?? null,
          account: facts?.account ?? null,
          name: facts?.name ?? null,
          reference,
          how,
          who: input.who,
        },
      },
      // The desk, and the manager whose role holds every right even where it is not written out.
      { permission: 'exchange.transfer.confirm', roleKeys: ['ADMIN'] },
    );
  } catch (error) {
    // A missing card never stops the transfer being marked done.
    log.warn('Could not tell the desk a group carried out a transfer', { error });
  }
}

/** What groups carried out in the last half hour, for this person, newest first. */
export async function recentGroupDone(userId: string): Promise<GroupDone[]> {
  const rows = await prisma.notification.findMany({
    where: {
      eventKey: GROUP_DONE_EVENT,
      createdAt: { gte: new Date(Date.now() - WINDOW_MS) },
      recipients: { some: { userId } },
    },
    orderBy: { createdAt: 'desc' },
    take: 30,
    select: { id: true, createdAt: true, payload: true },
  });
  return rows.map((row) => {
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(row.payload ?? '{}') as Record<string, unknown>;
    } catch {
      payload = {};
    }
    const text = (key: string) => (typeof payload[key] === 'string' ? (payload[key] as string) : null);
    const kind = text('kind');
    return {
      id: row.id,
      at: row.createdAt.toISOString(),
      group: text('group') ?? 'مجموعة',
      kind: kind === 'deal' || kind === 'tiktok' ? kind : 'request',
      amount: text('amount'),
      currency: text('currency'),
      account: text('account'),
      name: text('name'),
      reference: text('reference'),
      how: text('how') === 'like' ? 'like' : 'receipt',
      who: text('who'),
    };
  });
}

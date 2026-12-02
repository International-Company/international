import 'server-only';
import { prisma } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { createLogger } from '@/core/logger/logger';

const log = createLogger('whatsapp:remittance-board');

/**
 * What can be done to a remittance from the board itself, without opening the
 * teller's conversation: sent to its agent, decided, or put aside as not a
 * remittance at all. Each done as the teller would — from the number of the
 * teller who owns it — by the teller themself or by whoever sees every number.
 */

type Viewer = { id: string; all: boolean };

async function reachable(id: string, viewer: Viewer) {
  const notice = await prisma.remittanceNotice.findUnique({ where: { id } });
  if (!notice || (!viewer.all && notice.ownerId !== viewer.id)) throw errors.notFound('RemittanceNotice', id);
  return notice;
}

/** To the agent's group: the one chosen, or its country's route. */
export async function sendFromBoard(id: string, group: string | null, viewer: Viewer) {
  const notice = await reachable(id, viewer);
  if (notice.direction !== 'IN') throw errors.precondition('Only a received remittance is sent from here', 'errors.noticeDecided');
  // Put aside, decided or paid: brought back first, never sent from here as it is.
  if (notice.status !== 'NEW' && notice.status !== 'CHECKING') throw errors.conflict('This remittance has moved on', 'errors.noticeDecided');
  const { sendToAgent } = await import('./bot-remittance.service');
  await sendToAgent(notice.id, group);
  log.info('A remittance was sent to its agent from the board');
  return { ok: true };
}

/** Confirmed or refused, as the agent said. */
export async function decideFromBoard(id: string, decision: 'CONFIRMED' | 'REJECTED', viewer: Viewer, by: string) {
  const notice = await reachable(id, viewer);
  if (notice.status === 'DISMISSED') throw errors.conflict('Brought back first', 'errors.noticeDecided');
  const { decideNotice } = await import('./remittance-notice.service');
  await decideNotice(notice.ownerId, notice.id, decision, by);
  return { ok: true };
}

/** Not a remittance, or left: out of the queues, kept, and brought back with a tap. */
export async function dismissFromBoard(id: string, back: boolean, viewer: Viewer) {
  const notice = await reachable(id, viewer);
  const from = back ? 'DISMISSED' : 'NEW';
  const done = await prisma.remittanceNotice.updateMany({
    where: { id: notice.id, status: from, transactionId: null },
    data: { status: back ? 'NEW' : 'DISMISSED' },
  });
  if (done.count !== 1) throw errors.conflict('This remittance has moved on', 'errors.noticeDecided');
  return { ok: true };
}

/** The groups a remittance can be sent to: every country's route, with its country. */
export async function sendableGroups() {
  const routes = await prisma.remittanceRoute.findMany({
    where: { direction: { in: ['IN', 'BOTH'] } },
    select: { country: true, groupChat: true, groupName: true },
    orderBy: { country: 'asc' },
  });
  const byChat = new Map<string, { chat: string; name: string; countries: string[] }>();
  for (const route of routes) {
    const entry = byChat.get(route.groupChat) ?? { chat: route.groupChat, name: route.groupName ?? route.groupChat, countries: [] };
    if (!entry.countries.includes(route.country)) entry.countries.push(route.country);
    byChat.set(route.groupChat, entry);
  }
  return [...byChat.values()];
}

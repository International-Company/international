import 'server-only';
import { prisma } from '@/core/db/prisma';
import { createLogger } from '@/core/logger/logger';
import * as settings from '@/modules/settings/settings.service';
import { alertManager } from './alerts.service';
import { transferName } from './bank-receipts.service';
import { executorGroups } from './group-feed.service';

const log = createLogger('bank:late');

/**
 * Transfers passed on to a group that are still not sent after the minutes the
 * settings give: the manager and the bank desk are told, once each. Nothing is
 * said in the group itself — the office asks there by hand when it wants to.
 */
export async function checkLateTransfers(): Promise<number> {
  const minutes = await settings.getNumber('bank.lateAlertMinutes').catch(() => 0);
  if (!minutes || minutes <= 0) return 0;
  const before = new Date(Date.now() - minutes * 60_000);
  const since = new Date(Date.now() - 24 * 60 * 60_000);
  const executors = new Set((await executorGroups()).map((group) => group.id));
  const forwards = await prisma.groupForward.findMany({
    where: { createdAt: { gte: since, lte: before } },
    orderBy: { createdAt: 'asc' },
    take: 300,
  });
  // The first forward of each transfer's message, to a group that carries it out.
  const seen = new Set<string>();
  const first = forwards.filter((entry) => {
    if (entry.auto && !executors.has(entry.targetChat)) return false;
    const key = `${entry.sourceChat}|${entry.sourceWaId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (first.length === 0) return 0;

  const { transferOf } = await import('./group-marks.service');
  let told = 0;
  for (const entry of first) {
    const found = await transferOf({ chat: entry.sourceChat, waId: entry.sourceWaId }).catch(() => null);
    if (!found?.waiting) continue;
    const late = Math.round((Date.now() - entry.createdAt.getTime()) / 60_000);
    // Said once a transfer: only the ones told now are counted.
    const said = await alertManager({
      key: `late:${found.kind}:${found.id}`,
      titleAr: 'حركة موجّهة متأخرة',
      bodyAr: `${await transferName(found.kind, found.id)} موجّهة إلى ${entry.targetName ?? 'مجموعة'} منذ ${late} دقيقة ولم يصل إشعارها بعد.`,
      link: '/bank',
    });
    if (said) told += 1;
  }
  if (told) log.info('Late transfers told', { count: told });
  return told;
}

import 'server-only';
import { prisma } from '@/core/db/prisma';
import { createLogger } from '@/core/logger/logger';
import * as settings from '@/modules/settings/settings.service';
import { groupPerformance, startOfToday, type GroupPerformance } from './group-performance.service';

const log = createLogger('bank:daily');

/**
 * The day's work, sent each evening on WhatsApp to the numbers the alerts go
 * to: the transfers sent and those late, what each forwarding group sent and
 * holds. Once a day, at the hour the settings give, Palestine time.
 */

const EVENT = 'bank.daily';
const UNIT: Record<string, string> = { ILS: 'ش', USD: '$', JOD: 'د.أ', EUR: '€', USDT: 'USDT' };

const figure = (scaled: string) => {
  const value = Number(BigInt(scaled)) / 1e8;
  return value.toLocaleString('en-US', { maximumFractionDigits: 2 });
};
const sums = (list: { currency: string; amount: string }[]) =>
  list.map((sum) => `${figure(sum.amount)} ${UNIT[sum.currency] ?? sum.currency}`).join(' + ');

/** The report's words: what each group sent today, and what that comes to in all. */
export function reportWords(day: string, groups: GroupPerformance[]): string {
  const worked = groups.filter((group) => group.sums.length > 0);
  const total = new Map<string, bigint>();
  for (const group of worked) {
    for (const sum of group.sums) total.set(sum.currency, (total.get(sum.currency) ?? 0n) + BigInt(sum.amount));
  }
  const totalList = [...total.entries()]
    .sort((a, b) => (a[1] > b[1] ? -1 : 1))
    .map(([currency, amount]) => ({ currency, amount: amount.toString() }));

  const lines = [`📊 *تقرير نهاية اليوم* — ${day}`, ''];
  if (worked.length === 0) return [...lines, 'لم يُنفَّذ شيء اليوم.'].join('\n');
  for (const group of worked) lines.push(`▫️ *${group.name}*: ${sums(group.sums)}`);
  lines.push('', `💰 *المجموع: ${sums(totalList)}*`);
  return lines.join('\n');
}

/** A number as WhatsApp addresses it: digits, a local 05… taken as +972. */
function jidOf(raw: string): string | null {
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0')) digits = `972${digits.slice(1)}`;
  return digits.length >= 10 ? `${digits}@s.whatsapp.net` : null;
}

/** Palestine's date and hour now. */
function hereNow(): { day: string; hour: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Hebron',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const of = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return { day: `${of('year')}-${of('month')}-${of('day')}`, hour: Number(of('hour')) };
}

/** Run every few minutes: sends the day's report once, when its hour has come. */
export async function sendDailyReport(options: { force?: boolean } = {}): Promise<boolean> {
  try {
    if (!options.force && !(await settings.getBoolean('reports.dailyEnabled').catch(() => true))) return false;
    const hour = await settings.getNumber('reports.dailyHour').catch(() => 21);
    const { day, hour: now } = hereNow();
    if (!options.force && now < hour) return false;
    if (!options.force) {
      const sent = await prisma.notification.findFirst({ where: { eventKey: EVENT, entityId: day }, select: { id: true } });
      if (sent) return false;
    }

    const numbers = (await settings.getString('alerts.managerNumbers').catch(() => ''))
      .split(',')
      .map((entry) => jidOf(entry))
      .filter((jid): jid is string => Boolean(jid));
    if (numbers.length === 0 || !(await settings.getBoolean('whatsapp.enabled').catch(() => false))) return false;
    const { isLinked, sendText } = await import('@/modules/whatsapp/whatsapp.service');
    if (!isLinked()) return false;

    const { groups } = await groupPerformance(startOfToday(), new Date());
    const words = reportWords(day, groups);
    let reached = 0;
    for (const jid of numbers) {
      await sendText(jid, words)
        .then(() => (reached += 1))
        .catch((error) => log.warn('Could not send the daily report', { error }));
    }
    if (!reached) return false;
    // Sent by hand before the evening: the evening's still goes.
    if (options.force) return true;

    // Kept as the mark that today's went; in the manager's bell too.
    const notifications = await import('@/modules/notifications/notifications.service');
    const mark = {
      severity: 'INFO' as const,
      eventKey: EVENT,
      module: 'bank',
      titleEn: 'Daily report sent',
      titleAr: 'أُرسل تقرير نهاية اليوم',
      bodyEn: words,
      bodyAr: words,
      entityType: 'DailyReport',
      entityId: day,
      link: '/bank?tab=performance',
    };
    const told = await notifications.notify(mark, { permission: 'treasury.handover.manage' });
    // No one to tell in the system: the mark is kept all the same, so it is not sent twice.
    if (!told) await prisma.notification.create({ data: mark });
    log.info('The daily report was sent', { day });
    return true;
  } catch (error) {
    log.warn('Could not send the daily report', { error });
    return false;
  }
}

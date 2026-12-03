import 'server-only';
import { prisma } from '@/core/db/prisma';
import { createLogger } from '@/core/logger/logger';
import * as notifications from '@/modules/notifications/notifications.service';
import * as settings from '@/modules/settings/settings.service';
import { BANK_EXECUTOR_SETTING } from './bank-desk';

const log = createLogger('bank:alerts');

/**
 * What the bot tells the manager and the bank desk at once, when money is at
 * risk: a receipt brought for a second transfer, a receipt to another account
 * or for more than was asked, an account receiving too much in a day. In the
 * system's bell for the manager and the desk, and on WhatsApp to the numbers
 * the settings name — each once, by its key.
 */
export interface Alert {
  /** Said once by this: the same key a second time is not said again. */
  key: string;
  titleAr: string;
  bodyAr: string;
  link?: string | null;
  /** The photo it is about, sent with the WhatsApp message. */
  photo?: { bytes: Buffer; mimeType: string } | null;
}

const EVENT = 'bank.risk';

/** A number as WhatsApp addresses it: digits, a local 05… taken as +972. */
function jidOf(raw: string): string | null {
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0')) digits = `972${digits.slice(1)}`;
  return digits.length >= 10 ? `${digits}@s.whatsapp.net` : null;
}

/**
 * The alerts being said right now. "Said already" is read from the
 * notifications, and two callers at the same moment — a watcher run overlapping
 * the last, two copies of one receipt — would both read "not yet" and both send.
 * Kept on globalThis: route bundles each get their own copy of this module.
 */
const saying: Set<string> = ((globalThis as { __alertsSaying?: Set<string> }).__alertsSaying ??= new Set());

/** Said, or not: false when it was said already, or could not be. */
export async function alertManager(alert: Alert): Promise<boolean> {
  if (saying.has(alert.key)) return false;
  saying.add(alert.key);
  try {
    return await sayOnce(alert);
  } finally {
    saying.delete(alert.key);
  }
}

async function sayOnce(alert: Alert): Promise<boolean> {
  try {
    // Said already: once is enough.
    const said = await prisma.notification.findFirst({
      where: { eventKey: EVENT, entityId: alert.key },
      select: { id: true },
    });
    if (said) return false;

    const executor = (await settings.getString(BANK_EXECUTOR_SETTING)).trim();
    const input = {
      severity: 'WARNING' as const,
      eventKey: EVENT,
      module: 'bank',
      titleEn: alert.titleAr,
      titleAr: alert.titleAr,
      bodyEn: alert.bodyAr,
      bodyAr: alert.bodyAr,
      entityType: 'BankRisk',
      entityId: alert.key,
      link: alert.link ?? '/bank',
    };
    await notifications.notify(input, { permission: 'treasury.handover.manage' });
    if (executor) await notifications.notify(input, { userIds: [executor] }).catch(() => undefined);

    const numbers = (await settings.getString('alerts.managerNumbers'))
      .split(',')
      .map((entry) => jidOf(entry))
      .filter((jid): jid is string => Boolean(jid));
    if (numbers.length === 0 || !(await settings.getBoolean('whatsapp.enabled'))) return true;
    const { isLinked, sendImage, sendText } = await import('@/modules/whatsapp/whatsapp.service');
    if (!isLinked()) return true;
    const text = `🚨 *${alert.titleAr}*\n\n${alert.bodyAr}`;
    for (const jid of numbers) {
      await (alert.photo
        ? sendImage(jid, alert.photo.bytes, text, undefined, alert.photo.mimeType)
        : sendText(jid, text)
      ).catch((error) => log.warn('Could not send an alert on WhatsApp', { error }));
    }
    return true;
  } catch (error) {
    log.warn('Could not raise an alert', { error });
    return false;
  }
}

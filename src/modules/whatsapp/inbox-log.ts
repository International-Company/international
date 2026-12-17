import 'server-only';
import { prisma } from '@/core/db/prisma';
import * as audit from '@/modules/audit/audit.service';
import type { InboxEvent } from './desk-log';

/**
 * Who did what to a conversation, beyond the replies, which carry their
 * writer themselves: put aside, finished, a message changed, a remittance sent
 * to be checked. Written to the audit trail, where nothing is changed after.
 *
 * The customer is named by the conversation's id alone: the trail is read by
 * people a hidden conversation may be kept from.
 */
const SAID: Record<InboxEvent, [ar: string, en: string]> = {
  DONE: ['أنهى محادثة واتساب', 'Finished a WhatsApp conversation'],
  PENDING: ['وضع محادثة واتساب بانتظار العميل', 'Put a WhatsApp conversation as waiting on the customer'],
  OPEN: ['أعاد فتح محادثة واتساب', 'Opened a WhatsApp conversation again'],
  EDITED: ['عدّل رسالة واتساب أُرسلت', 'Edited a sent WhatsApp message'],
  DELETED: ['حذف رسالة واتساب أُرسلت', 'Deleted a sent WhatsApp message'],
  CHECKED: ['أرسل حوالة من واتساب للفحص', 'Sent a remittance from WhatsApp to be checked'],
  CONFIRMED: ['أكّد حوالة من واتساب', 'Confirmed a remittance from WhatsApp'],
  REJECTED: ['رفض حوالة من واتساب', 'Refused a remittance from WhatsApp'],
  GROUP_MADE: ['أنشأ قروب واتساب', 'Made a WhatsApp group'],
  GROUP_ADDED: ['أضاف أفراداً إلى قروب واتساب', 'Added people to a WhatsApp group'],
};

export async function logInbox(actor: audit.AuditActor, chatId: string, event: InboxEvent): Promise<void> {
  await audit.record({
    action: event === 'DELETED' ? 'DELETE' : 'UPDATE',
    module: 'inbox',
    entityType: 'TellerChat',
    entityId: chatId,
    summaryAr: SAID[event][0],
    summaryEn: SAID[event][1],
    actor,
    metadata: { event },
  });
}

/** The same for a remittance, by the conversation it was taken from. */
export async function logNotice(actor: audit.AuditActor, noticeId: string, event: InboxEvent): Promise<void> {
  const notice = await prisma.remittanceNotice.findUnique({ where: { id: noticeId }, select: { chatId: true } }).catch(() => null);
  if (notice) await logInbox(actor, notice.chatId, event);
}

import 'server-only';
import { prisma } from '@/core/db/prisma';
import { createLogger } from '@/core/logger/logger';
import * as settings from '@/modules/settings/settings.service';

const log = createLogger('whatsapp:status');

/**
 * «وين حوالتي؟» — a customer asking on the teller's number after their
 * transfer is answered at once by the bot, from that number: their latest
 * transfer of the last days and where it stands, with the bank's receipt when
 * it went. Nothing of the office's own: no reference, no price, no balance.
 * Only when there is a transfer of theirs to speak of; otherwise the teller
 * answers as before.
 */

/** Arabic spelt one way, for reading what was asked. */
function plain(text: string): string {
  return text
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase();
}

const ABOUT = /(حوال|تحويل|حولت|حولتو|حولتوا|المبلغ|فلوس|مصاري|المصاري|الدفعه|المال)/;
// Words that ask. «تم التحويل» alone is the customer saying they paid, not asking: only with a question mark.
const ASK = /(وين|فين|شو صار|ايش صار|شو صاير|شو وضع|شو الوضع|متي|امتي|لسا|لسه|لهلا|بعدها|بعدو|ما وصل|ما وصلت|ما نزل|ما نزلت|ما اجت|ما اجا)/;

/** Whether the words ask after a transfer: about one, and asking. */
export function asksAfterTransfer(text: string): boolean {
  const words = plain(text.trim());
  if (!words || words.length > 160) return false;
  return ABOUT.test(words) && (ASK.test(words) || /[?؟]/.test(words));
}

/** Answered once in a while a conversation: a customer asking twice is not answered twice. */
const answeredAt = new Map<string, number>();
const QUIET_MS = 15 * 60_000;

const figure = (scaled: bigint) => {
  const value = Number(scaled) / 1e8;
  return Number.isInteger(value) ? value.toLocaleString('en-US') : value.toLocaleString('en-US', { maximumFractionDigits: 2 });
};
const UNIT: Record<string, string> = { ILS: 'شيكل', USD: 'دولار', JOD: 'دينار', EUR: 'يورو', USDT: 'USDT' };

export async function answerStatus(ownerId: string, chatId: string, phone: string | null, text: string): Promise<void> {
  try {
    if (!asksAfterTransfer(text)) return;
    if (!(await settings.getBoolean('whatsapp.autoTransferStatus').catch(() => true))) return;
    const last = answeredAt.get(chatId) ?? 0;
    if (Date.now() - last < QUIET_MS) return;

    const since = new Date(Date.now() - 3 * 24 * 60 * 60_000);
    const tail = (phone ?? '').replace(/\D/g, '').slice(-9);
    const [deal, notice] = await Promise.all([
      tail.length >= 9
        ? prisma.transaction.findFirst({
            where: {
              createdAt: { gte: since },
              payoutBankAmount: { gt: 0n },
              status: { in: ['PENDING_TRANSFER', 'POSTED'] },
              OR: [
                { customer: { phone: { endsWith: tail } } },
                { counterpartyPhone: { endsWith: tail } },
                { recipientPhone: { endsWith: tail } },
              ],
            },
            orderBy: { createdAt: 'desc' },
            select: {
              id: true,
              status: true,
              payoutBankAmount: true,
              toCurrency: true,
              payoutAccount: true,
              transferConfirmedAt: true,
              createdAt: true,
            },
          })
        : null,
      prisma.remittanceNotice.findFirst({
        where: { ownerId, chatId, createdAt: { gte: since } },
        orderBy: { createdAt: 'desc' },
        select: { direction: true, status: true, transactionId: true, createdAt: true },
      }),
    ]);
    if (!deal && !notice) return;

    // The latest of the two is the one asked after.
    const useDeal = deal && (!notice || deal.createdAt >= notice.createdAt);
    let words: string;
    let photo: string | undefined;
    if (useDeal && deal) {
      const sum = `${figure(deal.payoutBankAmount)} ${UNIT[deal.toCurrency] ?? deal.toCurrency}`;
      const to = deal.payoutAccount?.trim() ? ` إلى ${deal.payoutAccount.trim()}` : '';
      if (deal.status === 'POSTED' && deal.transferConfirmedAt) {
        words = `تم تحويل ${sum}${to} ✅\nهذا إشعار التحويل 👇`;
        const proof = await prisma.transactionProof.findFirst({
          where: { transactionId: deal.id, kind: 'TRANSFER' },
          orderBy: { createdAt: 'desc' },
          select: { data: true, mimeType: true },
        });
        if (proof && proof.mimeType.startsWith('image/')) {
          photo = `data:${proof.mimeType};base64,${Buffer.from(proof.data).toString('base64')}`;
        } else {
          words = `تم تحويل ${sum}${to} ✅`;
        }
      } else {
        words = `حوالتك بمبلغ ${sum}${to} قيد التنفيذ الآن، وتصلك رسالة بالإشعار فور التحويل 🙏`;
      }
    } else if (notice) {
      const decided = notice.status === 'CONFIRMED';
      words =
        notice.direction === 'OUT'
          ? decided
            ? 'تم تنفيذ حوالتك ✅'
            : 'حوالتك قيد التنفيذ لدى الوكيل الآن، ونبلغك فور تنفيذها 🙏'
          : decided
            ? 'تم تأكيد حوالتك ✅ تفضّل لاستلامها.'
            : notice.status === 'REJECTED'
              ? 'لم تُؤكَّد حوالتك بعد، سيتواصل معك الموظف بالتفاصيل.'
              : 'إشعار حوالتك قيد التشييك الآن، ونبلغك فور تأكيدها 🙏';
    } else {
      return;
    }

    answeredAt.set(chatId, Date.now());
    const { answer } = await import('./teller-whatsapp.service');
    await answer(ownerId, chatId, words, photo);
    log.info('A customer asking after a transfer was answered');
  } catch (error) {
    log.warn('Could not answer a customer asking after a transfer', { error });
  }
}

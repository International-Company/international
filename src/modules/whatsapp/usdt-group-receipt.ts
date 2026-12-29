import 'server-only';
import { prisma } from '@/core/db/prisma';
import { createLogger } from '@/core/logger/logger';
import { isCustomerGroup } from '@/modules/customers/customer-groups.service';
import { noticePictures } from '@/modules/usdt/arrival-notice.service';
import { OFFICE_OWNER } from './accounts';
import { answer } from './teller-whatsapp.service';
import { usdtReceiptMessage } from './usdt-receipt';

const log = createLogger('whatsapp:usdt-group-receipt');

const asData = (png: Buffer) => `data:image/png;base64,${png.toString('base64')}`;

/**
 * USDT taken in from a customer with their own group: the receipt they are sent
 * on the private number, and the notice of each transfer behind the deal, sent
 * from the company number to the group the teller chose — each an answer to the
 * photo the teller picked there, the transfer's notice most likely. Nothing else
 * is written or marked in the group. Returns whether they were sent.
 */
export async function sendUsdtToGroup(
  transactionId: string,
  target: { chatId: string; quoteId?: string | null },
  by: { id: string; name: string },
): Promise<boolean> {
  const deal = await prisma.transaction.findUnique({
    where: { id: transactionId },
    select: { id: true, type: true, status: true, notes: true, createdAt: true, customerId: true },
  });
  if (!deal?.customerId || deal.type !== 'USDT_RECEIVE' || deal.status === 'REVERSED') return false;
  // Only a group linked to this very customer: never one the screen named for another.
  if (!(await isCustomerGroup(deal.customerId, target.chatId))) {
    log.warn('A USDT receipt was asked for a group not linked to its customer; not sent');
    return false;
  }
  const receipt = await usdtReceiptMessage(deal.id);
  if (!receipt) return false;
  const notices = await noticePictures(deal);

  const quote = target.quoteId ?? undefined;
  await answer(OFFICE_OWNER, target.chatId, receipt.caption, asData(receipt.png), quote, by);
  for (const png of notices) await answer(OFFICE_OWNER, target.chatId, '', asData(png), quote, by);
  log.info('A customer group was sent its USDT receipt', { notices: notices.length });
  return true;
}

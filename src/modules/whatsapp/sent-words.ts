/** What the bot puts on a transfer's message once it was sent from the bank. */
export const SENT_MARK = '✅';

/** What the bot puts on a transfer's message once its bank receipt is attached: done, and proven. */
export const RECEIPT_MARK = '👍';

/** What the bot puts on a group's transfer request the desk took off its list: not to be sent. */
export const DISMISSED_MARK = '❌';

/**
 * The answer under a sent transfer in the transfers group: the number it went
 * to, then that it went — so whoever reads the group sees which one at once.
 */
export function sentWords(account: string | null | undefined): string {
  const number = account?.trim();
  return number ? `${number}\n${SENT_MARK} تم التحويل` : `${SENT_MARK} تم التحويل`;
}

/** The same, under a receipt for part of the sum: a part went, not the whole. */
export function partWords(account: string | null | undefined): string {
  const number = account?.trim();
  return number ? `${number}\n${SENT_MARK} تم تحويل دفعة` : `${SENT_MARK} تم تحويل دفعة`;
}

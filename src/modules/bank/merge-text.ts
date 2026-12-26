/**
 * The words of a merged transfer: the one message the bank group is sent for
 * it, and the line put under each transfer it took in. Pure, so the tests can
 * read exactly what the group will.
 */

export interface MergedPart {
  /** The deal's reference, or where a group's request came from. */
  label: string;
  amount: bigint;
}

export interface MergedTransfer {
  name: string | null;
  account: string;
  channel: string | null;
  currency: string;
  parts: MergedPart[];
}

/** A stored sum (scaled by 1e8) as the group reads it: 1,250 or 12.5, never rounded to nothing. */
export function mergedFigure(scaled: bigint): string {
  const negative = scaled < 0n;
  const digits = (negative ? -scaled : scaled).toString().padStart(9, '0');
  const whole = digits.slice(0, -8).replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = digits.slice(-8).replace(/0+$/, '').slice(0, 2);
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

export const totalOf = (parts: readonly MergedPart[]): bigint => parts.reduce((sum, part) => sum + part.amount, 0n);

/** The message for the bank group: where it goes, the one sum, and what it is made of. */
export function mergedText(transfer: MergedTransfer): string {
  const sum = `${mergedFigure(totalOf(transfer.parts))} ${transfer.currency}`;
  return [
    `🔗 *حوالة مدموجة* (${transfer.parts.length})`,
    ...(transfer.name ? [`الاسم: ${transfer.name}`] : []),
    `الرقم: ${transfer.account}`,
    ...(transfer.channel ? [`البنك: ${transfer.channel}`] : []),
    `المبلغ: *${sum}*`,
    '',
    'تضمّ:',
    ...transfer.parts.map((part) => `• ${part.label}: ${mergedFigure(part.amount)} ${transfer.currency}`),
  ].join('\n');
}

/** Under each transfer taken in: it is not to be sent on its own. */
export function mergedNotice(total: bigint, currency: string): string {
  return `🔗 دُمجت هذه الحوالة مع غيرها في حوالة واحدة بمبلغ ${mergedFigure(total)} ${currency} — لا تُنفَّذ منفردة.`;
}

/** Under the merged transfer, once taken apart. */
export const UNMERGED_NOTICE = '↩️ أُلغي الدمج — تُنفَّذ كل حوالة منفردة كما كانت.';

/** Under a transfer's message once its name, number or bank were put right. */
export function correctionText(fields: { name: string | null; account: string | null; channel: string | null; amount: bigint; currency: string }): string {
  return [
    '🤳 تصحيح بيانات الحوالة',
    ...(fields.name ? [`الاسم: ${fields.name}`] : []),
    ...(fields.account ? [`الرقم: ${fields.account}`] : []),
    ...(fields.channel ? [`البنك: ${fields.channel}`] : []),
    `المبلغ: ${mergedFigure(fields.amount)} ${fields.currency}`,
  ].join('\n');
}

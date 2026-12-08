import { normalizeDigits } from '@/core/money/money';

/**
 * A sum read off a withdrawal's photo, as the amount fields take it: plain
 * digits and a point, or null when it is not a sum greater than zero.
 *
 * The reading comes from outside the program, so it is held to this before it
 * reaches a field. A blank field the teller fills is better than a wrong figure
 * — but a sum written as the screen writes it («$5,149.44», «5.149,44 ج.م»,
 * Arabic digits and separators) is still that sum, and is taken.
 */
export function photoFigure(value: string | null | undefined): string | null {
  if (!value) return null;
  const text = normalizeDigits(value).replace(/٫/g, '.').replace(/٬/g, ',');
  // Below zero is never a withdrawal.
  if (/-\s*\d/.test(text)) return null;
  // The currency's name or mark around it goes; only the figure is left.
  // A point or comma left at either end belonged to the words («ج.م»), not the figure.
  let plain = text.replace(/[^\d.,]/g, '').replace(/^[.,]+|[.,]+$/g, '');
  // «5.149,44»: points between thousands, a comma before the cents.
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(plain)) plain = plain.replace(/\./g, '').replace(',', '.');
  else plain = plain.replace(/,(?=\d{3}(\D|$))/g, '');
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(plain)) return null;
  return Number(plain) > 0 ? plain : null;
}

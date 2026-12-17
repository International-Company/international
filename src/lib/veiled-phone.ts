/**
 * A customer's number as it reaches someone who may not see it: two dots and
 * its last two digits, then a sealed copy only the server can open. The screen
 * shows the first part and hands the whole back where a number is needed.
 */
export const VEIL = '••';

export const isVeiled = (phone: string | null | undefined): boolean => Boolean(phone?.startsWith(VEIL));

/** What is shown of a number: whole with its plus, or «زبون ••76». */
export function shownPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  // Kept right to left even where a number is drawn the other way.
  return isVeiled(phone) ? `\u2067زبون ${phone.split('~')[0]}\u2069` : `+${phone}`;
}

/** The digits a search looks in: only the two shown, of a number that is hidden. */
export const searchable = (phone: string | null | undefined): string =>
  !phone ? '' : isVeiled(phone) ? phone.split('~')[0]!.replace(/\D/g, '') : phone;

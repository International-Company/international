/**
 * A transfer asked to a mobile number is often sent to the bank account that
 * number is linked to: Bank of Palestine and the others let a customer send to
 * a phone, and the receipt then shows the account, not the phone. Such a
 * receipt is the right one; one to another phone, or to an account when an
 * account was asked, is not.
 */

const digitsOf = (value: string | null | undefined) =>
  (value ?? '').replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660)).replace(/\D/g, '');

/** A Palestinian or Israeli mobile number, written locally or with its country code. */
export function isMobile(value: string | null | undefined): boolean {
  const digits = digitsOf(value);
  return /^05\d{8}$/.test(digits) || /^(970|972)5\d{8}$/.test(digits) || /^5\d{8}$/.test(digits);
}

/**
 * Whether a receipt read as going elsewhere went in fact to the account the
 * asked phone is linked to: a phone was asked, and the receipt shows an
 * account number — not a phone at all.
 */
export function sentToLinkedAccount(asked: string | null | undefined, read: string | null | undefined): boolean {
  if (!isMobile(asked)) return false;
  const digits = digitsOf(read);
  if (digits.length < 5) return false;
  return !isMobile(read);
}

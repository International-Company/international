/**
 * The inquiries desk: someone who answers customers and handles no money.
 *
 * They hold `inquiry.desk` without `exchange.remittance.use`. The manager holds
 * every permission, so holding the desk alone says nothing; what marks the
 * inquiries person is the desk without the counter. Free of server imports:
 * the sidebar asks it too.
 */
export const INQUIRY_DESK = 'inquiry.desk';

export function inquiryOnly(permissions: readonly string[]): boolean {
  return permissions.includes(INQUIRY_DESK) && !permissions.includes('exchange.remittance.use');
}

/**
 * Given by the manager to an inquiries person: remittances taken from WhatsApp
 * and sent to their agent. Recording the money stays the counter's.
 */
export const INQUIRY_REMITTANCES = 'inquiry.whatsappRemittance';

/**
 * Given by the manager: the log of the transfers the bank desk carried out,
 * with their sums and receipts, to be read only.
 */
export const BANK_LOG = 'inquiry.bankLog';

/** Whether the remittances taken from WhatsApp are kept from this person. */
export function noticesRefused(permissions: readonly string[]): boolean {
  return inquiryOnly(permissions) && !permissions.includes(INQUIRY_REMITTANCES);
}

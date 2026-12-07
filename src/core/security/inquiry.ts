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

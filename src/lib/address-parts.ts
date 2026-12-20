/**
 * An address in the parts a person compares: its first and last six large, the
 * middle quiet. One too short to have a middle — a Binance ID is nine digits —
 * is shown whole: its two ends overlap, and would repeat digits it does not have.
 */
export function addressParts(address: string): { head: string; middle: string; tail: string } {
  if (address.length <= 12) return { head: address, middle: '', tail: '' };
  return { head: address.slice(0, 6), middle: address.slice(6, -6), tail: address.slice(-6) };
}

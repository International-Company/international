import { folded } from './arabic-search';

/**
 * A price being changed on the rates page: read as it is typed, moved a step,
 * and weighed against the one it would replace. Scaled 1e8 throughout, exact,
 * as prices are kept; only the comparison with the market is approximate.
 */

const SCALE = 100_000_000n;

/** A price as typed — in either digits, with a comma for the point if need be — or null. */
export function readRate(text: string): bigint | null {
  const bare = folded(text).replace(/[\s]/g, '').replace(/[٫,،]/g, '.');
  if (!/^(\d{1,9}(\.\d{0,8})?|\.\d{1,8})$/.test(bare)) return null;
  const [whole = '', fraction = ''] = bare.split('.');
  const value = BigInt(whole || '0') * SCALE + BigInt(fraction.padEnd(8, '0'));
  return value > 0n ? value : null;
}

/** A price as it is written: every digit it has, two after the point at least. */
export function writeRate(scaled: bigint | string): string {
  const value = BigInt(scaled);
  const fraction = (value % SCALE).toString().padStart(8, '0').replace(/0+$/, '').padEnd(2, '0');
  return `${value / SCALE}.${fraction}`;
}

/** The smallest move worth making: an agora on a dollar, a tenth of that on what costs less than one. */
export const stepOf = (value: bigint): bigint => (value >= SCALE ? SCALE / 100n : SCALE / 1000n);

/** One step up or down, never to nothing. */
export function stepped(value: bigint, direction: 1 | -1, step = stepOf(value)): bigint {
  const next = value + BigInt(direction) * step;
  return next > 0n ? next : value;
}

/** A move larger than this, in hundredths of a percent, is asked about twice: 36.5 for 3.65. */
export const FAR_BASIS_POINTS = 300n;

export function isFar(before: bigint, after: bigint): boolean {
  if (before <= 0n) return false;
  const moved = after > before ? after - before : before - after;
  return moved * 10_000n > before * FAR_BASIS_POINTS;
}

/**
 * What the market says a pair is, through the dollar when it is not quoted
 * itself. Null when it says nothing of one of the two.
 */
export function marketRate(pairs: { pair: string; rate: string }[], base: string, quote: string): number | null {
  const perDollar = new Map<string, number>([['USD', 1]]);
  for (const { pair, rate } of pairs) {
    const [a, b] = pair.split('/');
    const value = Number(rate) / 1e8;
    if (!a || !b || !(value > 0)) continue;
    if (a === 'USD') perDollar.set(b, value);
    else if (b === 'USD') perDollar.set(a, 1 / value);
  }
  const from = perDollar.get(base);
  const to = perDollar.get(quote);
  return from && to ? to / from : null;
}

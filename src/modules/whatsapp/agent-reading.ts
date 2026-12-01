/**
 * An agent's answer as the AI read it, in the words the desk shows. Pure, so the
 * reading's shape and its words are pinned by tests.
 */

export const VERDICTS = ['CONFIRMED', 'REJECTED', 'NEEDS_INFO', 'AMOUNT_DIFF', 'OTHER'] as const;
export type Verdict = (typeof VERDICTS)[number];

export interface Reading {
  verdict: Verdict;
  /** The sum the agent names, when it differs from the notice's. */
  amount: bigint | null;
  currency: string | null;
  /** What they ask for, in a few words. */
  ask: string | null;
}

/** A reading in a line of the desk: what the agent said, as a tag. */
export function readingTag(reading: Pick<Reading, 'verdict' | 'amount' | 'currency' | 'ask'>): { text: string; tone: 'success' | 'danger' | 'warning' | 'neutral' } {
  switch (reading.verdict) {
    case 'CONFIRMED':
      return { text: '✅ الوكيل: واصلة', tone: 'success' };
    case 'REJECTED':
      return { text: '❌ الوكيل: غير واصلة', tone: 'danger' };
    case 'NEEDS_INFO':
      return { text: `❓ الوكيل يطلب${reading.ask ? `: ${reading.ask}` : ' معلومة'}`, tone: 'warning' };
    case 'AMOUNT_DIFF': {
      const sum = reading.amount ? `${(Number(reading.amount) / 1e8).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${reading.currency ?? ''}`.trim() : '';
      return { text: `⚠️ مبلغ مختلف${sum ? `: ${sum}` : ''}`, tone: 'danger' };
    }
    default:
      return { text: '💬 رد الوكيل', tone: 'neutral' };
  }
}

/** The AI's answer made safe: a verdict it knows, a sum that is one, a few words at most. */
export function cleanReading(raw: { verdict?: unknown; amount?: unknown; currency?: unknown; ask?: unknown }): Reading {
  const verdict = (VERDICTS as readonly string[]).includes(String(raw.verdict)) ? (raw.verdict as Verdict) : 'OTHER';
  const number = typeof raw.amount === 'number' && Number.isFinite(raw.amount) && raw.amount > 0 && raw.amount < 10_000_000 ? raw.amount : null;
  const currency = typeof raw.currency === 'string' && /^[A-Za-z]{3,4}$/.test(raw.currency.trim()) ? raw.currency.trim().toUpperCase() : null;
  const ask = typeof raw.ask === 'string' && raw.ask.trim() ? raw.ask.trim().slice(0, 60) : null;
  return {
    verdict,
    amount: number !== null && verdict === 'AMOUNT_DIFF' ? BigInt(Math.round(number * 100)) * 1_000_000n : null,
    currency: verdict === 'AMOUNT_DIFF' ? currency : null,
    ask: verdict === 'NEEDS_INFO' ? ask : null,
  };
}

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cleanReading, readingTag } from '../src/modules/whatsapp/agent-reading.ts';

/**
 * An agent's answer as the AI read it. Pinned: whatever the AI says is made
 * safe — a verdict it knows, a sum only where it differs, a few words asked —
 * and each reading says itself in the desk's words.
 */
describe('reading an agent’s answer', () => {
  it('keeps only what each verdict carries', () => {
    assert.deepEqual(cleanReading({ verdict: 'CONFIRMED', amount: 500, currency: 'usd', ask: 'x' }), {
      verdict: 'CONFIRMED',
      amount: null,
      currency: null,
      ask: null,
    });
    const diff = cleanReading({ verdict: 'AMOUNT_DIFF', amount: 350, currency: 'usd' });
    assert.equal(diff.amount, 35_000_000_000n);
    assert.equal(diff.currency, 'USD');
    assert.equal(cleanReading({ verdict: 'NEEDS_INFO', ask: '  اسم المستلم كامل ' }).ask, 'اسم المستلم كامل');
  });

  it('treats what it does not know as nothing said', () => {
    assert.equal(cleanReading({ verdict: 'PAY_NOW' }).verdict, 'OTHER');
    assert.equal(cleanReading({ verdict: 'AMOUNT_DIFF', amount: -5 }).amount, null);
    assert.equal(cleanReading({ verdict: 'AMOUNT_DIFF', amount: 'a lot' }).amount, null);
    assert.equal(cleanReading({ verdict: 'AMOUNT_DIFF', amount: 10, currency: 'dollars' }).currency, null);
  });

  it('says each reading in the desk’s words', () => {
    assert.equal(readingTag({ verdict: 'CONFIRMED', amount: null, currency: null, ask: null }).tone, 'success');
    assert.equal(readingTag({ verdict: 'REJECTED', amount: null, currency: null, ask: null }).tone, 'danger');
    assert.equal(readingTag({ verdict: 'NEEDS_INFO', amount: null, currency: null, ask: 'صورة الهوية' }).text, '❓ الوكيل يطلب: صورة الهوية');
    assert.equal(readingTag({ verdict: 'AMOUNT_DIFF', amount: 35_000_000_000n, currency: 'USD', ask: null }).text, '⚠️ مبلغ مختلف: 350 USD');
  });
});

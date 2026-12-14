import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readReverseWord, reverseAnswer, reverseBalance, reverseMoney } from '../src/modules/bank/reverse-words.ts';

const E8 = 100_000_000n;
const held = (sum: bigint, currency = 'ILS') => ({ kind: 'IN', amount: sum * E8, currency });

describe('a balance held from the gold section', () => {
  it('reads it as members write it', () => {
    assert.deepEqual(readReverseWord('لدي 2000 ش من من قسم الذهب'), held(2000n));
    assert.deepEqual(readReverseWord('لدي ٢٠٠٠ ش من قسم الذهب'), held(2000n));
    assert.deepEqual(readReverseWord('عندي 2,500 شيكل من الذهب'), held(2500n));
    assert.deepEqual(readReverseWord('رصيد قسم الذهب: 300$'), held(300n, 'USD'));
    assert.deepEqual(readReverseWord('*1500 دينار* قسم الذهب'), held(1500n, 'JOD'));
    assert.deepEqual(readReverseWord('معي 2 الف من قسم الذهب'), held(2000n));
  });

  it('leaves alone what is not plainly a balance', () => {
    for (const text of [
      'كم سعر الذهب اليوم؟', 'سعر الذهب 250', 'لدي 5 غرام ذهب', 'لدي 2000 ش', 'قسم الذهب',
      'لدي 2000 من قسم الذهب و 500 من الصندوق', 'ذهب محمد 200', 'المتبقي من قسم الذهب 500', 'صباح الخير', '',
    ]) assert.equal(readReverseWord(text), null, text);
  });

  it('reads the other words', () => {
    assert.deepEqual(readReverseWord('سحب 500'), { kind: 'OUT', amount: 500n * E8, currency: 'ILS' });
    assert.deepEqual(readReverseWord('المتبقي؟'), { kind: 'ASK_LEFT' });
    assert.deepEqual(readReverseWord('كم المتبقي من الذهب'), { kind: 'ASK_LEFT' });
    assert.deepEqual(readReverseWord('إلغاء'), { kind: 'CANCEL' });
    assert.deepEqual(readReverseWord('تم التحويل ✅'), { kind: 'DONE' });
    assert.equal(readReverseWord('تم استلام المبلغ من محمد'), null);
  });

  it('never reads the bot\'s own answers', () => {
    for (const kind of ['IN', 'OUT', 'UNDO', 'EDIT'] as const) {
      assert.equal(readReverseWord(reverseAnswer({ kind, amount: 500n * E8 }, { received: 2000n * E8, taken: 500n * E8, left: 1500n * E8 }, 'ILS')), null);
    }
  });
});

describe('what is taken and what is left', () => {
  const move = (kind: string, sum: bigint) => ({ kind, amount: sum * E8 });
  it('follows each movement', () => {
    const stand = reverseBalance([move('IN', 2000n), move('OUT', 500n), move('OUT', 700n), move('IN', 1000n)]);
    assert.deepEqual(stand, { received: 3000n * E8, taken: 1200n * E8, left: 1800n * E8 });
  });
  it('starts over once the balance ran out, and carries what was overdrawn', () => {
    assert.deepEqual(reverseBalance([move('IN', 500n), move('OUT', 500n), move('IN', 1000n)]), { received: 1000n * E8, taken: 0n, left: 1000n * E8 });
    assert.deepEqual(reverseBalance([move('IN', 500n), move('OUT', 800n), move('IN', 1000n)]), { received: 1000n * E8, taken: 300n * E8, left: 700n * E8 });
  });
  it('writes sums and the shortfall plainly', () => {
    assert.equal(reverseMoney(1234_50000000n, 'ILS'), '1,234.50 شيكل');
    assert.match(reverseAnswer({ kind: 'OUT', amount: 800n * E8 }, { received: 500n * E8, taken: 800n * E8, left: -300n * E8 }, 'ILS'), /أكبر من الرصيد بـ \*300 شيكل\*/);
  });
});

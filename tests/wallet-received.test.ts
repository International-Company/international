import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readReceivedWord } from '../src/modules/treasury/wallet-received';
import { statementMessages } from '../src/modules/treasury/ewallet-statement';

test('reads the word and the sum', () => {
  assert.deepEqual(readReceivedWord('استلام 500'), { amount: '500', note: null });
  assert.deepEqual(readReceivedWord('استلام: 1,250'), { amount: '1250', note: null });
  assert.deepEqual(readReceivedWord('*وارد* 300.5 ₪'), { amount: '300.5', note: null });
  assert.deepEqual(readReceivedWord('500 استلام'), { amount: '500', note: null });
  assert.deepEqual(readReceivedWord('استلمت ٢٥٧'), { amount: '257', note: null });
  assert.deepEqual(readReceivedWord('استلام 75 شيكل'), { amount: '75', note: null });
});

test('keeps the lines under it as the note', () => {
  assert.deepEqual(readReceivedWord('استلام 500\nمن أبو أحمد'), { amount: '500', note: 'من أبو أحمد' });
});

test('reads the word on one line and the sum on the next', () => {
  assert.deepEqual(readReceivedWord('استلام\n1670 ش'), { amount: '1670', note: null });
  assert.deepEqual(readReceivedWord('استلام\n\n400 ش'), { amount: '400', note: null });
  assert.deepEqual(readReceivedWord('استلام 414 ش'), { amount: '414', note: null });
  assert.deepEqual(readReceivedWord('استلام:\n250\nأبو أحمد'), { amount: '250', note: 'أبو أحمد' });
  assert.equal(readReceivedWord('استلام\nالحوالة 500'), null);
  assert.equal(readReceivedWord('استلام\n0599123456 500'), null);
});

test('leaves anything else alone', () => {
  for (const text of [
    'تم استلام 500 من الزبون',
    'استلام',
    'استلام الحوالة',
    'ارسال 500 الى 0599123456',
    'استلام 0',
    'استلام 1,2',
    'استلام 99999999999',
    '500',
    '',
    null,
  ]) {
    assert.equal(readReceivedWord(text), null, String(text));
  }
});

test('the statement lists what came in and counts it in the totals', () => {
  const [message] = statementMessages({
    walletName: 'جوال باي',
    currency: 'ILS',
    period: 'اليوم',
    opening: -4_072n * 100_000_000n,
    toppedUp: [],
    withdrawn: [],
    received: [{ at: new Date('2026-12-05T10:00:00Z'), amount: 500n * 100_000_000n, note: 'أبو أحمد' }],
    sent: [],
    counted: [],
    other: 0n,
    closing: -3_572n * 100_000_000n,
  });
  assert.match(message!, /المستلم على المحفظة \(1\)/);
  assert.match(message!, /500\.00 ₪ — أبو أحمد/);
  assert.match(message!, /مجموع المستلم: 500\.00 ₪/);
  assert.match(message!, /الرصيد المتبقي: -3,572\.00 ₪/);
});

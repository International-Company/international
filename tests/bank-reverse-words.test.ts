import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_WORDS, parseWords, readGroupTransfers, readReverseWord, reverseAnswer, reverseBalance, reverseMoney, WORD_KINDS, wordRefusal } from '../src/modules/bank/reverse-words.ts';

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
  it('is closed at nothing left: what is taken after counts for nothing until a new sum', () => {
    const closed = [move('IN', 500n), move('OUT', 500n), move('OUT', 175n), move('OUT', 300n)];
    assert.deepEqual(reverseBalance(closed), { received: 500n * E8, taken: 500n * E8, left: 0n });
    assert.deepEqual(reverseBalance([...closed, move('IN', 1000n), move('OUT', 200n)]), { received: 1000n * E8, taken: 200n * E8, left: 800n * E8 });
    assert.equal(reverseBalance([move('OUT', 200n), move('IN', 1000n)]).left, 1000n * E8);
  });
  it('writes sums and the shortfall plainly', () => {
    assert.equal(reverseMoney(1234_50000000n, 'ILS'), '1,234.50 شيكل');
    assert.match(reverseAnswer({ kind: 'OUT', amount: 800n * E8 }, { received: 500n * E8, taken: 800n * E8, left: -300n * E8 }, 'ILS'), /أكبر من الرصيد بـ \*300 شيكل\*/);
  });
});

describe('the words the office chooses', () => {
  const with_ = (change: Partial<typeof DEFAULT_WORDS>) => ({ ...DEFAULT_WORDS, ...change });
  it('reads the sum and the section, in either order', () => {
    for (const text of ['2000 قسم الذهب', 'قسم الذهب 2000', '2000\nقسم الذهب', '٢٠٠٠ ش قسم الذهب', '2000 قسم ذهب', '+2000 قسم الذهب']) {
      assert.deepEqual(readReverseWord(text), held(2000n), text);
    }
    assert.deepEqual(readReverseWord('500 سحب'), { kind: 'OUT', amount: 500n * E8, currency: 'ILS' });
    assert.equal(readReverseWord('محمد 500 سحب'), null);
    assert.equal(readReverseWord('2000'), null);
  });
  it('reads «الدهب» as «الذهب»', () => {
    for (const text of ['450 شيكل\nقسم الدهب', '450 قسم الدهب', 'قسم دهب 450', 'لدي 450 ش من الدهب']) {
      assert.deepEqual(readReverseWord(text), held(450n), text);
    }
    assert.deepEqual(readReverseWord('كم المتبقي من الدهب'), { kind: 'ASK_LEFT' });
    assert.equal(readReverseWord('سعر الدهب 250'), null);
    assert.equal(wordRefusal('IN', 'قسم الدهب', DEFAULT_WORDS), 'موجودة في القائمة');
  });
  it('understands an added word, and no longer a removed one', () => {
    assert.equal(readReverseWord('2000 ذهب'), null);
    assert.deepEqual(readReverseWord('2000 ذهب', with_({ IN: ['ذهب'] })), held(2000n));
    assert.equal(readReverseWord('2000 مذهبي', with_({ IN: ['ذهب'] })), null);
    assert.equal(readReverseWord('لدي 2000 من قسم الصندوق', with_({ IN: ['ذهب'] })), null);
    assert.deepEqual(readReverseWord('أخذت 300$', with_({ OUT: ['اخذت'] })), { kind: 'OUT', amount: 300n * E8, currency: 'USD' });
    assert.equal(readReverseWord('سحب 500', with_({ OUT: [] })), null);
    assert.deepEqual(readReverseWord('نفذت', with_({ DONE: ['نفّذت'] })), { kind: 'DONE' });
    assert.deepEqual(readReverseWord('كم ضل؟', with_({ ASK_LEFT: ['كم ضل'] })), { kind: 'ASK_LEFT' });
    assert.deepEqual(readReverseWord('تراجع', with_({ CANCEL: ['تراجع'] })), { kind: 'CANCEL' });
    // Still not a movement: two sums, a price.
    assert.equal(readReverseWord('ذهب 2000 و 500', with_({ IN: ['ذهب'] })), null);
    assert.equal(readReverseWord('سعر ذهب 250', with_({ IN: ['ذهب'] })), null);
  });
  it('refuses what would count by mistake', () => {
    assert.equal(wordRefusal('IN', 'ذهب', DEFAULT_WORDS), null);
    for (const word of ['شيكل', 'دولار', '2000', 'ا', 'المتبقي', 'سعر', 'قسم ذهب', 'سحب', '…']) assert.ok(wordRefusal('IN', word, DEFAULT_WORDS), word);
    assert.ok(wordRefusal('DONE', 'الغاء', DEFAULT_WORDS));
  });
  it('keeps the words as they were where nothing was stored, and its own list passes its own check', () => {
    assert.deepEqual(parseWords({}), DEFAULT_WORDS);
    assert.deepEqual(parseWords(null), DEFAULT_WORDS);
    assert.deepEqual(parseWords({ OUT: ['اخذت'] }), with_({ OUT: ['اخذت'] }));
    const kept = { IN: [], OUT: [], DONE: [], ASK_LEFT: [], CANCEL: [] } as unknown as typeof DEFAULT_WORDS;
    for (const kind of WORD_KINDS) for (const word of DEFAULT_WORDS[kind]) {
      assert.equal(wordRefusal(kind, word, kept), null, word);
      kept[kind] = [...kept[kind], word];
    }
  });
});

describe('a transfer written in the group', () => {
  const channels = ['بال باي', 'جوال باي', 'بنك فلسطين'];
  const read = (text: string) => readGroupTransfers(text, channels).map((entry) => [entry.account, entry.name, entry.channel, Number(entry.amount / E8), entry.currency]);
  it('reads it on one line or on several', () => {
    const asked = [['0598105291', 'ابراهيم سعيد أبو عمرة', 'بال باي', 175, 'ILS']];
    for (const text of [
      '0598105291 ابراهيم سعيد أبو عمرة بال باي 175 شيكل',
      '0598105291\nابراهيم سعيد أبو عمرة\nبال باي\n175 شيكل',
      '0598105291\nابراهيم سعيد أبو عمرة\nبال باي 175 شيكل',
      '175 ش ابراهيم سعيد أبو عمرة ٠٥٩٨١٠٥٢٩١ بال باي',
      '0598105291 ابراهيم سعيد أبو عمرة بال باي 175',
    ]) assert.deepEqual(read(text), asked, text);
    assert.deepEqual(read('0598105291 محمد جوال باي $1,200'), [['0598105291', 'محمد', 'جوال باي', 1200, 'USD']]);
  });
  it('leaves alone what is not one', () => {
    for (const text of ['450 شيكل قسم الدهب', 'سحب 175', '0598105291', 'اتصل على 0598105291', '0598105291 175', '0598105291 محمد 175 شيكل و 200 شيكل', '0598105291 0599123456 محمد 175 شيكل']) {
      assert.deepEqual(read(text), [], text);
    }
  });
});

it('a sum put «to» the gold section is added, and only when nothing else is said', () => {
  const E8 = 100_000_000n;
  for (const text of ['2000 لقسم الدهب', '2000 شيكل لقسم الذهب', '2,000ش لقسم الدهب', 'مبلغ 2000 لقسم الدهب', 'لقسم الدهب 2000', '2 الف لقسم الذهب', '2000 للدهب', '2000 شيكل للذهب'])
    assert.deepEqual(readReverseWord(text), { kind: 'IN', amount: 2000n * E8, currency: 'ILS' }, text);
  assert.deepEqual(readReverseWord('500 دولار لقسم الدهب'), { kind: 'IN', amount: 500n * E8, currency: 'USD' });
  assert.equal(readReverseWord('سحب 500 لقسم الدهب')?.kind, 'OUT');
  for (const text of ['دفعت 2000 لقسم الدهب', 'حولت 2000 للدهب', 'سلم احمد 2000 لقسم الذهب', '2000 دهب', 'سعر 2000 للدهب', 'لقسم الدهب', '2000 3000 لقسم الدهب'])
    assert.equal(readReverseWord(text), null, text);
});

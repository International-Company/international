import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SENT_REPLY, parseSentReply, pickReceipts, renderWords, sumWords } from '../src/modules/bank/sent-reply';
import { sentWords } from '../src/modules/whatsapp/sent-words';

test('left unset, the bot answers exactly as it always did', () => {
  assert.deepEqual(parseSentReply(null), DEFAULT_SENT_REPLY);
  assert.deepEqual(parseSentReply({}), DEFAULT_SENT_REPLY);
  const words = parseSentReply({}).words;
  assert.equal(renderWords(words, { account: '0599123456' }), sentWords('0599123456'));
  assert.equal(renderWords(words, { account: null }), sentWords(null));
});

test('the office words are filled in, and a line left empty is dropped', () => {
  assert.equal(renderWords('تم ✅\n{الحساب}\nالمبلغ: {المبلغ}', { account: '0599', amount: '300 ILS' }), 'تم ✅\n0599\nالمبلغ: 300 ILS');
  assert.equal(renderWords('{الحساب}\n{المبلغ}', {}), '✅ تم التحويل');
});

test('receipts: all, the first only, or none', () => {
  assert.deepEqual(pickReceipts([1, 2, 3], 'all'), [1, 2, 3]);
  assert.deepEqual(pickReceipts([1, 2, 3], 'first'), [1]);
  assert.deepEqual(pickReceipts([1, 2, 3], 'none'), []);
});

test('what is stored badly falls back, never breaks the answer', () => {
  const read = parseSentReply({ reply: false, receipts: 'some', words: '  ', marks: false, inquiry: 5 });
  assert.equal(read.reply, false);
  assert.equal(read.receipts, 'all');
  assert.equal(read.words, DEFAULT_SENT_REPLY.words);
  assert.equal(read.marks, false);
  assert.equal(read.inquiry, DEFAULT_SENT_REPLY.inquiry);
  assert.equal(sumWords(125050000000n, 'ILS'), '1,250.5 ILS');
});

test('the forwarding groups keep their own answer, as before unless set', () => {
  assert.deepEqual(parseSentReply({}).forward, { reply: true, withReceipt: true, words: DEFAULT_SENT_REPLY.words, marks: true });
  assert.deepEqual(parseSentReply({ forward: { withReceipt: false, words: 'تم' } }).forward, { reply: true, withReceipt: false, words: 'تم', marks: true });
});

test('a group keeps its own way; the others follow the one for every group', async () => {
  const { forwardFor } = await import('../src/modules/bank/sent-reply');
  const read = parseSentReply({ forward: { withReceipt: true }, forwardGroups: { 'a@g.us': { withReceipt: false, words: 'تم ✅' }, 'nonsense': {} } });
  assert.deepEqual(Object.keys(read.forwardGroups), ['a@g.us']);
  assert.equal(forwardFor(read, 'a@g.us').withReceipt, false);
  assert.equal(forwardFor(read, 'a@g.us').words, 'تم ✅');
  assert.equal(forwardFor(read, 'b@g.us').withReceipt, true);
  assert.deepEqual(parseSentReply(null).forwardGroups, {});
});

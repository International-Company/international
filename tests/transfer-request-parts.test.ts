import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readTransferRequest, readTransferRequests } from '@/modules/bank/transfer-request';
import { messageIdOf, partOf, partWaId } from '@/modules/bank/request-parts';

const channels = ['بنك فلسطين', 'محفظة', 'بال باي', 'جوال باي'];
const m = (whole: number) => BigInt(whole) * 100_000_000n;

test('two transfers in one message, each ending in «ارسال», are two', () => {
  const text = '0595261940\n\nمحفظة\n\nمحمد ابو عمرة\n\n2100 شيكل\n\nارسال\n0595261940\n\nمحفظة\n\nمحمد ابو عمرة\n\n1260 شيكل\n\nارسال';
  const read = readTransferRequests(text, channels);
  assert.equal(read.length, 2);
  assert.equal(read[0]!.amount, m(2100));
  assert.equal(read[1]!.amount, m(1260));
  assert.equal(read[0]!.account, '0595261940');
  assert.equal(read[1]!.name, 'محمد ابو عمرة');
  assert.equal(read[1]!.channel, 'محفظة');
});

test('two transfers without «ارسال»: the second account begins the second', () => {
  const text = '0599111222\nأحمد علي\nبنك فلسطين\n500 شيكل\n0598333444\nسامي خالد\nبال باي\n300 دولار';
  const read = readTransferRequests(text, channels);
  assert.equal(read.length, 2);
  assert.deepEqual([read[0]!.account, read[1]!.account], ['0599111222', '0598333444']);
  assert.equal(read[1]!.currency, 'USD');
});

test('one transfer stays one', () => {
  const text = '0595261940\nمحفظة\nمحمد ابو عمرة\n2100 شيكل\nارسال';
  assert.equal(readTransferRequests(text, channels).length, 1);
  assert.deepEqual(readTransferRequests(text, channels)[0], readTransferRequest(text, channels));
});

test('the same transfer pasted twice is one, never paid twice', () => {
  const block = '0595261940\nمحفظة\nمحمد ابو عمرة\n2100 شيكل\nارسال';
  assert.equal(readTransferRequests(`${block}\n${block}`, channels).length, 1);
});

test('a part that does not read whole means it is read as one message, as before', () => {
  const text = '0595261940\nمحفظة\nمحمد ابو عمرة\n2100 شيكل\nارسال\n0599888777\nارسال';
  const read = readTransferRequests(text, channels);
  assert.equal(read.length, 1);
  assert.equal(read[0]!.amount, m(2100));
});

test('not a transfer is nothing', () => {
  assert.deepEqual(readTransferRequests('تم الله يعطيك العافية', channels), []);
});

test('a part keeps its message', () => {
  assert.equal(partWaId('3EB0ABC', 1), '3EB0ABC');
  assert.equal(partWaId('3EB0ABC', 2), '3EB0ABC~2');
  assert.equal(messageIdOf('3EB0ABC~2'), '3EB0ABC');
  assert.equal(messageIdOf('3EB0ABC'), '3EB0ABC');
  assert.equal(partOf('3EB0ABC~3'), 3);
  assert.equal(partOf('3EB0ABC'), 1);
});

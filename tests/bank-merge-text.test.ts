import { test } from 'node:test';
import assert from 'node:assert/strict';
import { correctionText, mergedFigure, mergedNotice, mergedText, totalOf } from '../src/modules/bank/merge-text.ts';

const E8 = 100_000_000n;

test('a merged transfer writes sums as the group reads them', () => {
  assert.equal(mergedFigure(1250n * E8), '1,250');
  assert.equal(mergedFigure((125n * E8) / 10n), '12.5');
  assert.equal(mergedFigure(0n), '0');
  assert.equal(mergedFigure(-300n * E8), '-300');
  assert.equal(totalOf([{ label: 'a', amount: 500n * E8 }, { label: 'b', amount: 750n * E8 }]), 1250n * E8);
});

test('a merged transfer says where it goes, the one sum, and what it carries', () => {
  const text = mergedText({
    name: 'محمد أحمد',
    account: '0599123456',
    channel: 'بنك فلسطين',
    currency: 'ILS',
    parts: [
      { label: 'TXN-1', amount: 500n * E8 },
      { label: 'طلب سامي', amount: 750n * E8 },
    ],
  });
  for (const part of ['حوالة مدموجة* (2)', 'الاسم: محمد أحمد', 'الرقم: 0599123456', 'البنك: بنك فلسطين', 'المبلغ: *1,250 ILS*', '• TXN-1: 500 ILS', '• طلب سامي: 750 ILS']) {
    assert.ok(text.includes(part), part);
  }
});

test('a merged transfer leaves out a name or bank not given', () => {
  const text = mergedText({ name: null, account: '123', channel: null, currency: 'USD', parts: [{ label: 'x', amount: E8 }, { label: 'y', amount: E8 }] });
  assert.ok(!text.includes('الاسم:'));
  assert.ok(!text.includes('البنك:'));
  assert.ok(text.includes('المبلغ: *2 USD*'));
});

test('each original is told it is not to be sent alone', () => {
  const notice = mergedNotice(1250n * E8, 'ILS');
  assert.ok(notice.includes('1,250 ILS'));
  assert.ok(notice.includes('لا تُنفَّذ منفردة'));
});

test('a correction carries only what is known', () => {
  const text = correctionText({ name: null, account: '0599', channel: 'جوال باي', amount: 40n * E8, currency: 'ILS' });
  assert.equal(text.split('\n')[0], '🤳 تصحيح بيانات الحوالة');
  assert.ok(!text.includes('الاسم:'));
  assert.ok(text.includes('البنك: جوال باي'));
  assert.ok(text.includes('المبلغ: 40 ILS'));
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanTime, money, statementMessages, type StatementInput } from '@/modules/treasury/ewallet-statement';

const m = (whole: number) => BigInt(Math.round(whole * 100)) * 1_000_000n;
const at = (hhmm: string) => new Date(`2026-12-05T${hhmm}:00+02:00`);

function input(sent = 3): StatementInput {
  return {
    walletName: 'جوال باي — تلر 1',
    currency: 'ILS',
    period: 'السبت 5 ديسمبر 2026',
    opening: m(-1000),
    toppedUp: [{ at: at('09:00'), amount: m(2000), note: 'من البنك' }],
    withdrawn: [],
    sent: Array.from({ length: sent }, (_, i) => ({ at: at('11:40'), amount: m(1000 + i), account: '0595261940', name: 'محمد ابو عمرة' })),
    counted: [],
    other: 0n,
    closing: m(-1000 + 2000) - Array.from({ length: sent }, (_, i) => m(1000 + i)).reduce((a, b) => a + b, 0n),
  };
}

test('the statement says the opening, each top-up and transfer, the totals and what is left', () => {
  const [text] = statementMessages(input());
  assert.ok(text!.includes('مطابقة محفظة جوال باي — تلر 1'));
  assert.ok(text!.includes('الرصيد في بداية الفترة: *-1,000.00 ₪*'));
  assert.ok(text!.includes('0595261940 — محمد ابو عمرة — *1,001.00 ₪*'));
  assert.ok(text!.includes('11:40'));
  assert.ok(text!.includes('مجموع التغذية: 2,000.00 ₪'));
  assert.ok(text!.includes('مجموع الحركات المنفّذة: 3,003.00 ₪'));
  assert.ok(text!.includes('الرصيد المتبقي: -2,003.00 ₪'));
  assert.ok(!text!.includes('تسويات أخرى'));
});

test('a long day goes as several messages, the totals together at the end', () => {
  const messages = statementMessages(input(120));
  assert.ok(messages.length > 1);
  for (const message of messages) assert.ok(message.length <= 3600);
  assert.ok(messages.at(-1)!.includes('الرصيد المتبقي'));
  assert.equal(messages.join('\n').split('0595261940').length - 1, 120);
});

test('anything else that moved it is said, so the figures always meet', () => {
  const [text] = statementMessages({ ...input(1), other: m(-50) });
  assert.ok(text!.includes('تسويات أخرى: -50.00 ₪'));
});

test('money and times', () => {
  assert.equal(money(m(1234567.5)), '1,234,567.50');
  assert.equal(money(m(-4072)), '-4,072.00');
  assert.equal(cleanTime('9:05'), '09:05');
  assert.equal(cleanTime('23:59'), '23:59');
  assert.equal(cleanTime('24:00'), null);
  assert.equal(cleanTime('x'), null);
});

test('a count difference has its own lines, and the wallet word is not said twice', () => {
  const base = input(1);
  const [text] = statementMessages({ ...base, walletName: 'محفظة جوال باي — المكتب', counted: [{ at: at('12:07'), amount: m(-808), note: 'EWC-20261128-00001' }], closing: base.closing - m(808) });
  assert.ok(text!.includes('📒 *مطابقة محفظة جوال باي — المكتب*'));
  assert.ok(!text!.includes('محفظة محفظة'));
  assert.ok(text!.includes('فروقات الجرد (1)'));
  assert.ok(text!.includes('-808.00 ₪ — EWC-20261128-00001'));
  assert.ok(!text!.includes('تسويات أخرى'));
});

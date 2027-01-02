import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  broadcastMinutes,
  composeBulletin,
  composePriceAnswer,
  priceAsked,
} from '../src/modules/whatsapp/group-broadcast.ts';
import type { PriceSheet } from '../src/modules/whatsapp/price-sheet.ts';

const ONE = 100_000_000n;
const rate = (base: string, channel: string, buy: number, sell: number) => ({
  baseCode: base,
  quoteCode: 'ILS',
  channel,
  buyRate: BigInt(Math.round(buy * 1e4)) * (ONE / 10_000n),
  sellRate: BigInt(Math.round(sell * 1e4)) * (ONE / 10_000n),
});

const sheet: PriceSheet = {
  rates: [rate('JOD', 'CASH', 5.1, 5.2), rate('USD', 'CASH', 3.62, 3.65), rate('USD', 'BROKER', 3.6, 3.66)],
  remittances: [],
  usdtForCashDollars: 1.5,
  usdtForBankDollars: 0,
};
const at = new Date(Date.UTC(2027, 0, 2, 9, 30));

test('the bulletin puts the dollar first, a line for each way of paying', () => {
  const text = composeBulletin(sheet, 'انترنشونال', at)!;
  assert.match(text, /^\*نشرة أسعار انترنشونال\*/);
  assert.ok(text.indexOf('الدولار مقابل الشيكل') < text.indexOf('الدينار مقابل الشيكل'));
  assert.match(text, /نقداً: شراء 3\.62 · بيع 3\.65/);
  assert.match(text, /تحويل بنكي: شراء 3\.6 · بيع 3\.66/);
  assert.ok(text.indexOf('نقداً: شراء 3.62') < text.indexOf('تحويل بنكي: شراء 3.6 '));
  assert.match(text, /مقابل دولار نقدي: خصم 1\.5%/);
  assert.match(text, /11:30/);
});

test('no prices, no bulletin', () => {
  assert.equal(composeBulletin({ rates: [], remittances: [], usdtForCashDollars: 0, usdtForBankDollars: 0 }, '', at), null);
});

test('a price asked is read, however it is written', () => {
  assert.equal(priceAsked('كم سعر الدولار اليوم؟'), 'USD');
  assert.equal(priceAsked('الدولار؟'), 'USD');
  assert.equal(priceAsked('بكم الدينار'), 'JOD');
  assert.equal(priceAsked('قديش اليواس'), 'USDT');
  assert.equal(priceAsked('شو الاسعار اليوم'), 'ALL');
  assert.equal(priceAsked('الأسعار؟'), 'ALL');
});

test('what does not ask a price is left alone', () => {
  assert.equal(priceAsked('حولت 100 دولار لحسابكم امبارح وما وصلني اشعار لحد الان يا جماعة'), null);
  assert.equal(priceAsked('صباح الخير'), null);
  assert.equal(priceAsked('تمام شكراً'), null);
  assert.equal(priceAsked('x'.repeat(200) + ' سعر الدولار'), null);
});

test('the answer holds only the currency asked', () => {
  const text = composePriceAnswer(sheet, 'USD', '', at)!;
  assert.match(text, /سعر الدولار الآن/);
  assert.match(text, /نقداً: شراء 3\.62/);
  assert.doesNotMatch(text, /الدينار/);
});

test('a currency the office has no price for is left to the staff', () => {
  assert.equal(composePriceAnswer(sheet, 'EUR', '', at), null);
});

test('USDT is answered with its discount when there is no board rate', () => {
  const text = composePriceAnswer(sheet, 'USDT', '', at)!;
  assert.match(text, /خصم 1\.5%/);
});

test('the time a broadcast takes is at least a minute', () => {
  assert.equal(broadcastMinutes(1, 8), 1);
  assert.equal(broadcastMinutes(60, 8), 10);
});

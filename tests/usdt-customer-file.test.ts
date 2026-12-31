// Must precede the service import — see the note in that file.
import './support/test-env.ts';

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { usualPrices } from '../src/modules/usdt/customer-profile.service.ts';
import { newToken, shortAccount, shortAddress, tokenShape, trackSteps, trackedDeal } from '../src/modules/usdt/tracking.service.ts';
import { saleReceiptSvg } from '../src/modules/whatsapp/usdt-sale-receipt-image.ts';

const ONE = 100_000_000n;
const at = (day: number) => new Date(Date.UTC(2026, 11, day, 10));

test('the usual price is the latest, and the average of the latest ten weighted by their coins', () => {
  const prices = usualPrices([
    { coins: 100n * ONE, money: 365n * ONE, currency: 'ILS', at: at(1) },
    { coins: 300n * ONE, money: 1110n * ONE, currency: 'ILS', at: at(2) },
    { coins: 50n * ONE, money: 49n * ONE, currency: 'USD', at: at(3) },
  ]);
  assert.equal(prices.length, 2);
  assert.equal(prices[0]!.currency, 'USD');
  const ils = prices.find((point) => point.currency === 'ILS')!;
  assert.equal(ils.last, 370_000_000n); // 1110 / 300
  assert.equal(ils.average, 368_750_000n); // 1475 / 400
  assert.equal(ils.deals, 2);
});

test('only the latest ten deals of a currency make its average', () => {
  const deals = Array.from({ length: 15 }, (_, index) => ({
    coins: ONE,
    money: (index < 5 ? 1n : 4n) * ONE,
    currency: 'ILS',
    at: at(index + 1),
  }));
  // The newest ten are days 6..15, all at 4.
  const [ils] = usualPrices(deals);
  assert.equal(ils!.deals, 10);
  assert.equal(ils!.average, 4n * ONE);
});

test('a tracking token is long, random and checked for shape before anything is looked up', () => {
  const one = newToken();
  assert.equal(one.length, 32);
  assert.ok(tokenShape(one));
  assert.notEqual(one, newToken());
  assert.ok(!tokenShape('short'));
  assert.ok(!tokenShape(`${one.slice(0, 31)}/`));
  assert.ok(!tokenShape(`${one}x`));
});

test('an address and an account are shown with most of them hidden', () => {
  assert.equal(shortAddress('TQx1abCDEFGHIJKLMNOPQRSTUVW9fZkq'), 'TQx1ab…W9fZkq');
  assert.equal(shortAddress('  '), null);
  assert.equal(shortAccount('0599 123 456'), '••••3456');
  assert.equal(shortAccount('12'), '12');
});

const deal = (over: object = {}) => ({
  type: 'USDT_RECEIVE',
  status: 'PENDING_TRANSFER',
  createdAt: at(5),
  fromAmount: 1000n * ONE,
  fromCurrency: 'USDT',
  toAmount: 3650n * ONE,
  toCurrency: 'ILS',
  payoutCashAmount: 0n,
  payoutBankAmount: 3650n * ONE,
  payoutBankChannel: 'بنك فلسطين',
  payoutAccount: '1234567',
  payoutAddress: null,
  transferConfirmedAt: null,
  approvalState: null,
  approvalDecidedAt: null,
  chainTransaction: null,
  payoutWallet: null,
  ...over,
});

test('coins taken in and paid to an account wait on the transfer, then are done', () => {
  const waiting = trackSteps(deal() as never);
  assert.equal(waiting.kind, 'RECEIVE');
  assert.equal(waiting.done, false);
  assert.deepEqual(waiting.steps.map((step) => step.state), ['done', 'current', 'waiting']);
  assert.equal(waiting.steps[1]!.detail, 'بنك فلسطين · \u2066••••4567\u2069');

  const sent = trackSteps(deal({ transferConfirmedAt: at(6), status: 'POSTED' }) as never);
  assert.equal(sent.done, true);
  assert.deepEqual(sent.steps.map((step) => step.state), ['done', 'done', 'done']);
});

test('coins taken in and paid in cash are done at once', () => {
  const cash = trackSteps(deal({ payoutCashAmount: 3650n * ONE, payoutBankAmount: 0n, status: 'POSTED' }) as never);
  assert.equal(cash.done, true);
  assert.ok(cash.steps.every((step) => step.state === 'done'));
});

test('coins sent from the wallet wait on the approval, then on the chain', () => {
  const send = (over: object) =>
    trackSteps(deal({ type: 'USDT_SEND', fromCurrency: 'ILS', toCurrency: 'USDT', payoutAddress: 'TQx1abCDEFGHIJKLMNOPQRSTUVW9fZkq', ...over }) as never);
  const pending = send({ approvalState: 'PENDING' });
  assert.equal(pending.done, false);
  assert.deepEqual(pending.steps.map((step) => step.state), ['done', 'current', 'waiting', 'waiting']);
  const declined = send({ approvalState: 'DECLINED' });
  assert.equal(declined.steps[1]!.state, 'failed');
  const sent = send({ approvalState: 'APPROVED', transferConfirmedAt: at(6) });
  assert.equal(sent.done, true);
  assert.equal(sent.steps[2]!.detail, '\u2066TQx1ab…W9fZkq\u2069');
});

test('a link is never looked up when links are off or it has the wrong shape', async () => {
  let asked = 0;
  const db = {
    systemSetting: { findMany: async () => [{ key: 'usdt.trackingLinks', value: 'false' }] },
    transaction: { findMany: async () => (asked++, []) },
  };
  assert.equal(await trackedDeal('nope', db as never), null);
  assert.equal(await trackedDeal(newToken(), db as never), null);
  assert.equal(asked, 0);
});

test('the sale receipt names the coins, the address and each payment', () => {
  const svg = saleReceiptSvg(
    {
      office: 'انترنشونال',
      customer: 'أحمد علي',
      coins: '1,000',
      address: 'TQx1ab…W9fZkq',
      paid: [
        { amount: '2,000', currency: 'ILS', channel: 'بنك فلسطين' },
        { amount: '1,650', currency: 'ILS', channel: null },
      ],
      when: '31/12/2026 · 10:00',
    },
    null,
  );
  assert.ok(svg.includes('1,000 USDT'));
  assert.ok(svg.includes('TQx1ab…W9fZkq'));
  assert.ok(svg.includes('المدفوع · بنك فلسطين'));
  assert.ok(svg.includes('2,000 شيكل'));
  assert.ok(svg.includes('المدفوع نقداً'));
});

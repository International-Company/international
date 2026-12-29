// Must precede the service import — see the note in that file.
import './support/test-env.ts';

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noticesOf } from '../src/modules/usdt/arrival-notice.service.ts';
import { usdtNoticeImage, usdtNoticeSvg } from '../src/modules/usdt/notice-image.ts';

const ONE = 100_000_000n;
const at = new Date('2026-12-19T12:20:00Z');
const transfer = (over: object = {}) => ({
  id: 'c1', txHash: 'ab'.repeat(32), network: 'TRON', fromAddress: 'TFrom', toAddress: 'TTo', amount: 1000n * ONE,
  tokenSymbol: 'USDT', blockNumber: 5n, blockTimestamp: at, firstSeenAt: at, status: 'CONFIRMED', confirmations: 20,
  splitSettled: 0n, linkedTransactionId: null, mergedTransactionId: null, splitTransactionId: null,
  wallet: { label: 'Main', labelAr: 'الرئيسية', minConfirmations: 19 }, ...over,
});
const db = (rows: object[], logged: object | null = null) =>
  ({
    chainTransaction: { findMany: async () => rows, findUnique: async () => logged },
    auditLog: { findFirst: async () => (logged ? { entityId: 'c1' } : null) },
    transaction: { findUnique: async () => ({ toAmount: 3650n * ONE, toCurrency: 'ILS' }) },
  }) as never;
const deal = (over: object = {}) => ({ id: 'd1', type: 'USDT_RECEIVE', notes: null as string | null, createdAt: at, ...over });

test('a deal paid with one transfer has its notice, with nothing said of parts', async () => {
  const [notice] = await noticesOf(deal(), db([transfer({ linkedTransactionId: 'd1' })]));
  assert.equal(notice!.part, null);
  assert.equal(notice!.explorer.name, 'TronScan');
  assert.deepEqual(notice!.recorded, { amount: 3650n * ONE, currency: 'ILS' });
});

test('a transfer split in two says in each deal what is its own', async () => {
  const row = transfer({ splitSettled: 300n * ONE, splitTransactionId: 'd1', linkedTransactionId: 'd2' });
  assert.deepEqual((await noticesOf(deal(), db([row])))[0]!.part, { number: 1, amount: 300n * ONE });
  assert.deepEqual((await noticesOf(deal({ id: 'd2' }), db([row])))[0]!.part, { number: 2, amount: 700n * ONE });
});

test('a first part from before the link was kept is found in the log', async () => {
  const row = transfer({ splitSettled: 300n * ONE });
  const found = await noticesOf(deal({ notes: 'الحركة 1 من 2 — 300 من 1000 USDT' }), db([], row));
  assert.equal(found[0]!.part!.number, 1);
  assert.deepEqual(await noticesOf(deal(), db([], row)), []);
});

test('a deal that took no USDT in has none', async () => {
  assert.deepEqual(await noticesOf(deal({ type: 'EXCHANGE' }), db([transfer()])), []);
});

test('the picture is drawn, a Binance one without a block', () => {
  const notice = {
    office: 'انترنشونال', amount: '1,000', token: 'USDT', network: 'Binance Pay', confirmed: true, part: null,
    from: '<123>', to: '456', hash: '789', block: null, when: '19/12/2026 · 14:20',
  };
  const svg = usdtNoticeSvg(notice, null);
  assert.ok(svg.includes('&lt;123&gt;') && !svg.includes('رقم البلوك'));
  assert.equal(usdtNoticeImage(notice).subarray(1, 4).toString(), 'PNG');
});

test('the picture says what the deal was recorded at, the shekel by its Arabic name', () => {
  const notice = {
    office: '', amount: '1,000', token: 'USDT', network: 'TRON', confirmed: true, part: null,
    recorded: { amount: '3,650', currency: 'ILS' }, from: 'a', to: 'b', hash: 'c', block: null, when: '',
  };
  const svg = usdtNoticeSvg(notice, null);
  assert.ok(svg.includes('المسجّل في الحركة') && svg.includes('3,650 شيكل'));
  assert.ok(!usdtNoticeSvg({ ...notice, recorded: null }, null).includes('المسجّل في الحركة'));
});

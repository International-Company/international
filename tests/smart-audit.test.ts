import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  accountsAgree,
  dealScore,
  boardPerFrom,
  legsAgree,
  mathGap,
  rateLoss,
  readyToSign,
  sharedReceipts,
  twinDeals,
} from '../src/modules/internal-audit/smart-audit-rules';

const u = (value: number) => BigInt(Math.round(value * 1e8));
const board = { baseCode: 'USD', quoteCode: 'ILS', buyRate: u(3.6), sellRate: u(3.7) };

test('the board price is the buy price when the office buys the base, the sell price inverted when it sells', () => {
  assert.equal(boardPerFrom({ fromCurrency: 'USD', toCurrency: 'ILS' }, board), u(3.6));
  assert.equal(boardPerFrom({ fromCurrency: 'ILS', toCurrency: 'USD' }, board), (10n ** 16n) / u(3.7));
  assert.equal(boardPerFrom({ fromCurrency: 'EUR', toCurrency: 'ILS' }, board), null);
});

test('a customer given more than the board is the office loss; less is its gain', () => {
  const loss = rateLoss({ fromCurrency: 'USD', toCurrency: 'ILS', fromAmount: u(1000), toAmount: u(3650) }, board)!;
  assert.equal(loss.loss, u(50));
  assert.equal(loss.expected, u(3600));
  assert.ok(loss.bps > 130 && loss.bps < 140);
  const gain = rateLoss({ fromCurrency: 'USD', toCurrency: 'ILS', fromAmount: u(1000), toAmount: u(3590) }, board)!;
  assert.ok(gain.loss < 0n);
  // Selling dollars: 370 shekels buy 100 at the board.
  const sell = rateLoss({ fromCurrency: 'ILS', toCurrency: 'USD', fromAmount: u(370), toAmount: u(100) }, board)!;
  assert.ok(sell.loss < 1_000n && sell.loss > -1_000n);
});

test('a deal whose figures do not agree with its own price is found, either way the price is stored', () => {
  assert.equal(mathGap({ fromCurrency: 'USD', toCurrency: 'ILS', fromAmount: u(100), toAmount: u(365), rate: u(3.65) })!.gap, 0n);
  const off = mathGap({ fromCurrency: 'USD', toCurrency: 'ILS', fromAmount: u(100), toAmount: u(375), rate: u(3.65) })!;
  assert.equal(off.gap, u(10));
  assert.equal(off.customerGotMore, true);
  // Stored the other way up: 3.65 shekels a dollar written for a shekel-to-dollar deal.
  const flipped = mathGap({ fromCurrency: 'ILS', toCurrency: 'USD', fromAmount: u(365), toAmount: u(100), rate: u(3.65) })!;
  assert.ok(flipped.gap <= 1n);
  // A fee in one money has no price to agree with.
  assert.equal(mathGap({ fromCurrency: 'ILS', toCurrency: 'ILS', fromAmount: u(1900), toAmount: u(1850), rate: u(1) }), null);
});

test('the parts of a deal must add up to it; old deals without parts pass', () => {
  const base = { fromAmount: u(100), toAmount: u(365), intakeCashAmount: 0n, intakeBrokerAmount: 0n, payoutCashAmount: 0n, payoutBankAmount: 0n };
  assert.deepEqual(legsAgree(base), { intake: true, payout: true });
  assert.deepEqual(legsAgree({ ...base, payoutCashAmount: u(165), payoutBankAmount: u(200) }), { intake: true, payout: true });
  assert.deepEqual(legsAgree({ ...base, payoutCashAmount: u(165), payoutBankAmount: u(100) }), { intake: true, payout: false });
});

test('the same deal twice for the same customer within minutes is a twin; apart, or for others, it is not', () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 10, 30, 8, minute));
  const deal = (id: string, minute: number, phone: string | null, teller = 't1') => ({
    id,
    type: 'EXCHANGE',
    createdAt: at(minute),
    createdById: teller,
    customerId: null,
    counterpartyPhone: phone,
    fromCurrency: 'USD',
    fromAmount: u(100),
    toCurrency: 'ILS',
    toAmount: u(365),
  });
  const groups = twinDeals([deal('a', 0, '0599123456'), deal('b', 4, '0599123456'), deal('c', 40, '0599123456'), deal('d', 1, '0599000111')]);
  assert.deepEqual(groups, [['a', 'b']]);
  // No customer named: the same teller's.
  assert.deepEqual(twinDeals([deal('x', 0, null, 't1'), deal('y', 2, null, 't2')]), []);
  assert.deepEqual(twinDeals([deal('x', 0, null, 't1'), deal('y', 2, null, 't1')]), [['x', 'y']]);
});

test('a receipt to the asked account, written either way, agrees; another account does not', () => {
  assert.equal(accountsAgree('0599123456', '972599123456'), true);
  assert.equal(accountsAgree('PS12 1234 5678', '...5678'), true);
  assert.equal(accountsAgree('0599123456', '0598000111'), false);
  // A phone asked, the account it is linked to shown.
  assert.equal(accountsAgree('0599123456', '1234567'), true);
  assert.equal(accountsAgree(null, '0598000111'), true);
});

test('one receipt under two transfers is shared; twice under one is not', () => {
  const shared = sharedReceipts([
    { kind: 'deal', refId: 'd1', mark: 'h:abc' },
    { kind: 'deal', refId: 'd1', mark: 'h:abc' },
    { kind: 'request', refId: 'r1', mark: 'h:abc' },
    { kind: 'deal', refId: 'd2', mark: 'h:zzz' },
  ]);
  assert.equal(shared.length, 1);
  assert.equal(shared[0]!.refs.length, 2);
});

test('a day is signed only once every serious finding has a word', () => {
  const findings = [
    { key: 'a', severity: 'HIGH' as const },
    { key: 'b', severity: 'MEDIUM' as const },
  ];
  assert.deepEqual(readyToSign(findings, new Set()), { ready: false, missing: 1 });
  assert.deepEqual(readyToSign(findings, new Set(['a'])), { ready: true, missing: 0 });
});

test('a deal is scored by what was found on it, and the supervisor word counts', () => {
  assert.equal(dealScore([]), 100);
  assert.equal(dealScore([{ severity: 'HIGH', verdict: null }]), 55);
  assert.equal(dealScore([{ severity: 'HIGH', verdict: 'OK' }]), 100);
  assert.equal(dealScore([{ severity: 'MEDIUM', verdict: 'FIXED' }]), 90);
  assert.equal(dealScore([{ severity: 'HIGH', verdict: 'VIOLATION' }, { severity: 'HIGH', verdict: null }, { severity: 'MEDIUM', verdict: null }]), 0);
});

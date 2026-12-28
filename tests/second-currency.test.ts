// Must precede the service import — see the note in that file.
import './support/test-env.ts';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { appliedRate, boardPrice, convertPaid, exchangeProfit, pairFor, type PairRate } from '../src/modules/exchange/second-currency.ts';
import { reverse } from '../src/modules/exchange/transaction.service.ts';

/**
 * A remittance paid partly in other money: the price written as the board
 * writes the pair, what the other money comes to, and what the office kept.
 */

const E8 = 100000000n;
const usdIls: PairRate = { baseCode: 'USD', quoteCode: 'ILS', buyRate: 340n * E8 / 100n, sellRate: 350n * E8 / 100n, midRate: 345n * E8 / 100n };
const usdJod: PairRate = { baseCode: 'USD', quoteCode: 'JOD', buyRate: 70n * E8 / 100n, sellRate: 71n * E8 / 100n, midRate: 705n * E8 / 1000n };
const board = [usdIls, usdJod];

describe('a remittance paid partly in other money', () => {
  it('writes the price as the board writes the pair, whichever side is paid', () => {
    assert.deepEqual(pairFor('ILS', 'USD', board), { base: 'USD', quote: 'ILS', row: usdIls });
    assert.deepEqual(pairFor('USD', 'ILS', board), { base: 'USD', quote: 'ILS', row: usdIls });
    assert.deepEqual(pairFor('JOD', 'USD', board), { base: 'USD', quote: 'JOD', row: usdJod });
  });

  it('puts the stronger money first when the board has no row', () => {
    assert.deepEqual(pairFor('ILS', 'EUR', board), { base: 'EUR', quote: 'ILS', row: null });
    assert.deepEqual(pairFor('JOD', 'EUR', board), { base: 'JOD', quote: 'EUR', row: null });
  });

  it('never reads a row with the shekel as its base', () => {
    const wrong: PairRate = { baseCode: 'ILS', quoteCode: 'EUR', buyRate: 25n * E8 / 100n, sellRate: 26n * E8 / 100n, midRate: 255n * E8 / 1000n };
    assert.equal(pairFor('ILS', 'EUR', [wrong]).row, null);
  });

  it('offers the price the office trades at: buying the base, or selling it', () => {
    // Shekels in for a dollar remittance: the office sells dollars.
    assert.equal(boardPrice('ILS', pairFor('ILS', 'USD', board)), usdIls.sellRate);
    // Dollars in for a shekel remittance: the office buys dollars.
    assert.equal(boardPrice('USD', pairFor('USD', 'ILS', board)), usdIls.buyRate);
    assert.equal(boardPrice('ILS', pairFor('ILS', 'EUR', board)), null);
  });

  it('works out what the other money comes to', () => {
    const shekels = pairFor('ILS', 'USD', board);
    // 1,750 shekels at 1 USD = 3.50 ILS is 500 dollars.
    assert.equal(convertPaid(1750n * E8, 'ILS', shekels, 350n * E8 / 100n, 2), 500n * E8);
    const dollars = pairFor('USD', 'ILS', board);
    // 100 dollars at 1 USD = 3.40 ILS is 340 shekels.
    assert.equal(convertPaid(100n * E8, 'USD', dollars, 340n * E8 / 100n, 2), 340n * E8);
    assert.equal(convertPaid(0n, 'USD', dollars, 340n * E8 / 100n, 2), 0n);
  });

  it('records the rate as one of the paid money in the remittance’s', () => {
    const shekels = pairFor('ILS', 'USD', board);
    assert.equal(appliedRate('USD', pairFor('USD', 'ILS', board), 340n * E8 / 100n), 340n * E8 / 100n);
    // 1 ILS = 1/3.50 USD.
    assert.equal(appliedRate('ILS', shekels, 350n * E8 / 100n), 28571429n);
  });

  it('counts what the office kept against the board’s middle price', () => {
    const shekels = pairFor('ILS', 'USD', board);
    // 1,750 shekels are 507.25 dollars at the middle price; counted as 500.
    assert.equal(exchangeProfit(1750n * E8, 'ILS', shekels, 500n * E8, 2), 725n * E8 / 100n);
    // No row on the board: no figure made up.
    assert.equal(exchangeProfit(1750n * E8, 'ILS', pairFor('ILS', 'EUR', board), 500n * E8, 2), 0n);
  });

  it('does not undo the exchange alone: the remittance takes it with it', async () => {
    const manager = { id: 'm', name: 'M', branchId: 'main', permissions: ['exchange.transaction.reverse'] };
    const row = {
      id: 'x1',
      reference: 'TXN-2',
      type: 'EXCHANGE',
      status: 'POSTED',
      branchId: 'main',
      createdById: 'ahmad',
      businessDayId: 'd',
      transferConfirmedAt: null,
      reversalOfId: null,
      pairedId: 'r1',
    };
    const db = { transaction: { findUnique: async () => row, findFirst: async () => null } } as never;
    await assert.rejects(
      () => reverse(row.id, 'خطأ', manager, db),
      (error: { messageKey?: string }) => error.messageKey === 'errors.pairedExchange',
    );
  });
});

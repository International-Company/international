import { test } from 'node:test';
import assert from 'node:assert/strict';
import { balancesFor, categoryOf, TRANSACTION_TYPES } from '@/modules/exchange/transaction-types';
import { kindOf } from '@/modules/exchange/daily-count.service';
import { isTransferable } from '@/modules/drawers/funding-categories';

test('USDT for gold: coins in as any receipt, the worth to the gold section, never the till', () => {
  assert.ok((TRANSACTION_TYPES as readonly string[]).includes('USDT_GOLD'));
  assert.deepEqual(balancesFor('USDT_GOLD'), { intake: 'CASH', payout: 'GOLD' });
  assert.equal(categoryOf('USDT_GOLD'), 'USDT');
  // Its own list in the daily count, not mixed with what was paid out in notes.
  assert.equal(kindOf('USDT_GOLD', 'USDT'), 'USDT_GOLD');
  assert.equal(kindOf('USDT_RECEIVE', 'USDT'), 'USDT_RECEIVE');
  // The manager settles the section by moving money into its account.
  assert.ok(isTransferable('GOLD'));
});

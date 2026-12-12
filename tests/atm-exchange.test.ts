import { test } from 'node:test';
import assert from 'node:assert/strict';
import { balancesFor, categoryOf, MACHINE_TYPES, TRANSACTION_TYPES } from '@/modules/exchange/transaction-types';
import { kindOf } from '@/modules/exchange/daily-count.service';
import { isTransferable } from '@/modules/drawers/funding-categories';

test('a machine withdrawal exchanged: the money in to the machine account, never the till', () => {
  assert.ok((TRANSACTION_TYPES as readonly string[]).includes('ATM_EXCHANGE'));
  // In: the machine's account. Out: notes, a transfer, or both, as any exchange.
  assert.deepEqual(balancesFor('ATM_EXCHANGE'), { intake: 'ATM', payout: null });
  // An exchange of the machine's: its screens, its group, its reports.
  assert.equal(categoryOf('ATM_EXCHANGE'), 'EXCHANGE');
  assert.ok((MACHINE_TYPES as readonly string[]).includes('ATM_EXCHANGE'));
  // Its own list in the daily count, apart from what was bought for notes.
  assert.equal(kindOf('ATM_EXCHANGE', 'ILS'), 'ATM_EXCHANGE');
  assert.equal(kindOf('EXCHANGE', 'ILS'), 'SELL');
  // The manager settles the machine's account by moving it to the bank or the treasury.
  assert.ok(isTransferable('ATM'));
});

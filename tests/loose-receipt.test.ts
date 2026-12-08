// Must precede the module import — see the note in that file.
import './support/test-env.ts';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pickOne } from '../src/modules/bank/group-marks.service.ts';

const E8 = 100_000_000n;
const open = (id: string, account: string, total: number) => ({ id, target: { account, total: BigInt(total) * E8, currency: 'ILS' } });

/**
 * A receipt sent on its own is tied to a transfer only when it can be told
 * which: one account exactly, or the account and the sum — never a guess.
 */
describe('a receipt sent without quoting its transfer', () => {
  const transfers = [open('a', '0480-2264951', 10000), open('b', '0599111222', 500), open('c', '0599111222', 700), open('d', '0597000000', 500)];

  it('is matched by its account', () => {
    assert.equal(pickOne(transfers, { account: '0480 - 2264951', amount: '10000', currency: 'ILS' }, false)?.id, 'a');
  });

  it('is told apart by the sum when two share the account', () => {
    assert.equal(pickOne(transfers, { account: '0599111222', amount: '700', currency: null }, false)?.id, 'c');
    assert.equal(pickOne(transfers, { account: '0599111222', amount: '900', currency: null }, false), undefined);
  });

  it('is left alone when nothing ties it to one transfer', () => {
    assert.equal(pickOne(transfers, { account: '0566555444', amount: '500', currency: null }, false), undefined);
    // By the sum alone only where it is allowed — and then only one with that sum.
    assert.equal(pickOne(transfers, { account: null, amount: '500', currency: null }, false), undefined);
    assert.equal(pickOne(transfers, { account: null, amount: '500', currency: null }, true), undefined);
    assert.equal(pickOne(transfers, { account: null, amount: '10000', currency: null }, true)?.id, 'a');
  });
});

/**
 * A transfer paid in two: 3,000 of 3,843 sent and read, the rest's receipt —
 * a wallet's notice with a name but no account — sent on its own. Known by
 * what is left, as by the whole; never by a sum that fits two.
 */
describe('a receipt for the rest of a transfer paid in part', () => {
  const part = (id: string, account: string, total: number, left: number | null) => ({
    id,
    target: { account, total: BigInt(total) * E8, currency: 'ILS', left: left === null ? null : BigInt(left) * E8 },
  });

  it('is matched by what is left, where the sum alone is allowed', () => {
    const transfers = [part('a', '0592106620', 3843, 843), part('b', '0599111222', 500, null)];
    assert.equal(pickOne(transfers, { account: null, amount: '843', currency: 'ILS' }, true)?.id, 'a');
    // The whole sum still fits it too.
    assert.equal(pickOne(transfers, { account: null, amount: '3843', currency: null }, true)?.id, 'a');
  });

  it('is not matched by the sum alone where that is not allowed', () => {
    const transfers = [part('a', '0592106620', 3843, 843)];
    assert.equal(pickOne(transfers, { account: null, amount: '843', currency: null }, false), undefined);
  });

  it('is left alone when what is left of one is the whole of another', () => {
    const transfers = [part('a', '0592106620', 3843, 843), part('b', '0599111222', 843, null)];
    assert.equal(pickOne(transfers, { account: null, amount: '843', currency: null }, true), undefined);
  });
});

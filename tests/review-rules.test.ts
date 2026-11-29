// Must precede the module import — see the note in that file.
import './support/test-env.ts';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { customerKey, rateDeviationBps, sampled, splitDeals } from '../src/modules/internal-audit/review-rules.ts';
import { warningsOf } from '../src/modules/internal-audit/integrity.service.ts';

const E8 = 100_000_000n;
const price = (value: number) => BigInt(Math.round(value * 1e8));

/** What raises a deal for the supervisor's review, pinned. */
describe('the daily review rules', () => {
  it('measures a price against the board, either way up', () => {
    const board = { buy: price(3.6), sell: price(3.7) };
    assert.equal(rateDeviationBps(price(3.6), board), 0);
    assert.equal(rateDeviationBps(price(3.7), board), 0);
    // 3.8 is 2.7% above the sell price.
    assert.equal(rateDeviationBps(price(3.8), board), 270);
    // The board stored flipped: 1/3.7 is the same price.
    assert.equal(rateDeviationBps((E8 * E8) / price(3.7), board), 0);
    assert.equal(rateDeviationBps(0n, board), null);
  });

  it('sees one customer in several deals the same day', () => {
    const deals = [
      { id: 'a', customerId: 'c1', counterpartyPhone: null },
      { id: 'b', customerId: 'c1', counterpartyPhone: null },
      { id: 'c', customerId: 'c1', counterpartyPhone: null },
      { id: 'd', customerId: null, counterpartyPhone: '0599 123 456' },
      { id: 'e', customerId: null, counterpartyPhone: '+970599123456' },
      { id: 'f', customerId: null, counterpartyPhone: null },
    ];
    const at3 = splitDeals(deals, 3);
    assert.deepEqual([...at3.keys()].sort(), ['a', 'b', 'c']);
    assert.equal(at3.get('a'), 3);
    const at2 = splitDeals(deals, 2);
    assert.deepEqual([...at2.keys()].sort(), ['a', 'b', 'c', 'd', 'e']);
    assert.equal(customerKey({ customerId: null, counterpartyPhone: '12' }), null);
  });

  it('samples the same deals every time, about the share asked', () => {
    const ids = Array.from({ length: 4000 }, (_, index) => `deal-${index}`);
    const picked = ids.filter((id) => sampled(id, 5)).length;
    assert.ok(picked > 120 && picked < 280, String(picked));
    assert.equal(sampled('deal-7', 5), sampled('deal-7', 5));
    assert.equal(ids.some((id) => sampled(id, 0)), false);
  });
});

describe('the integrity record', () => {
  const clean = { deals: 40, shortages: 0, shortSums: [], surpluses: 0, blindCounts: 2, blindDiffs: 0, ownReversals: 1, reversedAfterCash: 0, priceExceptions: 0, notes: 0, unanswered: 0 };

  it('is clean with nothing repeated', () => {
    assert.deepEqual(warningsOf(clean, 3), { warnings: [], level: 'CLEAN' });
  });

  it('marks a repeat for follow-up, and two at once as a risk', () => {
    assert.equal(warningsOf({ ...clean, shortages: 3 }, 3).level, 'WATCH');
    assert.equal(warningsOf({ ...clean, unanswered: 1 }, 3).level, 'WATCH');
    const risk = warningsOf({ ...clean, shortages: 4, reversedAfterCash: 3 }, 3);
    assert.equal(risk.level, 'RISK');
    assert.deepEqual(risk.warnings, ['SHORTAGES', 'REVERSED_AFTER_CASH']);
  });
});

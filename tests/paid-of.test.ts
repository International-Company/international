// Must precede the module import — see the note in that file.
import './support/test-env.ts';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { paidOf } from '../src/modules/bank/transfer-payments.service.ts';

const E8 = 100_000_000n;

/**
 * A receipt is one payment. Two rows written for it at once (the reader and
 * the desk together) once showed 317 sent as 634: pinned here.
 */
describe('what a transfer was paid', () => {
  it('counts one receipt once, however many rows it has', () => {
    const rows = [
      { receiptId: 'r1', amount: 317n * E8, currency: null },
      { receiptId: 'r1', amount: 317n * E8, currency: 'ILS' },
    ];
    assert.equal(paidOf(rows, 'ILS'), 317n * E8);
  });

  it('adds parts paid on different receipts, and leaves other money out', () => {
    const rows = [
      { receiptId: 'r1', amount: 200n * E8, currency: 'ILS' },
      { receiptId: 'r2', amount: 115n * E8, currency: null },
      { receiptId: 'r3', amount: 50n * E8, currency: 'USD' },
      { receiptId: 'manual:1', amount: 5n * E8, currency: 'ILS' },
    ];
    assert.equal(paidOf(rows, 'ILS'), 320n * E8);
  });
});

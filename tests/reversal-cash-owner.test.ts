// Must precede the service import — see the note in that file.
import './support/test-env.ts';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { reversalCashOwner } from '../src/modules/exchange/transaction.service.ts';

/**
 * Whose drawer a reversed deal's cash comes back through.
 *
 * Recorded yesterday and reversed today: yesterday's shift handed its cash
 * over when it closed, so today's drawer must not go below by the deal.
 */

const shifts = (open: { tellerId: string; openedAt: Date } | null) =>
  ({
    shift: {
      findFirst: async ({ where }: { where: { tellerId: string; openedAt: { lte: Date } } }) =>
        open && open.tellerId === where.tellerId && open.openedAt <= where.openedAt.lte ? { id: 's' } : null,
    },
  }) as never;

const yesterday = new Date('2026-12-07T10:00:00Z');
const thisMorning = new Date('2026-12-08T07:00:00Z');

describe('the drawer a reversal returns cash through', () => {
  it('is the teller’s own while the shift it was recorded on is still open', async () => {
    const owner = await reversalCashOwner('ahmad', new Date('2026-12-08T09:00:00Z'), shifts({ tellerId: 'ahmad', openedAt: thisMorning }));
    assert.equal(owner, 'teller:ahmad');
  });

  it('is the treasury for a deal from an earlier shift, though he has a new one open', async () => {
    const owner = await reversalCashOwner('ahmad', yesterday, shifts({ tellerId: 'ahmad', openedAt: thisMorning }));
    assert.equal(owner, 'TREASURY');
  });

  it('is the treasury when he has no shift open', async () => {
    assert.equal(await reversalCashOwner('ahmad', yesterday, shifts(null)), 'TREASURY');
  });

  it('is the treasury when no teller held it', async () => {
    assert.equal(await reversalCashOwner(null, yesterday, shifts(null)), 'TREASURY');
  });
});

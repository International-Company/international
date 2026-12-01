import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseMoney } from '../src/core/money/money.ts';
import { dividePayout, lessPercent, payoutFor, percentOff, priceIsSane, profitAtSameMid } from '../src/modules/exchange/deal-correction.ts';

/**
 * A deal's amount and money put right. Pinned: the payout at the corrected
 * price, divided as it was, the profit against the same mid, and a price typed
 * ten times too big refused.
 */

const m = (value: string) => parseMoney(value);

describe('correcting a deal’s figures', () => {
  it('pays the coins at the price, to the money’s precision', () => {
    assert.equal(payoutFor(m('4100'), m('3.13'), 2), m('12833'));
    assert.equal(payoutFor(m('4112'), m('3.13'), 2), m('12870.56'));
    assert.equal(payoutFor(m('4112'), m('0.709'), 3), m('2915.408'));
  });

  it('divides the new payout as the old one was', () => {
    assert.deepEqual(dividePayout(m('100'), { cash: 0n, bank: m('50') }), { cash: 0n, bank: m('100') });
    assert.deepEqual(dividePayout(m('100'), { cash: m('50'), bank: 0n }), { cash: m('100'), bank: 0n });
    const split = dividePayout(m('200'), { cash: m('75'), bank: m('25') });
    assert.deepEqual(split, { cash: m('150'), bank: m('50') });
    assert.equal(split.cash + split.bank, m('200'));
    // A share that does not fall on an agora is rounded to one; the notes take the rest.
    const odd = dividePayout(m('1143.91'), { cash: m('568.14'), bank: m('600') });
    assert.deepEqual(odd, { cash: m('556.36'), bank: m('587.55') });
  });

  it('measures the profit against the same mid-price', () => {
    // 1000 coins at a mid of 3.15 are worth 3150; paid 3130 → profit 20.
    const old = { fromAmount: m('1000'), toAmount: m('3130'), profit: m('20') };
    assert.equal(profitAtSameMid(old, m('1000'), m('3130')), m('20'));
    // Fewer coins at the same price: the same margin per coin.
    assert.equal(profitAtSameMid(old, m('500'), m('1565')), m('10'));
    // Paid more for the same coins: the difference comes out of the profit.
    assert.equal(profitAtSameMid(old, m('1000'), m('3140')), m('10'));
  });

  it('refuses a price far from the one it is checked against', () => {
    assert.equal(priceIsSane(m('3.13'), m('3.13')), true);
    assert.equal(priceIsSane(m('3.5'), m('3.13')), true);
    assert.equal(priceIsSane(m('31.3'), m('3.13')), false);
    assert.equal(priceIsSane(m('0.313'), m('3.13')), false);
    assert.equal(priceIsSane(0n, m('3.13')), false);
    // Another money with no board price: taken as typed.
    assert.equal(priceIsSane(m('0.709'), null), true);
  });

  it('takes a percentage off the price, and reads it back from a typed payout', () => {
    const base = payoutFor(m('4112'), m('3.13'), 2); // 12870.56
    assert.equal(lessPercent(base, m('2'), 2), m('12613.15'));
    assert.equal(lessPercent(base, 0n, 2), base);
    assert.equal(lessPercent(m('4112'), m('1.5'), 2), m('4050.32'));
    assert.equal(percentOff(base, m('12613.15')), m('2'));
    assert.equal(percentOff(m('4112'), m('4050.32')), m('1.5'));
    // Paid more than the price: a negative percentage, a gift.
    assert.equal(percentOff(m('100'), m('101')), m('-1'));
  });
});

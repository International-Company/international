import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isFar, marketRate, readRate, stepped, writeRate } from '../src/lib/rate-draft.ts';

describe('changing a price on the rates page', () => {
  it('reads a price however it is typed, and refuses what is not one', () => {
    for (const typed of ['3.65', '3,65', '٣٫٦٥', ' 3.65 ', '3.6500']) assert.equal(readRate(typed), 365_000_000n, typed);
    assert.equal(readRate('.7'), 70_000_000n);
    for (const typed of ['', '0', '0.00', '-3', '3.6.5', 'abc', '1,234.5']) assert.equal(readRate(typed), null, typed);
  });

  it('writes every digit a price has', () => {
    assert.equal(writeRate(365_000_000n), '3.65');
    assert.equal(writeRate(70_000_000n), '0.70');
    assert.equal(writeRate('365125000'), '3.65125');
    for (const value of [1n, 365_000_000n, 12_345_678_901n]) assert.equal(readRate(writeRate(value)), value);
  });

  it('moves a step, finer under one, and never to nothing', () => {
    assert.equal(stepped(365_000_000n, 1), 366_000_000n);
    assert.equal(stepped(71_000_000n, -1), 70_900_000n);
    assert.equal(stepped(100_000n, -1), 100_000n);
  });

  it('asks twice about a slip of the point, not about an ordinary move', () => {
    assert.equal(isFar(365_000_000n, 3_650_000_000n), true);
    assert.equal(isFar(365_000_000n, 370_000_000n), false);
    assert.equal(isFar(100_000_000n, 103_000_000n), false);
    assert.equal(isFar(100_000_000n, 96_900_000n), true);
  });

  it('reads the market through the dollar', () => {
    const pairs = [{ pair: 'USD/ILS', rate: '355000000' }, { pair: 'USD/JOD', rate: '71000000' }, { pair: 'EUR/USD', rate: '110000000' }];
    assert.equal(marketRate(pairs, 'USD', 'ILS'), 3.55);
    assert.equal(marketRate(pairs, 'JOD', 'ILS')!.toFixed(4), '5.0000');
    assert.equal(marketRate(pairs, 'EUR', 'ILS')!.toFixed(4), '3.9050');
    assert.equal(marketRate(pairs, 'USDT', 'ILS'), null);
  });
});

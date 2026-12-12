// Must precede the service import — see the note in that file.
import './support/test-env.ts';

import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { checkCoinPrice, coinSymbol, liveCoinPrice } from '../src/modules/usdt/coin-price.ts';

/**
 * Another coin at the world's price: read from the market, and a teller's
 * price held to it — never above, below only by the margin allowed.
 */

let asked: string[] = [];
let prices: Record<string, string> = {};
beforeEach(() => {
  asked = [];
  globalThis.fetch = (async (url: string) => {
    const pair = new URL(url).searchParams.get('symbol')!;
    asked.push(pair);
    const price = prices[pair];
    return price
      ? new Response(JSON.stringify({ symbol: pair, price }), { status: 200 })
      : new Response(JSON.stringify({ code: -1121, msg: 'Invalid symbol.' }), { status: 400 });
  }) as typeof fetch;
});

describe('a coin’s world price', () => {
  it('is the market’s last trade against USDT', async () => {
    prices = { BNBUSDT: '448.22000000' };
    const live = await liveCoinPrice('bnb');
    assert.equal(live?.price, 44_822_000_000n);
    assert.equal(live?.source, 'Binance');
  });

  it('is turned round when the market quotes it only the other way', async () => {
    prices = { USDTXYZ: '2.00000000' };
    const live = await liveCoinPrice('XYZ');
    assert.equal(live?.price, 50_000_000n);
    assert.deepEqual(asked, ['XYZUSDT', 'USDTXYZ']);
  });

  it('is none for a coin the market does not list', async () => {
    prices = {};
    assert.equal(await liveCoinPrice('NOPE1'), null);
  });

  it('is kept a few seconds rather than asked again', async () => {
    prices = { TRXUSDT: '0.27020000' };
    await liveCoinPrice('TRX');
    await liveCoinPrice('TRX');
    assert.deepEqual(asked, ['TRXUSDT']);
  });

  it('refuses what is not a coin’s symbol', () => {
    assert.equal(coinSymbol('BNB/../x'), null);
    assert.equal(coinSymbol(' usdc '), 'USDC');
  });
});

describe('a teller’s price for another coin', () => {
  it('stands at the world’s price, or below it within the margin', async () => {
    prices = { SOLUSDT: '100.00000000' };
    assert.ok(await checkCoinPrice('SOL', 'USDT', 10_000_000_000n));
    assert.ok(await checkCoinPrice('SOL', 'USDT', 9_600_000_000n));
  });

  it('is refused above the world’s price', async () => {
    prices = { ETHUSDT: '100.00000000' };
    await assert.rejects(
      () => checkCoinPrice('ETH', 'USDT', 10_500_000_000n),
      (error: { messageKey?: string }) => error.messageKey === 'errors.coinPriceOffMarket',
    );
  });

  it('is refused below it by more than the margin', async () => {
    prices = { BTCUSDT: '100.00000000' };
    await assert.rejects(
      () => checkCoinPrice('BTC', 'USDT', 8_000_000_000n),
      (error: { messageKey?: string }) => error.messageKey === 'errors.coinPriceOffMarket',
    );
  });

  it('stands as typed when the market has no price', async () => {
    prices = {};
    assert.equal(await checkCoinPrice('ABCD', 'USDT', 123n), null);
  });
});

import 'server-only';
import { errors } from '@/core/errors/app-error';
import { MONEY_FACTOR, parseMoney } from '@/core/money/money';
import { createLogger } from '@/core/logger/logger';
import * as settings from '@/modules/settings/settings.service';

/**
 * What one coin is worth in USDT, at the world's price.
 *
 * ## Where the price comes from
 *
 * Binance's public market: the last trade of the coin against USDT, the same
 * figure anyone sees on its screen, with no key and nothing of the office's
 * sent. A coin quoted only the other way round (USDT against it) is inverted.
 *
 * ## Fresh, and never a guess
 *
 * Each answer is kept a few seconds — a counter asking ten times a minute does
 * not ask Binance ten times — and carries when it was read. When the market
 * does not answer, or does not list the coin, there is no price: the teller is
 * told so and types one, as before. A figure is never made up.
 */

const log = createLogger('usdt:coin-price');

const MARKET = 'https://api.binance.com/api/v3/ticker/price';
const KEEP_MS = 5_000;

export interface CoinPrice {
  coin: string;
  token: string;
  /** One coin in the token, scaled 1e8. */
  price: bigint;
  at: Date;
  source: 'Binance';
}

const kept = new Map<string, CoinPrice>();

/** BNB, trx → TRX; anything not a ticker symbol is refused. */
export function coinSymbol(raw: string): string | null {
  const symbol = raw.trim().toUpperCase();
  return /^[A-Z0-9]{2,15}$/.test(symbol) ? symbol : null;
}

async function lastTrade(pair: string): Promise<bigint | null> {
  const response = await fetch(`${MARKET}?symbol=${pair}`, {
    signal: AbortSignal.timeout(5_000),
    cache: 'no-store',
  });
  if (!response.ok) return null;
  const body = (await response.json()) as { price?: string };
  if (!body.price) return null;
  const price = parseMoney(body.price);
  return price > 0n ? price : null;
}

/** The world's price of one coin in the token, or null when the market has none. */
export async function liveCoinPrice(coinRaw: string, tokenRaw = 'USDT'): Promise<CoinPrice | null> {
  const coin = coinSymbol(coinRaw);
  const token = coinSymbol(tokenRaw);
  if (!coin || !token) return null;
  if (coin === token) return { coin, token, price: MONEY_FACTOR, at: new Date(), source: 'Binance' };

  const key = `${coin}/${token}`;
  const known = kept.get(key);
  if (known && Date.now() - known.at.getTime() < KEEP_MS) return known;

  try {
    let price = await lastTrade(`${coin}${token}`);
    if (price === null) {
      const inverse = await lastTrade(`${token}${coin}`);
      if (inverse !== null) price = (MONEY_FACTOR * MONEY_FACTOR) / inverse;
    }
    if (price === null || price <= 0n) return null;
    const found: CoinPrice = { coin, token, price, at: new Date(), source: 'Binance' };
    kept.set(key, found);
    return found;
  } catch (error) {
    log.warn('The market price of a coin could not be read', {
      pair: key,
      reason: error instanceof Error ? error.message.slice(0, 200) : 'unknown',
    });
    // A moment-old answer beats none while the market is slow.
    return known && Date.now() - known.at.getTime() < 60_000 ? known : null;
  }
}

/** Room for the market to move between the price shown and the deal recorded. */
const DRIFT_PERCENT = 1;

/**
 * A teller's price for another coin, held to the world's: never above it, and
 * below it by no more than the margin the manager allows. With no market price
 * to hold it to, it stands as typed — the teller was told there was none.
 */
export async function checkCoinPrice(coin: string, token: string, price: bigint): Promise<CoinPrice | null> {
  const live = await liveCoinPrice(coin, token);
  if (!live) return null;
  const margin = Math.max(0, Math.min(50, await settings.getNumber('usdt.coinMarginMax').catch(() => 5)));
  const ceiling = (live.price * BigInt(Math.round((100 + DRIFT_PERCENT) * 100))) / 10_000n;
  const floor = (live.price * BigInt(Math.round((100 - margin - DRIFT_PERCENT) * 100))) / 10_000n;
  if (price > ceiling || price < floor) {
    throw errors.precondition('That price is too far from the market', 'errors.coinPriceOffMarket', {
      margin,
    });
  }
  return live;
}

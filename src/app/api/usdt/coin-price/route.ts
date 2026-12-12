import { z } from 'zod';
import { route } from '@/core/http/route';
import { toDecimalString } from '@/core/money/money';
import { liveCoinPrice } from '@/modules/usdt/coin-price';
import * as settings from '@/modules/settings/settings.service';

const querySchema = z.object({
  coin: z.string().min(2).max(15),
  token: z.string().min(2).max(15).default('USDT'),
});

/** One coin at the world's price, with when and where it was read; null when the market has none. */
export const GET = route<unknown, z.infer<typeof querySchema>>({
  anyPermission: ['usdt.counter.use', 'exchange.transaction.view'],
  querySchema,
  handler: async ({ query }) => {
    const [live, marginMax] = await Promise.all([
      liveCoinPrice(query.coin, query.token),
      settings.getNumber('usdt.coinMarginMax').catch(() => 5),
    ]);
    return {
      price: live ? toDecimalString(live.price, 8) : null,
      at: live?.at.toISOString() ?? null,
      source: live?.source ?? null,
      marginMax,
    };
  },
});

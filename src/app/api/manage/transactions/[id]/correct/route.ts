import { z } from 'zod';
import { route } from '@/core/http/route';
import { prisma } from '@/core/db/prisma';
import { MONEY_FACTOR, parseMoney } from '@/core/money/money';
import { isPercentPair } from '@/modules/usdt/percent-payout';
import { quoteExchange } from '@/modules/exchange/rates.service';
import { correctDeal, correctionFacts } from '@/modules/exchange/deal-correction.service';

const paramsSchema = z.object({ id: z.string().min(1) });
const querySchema = z.object({ to: z.string().max(10).optional() });

/**
 * What the correction form needs: the deal's figures, whether its coins are
 * fixed by the chain, the money it can be paid in, and — asked for another
 * money — the board's price for it.
 */
export const GET = route<unknown, z.infer<typeof querySchema>, z.infer<typeof paramsSchema>>({
  permissions: ['exchange.transaction.reverse'],
  paramsSchema,
  querySchema,
  handler: async ({ params, query }) => {
    const facts = await correctionFacts(params.id);
    const currencies = await prisma.currency.findMany({
      where: { isActive: true, code: { not: facts.fromCurrency } },
      select: { code: true, nameAr: true, nameEn: true, decimals: true },
      orderBy: { code: 'asc' },
    });
    const to = query.to?.toUpperCase();
    const board =
      to && to !== facts.toCurrency
        ? isPercentPair(facts.fromCurrency, to)
          ? MONEY_FACTOR
          : await quoteExchange(facts.fromCurrency, to, facts.fromAmount, 'CASH').then((quote) => quote.rate).catch(() => null)
        : null;
    return { ...facts, currencies, boardRate: board };
  },
});

const bodySchema = z.object({
  toCurrency: z.string().min(3).max(10),
  rate: z.string().min(1).max(40),
  fromAmount: z.string().max(40).nullish(),
  toAmount: z.string().max(40).nullish(),
  percent: z.string().max(12).nullish(),
});

/** The deal put right: reversed and recorded again at the new figures, as one. */
export const POST = route<z.infer<typeof bodySchema>, unknown, z.infer<typeof paramsSchema>>({
  permissions: ['exchange.transaction.reverse'],
  paramsSchema,
  bodySchema,
  handler: async ({ params, body, actor }) =>
    correctDeal(
      params.id,
      {
        toCurrency: body.toCurrency,
        rate: parseMoney(body.rate),
        fromAmount: body.fromAmount ? parseMoney(body.fromAmount) : undefined,
        toAmount: body.toAmount ? parseMoney(body.toAmount) : undefined,
        percent: body.percent ?? null,
      },
      actor,
    ),
});

import type { Metadata } from 'next';
import { requirePagePermission } from '@/modules/auth/context';
import { getTranslator } from '@/i18n/server';
import { prisma } from '@/core/db/prisma';
import { rateBoard, rateHistory, getActiveRate, type RateChannel } from '@/modules/exchange/rates.service';
import { enabledPairs, MACHINE_CURRENCIES } from '@/modules/exchange/machine.service';
import { counterAddresses } from '@/modules/usdt/counter.service';
import { toJsonSafe } from '@/core/http/json';
import { PageHeader } from '@/ui/primitives';
import { RatesView } from './rates-view';
import { canonicalPair, HOME_CURRENCY } from '@/lib/home-currency';

export const metadata: Metadata = { title: 'Exchange rates' };
export const dynamic = 'force-dynamic';

/**
 * The rates the two tools price from.
 *
 * Assembled around what the tools actually need rather than around what has
 * been published: every pair the machine offers appears here whether it has a
 * rate or not, because a pair with no rate is the reason the machine refuses to
 * quote, and an empty row is the only thing that says so.
 */
export default async function RatesPage() {
  const session = await requirePagePermission('exchange.rate.view');
  const { t } = await getTranslator();

  const [board, history, currencies, pairs, addresses] = await Promise.all([
    rateBoard(),
    rateHistory({ limit: 80 }),
    prisma.currency.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: 'asc' },
      select: { code: true, nameEn: true, nameAr: true, decimals: true },
    }),
    enabledPairs(),
    counterAddresses(),
  ]);

  // The USDT window prices in whatever currency the teller chooses to pay out,
  // so every cash currency it can settle into needs a rate against USDT too.
  const usdtPairs = addresses.length > 0
    ? MACHINE_CURRENCIES.filter((code) => code !== 'EUR').map((code) => `USDT/${code}`)
    : [];

  // Each pair once, the way it is published: USD/ILS, never ILS/USD as well.
  // Asking for the shekel-based direction is what invited a dollar's price to
  // be typed into it.
  const required = [
    ...new Set(
      [...pairs, ...usdtPairs].map((pair) => {
        const [from, to] = pair.split('/') as [string, string];
        return canonicalPair(from, to).join('/');
      }),
    ),
  ].filter((pair, index, all) => {
    const [base, quote] = pair.split('/');
    // between two foreign currencies, keep whichever way round came first
    return all.indexOf(`${quote}/${base}`) === -1 || all.indexOf(`${quote}/${base}`) > index;
  });

  /*
   * Which of those the board can actually serve — in either direction, since
   * pricing inverts a stored pair when it has to, and now for each channel,
   * since the counter charges differently depending on where the money comes
   * from. A pair priced for the till and not for the broker is a pair the
   * teller can only pay one way, and this is where that becomes visible.
   */
  const served = await Promise.all(
    required.flatMap((pair) =>
      (['CASH', 'BROKER'] as const).map(async (channel) => {
      const [from, to] = pair.split('/') as [string, string];
      // Served as the engine serves it: never from a shekel-based row.
      const direct = from === HOME_CURRENCY ? null : await getActiveRate(from, to, channel);
      const reverse =
        direct || to === HOME_CURRENCY ? null : await getActiveRate(to, from, channel);

      return {
        pair,
        channel,
        from,
        to,
        rateId: direct?.id ?? reverse?.id ?? null,
        // A pair with no stored rate of its own is still priceable when the
        // opposite direction exists — the quote inverts it. Naming the pair
        // that actually serves it is what stops the row reading "no rate" for
        // something the machine trades happily.
        servedBy: direct ? pair : reverse ? `${to}/${from}` : null,
      };
      }),
    ),
  );

  // Who put up each live price, and what they noted.
  const authors = await prisma.exchangeRate.findMany({
    where: { id: { in: board.map((row) => row.id) } },
    select: { id: true, createdBy: { select: { fullNameEn: true, fullNameAr: true } } },
  });
  const authorOf = new Map(authors.map((row) => [row.id, row.createdBy]));

  return (
    <div className="space-y-4">
      <PageHeader title={t('rates.title')} description={t('rates.subtitle')} />

      <RatesView
        board={toJsonSafe(board.map((row) => ({ ...row, createdBy: authorOf.get(row.id) ?? null })))}
        history={toJsonSafe(history.map((row) => ({ ...row, channel: row.channel as RateChannel })))}
        currencies={currencies}
        coverage={toJsonSafe(served)}
        canManage={session.user.permissions.includes('exchange.rate.manage')}
      />
    </div>
  );
}

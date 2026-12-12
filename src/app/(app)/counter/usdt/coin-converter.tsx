'use client';

import { useEffect, useState } from 'react';
import { ArrowLeftRight, Loader2 } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api } from '@/lib/api-client';
import { Button } from '@/ui/primitives';
import { Dialog } from '@/ui/overlay';
import { cn } from '@/ui/utils';

/** The coins that come most, one tap each; any other is typed. */
const COMMON = ['BNB', 'TRX', 'USDC', 'ETH', 'BTC', 'SOL'];

const SCALE = 100000000n;

function scaled(value: string): bigint {
  const [whole = '0', fraction = ''] = value.trim().split('.');
  if (!/^\d*$/.test(whole) || !/^\d*$/.test(fraction)) return 0n;
  return BigInt(whole || '0') * SCALE + BigInt((fraction + '00000000').slice(0, 8));
}

/** 1234.5678 as 1,234.57 — places as asked, the zeros after them left off. */
function shown(value: bigint, places: number): string {
  const whole = value / SCALE;
  const fraction = (value % SCALE).toString().padStart(8, '0').slice(0, places).replace(/0+$/, '');
  return `${whole.toLocaleString('en-US')}${fraction ? `.${fraction}` : ''}`;
}

/**
 * Any coin into USDT at the world's price, at a glance: what a customer's
 * coins come to before they are sent, or what a figure on their phone is worth.
 * Read from the market every few seconds while open; nothing is recorded.
 */
export function CoinConverterButton() {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  const [coin, setCoin] = useState('BNB');
  const [amount, setAmount] = useState('1');
  const [market, setMarket] = useState<{ price: string | null; at: string | null } | null>(null);
  const [clock, setClock] = useState(() => Date.now());

  const symbol = coin.trim().toUpperCase();
  useEffect(() => {
    if (!open || !/^[A-Z0-9]{2,15}$/.test(symbol)) {
      setMarket(null);
      return;
    }
    let live = true;
    setMarket(null);
    const ask = () =>
      void api
        .get<{ price: string | null; at: string | null }>(`/api/usdt/coin-price?coin=${symbol}`)
        .then((read) => live && setMarket(read))
        .catch(() => live && setMarket({ price: null, at: null }));
    // Typed a letter at a time: asked once the typing stops.
    const first = setTimeout(ask, 350);
    const timer = setInterval(() => !document.hidden && ask(), 10_000);
    const tick = setInterval(() => setClock(Date.now()), 1_000);
    return () => {
      live = false;
      clearTimeout(first);
      clearInterval(timer);
      clearInterval(tick);
    };
  }, [open, symbol]);

  const price = market?.price ? scaled(market.price) : 0n;
  const coins = scaled(amount);
  const worth = (coins * price) / SCALE;

  return (
    <>
      <Button size="sm" variant="ghost" icon={<ArrowLeftRight />} onClick={() => setOpen(true)}>
        {t('converter.open')}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t('converter.title')} description={t('converter.hint')} size="sm">
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {COMMON.map((entry) => (
              <button
                key={entry}
                type="button"
                onClick={() => setCoin(entry)}
                aria-pressed={symbol === entry}
                className={cn(
                  'h-9 rounded-lg px-3 text-sm font-semibold ring-1 transition-colors',
                  symbol === entry ? 'bg-primary text-white ring-primary' : 'text-content-secondary ring-border-subtle hover:bg-surface-sunken',
                )}
              >
                {entry}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-[1fr_7rem] gap-2" dir="ltr">
            <input
              type="text"
              inputMode="decimal"
              autoComplete="off"
              aria-label={t('converter.amount')}
              value={amount}
              onChange={(event) => setAmount(event.target.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1'))}
              className="h-12 rounded-xl bg-surface-sunken px-3 text-lg font-bold tabular-nums text-content outline-none ring-1 ring-border-subtle focus:ring-primary"
            />
            <input
              type="text"
              autoComplete="off"
              aria-label={t('converter.coin')}
              value={coin}
              onChange={(event) => setCoin(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15))}
              className="h-12 rounded-xl bg-surface-sunken px-3 text-center text-lg font-bold uppercase text-content outline-none ring-1 ring-border-subtle focus:ring-primary"
            />
          </div>

          <div className="rounded-2xl bg-surface-sunken p-4 text-center ring-1 ring-border-subtle">
            {market === null ? (
              <p className="flex items-center justify-center gap-2 text-sm text-content-tertiary">
                <Loader2 className="size-4 animate-spin" />
                {t('receive.marketReading')}
              </p>
            ) : market.price ? (
              <>
                <p dir="ltr" className="text-3xl font-bold tabular-nums tracking-tight text-content">
                  {shown(worth, 2)} <span className="text-lg font-semibold text-content-secondary">USDT</span>
                </p>
                <p dir="ltr" className="mt-2 text-sm tabular-nums text-content-secondary">
                  1 {symbol} = {shown(price, 6)} USDT
                </p>
                <p className="mt-1 text-[11px] text-content-tertiary">
                  {t('receive.marketSource', {
                    seconds: Math.max(0, Math.round((clock - new Date(market.at!).getTime()) / 1000)),
                  })}
                </p>
              </>
            ) : (
              <p className="text-sm font-medium text-warning-text">{t('converter.none', { coin: symbol || '—' })}</p>
            )}
          </div>
        </div>
      </Dialog>
    </>
  );
}

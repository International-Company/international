'use client';

import { Clock, History, Minus, Plus, Undo2 } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { readRate, stepped, stepOf, writeRate } from '@/lib/rate-draft';
import { DateText } from '@/ui/display';
import { Badge, Card } from '@/ui/primitives';
import { cn } from '@/ui/utils';
import { CHANNELS, type BoardRow, type Channel, type CurrencyOption } from './types';

/** Anything older than this is called out rather than left to be noticed. */
const STALE_AFTER_HOURS = 12;

export interface Draft {
  buy?: string;
  sell?: string;
}

export type LineState = 'same' | 'incomplete' | 'losing' | 'ready';

/** One way of paying for one pair, as it stands and as it is being changed. */
export interface Line {
  key: string;
  base: string;
  quote: string;
  channel: Channel;
  row: BoardRow | null;
  /** A tool at the counter needs it. */
  required: boolean;
  buyText: string;
  sellText: string;
  buy: bigint | null;
  sell: bigint | null;
  state: LineState;
}

export function lineOf(
  base: string,
  quote: string,
  channel: Channel,
  row: BoardRow | null,
  required: boolean,
  draft: Draft | undefined,
): Line {
  const buyText = draft?.buy ?? (row ? writeRate(row.buyRate) : '');
  const sellText = draft?.sell ?? (row ? writeRate(row.sellRate) : '');
  const buy = readRate(buyText);
  const sell = readRate(sellText);
  const same = row
    ? buy === BigInt(row.buyRate) && sell === BigInt(row.sellRate)
    : buyText.trim() === '' && sellText.trim() === '';
  const state: LineState = same ? 'same' : buy === null || sell === null ? 'incomplete' : sell < buy ? 'losing' : 'ready';
  return { key: `${base}/${quote}:${channel}`, base, quote, channel, row, required, buyText, sellText, buy, sell, state };
}

export interface PairCard {
  base: string;
  quote: string;
  lines: Line[];
}

/** A pair's prices on one card: from the till and through the broker, each changed where it stands. */
export function RateCard({
  card,
  currencies,
  market,
  linked,
  canManage,
  onDraft,
  onHistory,
}: {
  card: PairCard;
  currencies: CurrencyOption[];
  market: number | null;
  linked: boolean;
  canManage: boolean;
  onDraft: (key: string, draft: Draft | null) => void;
  onHistory: () => void;
}) {
  const { t, ln } = useLocale();
  const name = (code: string) => {
    const found = currencies.find((currency) => currency.code === code);
    return found ? ln(found, 'name') : code;
  };
  const missing = card.lines.some((line) => line.required && !line.row);

  return (
    <Card className={cn('overflow-hidden', missing && 'ring-1 ring-danger')}>
      <div className="flex items-center justify-between gap-3 border-b border-border-base px-4 py-3">
        <div className="min-w-0">
          <h3 className="font-mono text-base font-bold text-content">
            <span dir="ltr">
              {card.base}/{card.quote}
            </span>
          </h3>
          <p className="truncate text-xs text-content-secondary">
            {name(card.base)} / {name(card.quote)}
          </p>
          {market !== null && (
            <p className="text-xs text-content-tertiary">{t('rates.market', { rate: market.toFixed(market < 1 ? 4 : 3) })}</p>
          )}
        </div>
        <button
          type="button"
          onClick={onHistory}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-content-secondary ring-1 ring-border-subtle hover:bg-surface-hover hover:text-content"
        >
          <History className="size-4" />
          {t('rates.pairHistory')}
        </button>
      </div>
      <div className="divide-y divide-border-base">
        {CHANNELS.map((channel) => card.lines.find((line) => line.channel === channel))
          .filter((line): line is Line => Boolean(line))
          .map((line) => (
            <RateLine key={line.key} line={line} market={market} linked={linked} canManage={canManage} onDraft={onDraft} />
          ))}
      </div>
    </Card>
  );
}

function RateLine({
  line,
  market,
  linked,
  canManage,
  onDraft,
}: {
  line: Line;
  market: number | null;
  linked: boolean;
  canManage: boolean;
  onDraft: (key: string, draft: Draft | null) => void;
}) {
  const { t, ln } = useLocale();
  const { row } = line;
  const changed = line.state !== 'same';
  const stale = row ? Date.now() - new Date(row.effectiveFrom).getTime() > STALE_AFTER_HOURS * 3_600_000 : false;

  const step = (side: 'buy' | 'sell', direction: 1 | -1) => {
    const value = line[side];
    if (value === null) return;
    const by = stepOf(value);
    const other = side === 'buy' ? 'sell' : 'buy';
    const next: Draft = { buy: line.buyText, sell: line.sellText, [side]: writeRate(stepped(value, direction, by)) };
    const beside = line[other];
    if (linked && beside !== null) next[other] = writeRate(stepped(beside, direction, by));
    onDraft(line.key, next);
  };

  const spread = line.buy !== null && line.sell !== null && line.sell >= line.buy ? line.sell - line.buy : null;
  const mid = line.buy !== null && line.sell !== null ? Number(line.buy + line.sell) / 2e8 : null;
  const off = market !== null && mid ? ((mid - market) / market) * 100 : null;
  const channelName = line.channel === 'BROKER' ? t('drawers.broker') : t('drawers.cash');

  return (
    <div className={cn('space-y-2.5 px-4 py-3', changed && 'bg-primary-subtle/40')}>
      <div className="flex min-h-7 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="flex items-center gap-2">
          <Badge tone={line.channel === 'BROKER' ? 'primary' : 'neutral'}>{channelName}</Badge>
          {!row && <Badge tone={line.required ? 'danger' : 'neutral'}>{t('rates.missingLine')}</Badge>}
        </span>
        {changed ? (
          <button
            type="button"
            onClick={() => onDraft(line.key, null)}
            className="inline-flex min-h-7 items-center gap-1 rounded-md px-2 text-xs font-semibold text-primary-text hover:bg-primary-subtle"
          >
            <Undo2 className="size-3.5" />
            {t('rates.undo')}
          </button>
        ) : (
          row && (
            <span className={cn('flex items-center gap-1 text-xs', stale ? 'text-warning-text' : 'text-content-tertiary')}>
              <Clock className="size-3" />
              <DateText value={row.effectiveFrom} relative />
              {row.createdBy && <span>· {ln(row.createdBy, 'fullName')}</span>}
            </span>
          )
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        {(['buy', 'sell'] as const).map((side) => {
          const label = t(side === 'buy' ? 'rates.buyRate' : 'rates.sellRate');
          const value = line[side];
          const kept = row ? BigInt(side === 'buy' ? row.buyRate : row.sellRate) : null;
          const moved = kept !== null && value !== kept;
          const wrong = changed && (value === null || line.state === 'losing');
          return (
            <div key={side} className="min-w-0">
              <p className="mb-1 text-xs text-content-secondary">{label}</p>
              <div
                dir="ltr"
                className={cn(
                  'flex h-12 items-center rounded-xl bg-surface ring-1 transition focus-within:ring-2 focus-within:ring-primary',
                  wrong ? 'ring-danger' : moved || (!row && value !== null) ? 'ring-primary' : 'ring-border-subtle',
                )}
              >
                {canManage && (
                  <Step label={t('rates.down', { name: label })} disabled={value === null} onStep={() => step(side, -1)}>
                    <Minus className="size-4" />
                  </Step>
                )}
                <input
                  value={side === 'buy' ? line.buyText : line.sellText}
                  readOnly={!canManage}
                  inputMode="decimal"
                  autoComplete="off"
                  maxLength={18}
                  placeholder="—"
                  aria-label={`${label} ${line.base}/${line.quote} ${channelName}`}
                  aria-invalid={wrong}
                  onFocus={(event) => canManage && event.target.select()}
                  onChange={(event) =>
                    onDraft(line.key, { buy: line.buyText, sell: line.sellText, [side]: event.target.value })
                  }
                  onKeyDown={(event) => {
                    if (!canManage) return;
                    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                      event.preventDefault();
                      step(side, event.key === 'ArrowUp' ? 1 : -1);
                    }
                  }}
                  className="h-full w-full min-w-0 bg-transparent text-center font-mono text-lg font-bold tabular-nums text-content outline-none placeholder:text-content-tertiary"
                />
                {canManage && (
                  <Step label={t('rates.up', { name: label })} disabled={value === null} onStep={() => step(side, 1)}>
                    <Plus className="size-4" />
                  </Step>
                )}
              </div>
              {moved && kept !== null && (
                <p className="mt-1 text-xs text-content-tertiary">{t('rates.was', { rate: writeRate(kept) })}</p>
              )}
            </div>
          );
        })}
      </div>

      {line.state === 'losing' ? (
        <p className="text-xs font-medium text-danger-text">{t('errors.invertedSpread')}</p>
      ) : line.state === 'incomplete' ? (
        <p className="text-xs font-medium text-danger-text">{t('rates.incomplete')}</p>
      ) : (
        spread !== null && (
          <p className="flex flex-wrap gap-x-3 text-xs text-content-secondary">
            <span>
              {t('rates.spread')} <span dir="ltr" className="tabular-nums">{writeRate(spread)}</span>
            </span>
            {off !== null && (
              <span>
                {Math.abs(off) < 0.05
                  ? t('rates.marketSame')
                  : t(off > 0 ? 'rates.marketAbove' : 'rates.marketBelow', { percent: Math.abs(off).toFixed(1) })}
              </span>
            )}
          </p>
        )
      )}
    </div>
  );
}

function Step({
  label,
  disabled,
  onStep,
  children,
}: {
  label: string;
  disabled: boolean;
  onStep: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={label}
      disabled={disabled}
      onClick={onStep}
      className="grid h-full w-10 shrink-0 touch-manipulation place-items-center rounded-xl text-content-secondary enabled:hover:bg-surface-hover enabled:hover:text-content disabled:opacity-30"
    >
      {children}
    </button>
  );
}

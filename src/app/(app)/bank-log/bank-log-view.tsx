'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FileImage } from 'lucide-react';
import { formatAmount, formatDateTime } from '@/i18n/format';
import { useLocale } from '@/i18n/provider';
import { api } from '@/lib/api-client';
import { ANY_DAY, DateRangePicker, keyOf, type DayRange } from '@/ui/date-range-picker';
import { Marked } from '@/ui/marked';
import { Button, Card, EmptyState, Skeleton } from '@/ui/primitives';
import { Lightbox } from '../manage/inbox/chat-ui';
import { ItemDialog } from './item-dialog';
import { LogSearch } from './log-search';
import { codeFor, itemKey, marksFor, OFFICE_ZONE, receiptSrc, type Item } from './types';

const today = (): DayRange => ({ from: keyOf(new Date()), to: keyOf(new Date()) });

/**
 * The transfers carried out, newest first: by day, or looked for by name,
 * account or sum — in every day, unless days are chosen for the search itself.
 */
export function BankLogView() {
  const { t, locale } = useLocale();
  const [days, setDays] = useState<DayRange>(today);
  /** What the list is filtered by; what is only being typed is the search box's own. */
  const [term, setTerm] = useState('');
  /** The days a search is kept to: every day until some are chosen while searching. */
  const [searchDays, setSearchDays] = useState<DayRange>(ANY_DAY);
  /** What the list on the screen answers: another word typed, it is not yet that one's. */
  const [answered, setAnswered] = useState('');
  const [data, setData] = useState<{ items: Item[]; more: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const [opened, setOpened] = useState<Item | null>(null);
  const asked = useRef(0);

  // The next search begins in every day, whatever the last was kept to.
  const apply = (next: string) => {
    if (!next) setSearchDays(ANY_DAY);
    setTerm(next);
  };

  const load = useCallback(async () => {
    const turn = ++asked.current;
    const params = new URLSearchParams();
    // Every day, when the calendar's range is left open.
    const asking = term ? searchDays : days;
    params.set('from', asking.from ?? '2020-01-01');
    params.set('to', asking.to ?? keyOf(new Date()));
    if (term) params.set('q', term);
    if (term && (asking.from || asking.to)) params.set('within', '1');
    try {
      const found = await api.get<{ items: Item[]; more: boolean }>(`/api/bank-log?${params}`);
      // Only the last asked: a slow answer to what was typed before is not shown over it.
      if (turn !== asked.current) return;
      setData(found);
      setAnswered(term);
      setFailed(false);
    } catch {
      if (turn === asked.current) setFailed(true);
    }
  }, [days, term, searchDays]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 30_000);
    return () => clearInterval(timer);
  }, [load]);

  const marks = useMemo(() => marksFor(answered), [answered]);
  const searching = term !== '';
  const narrowed = Boolean(searchDays.from || searchDays.to);
  // Asked for and not here yet: what is shown still answers the one before.
  const pending = data !== null && !failed && term !== answered;

  const receipts = (item: Item) =>
    item.receipts.length === 0 ? (
      <span className="text-xs text-content-tertiary">{t('inquiryBank.noReceipt')}</span>
    ) : (
      <span className="flex flex-wrap gap-1.5">
        {item.receipts.map((file, index) => (
          <button
            key={file}
            type="button"
            onClick={() => setPhoto(receiptSrc(item, file))}
            className="inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-xs font-semibold text-primary-text ring-1 ring-border-subtle hover:bg-primary-subtle"
          >
            <FileImage className="size-4" />
            {t('inquiryBank.receipt')}
            {item.receipts.length > 1 && ` ${index + 1}`}
          </button>
        ))}
      </span>
    );

  /** Found by the number on its receipt: shown, or the row seems to have nothing to do with the search. */
  const foundBy = (item: Item) => {
    const code = answered ? codeFor(item, answered) : null;
    return code ? (
      <span className="block text-xs text-content-secondary">
        {t('inquiryBank.code')}{' '}
        <Marked text={code} query={marks(item).account || marks(item).name} className="ltr-content inline-block break-all tabular-nums" />
      </span>
    ) : null;
  };

  const amount = (item: Item) => (
    <>
      <span className="ltr-content inline-block whitespace-nowrap font-semibold tabular-nums text-content">
        <Marked text={formatAmount(item.amount, locale)} query={marks(item).amount} /> {item.currency}
      </span>
      {item.sent && (
        <span className="block whitespace-nowrap text-xs font-medium text-warning-text">
          {t('inquiryBank.partly', { amount: `${formatAmount(item.sent, locale)} ${item.currency}` })}
        </span>
      )}
    </>
  );

  return (
    <Card>
      <div className="flex flex-col gap-2 border-b border-border-subtle p-3 sm:flex-row sm:items-center">
        <LogSearch items={data?.items ?? []} applied={term} onApply={apply} onOpen={setOpened} />
        <DateRangePicker
          value={searching ? searchDays : days}
          onChange={searching ? setSearchDays : setDays}
          className="h-11"
        />
      </div>
      {((searching && answered) || data?.more) && (
        <p className="border-b border-border-subtle bg-surface-sunken px-4 py-2 text-xs text-content-secondary">
          {searching && answered && data && !data.more && `${t('inquiryBank.found', { count: data.items.length })} `}
          {searching && answered && t(narrowed ? 'inquiryBank.theseDays' : 'inquiryBank.everyDay')}{' '}
          {data?.more ? t('inquiryBank.more', { count: data.items.length }) : ''}
        </p>
      )}
      {failed ? (
        <div className="flex flex-col items-center gap-3 px-4 py-12 text-sm text-content-secondary">
          {t('errors.generic')}
          <Button variant="secondary" size="sm" onClick={() => void load()}>
            {t('inquiryBank.again')}
          </Button>
        </div>
      ) : !data || pending ? (
        <div className="space-y-2 p-3">
          {[0, 1, 2, 3].map((row) => (
            <Skeleton key={row} className="h-12 w-full" />
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState title={t(answered ? 'inquiryBank.notFound' : 'inquiryBank.empty')} />
      ) : (
        <>
          <table className="hidden w-full text-sm lg:table">
            <thead className="bg-surface-sunken text-xs text-content-secondary">
              <tr>
                {(['at', 'name', 'account', 'bank', 'amount', 'by', 'receipt'] as const).map((column) => (
                  <th key={column} className="px-4 py-2.5 text-start font-medium">
                    {t(`inquiryBank.col.${column}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={itemKey(item)} className="border-t border-border-subtle align-middle">
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums text-content-secondary">
                    {formatDateTime(item.at, locale, OFFICE_ZONE)}
                  </td>
                  <td className="px-4 py-3">
                    <Marked text={item.name ?? '—'} query={marks(item).name} className="font-medium text-content" />
                    {item.reference && (
                      <span className="block text-xs text-content-tertiary">
                        <Marked text={item.reference} query={marks(item).account} className="ltr-content inline-block whitespace-nowrap" />
                      </span>
                    )}
                    {foundBy(item)}
                  </td>
                  <td className="px-4 py-3">
                    <Marked
                      text={item.account ?? '—'}
                      query={marks(item).account}
                      className="ltr-content inline-block break-all tabular-nums"
                    />
                  </td>
                  <td className="px-4 py-3 text-content-secondary">{item.bank ?? '—'}</td>
                  <td className="px-4 py-3">{amount(item)}</td>
                  <td className="px-4 py-3 text-content-secondary">{item.by ?? '—'}</td>
                  <td className="px-4 py-2">{receipts(item)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="divide-y divide-border-subtle lg:hidden">
            {data.items.map((item) => (
              <li key={itemKey(item)} className="space-y-1.5 p-3">
                <div className="flex items-start justify-between gap-3">
                  <Marked text={item.name ?? '—'} query={marks(item).name} className="min-w-0 break-words text-sm font-semibold text-content" />
                  <span className="shrink-0 text-end text-sm">{amount(item)}</span>
                </div>
                <p className="text-xs text-content-secondary">
                  <Marked
                      text={item.account ?? '—'}
                      query={marks(item).account}
                      className="ltr-content inline-block break-all tabular-nums"
                    />
                  {item.bank && ` · ${item.bank}`}
                </p>
                <p className="text-xs text-content-tertiary">
                  <span className="tabular-nums">{formatDateTime(item.at, locale, OFFICE_ZONE)}</span>
                  {item.by && ` · ${item.by}`}
                </p>
                {foundBy(item)}
                {receipts(item)}
              </li>
            ))}
          </ul>
        </>
      )}
      <ItemDialog
        item={opened}
        open={opened !== null && photo === null}
        onClose={() => setOpened(null)}
        onPhoto={setPhoto}
        onSearch={(next) => {
          setOpened(null);
          apply(next);
        }}
      />
      <Lightbox src={photo} onClose={() => setPhoto(null)} label={t('inquiryBank.receipt')} />
    </Card>
  );
}

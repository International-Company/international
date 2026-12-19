'use client';

import { useCallback, useEffect, useState } from 'react';
import { History } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, queryString } from '@/lib/api-client';
import { Badge, Button, Card, CardBody, CardHeader, LoadingRows } from '@/ui/primitives';
import { Dialog } from '@/ui/overlay';
import { DateText } from '@/ui/display';
import { cn } from '@/ui/utils';
import { DayNavigator, dayInput } from '../../counter/machine/my-cash-ledger';
import { plain } from '../handovers/count-record';

interface Person {
  id: string;
  fullNameEn: string;
  fullNameAr: string;
}

interface Opening {
  tellerId: string;
  set: boolean;
  at: string | null;
  changedAt: string | null;
  lines: { currency: string; opening: string; received: string; paid: string; closing: string }[];
  edits: { at: string; before: string[]; after: string[] }[];
}

/**
 * What each teller said they opened the day with, and where their box stands:
 * the figures on the teller's own screen, read by the manager.
 */
export function DayOpenings({ tellers, decimalsOf }: { tellers: Person[]; decimalsOf: (code: string) => number }) {
  const { t, ln } = useLocale();
  const [day, setDay] = useState(() => dayInput(new Date()));
  const [rows, setRows] = useState<{ day: string; list: Opening[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [edits, setEdits] = useState<{ person: Person; opening: Opening } | null>(null);

  const load = useCallback(async () => {
    const [year, month, date] = day.split('-').map(Number) as [number, number, number];
    const from = new Date(year, month - 1, date);
    const to = new Date(year, month - 1, date, 23, 59, 59, 999);
    try {
      const list = await api.get<Opening[]>(
        `/api/treasury/openings${queryString({ day, from: from.toISOString(), to: to.toISOString() })}`,
      );
      setRows({ day, list });
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [day]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 30_000);
    return () => clearInterval(timer);
  }, [load]);

  const byTeller = new Map((rows?.day === day ? rows.list : []).map((row) => [row.tellerId, row]));
  // Those who opened a box first, then whoever worked without one, then the rest.
  const rank = (person: Person) => {
    const row = byTeller.get(person.id);
    return row?.set ? 0 : row?.lines.length ? 1 : 2;
  };
  const people = [...tellers].sort((a, b) => rank(a) - rank(b));
  const opened = tellers.filter((person) => byTeller.get(person.id)?.set).length;

  return (
    <Card>
      <CardHeader
        title={t('till.openings.title')}
        description={t('till.openings.hint')}
      />
      <CardBody>
        <div className="mb-3 flex justify-center max-sm:-mx-4 sm:justify-start">
          <DayNavigator value={day} onChange={setDay} />
        </div>
        {failed && rows?.day !== day ? (
          <p className="py-4 text-center text-sm text-content-tertiary">{t('errors.generic')}</p>
        ) : rows?.day !== day ? (
          <LoadingRows rows={3} />
        ) : (
          <>
            <p className="mb-2 text-sm text-content-secondary">
              {t('till.openings.summary', { set: opened, all: tellers.length })}
            </p>
            <ul className="divide-y divide-border-subtle">
              {people.map((person) => {
                const row = byTeller.get(person.id);
                return (
                  <li key={person.id} className="grid gap-3 py-3 lg:grid-cols-[13rem_1fr] lg:gap-6">
                    <div className="flex flex-wrap items-start justify-between gap-2 lg:block">
                      <div>
                        <p className="font-semibold">{ln(person, 'fullName')}</p>
                        {row?.set && row.at && (
                          <p className="text-xs text-content-tertiary">
                            {t('till.openings.at')} <DateText value={row.at} withTime />
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 lg:mt-1.5">
                        <Badge tone={row?.set ? 'success' : row?.lines.length ? 'warning' : 'neutral'}>
                          {t(row?.set ? 'till.openings.set' : 'till.openings.notSet')}
                        </Badge>
                        {row && row.edits.length > 0 && (
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={<History />}
                            onClick={() => setEdits({ person, opening: row })}
                          >
                            {t('till.openings.edited', { count: row.edits.length })}
                          </Button>
                        )}
                      </div>
                    </div>

                    {!row || row.lines.length === 0 ? (
                      <p className="self-center text-sm text-content-tertiary">
                        {t(row?.set ? 'till.openings.empty' : 'till.openings.nothing')}
                      </p>
                    ) : (
                      <div className="grid gap-2 sm:grid-cols-2 2xl:grid-cols-3">
                        {row.lines.map((line) => {
                          const figure = (value: string) => plain(value, decimalsOf(line.currency));
                          return (
                            <dl key={line.currency} className="rounded-xl bg-surface-sunken p-3 text-sm">
                              <div className="flex items-baseline justify-between gap-2">
                                <dt className="text-content-secondary">{t('cashLedger.opening')}</dt>
                                <dd className="text-base font-bold tabular-nums ltr-content">
                                  {figure(line.opening)} {line.currency}
                                </dd>
                              </div>
                              <div className="flex items-baseline justify-between gap-2 text-xs">
                                <dt className="text-content-tertiary">{t('cashLedger.colIn')}</dt>
                                <dd className="tabular-nums text-success-text ltr-content">{figure(line.received)}</dd>
                              </div>
                              <div className="flex items-baseline justify-between gap-2 text-xs">
                                <dt className="text-content-tertiary">{t('cashLedger.colOut')}</dt>
                                <dd className="tabular-nums text-danger-text ltr-content">{figure(line.paid)}</dd>
                              </div>
                              <div className="mt-1.5 flex items-baseline justify-between gap-2 border-t border-border-subtle pt-1.5">
                                <dt className="text-content-secondary">{t('cashLedger.closing')}</dt>
                                <dd
                                  className={cn(
                                    'font-bold tabular-nums ltr-content',
                                    BigInt(line.closing) < 0n && 'text-danger-text',
                                  )}
                                >
                                  {figure(line.closing)} {line.currency}
                                </dd>
                              </div>
                            </dl>
                          );
                        })}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </CardBody>

      <Dialog
        open={edits !== null}
        onClose={() => setEdits(null)}
        title={t('till.openings.editsTitle')}
        description={edits ? ln(edits.person, 'fullName') : undefined}
        footer={
          <Button variant="secondary" onClick={() => setEdits(null)}>
            {t('common.close')}
          </Button>
        }
      >
        <ul className="divide-y divide-border-subtle">
          {edits?.opening.edits.map((edit) => (
            <li key={edit.at} className="space-y-1.5 py-2.5 text-sm">
              <p className="text-xs text-content-tertiary">
                <DateText value={edit.at} withTime />
              </p>
              {(['before', 'after'] as const).map((side) => (
                <p key={side} className="flex flex-wrap gap-x-3">
                  <span className="w-14 text-content-secondary">{t(`till.openings.${side}`)}</span>
                  {edit[side].filter((text) => !/ 0(\.0+)?$/.test(text)).map((text) => (
                    <span key={text} className={cn('tabular-nums ltr-content', side === 'after' && 'font-semibold')}>
                      {text}
                    </span>
                  ))}
                </p>
              ))}
            </li>
          ))}
        </ul>
      </Dialog>
    </Card>
  );
}

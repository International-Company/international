'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Contact, Search, Users } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api } from '@/lib/api-client';
import { describeFailure } from '@/lib/failure';
import { wordsMatch } from '@/lib/arabic-search';
import { Badge, Button, EmptyState, Skeleton } from '@/ui/primitives';
import { DateText } from '@/ui/display';
import { Input } from '@/ui/form';
import { useToast } from '@/ui/overlay';
import { cn } from '@/ui/utils';
import { LinkCustomerDialog, type GroupCustomer } from './link-dialog';

interface Row {
  chatId: string;
  name: string | null;
  lastMessageAt: string;
  customer: GroupCustomer | null;
  suggestion: { customer: GroupCustomer; by: 'phone' | 'name' } | null;
}

export function GroupsView({ canLink }: { canLink: boolean }) {
  const { t, ln } = useLocale();
  const toast = useToast();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [tab, setTab] = useState<'open' | 'linked'>('open');
  const [term, setTerm] = useState('');
  const [editing, setEditing] = useState<Row | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .get<{ groups: Row[] }>('/api/customers/groups')
      .then((answer) => setRows(answer.groups))
      .catch((caught) => {
        const failure = describeFailure(caught, t as never);
        toast.error(failure.title, failure.body);
        setRows([]);
      });
  }, [t, toast]);

  useEffect(() => load(), [load]);

  /** One row changed in place: no reload, the list keeps its place. */
  const settle = (chatId: string, customer: GroupCustomer | null) =>
    setRows((all) => all?.map((row) => (row.chatId === chatId ? { ...row, customer, suggestion: customer ? null : row.suggestion } : row)) ?? null);

  const confirm = async (row: Row) => {
    if (!row.suggestion) return;
    setConfirming(row.chatId);
    try {
      const answer = await api.post<{ customer: GroupCustomer }>('/api/customers/groups', {
        chatId: row.chatId,
        customerId: row.suggestion.customer.id,
      });
      settle(row.chatId, answer.customer);
      toast.success(t('customerGroups.saved'));
    } catch (caught) {
      const failure = describeFailure(caught, t as never);
      toast.error(failure.title, failure.body);
    } finally {
      setConfirming(null);
    }
  };

  const open = useMemo(() => rows?.filter((row) => !row.customer) ?? [], [rows]);
  const linked = useMemo(() => rows?.filter((row) => row.customer) ?? [], [rows]);
  const shown = (tab === 'open' ? open : linked).filter((row) => {
    if (!term.trim()) return true;
    const who = row.customer ?? row.suggestion?.customer;
    return wordsMatch([row.name ?? '', who?.fullNameAr ?? '', who?.fullNameEn ?? '', who?.code ?? '', who?.phone ?? ''].join(' '), term);
  });
  // The suggested first: what can be settled with one press, at the top.
  if (tab === 'open') shown.sort((a, b) => Number(Boolean(b.suggestion)) - Number(Boolean(a.suggestion)));

  if (rows === null) return <Skeleton className="h-64 w-full" />;
  if (rows.length === 0) return <EmptyState icon={<Users className="size-6" />} title={t('customerGroups.none')} />;

  const tabButton = (key: 'open' | 'linked', label: string, count: number) => (
    <button
      type="button"
      onClick={() => setTab(key)}
      className={cn(
        'inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold transition',
        tab === key ? 'bg-surface text-content shadow-sm ring-1 ring-border-subtle' : 'text-content-secondary hover:text-content',
      )}
    >
      {label}
      <span className="rounded-full bg-surface-sunken px-1.5 text-xs tabular-nums">{count}</span>
    </button>
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-xl bg-surface-sunken p-1">
          {tabButton('open', t('customerGroups.open'), open.length)}
          {tabButton('linked', t('customerGroups.linked'), linked.length)}
        </div>
        <div className="min-w-[12rem] flex-1">
          <Input
            value={term}
            onChange={(event) => setTerm(event.target.value)}
            placeholder={t('customerGroups.search')}
            iconStart={<Search className="size-4" />}
          />
        </div>
      </div>

      {shown.length === 0 ? (
        <EmptyState title={tab === 'open' ? t('customerGroups.noneOpen') : t('customerGroups.noneLinked')} />
      ) : (
        <ul className="divide-y divide-border-subtle overflow-hidden rounded-2xl bg-surface ring-1 ring-border-subtle">
          {shown.map((row) => {
            const who = row.customer ?? row.suggestion?.customer ?? null;
            return (
              <li key={row.chatId} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-surface-sunken text-content-tertiary">
                    <Users className="size-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-content">{row.name ?? t('customerGroups.unnamed')}</p>
                    <p className="text-xs text-content-tertiary">
                      <DateText value={row.lastMessageAt} withTime />
                    </p>
                  </div>
                </div>

                <div className="min-w-0 flex-1 basis-56">
                  {who ? (
                    <div className="flex min-w-0 items-center gap-2">
                      <Contact className={cn('size-4 shrink-0', row.customer ? 'text-success' : 'text-content-tertiary')} />
                      <div className="min-w-0">
                        <p className="truncate text-sm text-content">
                          {ln(who, 'fullName')} <span className="text-xs text-content-tertiary">· {who.code}</span>
                        </p>
                        {!row.customer && row.suggestion && (
                          <p className="text-xs text-content-tertiary">
                            <Badge tone="neutral" className="me-1">{t('customerGroups.suggested')}</Badge>
                            {t(row.suggestion.by === 'phone' ? 'customerGroups.byPhone' : 'customerGroups.byName')}
                          </p>
                        )}
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-content-tertiary">{t('customerGroups.noSuggestion')}</p>
                  )}
                </div>

                {canLink && (
                  <div className="flex shrink-0 gap-2">
                    {!row.customer && row.suggestion && (
                      <Button type="button" size="sm" loading={confirming === row.chatId} onClick={() => void confirm(row)}>
                        {t('customerGroups.confirm')}
                      </Button>
                    )}
                    <Button type="button" size="sm" variant="secondary" onClick={() => setEditing(row)}>
                      {row.customer ? t('customerGroups.change') : t('customerGroups.choose')}
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {editing && (
        <LinkCustomerDialog
          open
          onClose={() => setEditing(null)}
          chatId={editing.chatId}
          groupName={editing.name ?? t('customerGroups.unnamed')}
          current={editing.customer}
          onSaved={(customer) => settle(editing.chatId, customer)}
        />
      )}
    </div>
  );
}

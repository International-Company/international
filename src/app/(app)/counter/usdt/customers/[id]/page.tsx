import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowDownToLine, ArrowUpFromLine, CalendarClock, Wallet } from 'lucide-react';
import { requirePageAnyPermission } from '@/modules/auth/context';
import { getTranslator } from '@/i18n/server';
import { isAppError } from '@/core/errors/app-error';
import { usdtProfile, type PricePoint } from '@/modules/usdt/customer-profile.service';
import { trackingOn } from '@/modules/usdt/tracking.service';
import { networkLabel } from '@/lib/network-label';
import { Badge, Card, CardBody, CardHeader, PageHeader, StatTile } from '@/ui/primitives';
import { DateText, Money } from '@/ui/display';
import { TrackLinkButton } from '@/ui/track-link';
import { CopyText, StatementPanel } from './statement-panel';

export const metadata: Metadata = { title: 'USDT customer' };
export const dynamic = 'force-dynamic';

/** The middle of a long address quietened: the ends are what people compare. */
function AddressText({ value }: { value: string }) {
  const head = value.slice(0, 6);
  const tail = value.slice(-6);
  const middle = value.length > 12 ? value.slice(6, -6) : '';
  return (
    <span className="min-w-0 break-all font-mono text-xs ltr-content">
      <span className="font-semibold text-content">{head}</span>
      <span className="text-content-tertiary">{middle}</span>
      <span className="font-semibold text-content">{value.length > 12 ? tail : ''}</span>
    </span>
  );
}

/**
 * A customer's USDT file, for the counter: who they are, their addresses and
 * accounts and groups, what they have done with the office and at what price,
 * and their statement to download or send.
 */
export default async function UsdtCustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePageAnyPermission('usdt.counter.use', 'usdt.withdrawal.use');
  const { t } = await getTranslator();
  const { id } = await params;
  let profile;
  try {
    profile = await usdtProfile(id);
  } catch (error) {
    if (isAppError(error) && error.code === 'NOT_FOUND') notFound();
    throw error;
  }
  const tracking = await trackingOn();
  const { customer, totals, prices, addresses, payouts, groups, recent } = profile;
  const seesAll = session.user.permissions.includes('exchange.transaction.viewAll');
  const kind = (type: string) => t(`usdtCustomers.kind.${type}` as never);

  const priceList = (title: string, hint: string, list: PricePoint[]) => (
    <div className="min-w-0">
      <p className="text-sm font-semibold text-content">{title}</p>
      <p className="mb-2 text-xs text-content-tertiary">{hint}</p>
      {list.length === 0 ? (
        <p className="text-xs text-content-tertiary">—</p>
      ) : (
        <ul className="space-y-1.5">
          {list.map((point) => (
            <li key={point.currency} className="flex items-center justify-between gap-3 rounded-lg bg-surface-sunken px-3 py-2 text-sm">
              <span className="font-semibold ltr-content">{point.currency}</span>
              <span className="text-end">
                <span className="block">
                  {t('usdtCustomers.lastPrice')} <Money value={point.last.toString()} decimals={4} className="font-semibold" />
                </span>
                <span className="block text-xs text-content-tertiary">
                  {t('usdtCustomers.averagePrice', { count: point.deals })} <Money value={point.average.toString()} decimals={4} />
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title={customer.fullNameAr || customer.fullNameEn}
        breadcrumb={
          <Link href="/counter/usdt/customers" className="text-xs text-content-secondary hover:text-primary-text">
            ← {t('usdtCustomers.title')}
          </Link>
        }
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono ltr-content">{customer.code}</span>
            {customer.phone && <span className="ltr-content">{customer.phone}</span>}
            {customer.altPhone && <span className="ltr-content">{customer.altPhone}</span>}
            {customer.isBlocked && <Badge tone="danger">{t('usdtCustomers.blocked')}</Badge>}
            {customer.kycStatus === 'VERIFIED' && <Badge tone="success">{t('usdtCustomers.verified')}</Badge>}
            {customer.riskLevel === 'HIGH' && <Badge tone="warning">{t('usdtCustomers.highRisk')}</Badge>}
          </span>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          label={t('usdtCustomers.brought')}
          value={<Money value={totals.in.coins.toString()} currency="USDT" />}
          hint={t('usdtCustomers.deals', { count: totals.in.deals })}
          icon={<ArrowDownToLine />}
        />
        <StatTile
          label={t('usdtCustomers.bought')}
          value={<Money value={totals.out.coins.toString()} currency="USDT" />}
          hint={t('usdtCustomers.deals', { count: totals.out.deals })}
          icon={<ArrowUpFromLine />}
        />
        <StatTile
          label={t('usdtCustomers.thisMonth')}
          value={<Money value={(totals.in.thisMonth + totals.out.thisMonth).toString()} currency="USDT" />}
          hint={t('usdtCustomers.thisMonthHint')}
          icon={<CalendarClock />}
        />
        <StatTile
          label={t('usdtCustomers.lastDeal')}
          value={totals.lastAt ? <DateText value={totals.lastAt.toISOString()} relative /> : '—'}
          hint={totals.firstAt ? t('usdtCustomers.since', { date: totals.firstAt.toISOString().slice(0, 10) }) : undefined}
          icon={<Wallet />}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader title={t('usdtCustomers.prices')} />
            <CardBody className="grid gap-4 sm:grid-cols-2">
              {priceList(t('usdtCustomers.pricesIn'), t('usdtCustomers.pricesInHint'), prices.in)}
              {priceList(t('usdtCustomers.pricesOut'), t('usdtCustomers.pricesOutHint'), prices.out)}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title={t('usdtCustomers.recent')} />
            {recent.length === 0 ? (
              <CardBody>
                <p className="text-sm text-content-tertiary">{t('usdtCustomers.noDeals')}</p>
              </CardBody>
            ) : (
              <ul className="divide-y divide-border-subtle">
                {recent.map((deal) => {
                  const incoming = deal.type === 'USDT_RECEIVE';
                  const reversed = deal.status === 'REVERSED';
                  const waiting = incoming && deal.payoutBankAmount > 0n && !deal.transferConfirmedAt && !reversed;
                  const approval = deal.approvalState === 'PENDING';
                  return (
                    <li key={deal.id} className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-4 py-3 ${reversed ? 'opacity-55' : ''}`}>
                      <span className="min-w-0">
                        <span className="flex flex-wrap items-center gap-2 text-sm">
                          <Badge tone={incoming ? 'primary' : 'neutral'}>{kind(deal.type)}</Badge>
                          {seesAll || deal.createdById === session.user.id ? (
                            <Link href={`/manage/transactions/${deal.id}`} className="font-mono text-xs text-content-secondary hover:text-primary-text ltr-content">
                              {deal.reference}
                            </Link>
                          ) : (
                            <span className="font-mono text-xs text-content-tertiary ltr-content">{deal.reference}</span>
                          )}
                          {reversed && <Badge tone="danger">{t('usdtCustomers.reversed')}</Badge>}
                          {waiting && <Badge tone="warning">{t('usdtCustomers.waitingTransfer')}</Badge>}
                          {approval && <Badge tone="warning">{t('usdtCustomers.waitingApproval')}</Badge>}
                        </span>
                        <span className="mt-0.5 block text-xs text-content-tertiary">
                          <DateText value={deal.createdAt.toISOString()} withTime />
                          {deal.createdBy?.fullNameAr ? ` · ${deal.createdBy.fullNameAr}` : ''}
                        </span>
                      </span>
                      <span className="flex items-center gap-3">
                        <span className="text-end text-sm">
                          <Money value={(incoming ? deal.fromAmount : deal.toAmount).toString()} currency="USDT" className="font-semibold" />
                          <span className="block text-xs text-content-tertiary">
                            <Money
                              value={(incoming ? deal.toAmount : deal.fromAmount).toString()}
                              currency={incoming ? deal.toCurrency : deal.fromCurrency}
                            />
                          </span>
                        </span>
                        {tracking && !reversed && (seesAll || deal.createdById === session.user.id) && <TrackLinkButton transactionId={deal.id} compact />}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader title={t('usdtCustomers.statement')} />
            <CardBody>
              <StatementPanel
                customerId={customer.id}
                groups={groups.flatMap((group) => (group.chatId ? [{ chatId: group.chatId, name: group.name }] : []))}
              />
            </CardBody>
          </Card>

          <Card>
            <CardHeader title={t('usdtCustomers.groups')} />
            <CardBody className="space-y-2">
              {groups.length === 0 ? (
                <p className="text-xs text-content-tertiary">
                  {t('usdtCustomers.noGroups')}{' '}
                  <Link href="/manage/customer-groups" className="text-primary-text hover:underline">
                    {t('nav.customerGroups')}
                  </Link>
                </p>
              ) : (
                groups.map((group, index) => (
                  <div key={index} className="flex items-center justify-between gap-2 rounded-lg bg-surface-sunken px-3 py-2 text-sm">
                    <span className="truncate font-medium">{group.name ?? t('customerGroups.unnamed')}</span>
                    {group.lastMessageAt && (
                      <span className="shrink-0 text-xs text-content-tertiary">
                        <DateText value={group.lastMessageAt.toISOString()} relative />
                      </span>
                    )}
                  </div>
                ))
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title={t('usdtCustomers.addressesFrom')} />
            <CardBody className="space-y-2">
              {addresses.from.length === 0 ? (
                <p className="text-xs text-content-tertiary">{t('usdtCustomers.noAddresses')}</p>
              ) : (
                addresses.from.map((wallet) => (
                  <div key={wallet.id} className="rounded-lg bg-surface-sunken px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5">
                        <Badge>{networkLabel(wallet.network)}</Badge>
                        {wallet.shared && <Badge tone="warning">{t('usdtCustomers.shared')}</Badge>}
                      </span>
                      <CopyText value={wallet.address} />
                    </div>
                    <AddressText value={wallet.address} />
                    <p className="mt-1 text-[11px] text-content-tertiary">
                      {t('usdtCustomers.timesSeen', { count: wallet.timesSeen })} · <DateText value={wallet.lastSeenAt.toISOString()} relative />
                    </p>
                  </div>
                ))
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title={t('usdtCustomers.addressesTo')} />
            <CardBody className="space-y-2">
              {addresses.to.length === 0 ? (
                <p className="text-xs text-content-tertiary">{t('usdtCustomers.noAddresses')}</p>
              ) : (
                addresses.to.map((entry) => (
                  <div key={entry.address} className="rounded-lg bg-surface-sunken px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-content-tertiary">{t('usdtCustomers.timesSent', { count: entry.times })}</span>
                      <CopyText value={entry.address} />
                    </div>
                    <AddressText value={entry.address} />
                  </div>
                ))
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title={t('usdtCustomers.payouts')} />
            <CardBody className="space-y-2">
              {payouts.length === 0 ? (
                <p className="text-xs text-content-tertiary">{t('usdtCustomers.noPayouts')}</p>
              ) : (
                payouts.map((payout) => (
                  <div key={payout.id} className="flex items-center justify-between gap-2 rounded-lg bg-surface-sunken px-3 py-2 text-sm">
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5 font-medium">
                        {payout.channel}
                        {payout.isDefault && <Badge tone="primary">{t('usdtCustomers.default')}</Badge>}
                      </span>
                      <span className="block truncate text-xs text-content-secondary ltr-content">{payout.account}</span>
                    </span>
                    <CopyText value={payout.account} />
                  </div>
                ))
              )}
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  );
}

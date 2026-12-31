'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Camera,
  Check,
  Coins,
  Landmark,
  Pencil,
  Printer,
  Undo2,
  UserRoundCheck,
  ArrowLeftRight,
} from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { Alert, Badge, Button, Card, CardBody, CardHeader, DetailRow } from '@/ui/primitives';
import { ShareButton } from '@/ui/share';
import { TrackLinkButton } from '@/ui/track-link';
import { ConfirmDialog, Dialog, useToast } from '@/ui/overlay';
import { Field, Input, Select, Textarea } from '@/ui/form';
import { DateText, Money, Rate, StatusBadge } from '@/ui/display';
import { PartsBar } from '../../../bank/parts';
import { cn } from '@/ui/utils';
import { shrinkPhoto } from '@/ui/proof-photo';
import { UsdtNotices, type UsdtNotice } from '@/ui/usdt-notice';
import { CorrectDeal } from './correct-deal';
import { CorrectRemittance } from './correct-remittance';

/**
 * One transaction, and what it did to the drawers.
 *
 * The movements are the whole explanation now. There is no journal to expand
 * into and no accounts to trace through: money came out of one drawer and went
 * into another, and the balance each was left at is on the row. When a customer
 * disputes a receipt, that is the answer, and it is already on the screen.
 */

interface Movement {
  id: string;
  direction: string;
  amount: string;
  balanceAfter: string;
  reason: string;
  createdAt: string;
  drawer: { currencyCode: string; nameEn: string; nameAr: string };
}

interface TransactionData {
  id: string;
  reference: string;
  type: string;
  status: string;
  fromCurrency: string;
  fromAmount: string;
  toCurrency: string;
  toAmount: string;
  rate: string;
  profitAmount: string;
  notes: string | null;
  createdAt: string;
  createdById: string;
  transferConfirmedAt: string | null;
  counterpartyName: string | null;
  counterpartyPhone: string | null;
  intakeBankChannel: string | null;
  intakeCashAmount: string;
  intakeBrokerAmount: string;
  payoutBankChannel: string | null;
  payoutAccount: string | null;
  payoutAddress: string | null;
  deliveredAmount: string | null;
  deliveredUnit: string | null;
  recipientName?: string | null;
  recipientPhone?: string | null;
  recipientIdNumber?: string | null;
  payoutWallet: { id: string; label: string; labelAr: string; network: string } | null;
  reverseReason: string | null;
  customer: { id: string; code: string; fullNameEn: string; fullNameAr: string } | null;
  createdBy: { fullNameEn: string; fullNameAr: string; username: string };
  branch: { nameEn: string; nameAr: string };
  receipts: { id: string; number: string; printedCount: number }[];
  reversalOf: { id: string; reference: string } | null;
  reversedBy: { id: string; reference: string } | null;
  chainTransaction: { id: string; txHash: string; network: string } | null;
  depositRequest: { id: string; reference: string } | null;
  movements: Movement[];
}

/** A stored amount (scaled by 1e8) as typed: "500", "12.5". Exact, with no float in between. */
function plainFigure(scaled: string): string {
  const digits = scaled.replace(/^-/, "").padStart(9, "0");
  const whole = digits.slice(0, -8).replace(/^0+(?=d)/, "");
  const fraction = digits.slice(-8).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

interface AuditEntry {
  id: number;
  at: string;
  action: string;
  summaryEn: string;
  summaryAr: string;
  actorName: string | null;
}

export function TransactionDetail({
  transaction,
  history,
  proofs,
  notices,
  tellers,
  channels = [],
  parts = null,
  paired = null,
  permissions,
  tracking = false,
}: {
  transaction: TransactionData;
  history: AuditEntry[];
  /** Photos of what the customer paid. */
  proofs: { id: string; kind: string; createdAt: string }[];
  /** The USDT the customer paid with, as the network's API gave it. */
  notices: UsdtNotice[];
  /** Who a deal can be moved to; empty for anyone who cannot move one. */
  tellers: { id: string; fullNameAr: string; fullNameEn: string }[];
  /** The office's accounts a remittance's payment can be put right to. */
  channels?: string[];
  /** Its transfer paid in part: what was sent, and what is left. */
  parts?: { total: string; paid: string; remaining: string; currency: string; closed?: boolean } | null;
  /** The other half of a remittance paid partly in other money: the exchange, or the remittance. */
  paired?: { id: string; reference: string; type: string; fromCurrency: string; fromAmount: string; toCurrency: string; toAmount: string } | null;
  permissions: string[];
  /** A USDT deal whose customer may be sent a link to follow it. */
  tracking?: boolean;
}) {
  const { t, ln } = useLocale();
  const router = useRouter();
  const toast = useToast();

  const [reversing, setReversing] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const canReverse =
    (transaction.status === 'POSTED' || transaction.status === 'PENDING_TRANSFER') &&
    !transaction.reversalOf &&
    permissions.includes('exchange.transaction.reverse');

  /*
   * Handing a deal to the teller it belonged to. Offered on what the machine
   * records and not on a transfer already sent; the rest — an earlier day, say —
   * the server refuses in words, rather than the button silently not being here.
   */
  const [moving, setMoving] = useState(false);
  const [tellerId, setTellerId] = useState('');
  const others = tellers.filter((teller) => teller.id !== transaction.createdById);
  const canMove =
    canReverse &&
    ['EXCHANGE', 'WALLET_CASHOUT', 'WALLET_TOPUP', 'USDT_RECEIVE'].includes(transaction.type) &&
    !transaction.transferConfirmedAt &&
    others.length > 0;

  // The amount and money put right: the manager, on USDT taken in and not yet sent by the bank.
  const [correcting, setCorrecting] = useState(false);
  const canCorrect = canReverse && transaction.type === 'USDT_RECEIVE' && !transaction.transferConfirmedAt;
  const canCorrectRemittance =
    canReverse &&
    ['REMITTANCE_OUT', 'REMITTANCE_IN', 'PAYPAL_OUT', 'PAYPAL_IN'].includes(transaction.type) &&
    !transaction.transferConfirmedAt;

  const [addingProof, setAddingProof] = useState(false);
  const isSale = transaction.type === 'USDT_SALE';
  const incoming = transaction.type === 'REMITTANCE_IN' || transaction.type === 'PAYPAL_IN';
  const sentRemittance = transaction.type === 'REMITTANCE_OUT' || transaction.type === 'PAYPAL_OUT';
  const canAddProof =
    (sentRemittance || incoming || isSale) &&
    transaction.status !== 'REVERSED' &&
    !transaction.reversalOf &&
    permissions.includes(isSale ? 'usdt.withdrawal.use' : 'exchange.remittance.use') &&
    proofs.length < 5;

  const addProof = async (
    file: File | undefined,
    kind: 'PAYMENT' | 'BENEFICIARY' | 'ADDRESS' | 'NOTICE',
  ) => {
    if (!file) return;
    setAddingProof(true);
    try {
      const image = await shrinkPhoto(file).catch(() => null);
      if (!image) {
        toast.error(t('errors.title'), t('errors.proofImageInvalid'));
        return;
      }
      await api.post(`/api/manage/transactions/${transaction.id}/proofs`, { image, kind });
      toast.success(t('common.saved'));
      router.refresh();
    } catch (cause) {
      toast.error(
        t('errors.title'),
        cause instanceof ApiError
          ? say(t, cause.messageKey, cause.params) || cause.message
          : t('errors.generic'),
      );
    } finally {
      setAddingProof(false);
    }
  };

  const move = async () => {
    setBusy(true);
    try {
      const moved = await api.post<{ id: string; reference: string }>(
        `/api/manage/transactions/${transaction.id}`,
        { action: 'moveToTeller', tellerId },
      );
      toast.success(t('transactions.moved'), moved.reference);
      setMoving(false);
      router.push(`/manage/transactions/${moved.id}`);
    } catch (cause) {
      toast.error(
        t('errors.title'),
        cause instanceof ApiError
          ? say(t, cause.messageKey, cause.params) || cause.message
          : t('errors.generic'),
      );
    } finally {
      setBusy(false);
    }
  };

  /*
   * Editing covers only what never moved money. There is no way to change an
   * amount here: a wrong figure is reversed and the trade recorded again, so a
   * drawer only ever moves by a whole transaction somebody can point to.
   */
  // A teller sees only their own deals, so holding editOwn here means it is theirs.
  const canEdit =
    !transaction.reversalOf &&
    (permissions.includes('exchange.transaction.edit') ||
      permissions.includes('exchange.transaction.editOwn'));

  /*
   * The customer's name put right, from the deal: it is their file that
   * changes, so every deal of theirs, the inbox and the receipts read it.
   */
  const canRename = Boolean(transaction.customer) && permissions.includes('customers.update');
  const [renaming, setRenaming] = useState(false);
  const [newName, setNewName] = useState('');
  const openRename = () => {
    setNewName(transaction.customer?.fullNameAr ?? '');
    setRenaming(true);
  };
  const saveName = async () => {
    const customer = transaction.customer;
    const name = newName.trim().replace(/s+/g, ' ');
    if (!customer || name.length < 2) return;
    setBusy(true);
    try {
      // The English name follows when it was the same, or no name at all.
      const english = customer.fullNameEn.trim();
      const followEnglish = english.length < 2 || english === customer.fullNameAr.trim();
      await api.patch(`/api/customers/${customer.id}`, {
        fullNameAr: name,
        ...(followEnglish ? { fullNameEn: name } : {}),
      });
      toast.success(t('common.saved'), name);
      setRenaming(false);
      router.refresh();
    } catch (cause) {
      toast.error(
        t('errors.title'),
        cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'),
      );
    } finally {
      setBusy(false);
    }
  };

  const [editing, setEditing] = useState(false);
  const [details, setDetails] = useState({
    counterpartyName: '',
    counterpartyPhone: '',
    notes: '',
    payoutAccount: '',
    payoutBankChannel: '',
  });
  // Where a transfer goes, only on a deal that sends one.
  const paysByTransfer = Boolean(transaction.payoutBankChannel || transaction.payoutAccount);

  const openEditor = () => {
    setDetails({
      counterpartyName: transaction.counterpartyName ?? '',
      counterpartyPhone: transaction.counterpartyPhone ?? '',
      notes: transaction.notes ?? '',
      payoutAccount: transaction.payoutAccount ?? '',
      payoutBankChannel: transaction.payoutBankChannel ?? '',
    });
    setEditing(true);
  };

  const saveDetails = async () => {
    setBusy(true);
    try {
      await api.post(`/api/manage/transactions/${transaction.id}`, {
        action: 'edit',
        counterpartyName: details.counterpartyName.trim() || null,
        counterpartyPhone: details.counterpartyPhone.trim() || null,
        notes: details.notes.trim() || null,
        ...(paysByTransfer
          ? {
              payoutAccount: details.payoutAccount.trim() || null,
              payoutBankChannel: details.payoutBankChannel.trim() || null,
            }
          : {}),
      });
      toast.success(t('common.saved'), transaction.reference);
      setEditing(false);
      router.refresh();
    } catch (cause) {
      toast.error(
        t('errors.title'),
        cause instanceof ApiError
          ? say(t, cause.messageKey, cause.params) || cause.message
          : t('errors.generic'),
      );
    } finally {
      setBusy(false);
    }
  };

  /*
   * How a remittance sent was paid, put right: notes that were a transfer, or
   * the reverse. The drawers move by the difference and the group is told.
   */
  const canChangeIntake =
    canEdit &&
    (transaction.type === 'REMITTANCE_OUT' || transaction.type === 'PAYPAL_OUT') &&
    (transaction.status === 'POSTED' || transaction.status === 'PENDING_TRANSFER');
  const [changingIntake, setChangingIntake] = useState(false);
  const [intakeVia, setIntakeVia] = useState<'CASH' | 'TRANSFER' | 'SPLIT'>('CASH');
  const [intakeChannel, setIntakeChannel] = useState('');
  const [intakePart, setIntakePart] = useState('');

  const openIntake = () => {
    const broker = Number(transaction.intakeBrokerAmount);
    const total = Number(transaction.fromAmount);
    setIntakeVia(broker <= 0 ? 'TRANSFER' : broker >= total ? 'CASH' : 'SPLIT');
    setIntakeChannel(transaction.intakeBankChannel ?? channels[0] ?? '');
    setIntakePart(broker > 0 && broker < total ? plainFigure(transaction.intakeBrokerAmount) : '');
    setChangingIntake(true);
  };

  const saveIntake = async () => {
    setBusy(true);
    try {
      await api.post(`/api/manage/transactions/${transaction.id}`, {
        action: 'changeIntake',
        transfer:
          intakeVia === 'CASH'
            ? '0'
            : intakeVia === 'TRANSFER'
              ? plainFigure(transaction.fromAmount)
              : intakePart.trim() || '0',
        channel: intakeVia === 'CASH' ? null : intakeChannel,
      });
      toast.success(t('common.saved'), transaction.reference);
      setChangingIntake(false);
      router.refresh();
    } catch (cause) {
      toast.error(
        t('errors.title'),
        cause instanceof ApiError
          ? say(t, cause.messageKey, cause.params) || cause.message
          : t('errors.generic'),
      );
    } finally {
      setBusy(false);
    }
  };

  const canConfirmTransfer =
    transaction.status === 'PENDING_TRANSFER' && permissions.includes('exchange.transfer.confirm');

  const confirmTransfer = async () => {
    setBusy(true);
    try {
      await api.post(`/api/manage/transactions/${transaction.id}`, { action: 'confirmTransfer' });
      toast.success(t('transactions.transferConfirmed'), transaction.reference);
      router.refresh();
    } catch (cause) {
      toast.error(
        t('errors.title'),
        cause instanceof ApiError
          ? say(t, cause.messageKey, cause.params) || cause.message
          : t('errors.generic'),
      );
    } finally {
      setBusy(false);
    }
  };

  const reverse = async () => {
    setBusy(true);
    try {
      await api.post(`/api/manage/transactions/${transaction.id}`, {
        action: 'reverse',
        reason,
      });
      toast.success(t('common.saved'), transaction.reference);
      setReversing(false);
      setReason('');
      router.refresh();
    } catch (cause) {
      toast.error(
        t('errors.title'),
        cause instanceof ApiError
          ? say(t, cause.messageKey, cause.params) || cause.message
          : t('errors.generic'),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {transaction.status === 'PENDING_TRANSFER' && (
        <Alert tone="warning" icon={<AlertTriangle />} title={t('machine.pendingTransfer')}>
          <p>{t('transactions.pendingTransfersHint')}</p>
          {canConfirmTransfer && (
            <Button
              className="mt-2"
              size="sm"
              variant="primary"
              icon={<Check />}
              loading={busy}
              onClick={() => void confirmTransfer()}
            >
              {t('transactions.confirmTransfer')}
            </Button>
          )}
        </Alert>
      )}

      {transaction.reversedBy && (
        <Alert tone="warning" icon={<AlertTriangle />} title={t('transactions.reverse')}>
          {t('transactions.reversedBy', { reference: transaction.reversedBy.reference })}{' '}
          <Link href={`/manage/transactions/${transaction.reversedBy.id}`} className="underline">
            {t('common.view')}
          </Link>
        </Alert>
      )}
      {/* Paid partly in other money, or the exchange that paid it: the other half, one tap away. */}
      {paired && (
        <Alert tone="neutral" icon={<ArrowLeftRight />}>
          {paired.type === 'EXCHANGE' && Number(paired.toAmount) === 0
            ? t('transactions.pairedFee', {
                amount: `\u2066${plainFigure(paired.fromAmount)} ${paired.fromCurrency}\u2069`,
                reference: `\u2066${paired.reference}\u2069`,
              })
            : transaction.type === 'EXCHANGE' && Number(transaction.toAmount) === 0
              ? t('transactions.pairedFeeExchange', { reference: `\u2066${paired.reference}\u2069` })
              : paired.type === 'EXCHANGE'
            ? t('transactions.pairedRemittance', {
                // Each figure kept left to right inside the Arabic sentence: 1750 ILS, never ILS 1750.
                amount: `\u2066${plainFigure(paired.fromAmount)} ${paired.fromCurrency}\u2069`,
                reference: `\u2066${paired.reference}\u2069`,
              })
            : t('transactions.pairedExchange', { reference: `\u2066${paired.reference}\u2069` })}{' '}
          <Link href={`/manage/transactions/${paired.id}`} className="underline">
            {t('common.view')}
          </Link>
        </Alert>
      )}
      {transaction.reversalOf && (
        <Alert tone="neutral">
          {t('transactions.reversalOf', { reference: transaction.reversalOf.reference })}
          {transaction.reverseReason ? ` — ${transaction.reverseReason}` : ''}
        </Alert>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader
            title={t('common.details')}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={transaction.status} />
                <Badge tone="neutral">{t(`transactions.type.${transaction.type}` as never)}</Badge>
              </div>
            }
          />
          <CardBody>
            {parts && (
              <div
                className={`mb-4 rounded-xl p-3 ring-1 ${parts.closed ? 'bg-danger-subtle/40 ring-danger/30' : 'bg-warning-subtle/40 ring-warning/30'}`}
              >
                <PartsBar amount={parts.total} paid={parts.paid} currency={parts.currency} closed={parts.closed} size="lg" />
              </div>
            )}
            {/* What the customer gave and took, which is the whole trade. */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-[var(--radius-control)] bg-surface-sunken p-3">
                <p className="text-xs text-content-secondary">{t('machine.customerPays')}</p>
                <p className="mt-1 font-mono text-xl font-semibold text-content ltr-content">
                  <Money value={transaction.fromAmount} currency={transaction.fromCurrency} />
                </p>
              </div>
              <div className="rounded-[var(--radius-control)] bg-surface-sunken p-3">
                <p className="text-xs text-content-secondary">{t('machine.customerReceives')}</p>
                <p className="mt-1 font-mono text-xl font-semibold text-content ltr-content">
                  <Money value={transaction.toAmount} currency={transaction.toCurrency} />
                </p>
              </div>
            </div>

            <dl className="mt-4 grid grid-cols-1 gap-x-6 sm:grid-cols-2">
              <DetailRow label={t('machine.rateApplied')}>
                <Rate value={transaction.rate} />
              </DetailRow>
              {/* Only when there was a transfer — otherwise it is a blank row
                  answering a question nobody asked. */}
              {transaction.payoutBankChannel && (
                <DetailRow label={t('transactions.transferredTo')}>
                  {transaction.payoutBankChannel}
                </DetailRow>
              )}
              {transaction.payoutAccount && (
                <DetailRow label={t('receive.account')}>
                  <span className="font-mono ltr-content">{transaction.payoutAccount}</span>
                </DetailRow>
              )}
              {transaction.intakeBankChannel && (
                <DetailRow label={t('withdraw.paidInto')}>
                  {transaction.intakeBankChannel}
                </DetailRow>
              )}
              {/* Paid both ways: how much came each way. */}
              {BigInt(transaction.intakeBrokerAmount) > 0n &&
                BigInt(transaction.intakeCashAmount) > 0n && (
                  <>
                    <DetailRow label={t('receipt.paidByTransfer')}>
                      <Money
                        value={transaction.intakeBrokerAmount}
                        currency={transaction.fromCurrency}
                      />
                    </DetailRow>
                    <DetailRow label={t('receipt.paidInCash')}>
                      <Money
                        value={transaction.intakeCashAmount}
                        currency={transaction.fromCurrency}
                      />
                    </DetailRow>
                  </>
                )}
              {transaction.deliveredAmount && (
                <DetailRow label={incoming ? t('remittance.sentAbroad') : t('remittance.delivered')}>
                  <Money value={transaction.deliveredAmount} currency={transaction.deliveredUnit ?? ''} />
                </DetailRow>
              )}
              {/* Where the coins went, and from which wallet. The address is
                  shown whole: a shortened one cannot be checked against
                  anything, and checking it is the only reason to print it. */}
              {transaction.payoutAddress && (
                <DetailRow label={t('withdraw.address')}>
                  <span className="break-all font-mono text-xs ltr-content">
                    {transaction.payoutAddress}
                  </span>
                </DetailRow>
              )}
              {transaction.payoutWallet && (
                <DetailRow label={t('withdraw.sendFrom')}>
                  {ln(transaction.payoutWallet, 'label')} — {transaction.payoutWallet.network}
                </DetailRow>
              )}
              {permissions.includes('exchange.margin.view') && (
                <DetailRow label={t('transactions.profit')}>
                  <Money value={transaction.profitAmount} currency={transaction.toCurrency} />
                </DetailRow>
              )}
              <DetailRow label={t('common.createdAt')}>
                <DateText value={transaction.createdAt} withTime />
              </DetailRow>
              <DetailRow label={t('transactions.createdBy')}>
                {ln(transaction.createdBy, 'fullName')}
              </DetailRow>
              {transaction.customer && (
                <DetailRow label={t('transactions.customer')}>
                  <span className="inline-flex items-center gap-1.5">
                    {ln(transaction.customer, 'fullName')}
                    {canRename && (
                      <button
                        type="button"
                        onClick={openRename}
                        title={t('transactions.renameCustomer')}
                        aria-label={t('transactions.renameCustomer')}
                        className="inline-flex size-6 items-center justify-center rounded-md text-content-tertiary hover:bg-surface-sunken hover:text-primary-text"
                      >
                        <Pencil className="size-3.5" />
                      </button>
                    )}
                  </span>
                </DetailRow>
              )}
              {transaction.recipientName && (
                <DetailRow label={t('remittance.recipient')}>
                  {transaction.recipientName}
                </DetailRow>
              )}
              {transaction.recipientPhone && (
                <DetailRow label={t('remittance.recipientPhone')}>
                  <span className="ltr-content tabular-nums">{transaction.recipientPhone}</span>
                </DetailRow>
              )}
              {transaction.recipientIdNumber && (
                <DetailRow label={t('remittance.recipientIdNumber')}>
                  <span className="ltr-content tabular-nums">{transaction.recipientIdNumber}</span>
                </DetailRow>
              )}
              {transaction.counterpartyName && (
                <DetailRow label={incoming ? t('remittance.sender') : t('transactions.counterpartyName')}>
                  {transaction.counterpartyName}
                </DetailRow>
              )}
              {transaction.counterpartyPhone && (
                <DetailRow label={t('transactions.counterpartyPhone')}>
                  <a
                    href={`tel:${transaction.counterpartyPhone}`}
                    dir="ltr"
                    className="font-mono underline ltr-content"
                  >
                    {transaction.counterpartyPhone}
                  </a>
                </DetailRow>
              )}
            </dl>

            {transaction.notes && (
              <div className="mt-4 rounded-[var(--radius-control)] bg-surface-sunken p-3">
                <p className="text-xs font-medium text-content-secondary">{t('common.notes')}</p>
                <p className="mt-1 text-sm text-content">{transaction.notes}</p>
              </div>
            )}

            {notices.length > 0 && (
              <div className="mt-4">
                <UsdtNotices dealId={transaction.id} reference={transaction.reference} notices={notices} />
              </div>
            )}

            {notices.length === 0 && transaction.chainTransaction && (
              <div className="mt-4 rounded-[var(--radius-control)] border border-border-base p-3">
                <p className="text-xs text-content-secondary">
                  {t('counter.matchedTitle')} · {transaction.chainTransaction.network}
                </p>
                <p className="mt-1 break-all font-mono text-xs text-content ltr-content">
                  {transaction.chainTransaction.txHash}
                </p>
              </div>
            )}
          </CardBody>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader title={t('common.actions')} />
            <CardBody className="space-y-2">
              {permissions.includes('exchange.receipt.print') && (
                <>
                  <Button
                    variant="secondary"
                    fullWidth
                    icon={<Printer />}
                    onClick={() => window.open(`/print/receipt/${transaction.id}`, '_blank')}
                  >
                    {t('transactions.printReceipt')}
                  </Button>
                  {/*
                    Beside the reprint, because they answer the same question —
                    somebody wants this transaction in their hand, and half the
                    time they are not in the building.
                  */}
                  <ShareButton transactionId={transaction.id} variant="secondary" size="md" />
                </>
              )}
              {tracking && <TrackLinkButton transactionId={transaction.id} />}
              {canEdit && (
                <Button variant="secondary" fullWidth icon={<Pencil />} onClick={openEditor}>
                  {t('transactions.editDetails')}
                </Button>
              )}
              {canChangeIntake && (
                <Button variant="secondary" fullWidth icon={<Landmark />} onClick={openIntake}>
                  {t('transactions.changeIntake')}
                </Button>
              )}
              {canCorrect && (
                <Button variant="secondary" fullWidth icon={<Coins />} onClick={() => setCorrecting(true)}>
                  تصحيح المبلغ والعملة
                </Button>
              )}
              {canCorrectRemittance && (
                <Button variant="secondary" fullWidth icon={<Coins />} onClick={() => setCorrecting(true)}>
                  تصحيح الحوالة
                </Button>
              )}
              {canMove && (
                <Button
                  variant="secondary"
                  fullWidth
                  icon={<UserRoundCheck />}
                  onClick={() => {
                    setTellerId(others[0]?.id ?? '');
                    setMoving(true);
                  }}
                >
                  {t('transactions.moveToTeller')}
                </Button>
              )}
              {canReverse && (
                <Button
                  variant="danger"
                  fullWidth
                  icon={<Undo2 />}
                  onClick={() => setReversing(true)}
                >
                  {t('transactions.reverse')}
                </Button>
              )}
              {!canReverse && !canEdit && !permissions.includes('exchange.receipt.print') && (
                <p className="text-sm text-content-secondary">{t('common.none')}</p>
              )}
            </CardBody>
          </Card>

          {/* --- The photos a remittance carries ------------------------- */}
          {(proofs.length > 0 || canAddProof) &&
            (isSale
              ? ([
                  ['PAYMENT', t('usdtSale.transferPhoto'), t('usdtSale.transferPhotoAttach')],
                  ['ADDRESS', t('usdtSale.addressPhoto'), t('usdtSale.addressPhotoAttach')],
                ] as const)
              : incoming
                ? ([['NOTICE', t('remittance.notice'), t('remittance.noticeAttach')]] as const)
                : ([
                  ['PAYMENT', t('remittance.proof'), t('remittance.proofAttach')],
                  ['BENEFICIARY', t('remittance.beneficiaryDetails'), t('remittance.beneficiaryAttach')],
                ] as const)
            ).map(([kind, title, attach]) => {
              const own = proofs.filter((proof) => proof.kind === kind);
              if (own.length === 0 && !canAddProof) return null;
              return (
                <Card key={kind}>
                  <CardHeader title={title} />
                  <CardBody className="space-y-3">
                    {own.length > 0 && (
                      <div className="grid grid-cols-3 gap-2">
                        {own.map((proof) => (
                          <a
                            key={proof.id}
                            href={`/api/manage/transactions/${transaction.id}/proofs/${proof.id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={`/api/manage/transactions/${transaction.id}/proofs/${proof.id}`}
                              alt={title}
                              className="aspect-square w-full rounded-lg object-cover ring-1 ring-border-subtle"
                            />
                          </a>
                        ))}
                      </div>
                    )}
                    {canAddProof && (
                      <label className="flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-[var(--radius-control)] border border-border-base px-2 text-center text-sm text-content-secondary transition-colors hover:border-primary hover:text-primary-text">
                        <Camera className="size-4 shrink-0" />
                        {addingProof ? t('common.loading') : attach}
                        <input
                          type="file"
                          accept="image/*"
                          className="sr-only"
                          disabled={addingProof}
                          onChange={(event) => {
                            void addProof(event.target.files?.[0], kind);
                            event.target.value = '';
                          }}
                        />
                      </label>
                    )}
                  </CardBody>
                </Card>
              );
            })}

          {/* --- The bank's receipt, from the bank desk; the agent's notice, from the remittance's group --- */}
          {([
            ['TRANSFER', t('bank.receipt')],
            ['DELIVERY', t('remittance.deliveryNotice')],
          ] as const).map(([kind, title]) => proofs.some((proof) => proof.kind === kind) && (
            <Card key={kind}>
              <CardHeader title={title} />
              <CardBody className="grid grid-cols-3 gap-2">
                {proofs
                  .filter((proof) => proof.kind === kind)
                  .map((proof) => (
                    <a
                      key={proof.id}
                      href={`/api/manage/transactions/${transaction.id}/proofs/${proof.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`/api/manage/transactions/${transaction.id}/proofs/${proof.id}`}
                        alt={title}
                        className="aspect-square w-full rounded-lg object-cover ring-1 ring-border-subtle"
                      />
                    </a>
                  ))}
              </CardBody>
            </Card>
          ))}

          {/* --- What it did to the drawers ------------------------------ */}
          <Card>
            <CardHeader title={t('drawers.movements')} />
            <ul className="divide-y divide-border-base">
              {transaction.movements.map((movement) => {
                const incoming = movement.direction === 'IN';
                return (
                  <li key={movement.id} className="px-4 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 text-sm text-content">
                        {incoming ? (
                          <ArrowDownLeft className="h-4 w-4 text-success-text" />
                        ) : (
                          <ArrowUpRight className="h-4 w-4 text-danger-text" />
                        )}
                        {ln(movement.drawer, 'name')}
                      </span>
                      <span
                        className={cn(
                          'font-mono text-sm ltr-content',
                          incoming ? 'text-success-text' : 'text-danger-text',
                        )}
                      >
                        {incoming ? '+' : '−'}
                        <Money value={movement.amount} />
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-content-tertiary ltr-content">
                      {t('drawers.balanceAfter')} <Money value={movement.balanceAfter} />{' '}
                      {movement.drawer.currencyCode}
                    </p>
                  </li>
                );
              })}
              {transaction.movements.length === 0 && (
                <li className="px-4 py-6 text-sm text-content-secondary">
                  {t('common.noResults')}
                </li>
              )}
            </ul>
          </Card>
        </div>
      </div>

      {/* --- Audit trail ---------------------------------------------------- */}
      {history.length > 0 && (
        <Card>
          <CardHeader title={t('audit.title')} />
          <ol className="divide-y divide-border-base">
            {history.map((entry) => (
              <li key={entry.id} className="px-4 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm text-content">{ln(entry, 'summary')}</span>
                  <span className="text-xs text-content-tertiary">
                    <DateText value={entry.at} withTime />
                  </span>
                </div>
                {entry.actorName && (
                  <p className="mt-0.5 text-xs text-content-secondary">{entry.actorName}</p>
                )}
              </li>
            ))}
          </ol>
        </Card>
      )}

      <ConfirmDialog
        open={reversing}
        onClose={() => setReversing(false)}
        onConfirm={() => void reverse()}
        title={t('transactions.reverseTitle')}
        message={t('transactions.reverseWarning')}
        confirmLabel={t('transactions.reverse')}
        cancelLabel={t('common.cancel')}
        tone="danger"
        loading={busy}
      >
        <Textarea
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder={t('transactions.reverseReason')}
          rows={3}
          required
        />
      </ConfirmDialog>

      {canCorrect && <CorrectDeal id={transaction.id} open={correcting} onClose={() => setCorrecting(false)} />}
      {canCorrectRemittance && <CorrectRemittance id={transaction.id} open={correcting} onClose={() => setCorrecting(false)} />}

      {/* --- A deal recorded on the wrong account ------------------------ */}
      <ConfirmDialog
        open={moving}
        onClose={() => setMoving(false)}
        onConfirm={() => void move()}
        title={t('transactions.moveToTeller')}
        message={t('transactions.moveHint', { reference: transaction.reference })}
        confirmLabel={t('transactions.moveConfirm')}
        cancelLabel={t('common.cancel')}
        loading={busy}
      >
        <Field label={t('transactions.moveTeller')} required>
          {(props) => (
            <Select
              {...props}
              options={others.map((teller) => ({
                value: teller.id,
                label: ln(teller, 'fullName'),
              }))}
              value={tellerId}
              onChange={(event) => setTellerId(event.target.value)}
            />
          )}
        </Field>
      </ConfirmDialog>

      {/* --- How a remittance sent was paid -------------------------------- */}
      <Dialog
        open={changingIntake}
        onClose={() => setChangingIntake(false)}
        title={t('transactions.changeIntake')}
        description={t('transactions.changeIntakeHint')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setChangingIntake(false)} disabled={busy}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" loading={busy} onClick={() => void saveIntake()}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-1 rounded-full bg-surface-sunken p-1">
            {(['CASH', 'TRANSFER', 'SPLIT'] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={intakeVia === option}
                disabled={option !== 'CASH' && channels.length === 0}
                onClick={() => setIntakeVia(option)}
                className={cn(
                  'h-9 rounded-full text-sm font-medium transition-colors disabled:opacity-40',
                  intakeVia === option
                    ? 'bg-surface text-content shadow-[var(--shadow-sm)]'
                    : 'text-content-tertiary hover:text-content-secondary',
                )}
              >
                {option === 'CASH'
                  ? t('machine.intakeCash')
                  : option === 'TRANSFER'
                    ? t('machine.intakeTransfer')
                    : t('machine.intakeSplit')}
              </button>
            ))}
          </div>
          {intakeVia !== 'CASH' && (
            <Field label={t('machine.intakeInto')}>
              {(props) => (
                <Select
                  {...props}
                  options={channels.map((entry) => ({ value: entry, label: entry }))}
                  value={intakeChannel}
                  onChange={(event) => setIntakeChannel(event.target.value)}
                />
              )}
            </Field>
          )}
          {intakeVia === 'SPLIT' && (
            <Field label={`${t('machine.intakeBankLeg')} (${transaction.fromCurrency})`}>
              {(props) => (
                <Input
                  {...props}
                  dir="ltr"
                  inputMode="decimal"
                  value={intakePart}
                  onChange={(event) => setIntakePart(event.target.value)}
                />
              )}
            </Field>
          )}
        </div>
      </Dialog>

      {/* --- The parts that never moved money ---------------------------- */}
      <Dialog
        open={renaming}
        onClose={() => setRenaming(false)}
        title={t('transactions.renameCustomer')}
        description={t('transactions.renameCustomerHint')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRenaming(false)} disabled={busy}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" loading={busy} disabled={newName.trim().length < 2} onClick={() => void saveName()}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        <Field label={t('transactions.customerName')}>
          {(props) => (
          <Input
            {...props}
            value={newName}
            autoFocus
            maxLength={200}
            onChange={(event) => setNewName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && newName.trim().length >= 2) void saveName();
            }}
          />
          )}
        </Field>
      </Dialog>

      <Dialog
        open={editing}
        onClose={() => setEditing(false)}
        title={t('transactions.editDetails')}
        description={t('transactions.editDetailsHint')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(false)} disabled={busy}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" loading={busy} onClick={() => void saveDetails()}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label={t('transactions.counterpartyName')}>
            {(props) => (
              <Input
                {...props}
                value={details.counterpartyName}
                onChange={(event) =>
                  setDetails({ ...details, counterpartyName: event.target.value })
                }
              />
            )}
          </Field>

          <Field label={t('transactions.counterpartyPhone')}>
            {(props) => (
              <Input
                {...props}
                dir="ltr"
                value={details.counterpartyPhone}
                onChange={(event) =>
                  setDetails({ ...details, counterpartyPhone: event.target.value })
                }
              />
            )}
          </Field>

          {paysByTransfer && (
            <>
              <Field label={t('transactions.payoutChannelEdit')}>
                {(props) => (
                  <Input
                    {...props}
                    value={details.payoutBankChannel}
                    onChange={(event) =>
                      setDetails({ ...details, payoutBankChannel: event.target.value })
                    }
                  />
                )}
              </Field>
              <Field label={t('transactions.payoutAccountEdit')}>
                {(props) => (
                  <Input
                    {...props}
                    dir="ltr"
                    value={details.payoutAccount}
                    onChange={(event) =>
                      setDetails({ ...details, payoutAccount: event.target.value })
                    }
                  />
                )}
              </Field>
            </>
          )}

          <Field label={t('common.notes')}>
            {(props) => (
              <Textarea
                {...props}
                rows={3}
                value={details.notes}
                onChange={(event) => setDetails({ ...details, notes: event.target.value })}
              />
            )}
          </Field>
        </div>
      </Dialog>
    </div>
  );
}

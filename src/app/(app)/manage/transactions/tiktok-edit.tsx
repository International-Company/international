'use client';

import { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { parseMoney, toDecimalString } from '@/core/money/money';
import { tiktokPayout } from '@/modules/tiktok/tiktok-message';
import { Alert, Button, Skeleton } from '@/ui/primitives';
import { Dialog, useToast } from '@/ui/overlay';
import { Field, Input, Select } from '@/ui/form';
import { cn } from '@/ui/utils';

interface Facts {
  amount: string;
  rate: string;
  payoutAmount: string;
  cashAmount: string;
  egpAmount: string | null;
  account: string;
  beneficiaryName: string;
  channel: string;
  recipient: string | null;
  channels: string[];
  recipients: string[];
  refusal: string | null;
}

type Way = 'TRANSFER' | 'CASH' | 'SPLIT';

const shown = (scaled: string | bigint, places = 2) =>
  toDecimalString(BigInt(scaled), places).replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');

const typed = (value: string): bigint | null => {
  try {
    const parsed = parseMoney(value.replace(/,/g, '').trim() || 'x');
    return parsed > 0n ? parsed : null;
  } catch {
    return null;
  }
};

/**
 * A TikTok withdrawal put right in place, by the manager: the dollars, the
 * price, how it is paid, where to and for whom. The audit log keeps both
 * versions; the groups get the edit mark and the right words.
 */
export function TiktokEdit({ id, open, onClose, onSaved }: { id: string; open: boolean; onClose: () => void; onSaved: () => void }) {
  const { t } = useLocale();
  const toast = useToast();
  const [facts, setFacts] = useState<Facts | null>(null);
  const [amount, setAmount] = useState('');
  const [rate, setRate] = useState('');
  const [way, setWay] = useState<Way>('TRANSFER');
  const [part, setPart] = useState('');
  const [channel, setChannel] = useState('');
  const [account, setAccount] = useState('');
  const [name, setName] = useState('');
  const [egp, setEgp] = useState('');
  const [recipient, setRecipient] = useState('');
  const [busy, setBusy] = useState(false);

  const failure = (cause: unknown) =>
    toast.error(t('errors.title'), cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'));

  useEffect(() => {
    if (!open) return;
    setFacts(null);
    api
      .get<Facts>(`/api/tiktok/${id}`)
      .then((read) => {
        setFacts(read);
        setAmount(shown(read.amount));
        setRate(shown(read.rate, 4));
        const payout = BigInt(read.payoutAmount);
        const cash = BigInt(read.cashAmount);
        setWay(cash >= payout && cash > 0n ? 'CASH' : cash > 0n ? 'SPLIT' : 'TRANSFER');
        setPart(cash > 0n && cash < payout ? shown(payout - cash) : '');
        setChannel(read.channel || read.channels[0] || '');
        setAccount(read.account);
        setName(read.beneficiaryName);
        setEgp(read.egpAmount ? shown(read.egpAmount) : '');
        setRecipient(read.recipient ?? read.recipients[0] ?? '');
      })
      .catch((cause) => {
        failure(cause);
        onClose();
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, id]);

  const dollars = typed(amount);
  const price = typed(rate);
  const payout = dollars && price ? tiktokPayout(dollars, price) : null;
  const sentPart = typed(part);
  const ready =
    facts &&
    !facts.refusal &&
    payout &&
    payout > 0n &&
    name.trim() &&
    (way === 'CASH' || (account.trim() && channel)) &&
    (way !== 'SPLIT' || (sentPart && sentPart < payout));

  const save = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      await api.patch(`/api/tiktok/${id}`, {
        amount: amount.replace(/,/g, '').trim(),
        rate: rate.replace(/,/g, '').trim(),
        account,
        beneficiaryName: name,
        channel: way === 'CASH' ? '' : channel,
        egpAmount: egp.replace(/,/g, '').trim() || null,
        payVia: way,
        transferPart: way === 'SPLIT' ? part.replace(/,/g, '').trim() : null,
        recipient: facts?.recipients.length ? recipient : null,
      });
      toast.success('تم تعديل سحب التيكتوك');
      onSaved();
    } catch (cause) {
      failure(cause);
    } finally {
      setBusy(false);
    }
  };

  const ways: { key: Way; label: string }[] = [
    { key: 'TRANSFER', label: 'تحويل' },
    { key: 'CASH', label: 'نقداً' },
    { key: 'SPLIT', label: 'الاثنان' },
  ];

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="تعديل سحب تيكتوك"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" onClick={() => void save()} loading={busy} disabled={!ready}>
            حفظ التعديل
          </Button>
        </>
      }
    >
      {!facts ? (
        <Skeleton className="h-56" />
      ) : facts.refusal ? (
        <Alert tone="warning">{say(t, facts.refusal) || facts.refusal}</Alert>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="المبلغ (USD)">
              {(props) => <Input {...props} dir="ltr" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />}
            </Field>
            <Field label="السعر">
              {(props) => <Input {...props} dir="ltr" inputMode="decimal" value={rate} onChange={(event) => setRate(event.target.value)} />}
            </Field>
            <Field label="الجنيه (اختياري)">
              {(props) => <Input {...props} dir="ltr" inputMode="decimal" value={egp} onChange={(event) => setEgp(event.target.value)} />}
            </Field>
          </div>

          <div className="space-y-3 rounded-xl border border-border-subtle p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold text-content">طريقة الدفع</p>
              <div className="inline-flex rounded-xl bg-surface-sunken p-1" role="tablist">
                {ways.map((option) => (
                  <button
                    key={option.key}
                    type="button"
                    role="tab"
                    aria-selected={way === option.key}
                    onClick={() => setWay(option.key)}
                    className={cn(
                      'h-8 rounded-lg px-4 text-sm font-semibold transition-all',
                      way === option.key ? 'bg-surface text-content shadow-[var(--shadow-sm)]' : 'text-content-tertiary hover:text-content-secondary',
                    )}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {way !== 'CASH' && (
                <Field label="البنك أو المحفظة">
                  {(props) => (
                    <Select
                      {...props}
                      value={channel}
                      onChange={(event) => setChannel(event.target.value)}
                      options={[...new Set([...(facts.channel ? [facts.channel] : []), ...facts.channels])].map((value) => ({ value, label: value }))}
                    />
                  )}
                </Field>
              )}
              <Field label={way === 'CASH' ? 'رقم الحساب (اختياري)' : 'رقم الحساب أو المحفظة'}>
                {(props) => <Input {...props} dir="ltr" value={account} onChange={(event) => setAccount(event.target.value)} />}
              </Field>
              {way === 'SPLIT' && (
                <Field
                  label="الجزء المحوَّل (ILS)"
                  hint={payout && sentPart ? `والباقي نقداً: ${shown(payout - sentPart)}` : 'والباقي نقداً'}
                  className="sm:col-span-2"
                >
                  {(props) => <Input {...props} dir="ltr" inputMode="decimal" value={part} onChange={(event) => setPart(event.target.value)} />}
                </Field>
              )}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="اسم المستفيد">
              {(props) => <Input {...props} value={name} onChange={(event) => setName(event.target.value)} />}
            </Field>
            {facts.recipients.length > 0 && (
              <Field label="يُرسل إلى">
                {(props) => (
                  <Select {...props} value={recipient} onChange={(event) => setRecipient(event.target.value)} options={facts.recipients.map((value) => ({ value, label: value }))} />
                )}
              </Field>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 rounded-lg border border-border-subtle bg-surface-subtle px-3 py-3 text-sm" dir="ltr">
            <span className="text-content-secondary line-through">
              {shown(facts.amount)} USD → {shown(facts.payoutAmount)} ILS
            </span>
            <ArrowLeft className="size-4 rotate-180 text-content-tertiary" />
            <span className="font-bold text-content">
              {dollars ? shown(dollars) : '—'} USD → {payout ? shown(payout) : '—'} ILS
            </span>
          </div>

          <ul className="list-disc space-y-1 ps-5 text-xs text-content-secondary">
            <li>يُعدَّل السحب نفسه، ويحفظ سجل التدقيق القيم القديمة والجديدة.</li>
            <li>يوضع على رسالته في المجموعة علامة التعديل 🤳 وردّ بالبيانات الصحيحة، وتُعدَّل نسخة قروب البنك إن أمكن وإلا يُرد عليها بالتصحيح.</li>
            <li>لا يُعدَّل بعد أن يرسل البنك تحويله.</li>
          </ul>
        </div>
      )}
    </Dialog>
  );
}

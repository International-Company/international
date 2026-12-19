'use client';

import { useCallback, useEffect, useState } from 'react';
import { Calculator, ClipboardCheck } from 'lucide-react';
import { DraftNotice, useDraft } from '@/ui/draft';
import { useLocale } from '@/i18n/provider';
import { api } from '@/lib/api-client';
import { describeFailure } from '@/lib/failure';
import { Alert, Button, Card, CardBody } from '@/ui/primitives';
import { ConfirmDialog, Dialog, useToast } from '@/ui/overlay';
import { Field, Input, MoneyInput } from '@/ui/form';
import { DateText } from '@/ui/display';
import { DenominationCounter, hasNotes } from '../../treasury/handovers/denomination-counter';
import { plain } from '../../treasury/handovers/count-record';

export interface CountCurrency {
  code: string;
  nameEn: string;
  nameAr: string;
  decimals: number;
}

interface Mine {
  onShift: boolean;
  rows: {
    id: string;
    status: 'SUBMITTED' | 'APPROVED' | 'RETURNED';
    countedAt: string;
    decisionNote: string | null;
    lines: { currency: string; counted: string }[];
  }[];
}

/**
 * The teller counts their own drawer and sends it to the manager. What it
 * should have held is never shown here: the difference is seen once approved.
 */
export function CountOwn({ currencies, onDecided }: { currencies: CountCurrency[]; onDecided: () => void }) {
  const { t, ln } = useLocale();
  const toast = useToast();
  const [mine, setMine] = useState<Mine | null>(null);
  const [open, setOpen] = useState(false);
  const [counted, setCounted] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    void api
      .get<Mine>('/api/treasury/till-requests')
      .then(setMine)
      .catch(() => undefined);
  }, []);
  useEffect(load, [load]);

  const last = mine?.rows[0];
  const waiting = last?.status === 'SUBMITTED';

  // While it waits, looked at again now and then, so the answer shows by itself.
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => {
      if (!document.hidden) load();
    }, 20_000);
    return () => {
      clearInterval(timer);
      onDecided();
    };
  }, [waiting, load, onDecided]);

  const blank = () => {
    setCounted({});
    setNote('');
  };
  const draft = useDraft({
    form: open ? 'till-count' : null,
    values: { counted, note },
    empty: !note.trim() && !Object.values(counted).some((value) => value !== ''),
    sending: busy,
    restore: (kept) => {
      setCounted(kept.counted ?? {});
      setNote(kept.note ?? '');
    },
  });

  if (!mine) return null;

  const decimalsOf = (code: string) => currencies.find((currency) => currency.code === code)?.decimals ?? 2;
  const typed = currencies.filter((currency) => (counted[currency.code] ?? '') !== '');

  const send = async () => {
    setBusy(true);
    try {
      await api.post('/api/treasury/till-requests', {
        lines: currencies.map((currency) => ({ currency: currency.code, counted: counted[currency.code] || '0' })),
        note: note.trim() || null,
      });
      toast.success(t('till.own.sent'));
      draft.clear();
      setOpen(false);
      blank();
      load();
    } catch (cause) {
      const { title, body } = describeFailure(cause, t as never);
      toast.error(title, body);
    } finally {
      setConfirming(false);
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardBody className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="font-semibold">{t('till.own.title')}</p>
            <p className="text-sm text-content-secondary">{t('till.own.hint')}</p>
          </div>
          <Button
            className="max-sm:w-full"
            icon={<ClipboardCheck />}
            disabled={waiting || mine.onShift}
            onClick={() => setOpen(true)}
          >
            {t('till.own.start')}
          </Button>
        </div>

        {mine.onShift && <Alert tone="warning">{t('errors.tillOwnShift')}</Alert>}
        {last && waiting && (
          <Alert tone="warning" title={t('till.own.waiting')}>
            <DateText value={last.countedAt} withTime />
            <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              {last.lines
                .filter((line) => line.counted !== '0')
                .map((line) => (
                  <span key={line.currency} className="font-semibold tabular-nums ltr-content">
                    {plain(line.counted, decimalsOf(line.currency))} {line.currency}
                  </span>
                ))}
            </span>
          </Alert>
        )}
        {last?.status === 'RETURNED' && (
          <Alert tone="danger" title={t('till.own.returned')}>
            {last.decisionNote ?? t('till.own.returnedHint')}
          </Alert>
        )}
      </CardBody>

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={t('till.own.title')}
        description={t('till.own.fill')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={busy}>
              {t('common.cancel')}
            </Button>
            <Button icon={<ClipboardCheck />} disabled={typed.length === 0} onClick={() => setConfirming(true)}>
              {t('till.own.send')}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <DraftNotice
            restored={draft.restored}
            onClear={() => {
              draft.clear();
              blank();
            }}
          />
          {currencies.map((currency) => (
            <div key={currency.code} className="space-y-2">
              <Field label={`${ln(currency, 'name')} (${currency.code})`}>
                {(props) => (
                  <div className="flex gap-2">
                    <MoneyInput
                      {...props}
                      value={counted[currency.code] ?? ''}
                      onValueChange={(value) =>
                        setCounted((current) => ({ ...current, [currency.code]: value.replace('-', '') }))
                      }
                      currency={currency.code}
                      decimals={currency.decimals}
                      placeholder="0"
                    />
                    {hasNotes(currency.code) && (
                      <Button
                        variant={notes === currency.code ? 'primary' : 'secondary'}
                        icon={<Calculator />}
                        aria-label={t('handover.byNotes')}
                        onClick={() => setNotes((current) => (current === currency.code ? null : currency.code))}
                      />
                    )}
                  </div>
                )}
              </Field>
              {notes === currency.code && (
                <DenominationCounter
                  currency={currency.code}
                  decimals={currency.decimals}
                  onUse={(amount) => {
                    setCounted((current) => ({ ...current, [currency.code]: amount }));
                    setNotes(null);
                  }}
                />
              )}
            </div>
          ))}
          <Field label={t('till.note')}>
            {(props) => <Input {...props} value={note} maxLength={400} onChange={(event) => setNote(event.target.value)} />}
          </Field>
        </div>
      </Dialog>

      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => void send()}
        title={t('till.own.confirmTitle')}
        message={`${typed.map((currency) => `${currency.code}: ${counted[currency.code]}`).join(' · ')}\n${t('till.own.confirmBody')}`}
        confirmLabel={t('till.own.send')}
        cancelLabel={t('common.back')}
        loading={busy}
      />
    </Card>
  );
}

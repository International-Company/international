'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, Loader2, Pencil, Plus, Send, Trash2 } from 'lucide-react';
import { api, ApiError } from '@/lib/api-client';

/** What went wrong, in the words the server gave, or a plain line. */
const why = (cause: unknown) => (cause instanceof ApiError ? cause.message : 'حاول مرة أخرى');
import { Dialog, useToast } from '@/ui/overlay';
import { Button } from '@/ui/primitives';
import { Input, Textarea } from '@/ui/form';
import { cn } from '@/ui/utils';
import { foldSearch, searchRank } from '@/modules/remit-info/world';
import { BASES, BASE_NAMES, figure, methodServes, quote, quoteText, type Base, type Direction, type Method, type Rates } from '@/modules/remit-info/remit-info';
import { Flag } from '../../counter/remit-info/flag';
import { QrCode } from '@/core/qr/qr-code';
import { encodeQr, QR_QUIET_ZONE } from '@/core/qr/encoder';
import { accountMessages, accountsInfoText, countryInfoText, usdtInfoText, type OfficeAccount, type OfficeAddress } from '@/modules/whatsapp/customer-info-text';

interface Country {
  code: string;
  nameAr: string;
  nameEn: string;
  currency: string;
  currencyAr: string;
  rates: Rates;
  methods: Method[];
  notes: string;
}

interface Info {
  countries: Country[];
  usdt: { baseCode: string; quoteCode: string; quoteName: string; channel: string; buyRate: string; sellRate: string }[];
  accounts: OfficeAccount[];
  addresses: OfficeAddress[];
  canEditAccounts: boolean;
}

type Tab = 'country' | 'usdt' | 'accounts';
const TABS: { key: Tab; label: string }[] = [
  { key: 'country', label: 'حوالة لدولة' },
  { key: 'usdt', label: 'أسعار USDT' },
  { key: 'accounts', label: 'حساباتنا' },
];

const WAYS: { key: 'BOTH' | Direction; label: string }[] = [
  { key: 'BOTH', label: 'الكل' },
  { key: 'SEND', label: 'إرسال' },
  { key: 'RECEIVE', label: 'استقبال' },
];

/**
 * The office's information, put in the reply box in a tap: a country's
 * remittance prices and ways (or what a given amount comes to), the USDT
 * prices, or where to pay. Read fresh from the system each time it opens; the
 * words land in the box to read over, never sent on their own. The accounts
 * alone can also be sent from here, as several messages: one box holds only one.
 */
export function InfoDialog({
  open,
  onClose,
  onUse,
  onSend,
}: {
  open: boolean;
  onClose: () => void;
  onUse: (text: string, image?: string) => void;
  /** Sends one message to the customer whose conversation is open; throws when it did not go. */
  onSend: (text: string, image?: string) => Promise<void>;
}) {
  const toast = useToast();
  const [info, setInfo] = useState<Info | null>(null);
  const [tab, setTab] = useState<Tab>('country');

  useEffect(() => {
    if (!open) return;
    setInfo(null);
    api
      .get<Info>('/api/inbox/info')
      .then(setInfo)
      .catch((cause) => toast.error('تعذّر تحميل المعلومات', why(cause)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return (
    <Dialog open={open} onClose={onClose} title="معلومات للعميل" description="اختر ما تريد، فيوضع في خانة الكتابة لتراجعه قبل الإرسال." size="lg">
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-1 rounded-2xl bg-surface-sunken p-1">
          {TABS.map((entry) => (
            <button
              key={entry.key}
              type="button"
              onClick={() => setTab(entry.key)}
              className={cn(
                'rounded-xl px-2 py-2 text-sm font-semibold transition-colors',
                tab === entry.key ? 'bg-surface text-content shadow-sm ring-1 ring-border-subtle' : 'text-content-secondary hover:text-content',
              )}
            >
              {entry.label}
            </button>
          ))}
        </div>
        {!info ? (
          <p className="flex items-center justify-center gap-2 py-10 text-sm text-content-tertiary">
            <Loader2 className="size-4 animate-spin" />
            جارٍ التحميل…
          </p>
        ) : tab === 'country' ? (
          <CountryTab countries={info.countries} onUse={onUse} />
        ) : tab === 'usdt' ? (
          <Preview text={usdtInfoText(info.usdt.map((rate) => ({ ...rate, buyRate: BigInt(rate.buyRate), sellRate: BigInt(rate.sellRate) })))} onUse={onUse} />
        ) : (
          <AccountsTab info={info} onChanged={(accounts) => setInfo({ ...info, accounts })} onUse={onUse} onSend={onSend} onDone={onClose} />
        )}
      </div>
    </Dialog>
  );
}

/** WhatsApp's own marks drawn as it draws them: *bold*, _italic_, ```monospace```. */
function WhatsAppText({ text }: { text: string }) {
  const parts = text.split(/(\*[^*\n]+\*|_[^_\n]+_|```[^`]+```)/g);
  return (
    <>
      {parts.map((part, index) =>
        /^\*[^*]+\*$/.test(part) ? (
          <strong key={index}>{part.slice(1, -1)}</strong>
        ) : /^_[^_]+_$/.test(part) ? (
          <em key={index} className="opacity-80">{part.slice(1, -1)}</em>
        ) : /^```[^`]+```$/.test(part) ? (
          <code key={index} dir="ltr" className="break-all font-mono text-[13px]">{part.slice(3, -3)}</code>
        ) : (
          <span key={index}>{part}</span>
        ),
      )}
    </>
  );
}

/** The words as they will go, and the button that puts them in the box. */
function Preview({ text, onUse, disabled, picture }: { text: string; onUse: (text: string) => void; disabled?: boolean; picture?: React.ReactNode }) {
  return (
    <div className="space-y-3">
      {picture && <div className="flex justify-center rounded-2xl bg-white p-3 ring-1 ring-border-subtle">{picture}</div>}
      <div className="max-h-[38vh] overflow-y-auto whitespace-pre-wrap rounded-2xl bg-[#e7fbe0] px-4 py-3 text-sm leading-relaxed text-[#111b21] ring-1 ring-black/5 dark:bg-[#144d37] dark:text-[#e9edef]">
        <WhatsAppText text={text} />
      </div>
      <Button variant="primary" className="w-full" icon={<Check />} disabled={disabled} onClick={() => onUse(text)}>
        ضعها في الرسالة
      </Button>
    </div>
  );
}

function CountryTab({ countries, onUse }: { countries: Country[]; onUse: (text: string) => void }) {
  const [query, setQuery] = useState('');
  const [code, setCode] = useState<string | null>(null);
  const [way, setWay] = useState<'BOTH' | Direction>('BOTH');
  const [amount, setAmount] = useState('');
  const [base, setBase] = useState<Base>('ILS');
  const [methodId, setMethodId] = useState<string>('');

  const found = useMemo(() => {
    const folded = foldSearch(query);
    if (!folded) return countries;
    return countries
      .map((country) => ({ country, rank: searchRank(query, country) }))
      .filter((entry) => entry.rank > 0)
      .sort((a, b) => b.rank - a.rank)
      .map((entry) => entry.country);
  }, [countries, query]);
  const country = countries.find((entry) => entry.code === code) ?? null;

  if (countries.length === 0) {
    return <p className="py-8 text-center text-sm text-content-tertiary">لا دول في «استعلام الحوالات» بعد.</p>;
  }

  if (!country) {
    return (
      <div className="space-y-2">
        <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="ابحث عن دولة أو عملة" autoFocus />
        <ul className="max-h-[42vh] divide-y divide-border-subtle overflow-y-auto rounded-2xl ring-1 ring-border-subtle">
          {found.map((entry) => (
            <li key={entry.code}>
              <button
                type="button"
                onClick={() => {
                  setCode(entry.code);
                  setMethodId('');
                  setAmount('');
                }}
                className="flex w-full items-center gap-3 px-3 py-2.5 text-start hover:bg-surface-sunken"
              >
                <Flag code={entry.code} className="h-5 w-7 shrink-0 rounded-sm" />
                <span className="min-w-0 flex-1 truncate text-sm font-semibold text-content">{entry.nameAr}</span>
                <span className="shrink-0 text-xs text-content-tertiary">
                  {entry.currencyAr} · <span dir="ltr">{entry.currency}</span>
                </span>
              </button>
            </li>
          ))}
          {found.length === 0 && <li className="px-3 py-6 text-center text-sm text-content-tertiary">لا نتائج</li>}
        </ul>
      </div>
    );
  }

  const direction: Direction = way === 'RECEIVE' ? 'RECEIVE' : 'SEND';
  const methods = country.methods.filter((method) => method.active && methodServes(method, direction));
  const method = methods.find((entry) => entry.id === methodId) ?? null;
  const typed = figure(amount);
  const calc = way !== 'BOTH' && typed !== null ? quote({ rates: country.rates, method, direction, base, amount: typed, side: direction === 'SEND' ? 'BASE' : 'LOCAL' }) : null;
  const text = calc
    ? `${quoteText(calc, country, method)}\n\n_الأسعار قابلة للتغيير — يُثبَّت السعر عند التنفيذ._`
    : countryInfoText(country, way === 'BOTH' ? ['SEND', 'RECEIVE'] : [way]);

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 rounded-2xl bg-surface-sunken px-3 py-2">
        <Flag code={country.code} className="h-6 w-8 shrink-0 rounded-sm" />
        <span className="min-w-0 flex-1 truncate font-semibold text-content">{country.nameAr}</span>
        <button type="button" onClick={() => setCode(null)} className="shrink-0 text-xs font-semibold text-primary-text hover:underline">
          دولة أخرى
        </button>
      </div>
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-surface-sunken p-1">
        {WAYS.map((entry) => (
          <button
            key={entry.key}
            type="button"
            onClick={() => {
              setWay(entry.key);
              setMethodId('');
            }}
            className={cn('rounded-lg py-1.5 text-xs font-semibold', way === entry.key ? 'bg-surface text-content shadow-sm' : 'text-content-secondary')}
          >
            {entry.label}
          </button>
        ))}
      </div>
      {way !== 'BOTH' && (
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_7rem_minmax(0,1fr)]">
          <Input
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            inputMode="decimal"
            dir="ltr"
            placeholder={direction === 'SEND' ? 'المبلغ المرسل (اختياري)' : `قيمة الحوالة بـ${country.currencyAr} (اختياري)`}
          />
          <select
            value={base}
            onChange={(event) => setBase(event.target.value as Base)}
            className="h-10 rounded-xl bg-surface px-2 text-sm ring-1 ring-border-subtle"
            aria-label="العملة"
          >
            {BASES.map((entry) => (
              <option key={entry} value={entry}>
                {BASE_NAMES[entry]}
              </option>
            ))}
          </select>
          <select
            value={methodId}
            onChange={(event) => setMethodId(event.target.value)}
            className="h-10 rounded-xl bg-surface px-2 text-sm ring-1 ring-border-subtle"
            aria-label="الطريقة"
          >
            <option value="">بدون طريقة</option>
            {methods.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {way !== 'BOTH' && typed !== null && !calc && <p className="text-xs font-semibold text-warning-text">لا سعر {BASE_NAMES[base]} لهذه الدولة في هذا الاتجاه.</p>}
      {calc && calc.warnings.length > 0 && <p className="text-xs font-semibold text-warning-text">{calc.warnings.join(' · ')}</p>}
      <Preview text={text} onUse={onUse} />
    </div>
  );
}

function AccountsTab({
  info,
  onChanged,
  onUse,
  onSend,
  onDone,
}: {
  info: Info;
  onChanged: (accounts: OfficeAccount[]) => void;
  onUse: (text: string, image?: string) => void;
  onSend: (text: string, image?: string) => Promise<void>;
  onDone: () => void;
}) {
  const toast = useToast();
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(info.accounts.map((entry) => entry.id)));
  const [editing, setEditing] = useState(false);
  // One picture goes with a WhatsApp message, so one address's code at most.
  const [qrFor, setQrFor] = useState<string | null>(null);

  // How many of the messages have gone: after a failure the rest go on from there, none twice.
  const [gone, setGone] = useState(0);
  const [sending, setSending] = useState(false);

  const toggle = (id: string) =>
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const accounts = info.accounts.filter((entry) => chosen.has(entry.id));
  const addresses = info.addresses.filter((entry) => chosen.has(entry.id));
  // An address taken off the list takes its code with it.
  const qrAddress = addresses.find((entry) => entry.id === qrFor) ?? null;
  const messages = accountMessages(accounts, addresses);
  const started = sending || gone > 0;

  const sendAll = async () => {
    if (sending) return;
    setSending(true);
    let done = gone;
    try {
      for (; done < messages.length; done++) {
        const message = messages[done]!;
        const withQr = qrAddress && message.addressId === qrAddress.id;
        await onSend(message.text, withQr ? qrJpeg(qrAddress.address) : undefined);
        setGone(done + 1);
      }
      onDone();
    } catch (cause) {
      toast.error(done > 0 ? `أُرسل ${done} من ${messages.length}، والباقي لم يُرسل` : 'لم تُرسل الرسائل', why(cause));
    } finally {
      setSending(false);
    }
  };

  if (editing) {
    return (
      <AccountsEditor
        accounts={info.accounts}
        onCancel={() => setEditing(false)}
        onSave={async (next) => {
          try {
            const saved = await api.put<OfficeAccount[]>('/api/inbox/info', { accounts: next });
            onChanged(saved);
            setChosen(new Set(saved.map((entry) => entry.id)));
            setEditing(false);
            toast.success('حُفظت الحسابات');
          } catch (cause) {
            toast.error('تعذّر الحفظ', why(cause));
          }
        }}
      />
    );
  }

  const nothing = info.accounts.length === 0 && info.addresses.length === 0;
  return (
    <div className="space-y-3">
      {/* Once some have gone the choice stands, so the rest are the rest of the same. */}
      <fieldset disabled={started} className={cn('min-w-0 space-y-3', started && 'opacity-60')}>
      {nothing ? (
        <p className="rounded-2xl bg-surface-sunken px-3 py-6 text-center text-sm text-content-tertiary">لم تُضف حسابات بعد.</p>
      ) : (
        <ul className="divide-y divide-border-subtle overflow-hidden rounded-2xl ring-1 ring-border-subtle">
          {info.accounts.map((entry) => (
            <Row key={entry.id} checked={chosen.has(entry.id)} onToggle={() => toggle(entry.id)} title={entry.title} detail={entry.details.split('\n')[0] ?? ''} />
          ))}
          {info.addresses.map((entry) => (
            <Row key={entry.id} checked={chosen.has(entry.id)} onToggle={() => toggle(entry.id)} title={`USDT — ${entry.network}`} detail={entry.address} mono />
          ))}
        </ul>
      )}
      {info.canEditAccounts && (
        <button type="button" onClick={() => setEditing(true)} className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary-text hover:underline">
          <Pencil className="size-3.5" />
          تعديل الحسابات
        </button>
      )}
      {info.addresses.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-content-secondary">إرفاق رمز QR</p>
          <div className="flex flex-wrap gap-1.5">
            {[{ id: null, label: 'بدون' }, ...info.addresses.map((entry) => ({ id: entry.id as string | null, label: entry.network }))].map((option) => (
              <button
                key={option.id ?? 'none'}
                type="button"
                onClick={() => {
                  setQrFor(option.id);
                  // Its code goes with its address: choosing one ticks it.
                  if (option.id) setChosen((current) => new Set(current).add(option.id!));
                }}
                className={cn(
                  'rounded-full px-3 py-1.5 text-xs font-semibold ring-1 transition-colors',
                  (qrAddress?.id ?? null) === option.id
                    ? 'bg-primary text-white ring-primary'
                    : 'bg-surface text-content-secondary ring-border-subtle hover:text-content',
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      )}
      </fieldset>
      {messages.length > 0 && (
        <>
          <p className="text-xs text-content-secondary">كل رقم في رسالة وحده، فينسخه العميل بضغطة مطوّلة دون أي كلام معه.</p>
          <div className="max-h-[38vh] space-y-1.5 overflow-y-auto rounded-2xl bg-surface-sunken p-3">
            {messages.map((message, index) => (
              <div
                key={index}
                className={cn(
                  'w-fit max-w-full whitespace-pre-wrap break-words rounded-xl bg-[#e7fbe0] px-3 py-2 text-sm leading-relaxed text-[#111b21] ring-1 ring-black/5 dark:bg-[#144d37] dark:text-[#e9edef]',
                  index < gone && 'opacity-50',
                )}
              >
                {qrAddress && message.addressId === qrAddress.id && (
                  <span className="mb-2 flex justify-center rounded-lg bg-white p-2">
                    <QrCode value={qrAddress.address} size={132} title={qrAddress.address} />
                  </span>
                )}
                {message.copy ? (
                  <span dir="ltr" className="block break-all font-semibold">
                    {message.text}
                  </span>
                ) : (
                  <WhatsAppText text={message.text} />
                )}
              </div>
            ))}
          </div>
          <Button variant="primary" className="w-full" icon={<Send />} loading={sending} onClick={() => void sendAll()}>
            {sending ? `جارٍ الإرسال ${gone + 1} من ${messages.length}` : gone > 0 ? `إرسال الباقي (${messages.length - gone})` : `إرسال للعميل الآن (${messages.length} رسائل)`}
          </Button>
          {!started && (
            <button
              type="button"
              onClick={() => onUse(accountsInfoText(accounts, addresses), qrAddress ? qrJpeg(qrAddress.address) : undefined)}
              className="w-full py-1 text-center text-xs font-semibold text-primary-text hover:underline"
            >
              ضعها في رسالة واحدة بدلاً من ذلك
            </button>
          )}
        </>
      )}
    </div>
  );
}

function Row({ checked, onToggle, title, detail, mono }: { checked: boolean; onToggle: () => void; title: string; detail: string; mono?: boolean }) {
  return (
    <li>
      <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-surface-sunken">
        <input type="checkbox" checked={checked} onChange={onToggle} className="size-4 shrink-0 accent-[var(--color-primary,#123a8f)]" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-content">{title}</span>
          <span dir={mono ? 'ltr' : undefined} className={cn('block truncate text-xs text-content-tertiary', mono && 'font-mono')}>
            {detail}
          </span>
        </span>
      </label>
    </li>
  );
}

function AccountsEditor({ accounts, onSave, onCancel }: { accounts: OfficeAccount[]; onSave: (accounts: OfficeAccount[]) => Promise<void>; onCancel: () => void }) {
  const [rows, setRows] = useState<OfficeAccount[]>(accounts.length ? accounts : [{ id: `a${Date.now().toString(36)}`, title: '', details: '' }]);
  const [saving, setSaving] = useState(false);
  const set = (index: number, change: Partial<OfficeAccount>) => setRows((current) => current.map((row, i) => (i === index ? { ...row, ...change } : row)));
  const ready = rows.filter((row) => row.title.trim() && row.details.trim());
  return (
    <div className="space-y-3">
      <p className="text-xs text-content-secondary">
        اكتب كل حساب كما يجب أن يصل للعميل: اسم البنك أو المحفظة، ثم الاسم ورقم الحساب أو الآيبان، كل معلومة في سطر. عناوين USDT تُؤخذ تلقائياً من عناوين الشباك.
      </p>
      {rows.map((row, index) => (
        <div key={row.id} className="space-y-2 rounded-2xl bg-surface-sunken p-3">
          <div className="flex gap-2">
            <Input value={row.title} onChange={(event) => set(index, { title: event.target.value })} placeholder="مثلاً: بنك فلسطين" maxLength={80} />
            <button
              type="button"
              aria-label="حذف"
              onClick={() => setRows((current) => current.filter((_, i) => i !== index))}
              className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl text-content-tertiary hover:bg-surface hover:text-danger-text"
            >
              <Trash2 className="size-4" />
            </button>
          </div>
          <Textarea
            value={row.details}
            onChange={(event) => set(index, { details: event.target.value })}
            placeholder={'الاسم: شركة انترنشونال\nرقم الحساب: 123456\nIBAN: PS00…'}
            rows={3}
            maxLength={600}
          />
        </div>
      ))}
      <button
        type="button"
        onClick={() => setRows((current) => [...current, { id: `a${Date.now().toString(36)}`, title: '', details: '' }])}
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary-text hover:underline"
      >
        <Plus className="size-4" />
        إضافة حساب
      </button>
      <div className="flex gap-2">
        <Button variant="ghost" className="flex-1" onClick={onCancel}>
          إلغاء
        </Button>
        <Button
          variant="primary"
          className="flex-1"
          icon={<Check />}
          loading={saving}
          onClick={async () => {
            setSaving(true);
            await onSave(ready);
            setSaving(false);
          }}
        >
          حفظ
        </Button>
      </div>
    </div>
  );
}

/**
 * An address's QR as the photo that goes with the message: black on white, a
 * wide quiet margin, nothing else on it, as the USDT counter draws it. Base64
 * JPEG, the form every photo in the reply box takes.
 */
function qrJpeg(value: string): string {
  const matrix = encodeQr(value, { level: 'Q' });
  const extent = matrix.size + QR_QUIET_ZONE * 2;
  const scale = Math.max(8, Math.ceil(720 / extent));
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = extent * scale;
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#000000';
  matrix.modules.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) context.fillRect((x + QR_QUIET_ZONE) * scale, (y + QR_QUIET_ZONE) * scale, scale, scale);
    }),
  );
  return canvas.toDataURL('image/jpeg', 0.95).split(',')[1]!;
}

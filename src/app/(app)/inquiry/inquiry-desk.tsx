'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Globe2, Loader2, MessageCircle, Pencil, Phone, Search, UserPlus, X } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError, queryString } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { toDecimalString } from '@/core/money/money';
import { Badge, Button, Card, EmptyState, Skeleton } from '@/ui/primitives';
import { DateText } from '@/ui/display';
import { Dialog, useToast } from '@/ui/overlay';
import { Field, Input, Textarea } from '@/ui/form';
import { cn } from '@/ui/utils';

/**
 * The inquiries desk.
 *
 * One box answers what a customer asks: type a name, a phone, an account or a
 * deal's number, and see whether it was recorded, whether its transfer went
 * and when, whether the agent confirmed the notice. States only, never a sum.
 * Beside it, the office's prices to quote, and the customer's file.
 */

type State = 'DONE' | 'WAITING' | 'SENT' | 'CANCELLED' | 'CORRECTED';

interface Deal {
  kind: 'deal' | 'tiktok';
  id: string;
  reference: string | null;
  type: string;
  state: State;
  name: string | null;
  account: string | null;
  channel: string | null;
  createdAt: string;
  sentAt: string | null;
  sentBy: string | null;
}

interface Notice {
  id: string;
  direction: string;
  network: string;
  status: string;
  customerName: string | null;
  beneficiaryName: string | null;
  destination: string | null;
  country: string | null;
  paid: boolean;
  toldAt: string | null;
  createdAt: string;
  decidedAt: string | null;
}

interface Found {
  customers: { id: string; code: string; name: string; phone: string | null }[];
  deals: Deal[];
  notices: Notice[];
}

interface Price {
  baseCode: string;
  quoteCode: string;
  baseName: string;
  buyRate: string;
  sellRate: string;
  since: string;
}

interface CustomerFile {
  id: string;
  code: string;
  fullNameAr: string;
  fullNameEn: string;
  phone: string | null;
  altPhone: string | null;
  city: string | null;
  notes: string | null;
  isBlocked: boolean;
  createdAt: string;
  deals: Deal[];
}

const STATE: Record<State, { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' | 'primary' }> = {
  DONE: { label: 'تمت', tone: 'success' },
  WAITING: { label: 'بانتظار التحويل', tone: 'warning' },
  SENT: { label: 'أُرسل التحويل', tone: 'primary' },
  CANCELLED: { label: 'ملغاة', tone: 'danger' },
  CORRECTED: { label: 'صُحّحت بحركة أخرى', tone: 'neutral' },
};

const NOTICE: Record<string, { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' | 'primary' }> = {
  NEW: { label: 'جديد — لم يُرسل للوكيل', tone: 'neutral' },
  CHECKING: { label: 'بانتظار تشييك الوكيل', tone: 'warning' },
  CONFIRMED: { label: 'أكّده الوكيل', tone: 'success' },
  REJECTED: { label: 'رفضه الوكيل', tone: 'danger' },
  PAID: { label: 'صُرفت', tone: 'success' },
  DISMISSED: { label: 'مهملة', tone: 'neutral' },
};

const NETWORK: Record<string, string> = {
  WESTERN: 'ويسترن يونيون',
  MONEYGRAM: 'موني جرام',
  PAYPAL: 'باي بال',
  RIA: 'ريا',
  USDT: 'USDT',
  BANK: 'بنك',
  OTHER: 'أخرى',
};

const price = (scaled: string) => toDecimalString(BigInt(scaled), 4).replace(/\.?0+$/, '');

export function InquiryDesk({
  initialQuery,
  initialCustomer,
  canWhatsapp,
  canCreate,
  canEdit,
}: {
  initialQuery: string;
  initialCustomer: string | null;
  canWhatsapp: boolean;
  canCreate: boolean;
  canEdit: boolean;
}) {
  const { t } = useLocale();
  const toast = useToast();
  const [typed, setTyped] = useState(initialQuery);
  const [term, setTerm] = useState(initialQuery.trim());
  const [found, setFound] = useState<Found | null>(null);
  const [loading, setLoading] = useState(false);
  const [prices, setPrices] = useState<Price[] | null>(null);
  const [customer, setCustomer] = useState<string | null>(initialCustomer);
  const [creating, setCreating] = useState(false);
  const asked = useRef(0);
  const box = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api.get<Price[]>('/api/inquiry/prices').then(setPrices, () => setPrices([]));
    box.current?.focus();
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setTerm(typed.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [typed]);

  const find = useCallback(async (q: string) => {
    const ticket = ++asked.current;
    if (q.length < 2) {
      setFound(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const result = await api.get<Found>(`/api/inquiry${queryString({ q })}`);
      if (ticket === asked.current) setFound(result);
    } catch (cause) {
      if (ticket === asked.current) toast.error(t('errors.title'), cause instanceof ApiError ? cause.message : t('errors.generic'));
    } finally {
      if (ticket === asked.current) setLoading(false);
    }
  }, [t, toast]);

  useEffect(() => {
    void find(term);
  }, [term, find]);

  const searching = term.length >= 2;
  const nothing = found && found.customers.length === 0 && found.deals.length === 0 && found.notices.length === 0;

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div>
        <h1 className="text-xl font-bold text-content">مكتب الاستعلامات</h1>
        <p className="mt-0.5 text-sm text-content-secondary">ابحث عن زبون أو حوالة أو تحويل لتعرف حالتها، وانظر أسعار المكتب.</p>
      </div>

      {/* --- One box for every question --- */}
      <div className="relative">
        <Search className="pointer-events-none absolute start-4 top-1/2 size-5 -translate-y-1/2 text-content-tertiary" />
        <input
          ref={box}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          placeholder="اسم، رقم هاتف، رقم حساب، أو رقم حركة…"
          aria-label="بحث"
          className="h-14 w-full rounded-2xl border border-border-base bg-surface ps-12 pe-12 text-base text-content shadow-[var(--shadow-sm)] outline-none transition focus:border-primary focus:ring-4 focus:ring-primary/10"
        />
        {loading ? (
          <Loader2 className="absolute end-4 top-1/2 size-5 -translate-y-1/2 animate-spin text-content-tertiary" />
        ) : (
          typed && (
            <button type="button" onClick={() => setTyped('')} aria-label={t('common.clear')} className="absolute end-3 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-content-tertiary hover:bg-surface-sunken hover:text-content">
              <X className="size-4" />
            </button>
          )
        )}
      </div>

      {!searching ? (
        <div className="grid gap-4 lg:grid-cols-3">
          {/* --- The office's prices --- */}
          <Card className="p-4 lg:col-span-2">
            <div className="mb-3 flex items-baseline justify-between gap-2">
              <h2 className="text-sm font-bold text-content">أسعار المكتب الآن</h2>
              <span className="text-xs text-content-tertiary">نشتري · نبيع</span>
            </div>
            {!prices ? (
              <Skeleton className="h-32" />
            ) : prices.length === 0 ? (
              <p className="text-sm text-content-tertiary">لا أسعار منشورة.</p>
            ) : (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {prices.map((row) => (
                  <div key={`${row.baseCode}-${row.quoteCode}`} className="rounded-xl bg-surface-sunken px-3 py-2.5">
                    <p className="text-xs font-semibold text-content-secondary">
                      {row.baseName} <span className="ltr-content text-content-tertiary">{row.baseCode}/{row.quoteCode}</span>
                    </p>
                    <div className="mt-1 flex items-baseline justify-between gap-2 tabular-nums" dir="ltr">
                      <span className="text-base font-bold text-success-text">{price(row.buyRate)}</span>
                      <span className="text-base font-bold text-danger-text">{price(row.sellRate)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* --- Where else the desk works --- */}
          <div className="space-y-2">
            <Link href="/counter/remit-info" className="flex items-center gap-3 rounded-2xl bg-surface p-4 ring-1 ring-border-subtle transition hover:ring-primary/40">
              <Globe2 className="size-5 text-primary-text" />
              <span>
                <span className="block text-sm font-bold text-content">استعلام الحوالات</span>
                <span className="block text-xs text-content-tertiary">أسعار كل دولة وطرقها والحاسبة</span>
              </span>
            </Link>
            {canWhatsapp && (
              <Link href="/manage/inbox" className="flex items-center gap-3 rounded-2xl bg-surface p-4 ring-1 ring-border-subtle transition hover:ring-primary/40">
                <MessageCircle className="size-5 text-success-text" />
                <span>
                  <span className="block text-sm font-bold text-content">واتساب العملاء</span>
                  <span className="block text-xs text-content-tertiary">الرد على رسائل العملاء</span>
                </span>
              </Link>
            )}
            {canCreate && (
              <button type="button" onClick={() => setCreating(true)} className="flex w-full items-center gap-3 rounded-2xl bg-surface p-4 text-start ring-1 ring-border-subtle transition hover:ring-primary/40">
                <UserPlus className="size-5 text-content-secondary" />
                <span>
                  <span className="block text-sm font-bold text-content">عميل جديد</span>
                  <span className="block text-xs text-content-tertiary">فتح ملف لزبون</span>
                </span>
              </button>
            )}
          </div>
        </div>
      ) : nothing ? (
        <Card>
          <EmptyState
            icon={<Search />}
            title="لا نتائج"
            description="جرّب جزءاً من الاسم، أو آخر أرقام الهاتف أو الحساب."
            action={canCreate ? <Button variant="secondary" icon={<UserPlus />} onClick={() => setCreating(true)}>عميل جديد</Button> : undefined}
          />
        </Card>
      ) : !found ? (
        <Skeleton className="h-48" />
      ) : (
        <div className="space-y-5">
          {found.customers.length > 0 && (
            <section>
              <h2 className="mb-2 text-xs font-bold text-content-tertiary">العملاء</h2>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {found.customers.map((row) => (
                  <button key={row.id} type="button" onClick={() => setCustomer(row.id)} className="flex items-center gap-3 rounded-xl bg-surface p-3 text-start ring-1 ring-border-subtle transition hover:ring-primary/40">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-sm font-bold text-primary-text">{row.name.trim().charAt(0)}</span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-content">{row.name}</span>
                      <span className="block truncate text-xs text-content-tertiary ltr-content text-start">{[row.code, row.phone].filter(Boolean).join(' · ')}</span>
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {found.deals.length > 0 && (
            <section>
              <h2 className="mb-2 text-xs font-bold text-content-tertiary">الحركات والتحويلات</h2>
              <Card className="overflow-hidden">
                <ul className="divide-y divide-border-subtle">
                  {found.deals.map((deal) => (
                    <DealRow key={`${deal.kind}-${deal.id}`} deal={deal} />
                  ))}
                </ul>
              </Card>
            </section>
          )}

          {found.notices.length > 0 && (
            <section>
              <h2 className="mb-2 text-xs font-bold text-content-tertiary">إشعارات الحوالات من واتساب</h2>
              <Card className="overflow-hidden">
                <ul className="divide-y divide-border-subtle">
                  {found.notices.map((notice) => {
                    const state = NOTICE[notice.status] ?? { label: notice.status, tone: 'neutral' as const };
                    return (
                      <li key={notice.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-1.5">
                            <Badge tone="neutral">{notice.direction === 'OUT' ? 'حوالة صادرة' : 'حوالة واردة'}</Badge>
                            <span className="truncate text-sm font-semibold text-content">{notice.customerName || notice.beneficiaryName || '—'}</span>
                          </span>
                          <span className="mt-0.5 block truncate text-xs text-content-tertiary">
                            {[NETWORK[notice.network] ?? notice.network, notice.destination || notice.country, notice.beneficiaryName && notice.customerName ? `المستفيد: ${notice.beneficiaryName}` : null].filter(Boolean).join(' · ')}
                          </span>
                        </span>
                        <span className="flex flex-col items-end gap-1">
                          <span className="flex flex-wrap justify-end gap-1">
                            <Badge tone={state.tone} dot>{state.label}</Badge>
                            {notice.paid && <Badge tone="success">سُجّلت حركتها</Badge>}
                            {notice.toldAt && <Badge tone="primary">أُبلغ الزبون</Badge>}
                          </span>
                          <span className="text-xs text-content-tertiary">
                            <DateText value={notice.createdAt} withTime />
                          </span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            </section>
          )}
        </div>
      )}

      {customer && <CustomerCard id={customer} onClose={() => setCustomer(null)} canEdit={canEdit} />}
      {creating && (
        <NewCustomer
          name={/\d/.test(typed) ? '' : typed.trim()}
          phone={/^[\d\s+\-]+$/.test(typed.trim()) ? typed.trim() : ''}
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            setCustomer(id);
          }}
        />
      )}
    </div>
  );
}

function DealRow({ deal }: { deal: Deal }) {
  const { t } = useLocale();
  const state = STATE[deal.state];
  const kind = deal.kind === 'tiktok' ? 'سحب تيكتوك' : t(`transactions.type.${deal.type}` as never);
  return (
    <li className={cn('flex flex-wrap items-center gap-3 px-4 py-3', deal.state === 'CANCELLED' && 'opacity-60')}>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5">
          <Badge tone="neutral">{kind}</Badge>
          <span className="truncate text-sm font-semibold text-content">{deal.name ?? '—'}</span>
        </span>
        <span className="mt-0.5 block truncate text-xs text-content-tertiary">
          {[deal.reference, deal.channel, deal.account].filter(Boolean).join(' · ')}
        </span>
      </span>
      <span className="flex flex-col items-end gap-1 text-end">
        <Badge tone={state.tone} dot>{state.label}</Badge>
        <span className="text-xs text-content-tertiary">
          {deal.sentAt ? (
            <>
              أُرسل <DateText value={deal.sentAt} withTime />
              {deal.sentBy ? ` · ${deal.sentBy}` : ''}
            </>
          ) : (
            <>
              سُجّلت <DateText value={deal.createdAt} withTime />
            </>
          )}
        </span>
      </span>
    </li>
  );
}

/** The customer's file: who they are, how their dealings stand, and their details to put right. */
function CustomerCard({ id, onClose, canEdit }: { id: string; onClose: () => void; canEdit: boolean }) {
  const { t } = useLocale();
  const toast = useToast();
  const [file, setFile] = useState<CustomerFile | null>(null);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ fullNameAr: '', fullNameEn: '', phone: '', altPhone: '', notes: '' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api.get<CustomerFile>(`/api/inquiry/customers/${id}`).then(
      (read) => {
        setFile(read);
        setForm({ fullNameAr: read.fullNameAr, fullNameEn: read.fullNameEn, phone: read.phone ?? '', altPhone: read.altPhone ?? '', notes: read.notes ?? '' });
      },
      (cause) => {
        toast.error(t('errors.title'), cause instanceof ApiError ? cause.message : t('errors.generic'));
        onClose();
      },
    );
  }, [id, onClose, t, toast]);

  useEffect(() => load(), [load]);

  const save = async () => {
    setBusy(true);
    try {
      await api.patch(`/api/customers/${id}`, {
        fullNameAr: form.fullNameAr.trim(),
        fullNameEn: form.fullNameEn.trim() || form.fullNameAr.trim(),
        phone: form.phone.trim() || null,
        altPhone: form.altPhone.trim() || null,
        notes: form.notes.trim() || null,
      });
      toast.success('حُفظ ملف العميل');
      setEditing(false);
      load();
    } catch (cause) {
      toast.error(t('errors.title'), cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={file ? file.fullNameAr || file.fullNameEn : 'ملف العميل'}
      description={file ? <span className="ltr-content">{file.code}</span> : undefined}
      footer={
        editing ? (
          <>
            <Button variant="secondary" onClick={() => setEditing(false)}>{t('common.cancel')}</Button>
            <Button variant="primary" loading={busy} disabled={form.fullNameAr.trim().length < 2} onClick={() => void save()}>{t('common.save')}</Button>
          </>
        ) : (
          <>
            {canEdit && file && (
              <Button variant="secondary" icon={<Pencil />} onClick={() => setEditing(true)} className="me-auto">
                {t('common.edit')}
              </Button>
            )}
            <Button variant="secondary" onClick={onClose}>{t('common.close')}</Button>
          </>
        )
      }
    >
      {!file ? (
        <Skeleton className="h-48" />
      ) : editing ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="الاسم بالعربية">{(props) => <Input {...props} value={form.fullNameAr} onChange={(event) => setForm({ ...form, fullNameAr: event.target.value })} />}</Field>
          <Field label="الاسم بالإنجليزية">{(props) => <Input {...props} dir="ltr" value={form.fullNameEn} onChange={(event) => setForm({ ...form, fullNameEn: event.target.value })} />}</Field>
          <Field label="الهاتف">{(props) => <Input {...props} dir="ltr" inputMode="tel" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} />}</Field>
          <Field label="هاتف آخر">{(props) => <Input {...props} dir="ltr" inputMode="tel" value={form.altPhone} onChange={(event) => setForm({ ...form, altPhone: event.target.value })} />}</Field>
          <Field label="ملاحظات" className="sm:col-span-2">{(props) => <Textarea {...props} rows={3} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} />}</Field>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {file.phone && (
              <a href={`tel:${file.phone}`} className="inline-flex items-center gap-1.5 rounded-full bg-surface-sunken px-3 py-1.5 text-sm ltr-content">
                <Phone className="size-3.5" /> {file.phone}
              </a>
            )}
            {file.altPhone && (
              <a href={`tel:${file.altPhone}`} className="inline-flex items-center gap-1.5 rounded-full bg-surface-sunken px-3 py-1.5 text-sm ltr-content">
                <Phone className="size-3.5" /> {file.altPhone}
              </a>
            )}
            {file.isBlocked && <Badge tone="danger">محظور</Badge>}
            <span className="inline-flex items-center rounded-full bg-surface-sunken px-3 py-1.5 text-xs text-content-secondary">
              عميل منذ&nbsp;<DateText value={file.createdAt} />
            </span>
          </div>
          {file.notes && <p className="whitespace-pre-wrap rounded-xl bg-warning-subtle/50 px-3 py-2 text-sm text-content">{file.notes}</p>}
          <div>
            <h3 className="mb-2 text-xs font-bold text-content-tertiary">حركاته</h3>
            {file.deals.length === 0 ? (
              <p className="text-sm text-content-tertiary">لا حركات مسجّلة باسمه.</p>
            ) : (
              <ul className="-mx-5 divide-y divide-border-subtle border-y border-border-subtle">
                {file.deals.map((deal) => (
                  <DealRow key={deal.id} deal={deal} />
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}

function NewCustomer({ name, phone, onClose, onCreated }: { name: string; phone: string; onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useLocale();
  const toast = useToast();
  const [form, setForm] = useState({ fullNameAr: name, fullNameEn: '', phone, notes: '' });
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      const made = await api.post<{ id: string }>('/api/customers', {
        fullNameAr: form.fullNameAr.trim(),
        fullNameEn: form.fullNameEn.trim() || form.fullNameAr.trim(),
        phone: form.phone.trim() || null,
        notes: form.notes.trim() || null,
      });
      toast.success('فُتح ملف العميل');
      onCreated(made.id);
    } catch (cause) {
      toast.error(t('errors.title'), cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="عميل جديد"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" loading={busy} disabled={form.fullNameAr.trim().length < 2} onClick={() => void save()}>فتح الملف</Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="الاسم بالعربية">{(props) => <Input {...props} autoFocus value={form.fullNameAr} onChange={(event) => setForm({ ...form, fullNameAr: event.target.value })} />}</Field>
        <Field label="الاسم بالإنجليزية (اختياري)">{(props) => <Input {...props} dir="ltr" value={form.fullNameEn} onChange={(event) => setForm({ ...form, fullNameEn: event.target.value })} />}</Field>
        <Field label="الهاتف" className="sm:col-span-2">{(props) => <Input {...props} dir="ltr" inputMode="tel" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} />}</Field>
        <Field label="ملاحظات" className="sm:col-span-2">{(props) => <Textarea {...props} rows={3} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} />}</Field>
      </div>
    </Dialog>
  );
}

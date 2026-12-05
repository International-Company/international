'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { Button } from '@/ui/primitives';
import { ConfirmDialog, Dialog, useToast } from '@/ui/overlay';
import { cn } from '@/ui/utils';

interface Link {
  chat: string;
  name: string;
  dailyAt: string | null;
}

interface SentRow {
  id: string;
  kind: 'DAILY' | 'MANUAL';
  periodFrom: string;
  periodTo: string;
  closing: string;
  sentByName: string | null;
  createdAt: string;
  text: string;
  replacedAt: string | null;
}

/** A day in Palestine, «YYYY-MM-DD», some days from today. */
function dayOf(offset = 0): string {
  const at = new Date(Date.now() + offset * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hebron' }).format(at);
}

function monthStart(): string {
  return `${dayOf().slice(0, 8)}01`;
}

const PRESETS = [
  { key: 'today', label: 'اليوم', range: () => [dayOf(), dayOf()] },
  { key: 'yesterday', label: 'أمس', range: () => [dayOf(-1), dayOf(-1)] },
  { key: 'week', label: 'آخر 7 أيام', range: () => [dayOf(-6), dayOf()] },
  { key: 'month', label: 'هذا الشهر', range: () => [monthStart(), dayOf()] },
] as const;

const when = (iso: string) =>
  new Intl.DateTimeFormat('ar-u-nu-latn', { timeZone: 'Asia/Hebron', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

/**
 * A wallet's group and its statements, under the wallet's card: which group
 * it is linked to and when the daily statement goes, a button to link it, and
 * one to read a statement for any days and send it there.
 */
export function WalletStatementBar({ walletId, walletName }: { walletId: string; walletName: string }) {
  const { t } = useLocale();
  const toast = useToast();
  const [link, setLink] = useState<Link | null | undefined>(undefined);
  const [sent, setSent] = useState<SentRow[]>([]);
  const [linking, setLinking] = useState(false);
  const [statement, setStatement] = useState(false);

  const failure = useCallback(
    (cause: unknown) =>
      toast.error(t('errors.title'), cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic')),
    [toast, t],
  );

  const load = useCallback(() => {
    api
      .get<{ link: Link | null; sent: SentRow[] }>(`/api/ewallets/${walletId}/statement`)
      .then((data) => {
        setLink(data.link);
        setSent(data.sent);
      })
      .catch(() => setLink(null));
  }, [walletId]);

  useEffect(load, [load]);

  return (
    <div className="space-y-2 border-t border-border-subtle pt-3">
      <div className="flex items-center justify-between gap-2 text-xs">
        {link === undefined ? (
          <span className="text-content-tertiary">…</span>
        ) : link ? (
          <span className="min-w-0 truncate text-content-secondary" title={link.name}>
            المجموعة: <b className="text-content">{link.name || 'مجموعة'}</b>
            {link.dailyAt ? <span className="text-content-tertiary"> · مطابقة يومية {link.dailyAt}</span> : null}
          </span>
        ) : (
          <span className="text-content-tertiary">غير مربوطة بمجموعة</span>
        )}
        <button type="button" onClick={() => setLinking(true)} className="shrink-0 font-semibold text-primary-text hover:underline">
          {link ? 'تعديل الربط' : 'ربط مجموعة'}
        </button>
      </div>
      <Button size="sm" variant="secondary" fullWidth disabled={!link} onClick={() => setStatement(true)}>
        المطابقة
      </Button>

      {linking && (
        <LinkDialog
          walletId={walletId}
          walletName={walletName}
          current={link ?? null}
          onClose={() => setLinking(false)}
          onSaved={() => {
            setLinking(false);
            load();
          }}
          onFailure={failure}
        />
      )}
      {statement && link && (
        <StatementDialog
          walletId={walletId}
          link={link}
          sent={sent}
          onClose={() => setStatement(false)}
          onSent={load}
          onFailure={failure}
        />
      )}
    </div>
  );
}

function LinkDialog({
  walletId,
  walletName,
  current,
  onClose,
  onSaved,
  onFailure,
}: {
  walletId: string;
  walletName: string;
  current: Link | null;
  onClose: () => void;
  onSaved: () => void;
  onFailure: (cause: unknown) => void;
}) {
  const toast = useToast();
  const [groups, setGroups] = useState<{ chat: string; name: string }[] | null>(null);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<{ chat: string; name: string } | null>(current ? { chat: current.chat, name: current.name } : null);
  const [daily, setDaily] = useState(Boolean(current?.dailyAt ?? true));
  const [time, setTime] = useState(current?.dailyAt ?? '23:00');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .get<{ chat: string; name: string }[]>('/api/ewallets/groups')
      .then((list) => {
        setGroups(list);
        // The group named as the wallet is, offered first when nothing is chosen yet.
        if (!current) {
          const named = list.find((group) => group.name.trim() === walletName.trim());
          if (named) setChosen(named);
        }
      })
      .catch((cause) => {
        setGroups([]);
        onFailure(cause);
      });
  }, [current, walletName, onFailure]);

  const shown = useMemo(() => {
    const wanted = query.trim();
    return (groups ?? []).filter((group) => !wanted || group.name.includes(wanted)).slice(0, 200);
  }, [groups, query]);

  const save = async (chat: string | null) => {
    setBusy(true);
    try {
      await api.post(`/api/ewallets/${walletId}/statement`, {
        action: 'link',
        chat,
        name: chosen?.name ?? null,
        dailyAt: daily ? time : null,
      });
      toast.success(chat ? 'رُبطت المحفظة بالمجموعة' : 'أُلغي الربط');
      onSaved();
    } catch (cause) {
      onFailure(cause);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={`ربط ${walletName} بمجموعة`}
      description="اختر مجموعة على الرقم الرئيسي. تُرسل إليها مطابقة المحفظة: الرصيد المتبقي، والتغذية، وكل حركة بحسابها واسمها ومبلغها."
      size="lg"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          {current ? (
            <Button variant="ghost" size="sm" loading={busy} onClick={() => void save(null)}>
              إلغاء الربط
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>
              إلغاء
            </Button>
            <Button variant="primary" loading={busy} disabled={!chosen} onClick={() => void save(chosen!.chat)}>
              حفظ
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="space-y-2">
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="ابحث باسم المجموعة"
            className="h-10 w-full rounded-lg border border-border-base bg-surface px-3 text-sm text-content outline-none focus:border-primary"
          />
          <div className="max-h-64 divide-y divide-border-subtle overflow-y-auto rounded-lg border border-border-subtle">
            {groups === null ? (
              <div className="p-4 text-center text-sm text-content-tertiary">جارٍ قراءة المجموعات…</div>
            ) : shown.length === 0 ? (
              <div className="p-4 text-center text-sm text-content-tertiary">لا مجموعات. تأكد أن الرقم الرئيسي عضو في المجموعة.</div>
            ) : (
              shown.map((group) => (
                <button
                  key={group.chat}
                  type="button"
                  onClick={() => setChosen(group)}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 px-3 py-2.5 text-start text-sm transition-colors',
                    chosen?.chat === group.chat ? 'bg-primary-subtle font-semibold text-primary-text' : 'text-content hover:bg-surface-hover',
                  )}
                >
                  <span className="truncate">{group.name}</span>
                  {chosen?.chat === group.chat && <span className="text-xs">✓</span>}
                </button>
              ))
            )}
          </div>
        </div>

        <div className="rounded-lg border border-border-subtle p-3">
          <label className="flex items-center gap-2 text-sm text-content">
            <input type="checkbox" checked={daily} onChange={(event) => setDaily(event.target.checked)} className="size-4" />
            إرسال مطابقة يومية تلقائياً
          </label>
          {daily && (
            <div className="mt-2 flex items-center gap-2 text-sm text-content-secondary">
              الساعة
              <input
                type="time"
                value={time}
                onChange={(event) => setTime(event.target.value)}
                className="h-9 rounded-md border border-border-base bg-surface px-2 text-content"
              />
              <span className="text-xs text-content-tertiary">بتوقيت فلسطين، لحركات اليوم كاملة حتى تلك الساعة</span>
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}

function StatementDialog({
  walletId,
  link,
  sent,
  onClose,
  onSent,
  onFailure,
}: {
  walletId: string;
  link: Link;
  sent: SentRow[];
  onClose: () => void;
  onSent: () => void;
  onFailure: (cause: unknown) => void;
}) {
  const toast = useToast();
  const [range, setRange] = useState<[string, string]>([dayOf(), dayOf()]);
  const [preview, setPreview] = useState<string[] | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [opened, setOpened] = useState<string | null>(null);
  const [replacing, setReplacing] = useState<SentRow | null>(null);

  /** The old one taken back from the group, a corrected one for the same days sent in its place. */
  const replace = async () => {
    if (!replacing) return;
    setSending(true);
    try {
      const result = await api.post<{ sent: number; taken: number; of: number }>(`/api/ewallets/${walletId}/statement`, {
        action: 'replace',
        statementId: replacing.id,
      });
      toast.success(
        'أُرسلت المطابقة المصحّحة',
        result.of === 0
          ? 'المطابقة القديمة أُرسلت قبل هذا التحديث، فاحذفها يدوياً من المجموعة'
          : result.taken === result.of
            ? 'وحُذفت القديمة من المجموعة'
            : 'تعذّر حذف القديمة من المجموعة (مضى عليها وقت طويل) — احذفها يدوياً',
      );
      setReplacing(null);
      onSent();
      onClose();
    } catch (cause) {
      onFailure(cause);
    } finally {
      setSending(false);
    }
  };

  useEffect(() => {
    setPreview(null);
    api
      .post<{ messages: string[] }>(`/api/ewallets/${walletId}/statement`, { action: 'preview', from: range[0], to: range[1] })
      .then((data) => setPreview(data.messages))
      .catch((cause) => {
        setPreview([]);
        onFailure(cause);
      });
  }, [walletId, range, onFailure]);

  const send = async () => {
    setSending(true);
    try {
      const result = await api.post<{ sent: number }>(`/api/ewallets/${walletId}/statement`, { action: 'send', from: range[0], to: range[1] });
      toast.success(`أُرسلت المطابقة إلى ${link.name || 'المجموعة'}`, result.sent > 1 ? `في ${result.sent} رسائل` : undefined);
      setConfirming(false);
      onSent();
      onClose();
    } catch (cause) {
      onFailure(cause);
    } finally {
      setSending(false);
    }
  };

  const preset = PRESETS.find((entry) => {
    const [from, to] = entry.range();
    return from === range[0] && to === range[1];
  })?.key;

  return (
    <Dialog
      open
      onClose={onClose}
      title="مطابقة المحفظة"
      description={`تُرسل إلى ${link.name || 'المجموعة'}`}
      size="lg"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            إغلاق
          </Button>
          <Button variant="primary" disabled={!preview || preview.length === 0} onClick={() => setConfirming(true)}>
            إرسال للمجموعة
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          {PRESETS.map((entry) => (
            <button
              key={entry.key}
              type="button"
              onClick={() => setRange(entry.range() as [string, string])}
              className={cn(
                'h-8 rounded-full px-3 text-xs font-semibold ring-1 transition-colors',
                preset === entry.key ? 'bg-content text-surface ring-content' : 'bg-surface text-content-secondary ring-border-base hover:bg-surface-hover',
              )}
            >
              {entry.label}
            </button>
          ))}
          <span className="ms-auto flex items-center gap-1.5 text-xs text-content-secondary">
            من
            <input type="date" value={range[0]} max={range[1]} onChange={(event) => event.target.value && setRange([event.target.value, range[1]])} className="h-8 rounded-md border border-border-base bg-surface px-2 text-content" />
            إلى
            <input type="date" value={range[1]} min={range[0]} max={dayOf()} onChange={(event) => event.target.value && setRange([range[0], event.target.value])} className="h-8 rounded-md border border-border-base bg-surface px-2 text-content" />
          </span>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-semibold text-content-secondary">كما ستصل في واتساب:</p>
          {preview === null ? (
            <div className="rounded-lg bg-surface-sunken p-6 text-center text-sm text-content-tertiary">جارٍ تجهيز المطابقة…</div>
          ) : (
            preview.map((message, index) => (
              <pre key={index} dir="rtl" className="max-h-80 overflow-y-auto whitespace-pre-wrap rounded-lg bg-[#e7fbe4] p-3 font-sans text-[13px] leading-relaxed text-[#111b21] ring-1 ring-black/5 dark:bg-[#144d37] dark:text-[#e9edef]">
                {message.replace(/\*/g, '')}
              </pre>
            ))
          )}
        </div>

        {sent.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-content-secondary">أُرسل سابقاً</p>
            <ul className="divide-y divide-border-subtle rounded-lg border border-border-subtle text-xs">
              {sent.slice(0, 8).map((row) => (
                <li key={row.id}>
                  <div className="flex items-center justify-between gap-2 px-3 py-2">
                    <button type="button" onClick={() => setOpened(opened === row.id ? null : row.id)} className={cn('min-w-0 flex-1 truncate text-start hover:underline', row.replacedAt ? 'text-content-tertiary line-through' : 'text-content')}>
                      {when(row.createdAt)} · {row.kind === 'DAILY' ? 'يومية تلقائية' : `يدوية${row.sentByName ? ` — ${row.sentByName}` : ''}`}
                    </button>
                    {row.replacedAt ? (
                      <span className="shrink-0 text-content-tertiary">استُبدلت</span>
                    ) : (
                      <button type="button" onClick={() => setReplacing(row)} className="shrink-0 font-semibold text-primary-text hover:underline">
                        استبدال بمصحّحة
                      </button>
                    )}
                  </div>
                  {opened === row.id && (
                    <pre dir="rtl" className="whitespace-pre-wrap bg-surface-sunken px-3 py-2 font-sans text-[12px] text-content-secondary">
                      {row.text.replace(/\*/g, '')}
                    </pre>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => void send()}
        title="إرسال المطابقة؟"
        message={`تُرسل إلى مجموعة «${link.name || 'المجموعة'}» على واتساب كما تظهر هنا.`}
        confirmLabel="إرسال"
        cancelLabel="إلغاء"
        loading={sending}
      />

      <ConfirmDialog
        open={replacing !== null}
        onClose={() => setReplacing(null)}
        onConfirm={() => void replace()}
        title="استبدال المطابقة بمصحّحة؟"
        message="تُحذف رسائل المطابقة القديمة من المجموعة للجميع، وتُرسل مطابقة جديدة لنفس الأيام بالأرقام الحالية، مع سطر يقول إنها مصحّحة. القديمة تبقى محفوظة هنا."
        confirmLabel="استبدال"
        cancelLabel="إلغاء"
        loading={sending}
      />
    </Dialog>
  );
}

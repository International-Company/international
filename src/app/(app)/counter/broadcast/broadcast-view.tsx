'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import {
  BookmarkPlus,
  Check,
  CircleAlert,
  ImagePlus,
  ListChecks,
  RefreshCw,
  Search,
  Send,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api } from '@/lib/api-client';
import { describeFailure, say } from '@/lib/failure';
import { Alert, Badge, Button, Card, CardBody, CardHeader, Spinner } from '@/ui/primitives';
import { Input, Textarea } from '@/ui/form';
import { ConfirmDialog, Dialog, useToast } from '@/ui/overlay';
import { shrinkPhoto } from '@/ui/proof-photo';
import { cn } from '@/ui/utils';

type Kind = 'PRICES' | 'NOTICE';
type Category = 'AGENTS' | 'CUSTOMERS' | 'OFFICE' | 'OTHER';
const CATEGORIES: Category[] = ['AGENTS', 'CUSTOMERS', 'OFFICE', 'OTHER'];
const MAX_TEXT = 3000;

interface Group {
  chat: string;
  name: string;
  size: number;
  category: Category;
  customer: { code: string; name: string } | null;
}

interface SavedList {
  id: string;
  name: string;
  chats: string[];
}

interface Template {
  id: string;
  title: string;
  text: string;
}

interface Summary {
  id: string;
  kind: Kind;
  text: string;
  hasImage: boolean;
  status: 'SENDING' | 'DONE' | 'STOPPED';
  stopReason: string | null;
  createdByName: string | null;
  createdAt: string;
  sent: number;
  failed: number;
  pending: number;
}

interface Detail extends Omit<Summary, 'sent' | 'failed' | 'pending'> {
  total: number;
  sent: number;
  failed: number;
  pending: number;
  targets: {
    id: string;
    chat: string;
    name: string | null;
    category: Category;
    status: 'PENDING' | 'SENT' | 'FAILED';
    error: string | null;
    sentAt: string | null;
  }[];
}

interface State {
  enabled: boolean;
  gapSeconds: number;
  maxGroups: number;
  priceReplies: boolean;
  linked: boolean;
  lists: SavedList[];
  templates: Template[];
  recent: Summary[];
}

/** WhatsApp's bold — words between two stars — as the customer will see it. */
function WhatsappText({ text }: { text: string }) {
  const parts = text.split(/(\*[^*\n]+\*)/g);
  return (
    <>
      {parts.map((part, index) =>
        /^\*[^*\n]+\*$/.test(part) ? <strong key={index}>{part.slice(1, -1)}</strong> : <span key={index}>{part}</span>,
      )}
    </>
  );
}

const CATEGORY_TONE: Record<Category, 'primary' | 'success' | 'warning' | 'neutral'> = {
  AGENTS: 'primary',
  CUSTOMERS: 'success',
  OFFICE: 'warning',
  OTHER: 'neutral',
};

function Step({ number, title, actions, children }: { number: number; title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <span className="grid size-6 place-items-center rounded-full bg-primary-subtle text-xs font-semibold text-primary-text">
              {number}
            </span>
            {title}
          </span>
        }
        actions={actions}
      />
      <CardBody className="space-y-3">{children}</CardBody>
    </Card>
  );
}

/**
 * Three steps on one screen — the message, the groups, a last look — and one
 * press to send. While it goes out, each group's outcome shows as it comes,
 * with a way to stop, and to send again only where it failed.
 */
export function BroadcastView({ canSettings }: { canSettings: boolean }) {
  const { t, locale } = useLocale();
  const toast = useToast();
  const tt = t as never as (key: string, params?: Record<string, string | number>) => string;

  const [state, setState] = useState<State | null>(null);
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [groupsError, setGroupsError] = useState(false);
  const [kind, setKind] = useState<Kind>('PRICES');
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Category | 'ALL'>('ALL');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [filling, setFilling] = useState(false);
  const [naming, setNaming] = useState<'list' | 'template' | null>(null);
  const [name, setName] = useState('');
  const [live, setLive] = useState<Detail | null>(null);
  const [opened, setOpened] = useState<Detail | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const fail = useCallback(
    (caught: unknown) => {
      const failure = describeFailure(caught, t as never);
      toast.error(failure.title, failure.body);
    },
    [t, toast],
  );

  const loadState = useCallback(async () => {
    try {
      const next = await api.get<State>('/api/broadcast');
      setState(next);
      const sending = next.recent.find((row) => row.status === 'SENDING');
      if (sending) setLive(await api.get<Detail>(`/api/broadcast/${sending.id}`));
    } catch (caught) {
      fail(caught);
    }
  }, [fail]);

  const loadGroups = useCallback(async () => {
    setGroupsError(false);
    setGroups(null);
    try {
      setGroups(await api.get<Group[]>('/api/broadcast/groups'));
    } catch {
      setGroupsError(true);
    }
  }, []);

  useEffect(() => {
    void loadState();
    void loadGroups();
  }, [loadState, loadGroups]);

  // While a message goes out, its groups' outcomes are read every few seconds.
  useEffect(() => {
    if (!live || live.status !== 'SENDING') return;
    const timer = setInterval(async () => {
      try {
        const next = await api.get<Detail>(`/api/broadcast/${live.id}`);
        setLive(next);
        if (next.status !== 'SENDING') void loadState();
      } catch {
        // A missed reading is read again at the next tick.
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [live, loadState]);

  const fillPrices = useCallback(async () => {
    setFilling(true);
    try {
      const { text: bulletin } = await api.get<{ text: string | null }>('/api/broadcast/prices');
      if (bulletin) setText(bulletin);
      else toast.error(t('broadcast.noPrices'));
    } catch (caught) {
      fail(caught);
    } finally {
      setFilling(false);
    }
  }, [fail, t, toast]);

  // The price list starts filled in, so the common case is one look and one press.
  const filledOnce = useRef(false);
  useEffect(() => {
    if (kind === 'PRICES' && !filledOnce.current && state?.enabled) {
      filledOnce.current = true;
      void fillPrices();
    }
  }, [kind, state?.enabled, fillPrices]);

  const counts = useMemo(() => {
    const result: Record<Category, number> = { AGENTS: 0, CUSTOMERS: 0, OFFICE: 0, OTHER: 0 };
    for (const group of groups ?? []) result[group.category] += 1;
    return result;
  }, [groups]);

  const shown = useMemo(() => {
    const words = search.trim().toLowerCase();
    return (groups ?? []).filter(
      (group) =>
        (filter === 'ALL' || group.category === filter) &&
        (!words ||
          group.name.toLowerCase().includes(words) ||
          group.customer?.name.toLowerCase().includes(words) ||
          group.customer?.code.toLowerCase().includes(words)),
    );
  }, [groups, filter, search]);

  const known = useMemo(() => new Set((groups ?? []).map((group) => group.chat)), [groups]);
  const chosen = [...selected].filter((chat) => known.has(chat));
  const officeChosen = (groups ?? []).some((group) => group.category === 'OFFICE' && selected.has(group.chat));

  const toggle = (chat: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(chat)) next.delete(chat);
      else next.add(chat);
      return next;
    });

  const setMany = (chats: string[], on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      for (const chat of chats) {
        if (on) next.add(chat);
        else next.delete(chat);
      }
      return next;
    });

  const allShownSelected = shown.length > 0 && shown.every((group) => selected.has(group.chat));

  const pickPhoto = async (file: File | undefined) => {
    if (!file) return;
    try {
      setPhoto(await shrinkPhoto(file));
    } catch (caught) {
      fail(caught);
    }
  };

  const max = state?.maxGroups ?? 80;
  const gap = state?.gapSeconds ?? 8;
  const minutes = Math.max(1, Math.ceil((chosen.length * (gap + 2)) / 60));
  const words = text.trim();
  const blocker = !state?.enabled
    ? null
    : !state.linked
      ? t('broadcast.notLinked')
      : !words && !photo
        ? t('broadcast.needText')
        : chosen.length === 0
          ? t('broadcast.needGroups')
          : chosen.length > max
            ? tt('broadcast.tooMany', { max })
            : live?.status === 'SENDING'
              ? t('errors.broadcastBusy')
              : null;

  const send = async () => {
    setBusy(true);
    try {
      const { id } = await api.post<{ id: string }>('/api/broadcast', {
        kind,
        text: words,
        ...(photo ? { photo } : {}),
        chats: chosen,
      });
      toast.success(t('broadcast.started'));
      setConfirming(false);
      setLive(await api.get<Detail>(`/api/broadcast/${id}`));
      void loadState();
    } catch (caught) {
      fail(caught);
    } finally {
      setBusy(false);
    }
  };

  const stop = async (id: string) => {
    try {
      setLive(await api.post<Detail>(`/api/broadcast/${id}/stop`));
      toast.success(t('broadcast.stopped'));
      void loadState();
    } catch (caught) {
      fail(caught);
    }
  };

  const resume = async (id: string) => {
    try {
      const next = await api.post<Detail>(`/api/broadcast/${id}/resume`);
      setLive(next);
      setOpened(null);
      toast.success(t('broadcast.resumed'));
      void loadState();
    } catch (caught) {
      fail(caught);
    }
  };

  const saveName = async () => {
    const clean = name.trim();
    if (!clean) return;
    try {
      if (naming === 'list') {
        await api.post('/api/broadcast/lists', { name: clean, chats: chosen });
        toast.success(t('broadcast.listSaved'));
      } else {
        await api.post('/api/broadcast/templates', { title: clean, text: words });
        toast.success(t('broadcast.templateSaved'));
      }
      setNaming(null);
      setName('');
      void loadState();
    } catch (caught) {
      fail(caught);
    }
  };

  const remove = async (path: string) => {
    try {
      await api.delete(path);
      void loadState();
    } catch (caught) {
      fail(caught);
    }
  };

  const openDetail = async (id: string) => {
    try {
      setOpened(await api.get<Detail>(`/api/broadcast/${id}`));
    } catch (caught) {
      fail(caught);
    }
  };

  const when = (value: string) =>
    new Date(value).toLocaleString(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });

  if (!state) {
    return (
      <div className="grid place-items-center py-16">
        <Spinner />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {!state.enabled && (
        <Alert tone="warning" icon={<CircleAlert />}>
          <span>{canSettings ? t('broadcast.off') : t('broadcast.offAsk')}</span>
          {canSettings && (
            <Link href="/manage/settings" className="ms-2 font-semibold underline">
              {t('broadcast.openSettings')}
            </Link>
          )}
        </Alert>
      )}
      {state.enabled && !state.linked && (
        <Alert tone="danger" icon={<CircleAlert />}>
          {t('broadcast.notLinked')}
        </Alert>
      )}

      {live && <LiveProgress detail={live} tt={tt} onStop={stop} onResume={resume} onClose={() => setLive(null)} />}

      <div className={cn('grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]', !state.enabled && 'pointer-events-none opacity-60')}>
        <div className="space-y-4 min-w-0">
          <Step number={1} title={t('broadcast.step1')}>
            <div className="inline-flex rounded-lg border border-border-base bg-surface-sunken p-0.5" role="tablist">
              {(['PRICES', 'NOTICE'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  role="tab"
                  aria-selected={kind === option}
                  onClick={() => {
                    setKind(option);
                    if (option === 'NOTICE' && kind === 'PRICES') setText('');
                    if (option === 'PRICES' && kind === 'NOTICE') void fillPrices();
                  }}
                  className={cn(
                    'rounded-md px-4 py-1.5 text-sm font-medium transition-colors',
                    kind === option ? 'bg-surface text-content shadow-sm' : 'text-content-secondary hover:text-content',
                  )}
                >
                  {option === 'PRICES' ? t('broadcast.kindPrices') : t('broadcast.kindNotice')}
                </button>
              ))}
            </div>

            {kind === 'PRICES' ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-content-secondary">{t('broadcast.pricesHint')}</p>
                <Button size="sm" variant="secondary" icon={<RefreshCw />} loading={filling} onClick={() => void fillPrices()}>
                  {text ? t('broadcast.refillPrices') : t('broadcast.fillPrices')}
                </Button>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-xs font-medium text-content-secondary">{t('broadcast.templates')}</p>
                {state.templates.length === 0 ? (
                  <p className="text-xs text-content-tertiary">{t('broadcast.noTemplates')}</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {state.templates.map((template) => (
                      <span key={template.id} className="inline-flex items-center rounded-full border border-border-base bg-surface-sunken">
                        <button
                          type="button"
                          className="px-3 py-1 text-xs font-medium hover:text-primary-text"
                          onClick={() => setText(template.text)}
                        >
                          {template.title}
                        </button>
                        <button
                          type="button"
                          aria-label={t('broadcast.deleteTemplate')}
                          className="pe-2 text-content-tertiary hover:text-danger-text"
                          onClick={() => void remove(`/api/broadcast/templates/${template.id}`)}
                        >
                          <X className="size-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            <Textarea
              value={text}
              onChange={(event) => setText(event.target.value.slice(0, MAX_TEXT))}
              placeholder={t('broadcast.placeholder')}
              rows={kind === 'PRICES' ? 12 : 7}
              dir="auto"
            />
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-content-tertiary">
              <span>{t('broadcast.formatHint')}</span>
              <span className="tabular-nums" dir="ltr">
                {tt('broadcast.chars', { count: text.length, max: MAX_TEXT })}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(event) => {
                  void pickPhoto(event.target.files?.[0]);
                  event.target.value = '';
                }}
              />
              {photo ? (
                <div className="flex items-center gap-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={photo} alt="" className="size-14 rounded-md border border-border-base object-cover" />
                  <Button size="sm" variant="ghost" icon={<Trash2 />} onClick={() => setPhoto(null)}>
                    {t('broadcast.removePhoto')}
                  </Button>
                </div>
              ) : (
                <Button size="sm" variant="secondary" icon={<ImagePlus />} onClick={() => fileRef.current?.click()}>
                  {t('broadcast.addPhoto')}
                </Button>
              )}
              {kind === 'NOTICE' && words && (
                <Button size="sm" variant="ghost" icon={<BookmarkPlus />} onClick={() => setNaming('template')}>
                  {t('broadcast.saveTemplate')}
                </Button>
              )}
            </div>
          </Step>

          <Step
            number={2}
            title={t('broadcast.step2')}
            actions={
              <Badge tone={chosen.length ? 'primary' : 'neutral'}>{tt('broadcast.selected', { count: chosen.length })}</Badge>
            }
          >
            {state.lists.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-content-secondary">{t('broadcast.lists')}</p>
                <div className="flex flex-wrap gap-2">
                  {state.lists.map((list) => (
                    <span key={list.id} className="inline-flex items-center rounded-full border border-border-base bg-surface-sunken">
                      <button
                        type="button"
                        className="flex items-center gap-1.5 px-3 py-1 text-xs font-medium hover:text-primary-text"
                        onClick={() => setSelected(new Set(list.chats.filter((chat) => known.has(chat))))}
                      >
                        <ListChecks className="size-3.5" />
                        {list.name}
                        <span className="text-content-tertiary tabular-nums">{list.chats.filter((chat) => known.has(chat)).length}</span>
                      </button>
                      <button
                        type="button"
                        aria-label={t('broadcast.deleteList')}
                        className="pe-2 text-content-tertiary hover:text-danger-text"
                        onClick={() => void remove(`/api/broadcast/lists/${list.id}`)}
                      >
                        <X className="size-3" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
              {(['ALL', ...CATEGORIES] as const).map((option) => {
                const count = option === 'ALL' ? (groups?.length ?? 0) : counts[option];
                return (
                  <button
                    key={option}
                    type="button"
                    onClick={() => setFilter(option)}
                    className={cn(
                      'shrink-0 rounded-full border px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors',
                      filter === option
                        ? 'border-primary-border bg-primary-subtle text-primary-text'
                        : 'border-border-base text-content-secondary hover:text-content',
                    )}
                  >
                    {option === 'ALL' ? t('broadcast.everyone') : tt(`broadcast.category.${option}`)}
                    <span className="ms-1.5 tabular-nums opacity-70">{count}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-content-tertiary" />
                <Input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={t('broadcast.searchGroups')}
                  className="ps-9"
                  autoComplete="off"
                />
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<Check />}
                  disabled={shown.length === 0}
                  onClick={() => setMany(shown.map((group) => group.chat), !allShownSelected)}
                >
                  {allShownSelected ? t('broadcast.clearAll') : t('broadcast.selectAll')}
                </Button>
                {chosen.length > 0 && (
                  <Button size="sm" variant="ghost" icon={<BookmarkPlus />} onClick={() => setNaming('list')}>
                    {t('broadcast.saveList')}
                  </Button>
                )}
              </div>
            </div>

            {officeChosen && (
              <Alert tone="warning" icon={<CircleAlert />}>
                {t('broadcast.officeWarning')}
              </Alert>
            )}

            {groupsError ? (
              <div className="flex flex-col items-center gap-2 py-8 text-sm text-content-secondary">
                <span>{t('broadcast.groupsFailed')}</span>
                <Button size="sm" variant="secondary" icon={<RefreshCw />} onClick={() => void loadGroups()}>
                  {t('broadcast.retry')}
                </Button>
              </div>
            ) : !groups ? (
              <div className="flex items-center justify-center gap-2 py-8 text-sm text-content-secondary">
                <Spinner /> {t('broadcast.loadingGroups')}
              </div>
            ) : shown.length === 0 ? (
              <p className="py-8 text-center text-sm text-content-secondary">{t('broadcast.noGroups')}</p>
            ) : (
              <ul className="max-h-[420px] divide-y divide-border-base overflow-y-auto rounded-lg border border-border-base">
                {shown.map((group) => {
                  const on = selected.has(group.chat);
                  return (
                    <li key={group.chat}>
                      <label
                        className={cn(
                          'flex cursor-pointer items-center gap-3 px-3 py-2.5 transition-colors',
                          on ? 'bg-primary-subtle/40' : 'hover:bg-surface-sunken',
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() => toggle(group.chat)}
                          className="size-4 shrink-0 accent-[var(--color-primary)]"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-content">{group.name}</span>
                          <span className="block truncate text-xs text-content-tertiary">
                            {group.customer ? `${group.customer.name} · ${group.customer.code} · ` : ''}
                            {tt('broadcast.members', { count: group.size })}
                          </span>
                        </span>
                        <Badge tone={CATEGORY_TONE[group.category]} className="shrink-0">
                          {tt(`broadcast.category.${group.category}`)}
                        </Badge>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
          </Step>
        </div>

        <div className="space-y-4 lg:sticky lg:top-4 lg:self-start">
          <Step number={3} title={t('broadcast.step3')}>
            <div className="rounded-xl bg-[#e5ddd5] p-3 dark:bg-[#0b141a]">
              {words || photo ? (
                <div className="ms-auto max-w-[92%] overflow-hidden rounded-lg rounded-se-none bg-[#d9fdd3] text-[13px] leading-relaxed text-[#111b21] shadow-sm dark:bg-[#005c4b] dark:text-[#e9edef]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {photo && <img src={photo} alt="" className="max-h-56 w-full object-cover" />}
                  {words && (
                    <p className="whitespace-pre-wrap break-words px-2.5 py-1.5" dir="auto">
                      <WhatsappText text={words} />
                    </p>
                  )}
                </div>
              ) : (
                <p className="py-6 text-center text-xs text-[#54656f] dark:text-[#8696a0]">{t('broadcast.previewEmpty')}</p>
              )}
            </div>
            {chosen.length > 0 && (
              <p className="text-xs text-content-secondary">{tt('broadcast.summary', { count: chosen.length, minutes })}</p>
            )}
            {blocker && (words || photo || chosen.length > 0) && <p className="text-xs text-danger-text">{blocker}</p>}
            <Button fullWidth size="lg" icon={<Send />} disabled={Boolean(blocker) || !state.enabled} onClick={() => setConfirming(true)}>
              {tt('broadcast.send', { count: chosen.length })}
            </Button>
          </Step>

          <Card>
            <CardBody className="space-y-1">
              <p className="flex items-center gap-2 text-sm font-medium">
                <span className={cn('size-2 rounded-full', state.priceReplies ? 'bg-success' : 'bg-content-tertiary')} aria-hidden />
                {t('broadcast.replies')}
              </p>
              <p className="text-xs text-content-secondary">
                {state.priceReplies ? t('broadcast.repliesOn') : t('broadcast.repliesOff')}
              </p>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title={t('broadcast.history')} />
            {state.recent.length === 0 ? (
              <CardBody>
                <p className="text-sm text-content-secondary">{t('broadcast.noHistory')}</p>
              </CardBody>
            ) : (
              <ul className="divide-y divide-border-base">
                {state.recent.map((row) => (
                  <li key={row.id}>
                    <button
                      type="button"
                      onClick={() => void openDetail(row.id)}
                      className="w-full space-y-1 px-4 py-3 text-start hover:bg-surface-sunken"
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium">
                          {row.kind === 'PRICES' ? t('broadcast.kindPrices') : t('broadcast.kindNotice')}
                        </span>
                        <Badge tone={row.status === 'DONE' ? (row.failed ? 'warning' : 'success') : row.status === 'SENDING' ? 'primary' : 'neutral'}>
                          {tt(`broadcast.status.${row.status}`)}
                        </Badge>
                      </span>
                      <span className="line-clamp-1 block text-xs text-content-secondary" dir="auto">
                        {row.hasImage ? `📷 ${row.text.replace(/\*/g, '') || t('broadcast.photo')}` : row.text.replace(/\*/g, '')}
                      </span>
                      <span className="block text-xs text-content-tertiary">
                        {when(row.createdAt)}
                        {row.createdByName ? ` · ${tt('broadcast.by', { name: row.createdByName })}` : ''}
                        {' · '}
                        {tt('broadcast.counts', { sent: row.sent, failed: row.failed })}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => void send()}
        title={t('broadcast.confirmTitle')}
        message={tt('broadcast.confirmBody', { count: chosen.length, gap })}
        confirmLabel={t('broadcast.confirm')}
        cancelLabel={t('broadcast.cancel')}
        loading={busy}
      />

      <Dialog
        open={naming !== null}
        onClose={() => setNaming(null)}
        title={naming === 'list' ? t('broadcast.saveList') : t('broadcast.saveTemplate')}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setNaming(null)}>
              {t('broadcast.cancel')}
            </Button>
            <Button disabled={!name.trim()} onClick={() => void saveName()}>
              {naming === 'list' ? t('broadcast.saveList') : t('broadcast.saveTemplate')}
            </Button>
          </>
        }
      >
        <Input
          autoFocus
          value={name}
          maxLength={60}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void saveName();
          }}
          placeholder={naming === 'list' ? t('broadcast.listName') : t('broadcast.templateName')}
        />
      </Dialog>

      <Dialog
        open={opened !== null}
        onClose={() => setOpened(null)}
        title={opened ? (opened.kind === 'PRICES' ? t('broadcast.kindPrices') : t('broadcast.kindNotice')) : ''}
        description={opened ? `${when(opened.createdAt)}${opened.createdByName ? ` · ${tt('broadcast.by', { name: opened.createdByName })}` : ''}` : undefined}
        size="lg"
        footer={
          opened && (
            <>
              <Button
                variant="ghost"
                onClick={() => {
                  setKind(opened.kind);
                  setText(opened.text);
                  setSelected(new Set(opened.targets.map((target) => target.chat)));
                  setOpened(null);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              >
                {t('broadcast.useAgain')}
              </Button>
              {opened.status !== 'SENDING' && opened.failed + opened.pending > 0 && (
                <Button icon={<RefreshCw />} onClick={() => void resume(opened.id)}>
                  {t('broadcast.resume')}
                </Button>
              )}
            </>
          )
        }
      >
        {opened && <DetailBody detail={opened} tt={tt} />}
      </Dialog>
    </div>
  );
}

function StopReason({ detail, tt }: { detail: Detail; tt: (key: string, params?: Record<string, string | number>) => string }) {
  if (detail.status !== 'STOPPED' || !detail.stopReason) return null;
  return <p className="text-xs text-warning-text">{tt(`broadcast.stopReason.${detail.stopReason}`)}</p>;
}

function TargetList({ detail, tt }: { detail: Detail; tt: (key: string, params?: Record<string, string | number>) => string }) {
  return (
    <ul className="max-h-72 divide-y divide-border-base overflow-y-auto rounded-lg border border-border-base">
      {detail.targets.map((target) => (
        <li key={target.id} className="flex items-center gap-3 px-3 py-2">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm">{target.name ?? target.chat}</span>
            {target.status === 'FAILED' && target.error && (
              <span className="block truncate text-xs text-danger-text">{say(tt as never, target.error) || target.error}</span>
            )}
          </span>
          <Badge tone={target.status === 'SENT' ? 'success' : target.status === 'FAILED' ? 'danger' : 'neutral'}>
            {target.status === 'PENDING' && detail.status === 'SENDING' && <Spinner className="size-3" />}
            {tt(`broadcast.target.${target.status}`)}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

function DetailBody({ detail, tt }: { detail: Detail; tt: (key: string, params?: Record<string, string | number>) => string }) {
  return (
    <div className="space-y-3">
      <div className="rounded-lg bg-surface-sunken p-3 text-sm">
        {detail.hasImage && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/api/broadcast/${detail.id}/image`} alt="" className="mb-2 max-h-48 rounded-md object-cover" />
        )}
        <p className="whitespace-pre-wrap break-words" dir="auto">
          <WhatsappText text={detail.text} />
        </p>
      </div>
      <p className="text-xs text-content-secondary">
        {tt('broadcast.counts', { sent: detail.sent, failed: detail.failed })}
        {detail.pending ? ` · ${tt('broadcast.pendingCount', { count: detail.pending })}` : ''}
      </p>
      <StopReason detail={detail} tt={tt} />
      <TargetList detail={detail} tt={tt} />
    </div>
  );
}

/** The message going out now: a bar that fills, each group as it is reached, and a stop. */
function LiveProgress({
  detail,
  tt,
  onStop,
  onResume,
  onClose,
}: {
  detail: Detail;
  tt: (key: string, params?: Record<string, string | number>) => string;
  onStop: (id: string) => void;
  onResume: (id: string) => void;
  onClose: () => void;
}) {
  const done = detail.sent + detail.failed;
  const percent = detail.total ? Math.round((done / detail.total) * 100) : 0;
  const sending = detail.status === 'SENDING';
  return (
    <Card className={cn(sending ? 'border-primary-border' : detail.failed ? 'border-warning-border' : 'border-success-border')}>
      <CardHeader
        title={sending ? tt('broadcast.progressTitle') : tt(`broadcast.status.${detail.status}`)}
        description={tt('broadcast.progress', { sent: detail.sent, total: detail.total })}
        actions={
          sending ? (
            <Button size="sm" variant="danger" icon={<Square />} onClick={() => onStop(detail.id)}>
              {tt('broadcast.stop')}
            </Button>
          ) : (
            <div className="flex gap-2">
              {detail.failed + detail.pending > 0 && (
                <Button size="sm" icon={<RefreshCw />} onClick={() => onResume(detail.id)}>
                  {tt('broadcast.resume')}
                </Button>
              )}
              <Button size="sm" variant="ghost" icon={<X />} aria-label={tt('broadcast.close')} onClick={onClose} />
            </div>
          )
        }
      />
      <CardBody className="space-y-3">
        <div className="h-2 overflow-hidden rounded-full bg-surface-sunken" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
          <div
            className={cn('h-full rounded-full transition-all duration-500', detail.failed ? 'bg-warning' : 'bg-success')}
            style={{ width: `${percent}%` }}
          />
        </div>
        <p className="text-xs text-content-secondary">
          {tt('broadcast.counts', { sent: detail.sent, failed: detail.failed })}
          {detail.pending ? ` · ${tt('broadcast.pendingCount', { count: detail.pending })}` : ''}
        </p>
        <StopReason detail={detail} tt={tt} />
        <TargetList detail={detail} tt={tt} />
      </CardBody>
    </Card>
  );
}

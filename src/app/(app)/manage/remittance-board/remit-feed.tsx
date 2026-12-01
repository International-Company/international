'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bot, ExternalLink, RefreshCw, Search, Sparkles } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api } from '@/lib/api-client';
import { Card, EmptyState, Skeleton } from '@/ui/primitives';
import { Money } from '@/ui/display';
import { ANY_DAY, DateRangePicker, keyOf as dayOf, type DayRange } from '@/ui/date-range-picker';
import { cn } from '@/ui/utils';
import { wordsMatch } from '@/lib/arabic-search';
import { readingTag, type Verdict } from '@/modules/whatsapp/agent-reading';
import { networkLabel } from '../inbox/notice-panel';

interface Group {
  id: string;
  name: string;
  countries: string[];
  waiting: number;
  today: number;
}

interface FeedMessage {
  id: string;
  fromMe: boolean;
  author: string | null;
  text: string;
  deleted: boolean;
  imageId: string | null;
  mediaKind: string | null;
  at: string;
  isNotice: boolean;
  notice: { id: string; customer: string | null; amount: string | null; currency: string | null; network: string; country: string | null; status: string } | null;
  reading: { verdict: Verdict; amount: string | null; currency: string | null; ask: string | null; summary: string | null } | null;
}

type Show = 'all' | 'notices' | 'answers' | 'smart' | 'photos';

const POLL_MS = 10_000;
const clockOf = (value: string) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date(value));
const dayKey = (value: string) => dayOf(new Date(value));

const STATUS_WORD: Record<string, { text: string; tone: string }> = {
  NEW: { text: 'لم تُرسل', tone: 'bg-surface-sunken text-content-secondary' },
  CHECKING: { text: 'عند المندوب', tone: 'bg-warning-subtle text-warning-text' },
  CONFIRMED: { text: 'مؤكدة', tone: 'bg-primary-subtle text-primary-text' },
  REJECTED: { text: 'مرفوضة', tone: 'bg-danger-subtle text-danger-text' },
  PAID: { text: 'صُرفت', tone: 'bg-success-subtle text-success-text' },
  DISMISSED: { text: 'مهملة', tone: 'bg-surface-sunken text-content-tertiary' },
};

/**
 * The agents' groups the remittances go to, live, as the bank desk follows its
 * own: one tab a group, the busiest first; every message as WhatsApp shows it,
 * tied to the remittance it is about; and each agent's answer as the AI read it —
 * confirmed, refused, asking for something, another sum.
 */
export function RemitFeed({ onOpen }: { onOpen: (id: string) => void }) {
  const { t } = useLocale();
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [chat, setChat] = useState<string | null>(null);
  const [messages, setMessages] = useState<FeedMessage[] | null>(null);
  // Every day, as the bank desk's groups open: the latest of the talk, however quiet the group.
  const [days, setDays] = useState<DayRange>(ANY_DAY);
  const [show, setShow] = useState<Show>('all');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const stuckToEnd = useRef(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const edge = (key: string, end: boolean) => {
        const [year, month, day] = key.split('-').map(Number) as [number, number, number];
        return (end ? new Date(year, month - 1, day, 23, 59, 59, 999) : new Date(year, month - 1, day)).toISOString();
      };
      const params = new URLSearchParams({
        ...(chat ? { chat } : {}),
        ...(days.from ? { from: edge(days.from, false) } : { from: new Date(2000, 0, 1).toISOString() }),
        ...(days.to ? { to: edge(days.to, true) } : {}),
      });
      const read = await api.get<{ groups: Group[]; chat: string | null; messages: FeedMessage[] }>(`/api/inbox/board/feed?${params.toString()}`);
      setGroups(read.groups);
      if (read.chat !== chat) setChat(read.chat);
      setMessages(read.messages);
    } catch {
      setMessages((current) => current ?? []);
      setGroups((current) => current ?? []);
    } finally {
      setLoading(false);
    }
  }, [chat, days]);

  useEffect(() => {
    void load();
    const poll = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, POLL_MS);
    return () => clearInterval(poll);
  }, [load]);

  // The newest at the bottom, as WhatsApp — kept there while reading the end, left alone when scrolled up.
  useEffect(() => {
    const box = scroller.current;
    if (box && stuckToEnd.current) box.scrollTop = box.scrollHeight;
  }, [messages]);

  const visible = useMemo(() => {
    const term = query.trim();
    return (messages ?? []).filter((message) => {
      if (show === 'notices' && !message.isNotice) return false;
      if (show === 'answers' && message.fromMe) return false;
      if (show === 'smart' && (!message.reading || message.reading.verdict === 'OTHER')) return false;
      if (show === 'photos' && !message.imageId) return false;
      if (!term) return true;
      return wordsMatch([message.text, message.author, message.notice?.customer, message.reading?.summary].filter(Boolean).join(' '), term);
    });
  }, [messages, show, query]);

  const counts = useMemo(
    () => ({
      notices: (messages ?? []).filter((message) => message.isNotice).length,
      answers: (messages ?? []).filter((message) => !message.fromMe).length,
      smart: (messages ?? []).filter((message) => message.reading && message.reading.verdict !== 'OTHER').length,
      photos: (messages ?? []).filter((message) => message.imageId).length,
    }),
    [messages],
  );

  const chosen = groups?.find((group) => group.id === chat) ?? null;

  return (
    <Card className="flex h-[calc(100dvh-15rem)] min-h-[26rem] flex-col overflow-hidden p-0 xl:h-[78vh] xl:min-h-[28rem]">
      {/* --- One tab per agent's group, the busiest first --- */}
      <div className="flex items-center gap-1 overflow-x-auto border-b border-border-subtle p-2">
        {(groups ?? []).map((group) => (
          <button
            key={group.id}
            type="button"
            aria-pressed={chat === group.id}
            onClick={() => {
              stuckToEnd.current = true;
              setMessages(null);
              setChat(group.id);
            }}
            title={group.countries.join('، ')}
            className={cn(
              'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-medium transition-colors',
              chat === group.id ? 'bg-primary text-white' : 'text-content-secondary hover:bg-surface-sunken',
            )}
          >
            {group.name}
            {group.waiting > 0 && (
              <span className={cn('rounded-full px-1.5 text-[10px] font-bold tabular-nums', chat === group.id ? 'bg-white/25 text-white' : 'bg-warning-subtle text-warning-text')}>
                {group.waiting}
              </span>
            )}
          </button>
        ))}
        <button
          type="button"
          onClick={() => void load()}
          aria-label={t('common.refresh')}
          className="ms-auto inline-flex size-9 shrink-0 items-center justify-center rounded-full text-content-tertiary hover:bg-surface-sunken"
        >
          <RefreshCw className={cn('size-4', loading && 'animate-spin')} />
        </button>
      </div>

      {/* --- Search the group, and show only what matters now --- */}
      {groups && groups.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border-subtle px-2 py-2">
          <div className="relative min-w-[12rem] flex-1">
            <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-content-tertiary" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="ابحث في رسائل المجموعة أو باسم الزبون"
              className="h-9 w-full rounded-full bg-surface-sunken ps-8 pe-3 text-sm text-content outline-none ring-1 ring-transparent focus:ring-primary"
            />
          </div>
          <DateRangePicker value={days} onChange={setDays} />
          <div className="flex gap-1 overflow-x-auto">
            {(
              [
                ['all', 'الكل', null],
                ['notices', 'الإشعارات المرسلة', counts.notices],
                ['answers', 'ردود الوكيل', counts.answers],
                ['smart', 'قراءة ذكية', counts.smart],
                ['photos', 'صور', counts.photos],
              ] as const
            ).map(([option, label, count]) => (
              <button
                key={option}
                type="button"
                aria-pressed={show === option}
                onClick={() => setShow(option)}
                className={cn(
                  'inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-3 text-xs font-semibold transition-colors',
                  show === option ? 'bg-primary text-white' : 'bg-surface-sunken text-content-secondary hover:text-content',
                )}
              >
                {option === 'smart' && <Sparkles className="size-3" />}
                {label}
                {count !== null && count > 0 && <span className="tabular-nums opacity-70">{count}</span>}
              </button>
            ))}
          </div>
          {chosen && (
            <p className="w-full text-[11px] text-content-tertiary">
              {chosen.countries.join('، ')} · تنتظر الآن {chosen.waiting} · أُرسل اليوم {chosen.today}
            </p>
          )}
        </div>
      )}

      {/* --- The conversation --- */}
      <div
        ref={scroller}
        onScroll={(event) => {
          const box = event.currentTarget;
          stuckToEnd.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
        }}
        className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto bg-surface-sunken px-2 py-2 sm:px-3"
      >
        {groups !== null && groups.length === 0 ? (
          <EmptyState title="لا مجموعات وكلاء متابَعة بعد" description="اربط الدول بمجموعات الوكلاء في «توجيه الحوالات»، وتأكد أن رقم التلر يتابعها." />
        ) : messages === null ? (
          <Skeleton className="h-40" />
        ) : visible.length === 0 ? (
          <EmptyState title={query || show !== 'all' ? 'لا شيء يطابق' : 'لا رسائل في هذه الأيام'} />
        ) : (
          visible.map((message, index) => {
            const tag = message.reading
              ? readingTag({ ...message.reading, amount: message.reading.amount ? BigInt(message.reading.amount) : null })
              : null;
            return (
              <div key={message.id} className="contents">
                {/* A new day, as WhatsApp marks it. */}
                {dayKey(message.at) !== (index > 0 ? dayKey(visible[index - 1]!.at) : '') && (
                  <div className="sticky top-0 z-10 my-1 min-w-32 self-center rounded-full bg-surface px-3 py-0.5 text-center text-[11px] font-medium text-content-secondary shadow-[var(--shadow-sm)] ring-1 ring-border-subtle">
                    {dayKey(message.at) === dayOf(new Date()) ? 'اليوم' : dayKey(message.at)}
                  </div>
                )}
                <div
                  className={cn(
                    'max-w-[min(92%,24rem)] rounded-xl px-2.5 py-1.5 text-[13px] leading-snug',
                    message.fromMe ? 'self-end bg-success-subtle text-content' : 'self-start bg-surface text-content ring-1 ring-border-subtle',
                  )}
                >
                  <p className="flex flex-wrap items-center gap-x-1.5 text-[11px] font-semibold leading-4 text-primary-text">
                    <span>{message.fromMe ? 'المكتب' : (message.author ?? 'الوكيل')}</span>
                    {message.isNotice && (
                      <span className="rounded-full bg-primary-subtle px-1.5 text-[10px] font-semibold text-primary-text">إشعار للتشييك</span>
                    )}
                  </p>
                  {message.imageId && (
                    <a href={`/api/inbox/images/${message.imageId}`} target="_blank" rel="noopener noreferrer">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={`/api/inbox/images/${message.imageId}`} alt="" loading="lazy" className="my-0.5 max-h-44 rounded-lg object-contain" />
                    </a>
                  )}
                  {message.deleted ? (
                    <p className="text-xs italic text-content-tertiary">حُذفت هذه الرسالة</p>
                  ) : (
                    message.text && <p className="whitespace-pre-wrap break-words">{message.text}</p>
                  )}

                  {/* The AI's reading of the agent's answer. */}
                  {tag && message.reading?.verdict !== 'OTHER' && (
                    <p
                      className={cn(
                        'mt-1 inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold',
                        tag.tone === 'success'
                          ? 'bg-success-subtle text-success-text'
                          : tag.tone === 'danger'
                            ? 'bg-danger-subtle text-danger-text'
                            : 'bg-warning-subtle text-warning-text',
                      )}
                      title={message.reading?.summary ?? undefined}
                    >
                      <Bot className="size-3 shrink-0" />
                      <span className="truncate">{tag.text}</span>
                    </p>
                  )}

                  {/* The remittance it is about: opened on the desk. */}
                  {message.notice && (
                    <button
                      type="button"
                      onClick={() => onOpen(message.notice!.id)}
                      className="mt-1 flex w-full items-center gap-1.5 rounded-lg bg-surface-sunken/80 px-2 py-1 text-start text-[11px] hover:bg-primary-subtle"
                    >
                      <span className={cn('shrink-0 rounded-full px-1.5 text-[10px] font-bold', STATUS_WORD[message.notice.status]?.tone ?? '')}>
                        {STATUS_WORD[message.notice.status]?.text ?? message.notice.status}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-semibold text-content">
                        {message.notice.customer ?? '—'}
                        <span className="font-normal text-content-tertiary">
                          {' · '}
                          {networkLabel(t, message.notice.network)}
                          {message.notice.country && ` · ${message.notice.country}`}
                        </span>
                      </span>
                      {message.notice.amount && <Money value={message.notice.amount} currency={message.notice.currency ?? ''} className="shrink-0 font-bold" />}
                      <ExternalLink className="size-3 shrink-0 text-content-tertiary" />
                    </button>
                  )}
                  <span className="mt-0.5 block text-end text-[10px] tabular-nums text-content-tertiary ltr-content">{clockOf(message.at)}</span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </Card>
  );
}

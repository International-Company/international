'use client';

import { useEffect, useState } from 'react';
import { Users } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api } from '@/lib/api-client';
import { cn } from '@/ui/utils';

/** Where the receipt goes in the customer's own group, and which photo there it answers. */
export interface GroupReceiptChoice {
  chatId: string;
  quoteId: string | null;
}

interface Target {
  chatId: string;
  name: string | null;
  photos: { id: string; authorName: string | null; createdAt: string }[];
}

/** When a photo was posted: its time today, its day and time before. */
const clock = (value: string) => {
  const at = new Date(value);
  const time = at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (at.toDateString() === new Date().toDateString()) return time;
  return `${at.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' })} ${time}`;
};

/**
 * Sending the receipt and the received notice to the customer's own group, as a
 * reply to a photo they posted there: offered only for a customer with a linked
 * group. On from the start when the settings say so; the newest photo is picked.
 */
export function GroupReceipt({
  customerId,
  onChange,
  label,
  hint,
}: {
  customerId: string | null;
  onChange: (choice: GroupReceiptChoice | null) => void;
  /** The option's words where it is not a receipt of coins taken in: the sale's receipt. */
  label?: string;
  hint?: string;
}) {
  const { t } = useLocale();
  const [targets, setTargets] = useState<Target[]>([]);
  const [on, setOn] = useState(false);
  const [chatId, setChatId] = useState('');
  const [quoteId, setQuoteId] = useState<string | null>(null);

  useEffect(() => {
    setTargets([]);
    setOn(false);
    if (!customerId) return;
    let live = true;
    api
      .get<{ groups: Target[]; sendByDefault: boolean }>(`/api/customers/${customerId}/groups`)
      .then((answer) => {
        if (!live) return;
        setTargets(answer.groups);
        const first = answer.groups[0];
        setChatId(first?.chatId ?? '');
        setQuoteId(first?.photos[0]?.id ?? null);
        setOn(Boolean(first) && answer.sendByDefault);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [customerId]);

  useEffect(() => {
    onChange(on && chatId ? { chatId, quoteId } : null);
  }, [on, chatId, quoteId, onChange]);

  if (!customerId || targets.length === 0) return null;
  const group = targets.find((target) => target.chatId === chatId) ?? targets[0]!;

  return (
    <div className="rounded-xl bg-success-subtle/40 px-3 py-2 text-sm text-content-secondary ring-1 ring-success/20">
      <label className="flex cursor-pointer items-start gap-2">
        <input
          type="checkbox"
          className="mt-0.5 size-4 shrink-0 accent-[var(--color-success)]"
          checked={on}
          onChange={(event) => setOn(event.target.checked)}
        />
        <span>
          <span className="block font-semibold text-content">{label ?? t('receive.groupReceipt')}</span>
          <span className="block text-xs text-content-tertiary">{hint ?? t('receive.groupReceiptHint')}</span>
        </span>
      </label>

      {on && (
        <div className="mt-2.5 space-y-2.5 ps-6">
          {targets.length > 1 ? (
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-content-secondary">{t('receive.groupPick')}</span>
              <select
                value={group.chatId}
                onChange={(event) => {
                  const next = targets.find((target) => target.chatId === event.target.value);
                  setChatId(event.target.value);
                  setQuoteId(next?.photos[0]?.id ?? null);
                }}
                className="h-10 w-full rounded-[var(--radius-control)] border border-border-base bg-surface px-3 text-sm text-content"
              >
                {targets.map((target) => (
                  <option key={target.chatId} value={target.chatId}>
                    {target.name ?? t('customerGroups.unnamed')}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="flex items-center gap-1.5 text-xs font-semibold text-content">
              <Users className="size-3.5 shrink-0 text-content-tertiary" />
              <span className="truncate">{group.name ?? t('customerGroups.unnamed')}</span>
            </p>
          )}

          {group.photos.length === 0 ? (
            <p className="text-xs text-content-tertiary">{t('receive.groupNoPhotos')}</p>
          ) : (
            <div>
              <span className="mb-1 block text-xs font-medium text-content-secondary">{t('receive.groupReplyTo')}</span>
              <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-5">
                {group.photos.map((photo) => (
                  <button
                    key={photo.id}
                    type="button"
                    onClick={() => setQuoteId(photo.id)}
                    title={[photo.authorName, clock(photo.createdAt)].filter(Boolean).join(' · ')}
                    className={cn(
                      'relative aspect-square overflow-hidden rounded-lg bg-surface-sunken ring-2 transition',
                      quoteId === photo.id ? 'ring-success' : 'ring-transparent opacity-70 hover:opacity-100',
                    )}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={`/api/customers/${customerId}/groups/photos/${photo.id}`}
                      alt=""
                      loading="lazy"
                      className="size-full object-cover"
                    />
                    <span className="absolute inset-x-0 bottom-0 bg-black/55 px-1 py-0.5 text-center text-[10px] tabular-nums text-white ltr-content">
                      {clock(photo.createdAt)}
                    </span>
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setQuoteId(null)}
                  className={cn(
                    'flex aspect-square items-center justify-center rounded-lg bg-surface px-1 text-center text-[11px] font-medium text-content-secondary ring-2 transition',
                    quoteId === null ? 'ring-success' : 'ring-border-subtle hover:text-content',
                  )}
                >
                  {t('receive.groupNoReply')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

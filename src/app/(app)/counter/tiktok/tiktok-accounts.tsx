'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Pause, Play, Plus, Settings2, Trash2 } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { Button } from '@/ui/primitives';
import { Dialog, useToast } from '@/ui/overlay';
import { cn } from '@/ui/utils';

interface Account {
  id: string;
  label: string;
  number: string;
  note: string | null;
  active: boolean;
}

/**
 * The office's TikTok accounts withdrawals are made on, as cards: the name, the
 * number large enough to read out, and a copy button. The tellers' supervisor
 * and the manager keep the list from here.
 */
export function TiktokAccounts({ canManage, side = false }: { canManage: boolean; side?: boolean }) {
  const { t } = useLocale();
  const toast = useToast();
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [editing, setEditing] = useState<Account[] | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    api
      .get<Account[]>('/api/tiktok/accounts')
      .then(setAccounts)
      .catch(() => setAccounts([]));
  }, []);
  useEffect(load, [load]);

  const copy = (account: Account) => {
    void navigator.clipboard?.writeText(account.number).then(() => {
      setCopied(account.id);
      toast.success(t('tiktokAccounts.copied'), account.number);
      setTimeout(() => setCopied((current) => (current === account.id ? null : current)), 1500);
    });
  };

  const save = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      const saved = await api.put<Account[]>('/api/tiktok/accounts', {
        accounts: editing.filter((entry) => entry.number.trim()),
      });
      setAccounts(saved);
      setEditing(null);
      toast.success(t('tiktokAccounts.saved'));
    } catch (cause) {
      toast.error(
        t('errors.title'),
        cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'),
      );
    } finally {
      setSaving(false);
    }
  };

  const shown = (accounts ?? []).filter((entry) => entry.active);
  if (accounts === null || (shown.length === 0 && !canManage)) return null;

  const patch = (index: number, change: Partial<Account>) =>
    setEditing((current) => current && current.map((entry, at) => (at === index ? { ...entry, ...change } : entry)));

  return (
    <section className="rounded-2xl bg-surface p-4 ring-1 ring-border-subtle">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-content">{t('tiktokAccounts.title')}</h3>
        {canManage && (
          <button
            type="button"
            onClick={() => setEditing((accounts ?? []).map((entry) => ({ ...entry })))}
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold text-primary-text ring-1 ring-border-subtle hover:bg-primary-subtle"
          >
            <Settings2 className="size-3.5" />
            {t('tiktokAccounts.manage')}
          </button>
        )}
      </div>

      {shown.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-3 py-3 text-center text-xs text-content-tertiary">
          {t('tiktokAccounts.empty')}
        </p>
      ) : (
        <div className={cn('grid gap-2', side ? 'sm:grid-cols-2 lg:grid-cols-1' : 'sm:grid-cols-2')}>
          {shown.map((account) => (
            <button
              key={account.id}
              type="button"
              onClick={() => copy(account)}
              className={cn(
                'group flex items-center gap-3 rounded-xl bg-gradient-to-l from-surface-sunken to-surface p-3 text-start ring-1 transition-all',
                copied === account.id ? 'ring-2 ring-success' : 'ring-border-subtle hover:-translate-y-0.5 hover:ring-primary',
              )}
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#010101] text-lg font-black text-white shadow-sm">
                <span className="[text-shadow:1.5px_1.5px_0_#fe2c55,-1.5px_-1.5px_0_#25f4ee]">♪</span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[11px] font-semibold text-content-secondary">
                  {account.label || t('tiktokAccounts.unnamed')}
                </span>
                <span className="block break-all font-mono text-base font-bold leading-snug tracking-wide text-content ltr-content">
                  {account.number}
                </span>
                {account.note && <span className="block truncate text-[10px] text-content-tertiary">{account.note}</span>}
              </span>
              <span
                className={cn(
                  'flex size-8 shrink-0 items-center justify-center rounded-full transition-colors',
                  copied === account.id ? 'bg-success text-white' : 'bg-surface text-content-tertiary ring-1 ring-border-subtle group-hover:text-primary',
                )}
              >
                {copied === account.id ? <Check className="size-4" /> : <Copy className="size-4" />}
              </span>
            </button>
          ))}
        </div>
      )}

      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={t('tiktokAccounts.manage')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(null)}>
              {t('common.cancel')}
            </Button>
            <Button loading={saving} onClick={() => void save()}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        {editing && (
          <div className="space-y-2">
            <p className="text-xs text-content-tertiary">{t('tiktokAccounts.manageHint')}</p>
            {editing.map((entry, index) => (
              <div
                key={entry.id || index}
                className={cn('grid grid-cols-[1fr_1.3fr_auto_auto] items-center gap-2 rounded-xl p-2 ring-1 ring-border-subtle', !entry.active && 'opacity-60')}
              >
                <input
                  value={entry.label}
                  onChange={(event) => patch(index, { label: event.target.value })}
                  placeholder={t('tiktokAccounts.label')}
                  className="h-10 min-w-0 rounded-lg bg-surface-sunken px-2.5 text-sm outline-none ring-1 ring-border-subtle focus:ring-primary"
                />
                <input
                  dir="ltr"
                  value={entry.number}
                  onChange={(event) => patch(index, { number: event.target.value })}
                  placeholder={t('tiktokAccounts.number')}
                  className="h-10 min-w-0 rounded-lg bg-surface-sunken px-2.5 font-mono text-sm outline-none ring-1 ring-border-subtle focus:ring-primary"
                />
                <button
                  type="button"
                  onClick={() => patch(index, { active: !entry.active })}
                  title={entry.active ? t('tiktokAccounts.pause') : t('tiktokAccounts.resume')}
                  className="flex size-9 items-center justify-center rounded-lg text-content-secondary ring-1 ring-border-subtle hover:bg-surface-sunken"
                >
                  {entry.active ? <Pause className="size-4" /> : <Play className="size-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => setEditing((current) => current && current.filter((_, at) => at !== index))}
                  title={t('common.delete')}
                  className="flex size-9 items-center justify-center rounded-lg text-danger-text ring-1 ring-border-subtle hover:bg-danger-subtle"
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
            ))}
            <Button
              variant="secondary"
              fullWidth
              icon={<Plus />}
              onClick={() =>
                setEditing((current) => [...(current ?? []), { id: '', label: '', number: '', note: null, active: true }])
              }
            >
              {t('tiktokAccounts.add')}
            </Button>
          </div>
        )}
      </Dialog>
    </section>
  );
}

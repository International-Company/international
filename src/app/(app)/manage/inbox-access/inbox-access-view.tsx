'use client';

import { useState } from 'react';
import { ChevronDown, Search, Users } from 'lucide-react';
import { NEEDS_REPLY, type InboxRight } from '@/core/security/inbox-access';
import { formatDateTime } from '@/i18n/format';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { wordsMatch } from '@/lib/arabic-search';
import { say } from '@/lib/failure';
import { Input, Switch } from '@/ui/form';
import { useToast } from '@/ui/overlay';
import { Badge, Card } from '@/ui/primitives';
import { cn, initials } from '@/ui/utils';

type Switched = 'enter' | InboxRight;

interface Person {
  id: string;
  nameAr: string;
  nameEn: string;
  roleAr: string;
  roleEn: string;
  /** Holds everything; only the numbers can be hidden from them. */
  manager: boolean;
  teller: boolean;
  rights: Record<Switched, boolean>;
  changedBy: string | null;
  changedAt: string | null;
}

const GROUPS: { key: 'see' | 'write' | 'work'; rights: Switched[] }[] = [
  { key: 'see', rights: ['enter', 'numbers', 'groups', 'profile'] },
  { key: 'write', rights: ['reply', 'media', 'start', 'edit', 'forward'] },
  { key: 'work', rights: ['notices'] },
];
const EVERY = GROUPS.flatMap((group) => group.rights);

/** A right that stands on another: entering first, and answering before any other way of writing. */
const usable = (rights: Record<Switched, boolean>, right: Switched) =>
  right === 'enter' || (rights.enter && (!NEEDS_REPLY.includes(right as InboxRight) || rights.reply));

/**
 * Each person's rights in the customers' WhatsApp, given and taken with a
 * switch; the tellers all at once at the top. Kept as it is pressed: there is
 * nothing to save and nobody is signed out.
 */
export function InboxAccessView({ initial }: { initial: Person[] }) {
  const { t, locale } = useLocale();
  const toast = useToast();
  const [people, setPeople] = useState(initial);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const tellers = people.filter((person) => person.teller && !person.manager);
  const nameOf = (person: Person) => (locale === 'ar' ? person.nameAr : person.nameEn) || person.nameAr;
  const managers = people.filter((person) => person.manager);
  const staff = people.filter((person) => !person.manager);
  const shown = staff.filter((person) => !query.trim() || wordsMatch(`${person.nameAr} ${person.nameEn}`, query));

  const change = async (where: string, ids: string[], right: Switched, on: boolean) => {
    if (busy || ids.length === 0) return;
    setBusy(`${where}:${right}`);
    try {
      setPeople(await api.put<Person[]>('/api/manage/inbox-access', { people: ids, right, on }));
      toast.success(t('inboxAccess.saved'), t(`inboxAccess.right.${right}`));
    } catch (cause) {
      toast.error(
        t('errors.title'),
        cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'),
      );
    } finally {
      setBusy(null);
    }
  };

  const switches = (where: string, group: Person[]) => (
    <div className="grid gap-x-8 gap-y-4 border-t border-border-subtle px-4 py-4 md:grid-cols-2">
      {GROUPS.map((section) => (
        <section key={section.key} className={section.key === 'write' ? 'md:row-span-2' : undefined}>
          <p className="mb-1 text-xs font-semibold text-content-tertiary">{t(`inboxAccess.group.${section.key}`)}</p>
          <ul className="divide-y divide-border-subtle">
            {section.rights.map((right) => {
              const having = group.filter((person) => person.rights[right]).length;
              const all = having === group.length;
              const some = having > 0 && !all;
              const ready = group.some((person) => usable(person.rights, right));
              const hint = NEEDS_REPLY.includes(right as InboxRight) && !ready && group.some((person) => person.rights.enter)
                ? t('inboxAccess.needsReply')
                : t(`inboxAccess.hint.${right}`);
              return (
                <li key={right} className="flex min-h-12 items-center gap-2 py-2">
                  <Switch
                    className={cn('flex-1 items-center', !ready && 'opacity-60')}
                    checked={all}
                    disabled={busy !== null || !ready}
                    onCheckedChange={(on) => void change(where, group.map((person) => person.id), right, on)}
                    label={
                      <span className="flex flex-wrap items-center gap-2 font-medium">
                        {t(`inboxAccess.right.${right}`)}
                        {some && <Badge tone="warning">{`${t('inboxAccess.mixed')} · ${having}/${group.length}`}</Badge>}
                      </span>
                    }
                    description={hint || undefined}
                  />
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      {tellers.length > 1 && (
        <Card className="overflow-hidden p-0">
          <button
            type="button"
            onClick={() => setOpen((current) => (current === 'tellers' ? null : 'tellers'))}
            aria-expanded={open === 'tellers'}
            className="flex w-full items-center gap-3 px-4 py-3 text-start hover:bg-surface-hover"
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary-subtle text-primary-text">
              <Users className="size-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-content">
                {t('inboxAccess.allTellers')} · {tellers.length}
              </span>
              <span className="block text-xs text-content-secondary">{t('inboxAccess.allHint')}</span>
            </span>
            <ChevronDown className={cn('size-4 shrink-0 text-content-tertiary transition-transform', open === 'tellers' && 'rotate-180')} />
          </button>
          {open === 'tellers' && switches('tellers', tellers)}
        </Card>
      )}

      <Card className="overflow-hidden p-0">
        {staff.length > 6 && (
          <div className="border-b border-border-subtle p-3">
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('inboxAccess.search')}
              iconStart={<Search className="size-4" />}
            />
          </div>
        )}
        {shown.length === 0 && <p className="px-4 py-10 text-center text-sm text-content-tertiary">{t('inboxAccess.none')}</p>}
        <ul className="divide-y divide-border-subtle">
          {shown.map((person) => {
            const expanded = open === person.id;
            const count = EVERY.filter((right) => person.rights[right] && usable(person.rights, right)).length;
            return (
              <li key={person.id}>
                <button
                  type="button"
                  onClick={() => setOpen((current) => (current === person.id ? null : person.id))}
                  aria-expanded={expanded}
                  className="flex w-full items-center gap-3 px-4 py-3 text-start hover:bg-surface-hover"
                >
                  <span className="grid size-10 shrink-0 place-items-center rounded-full bg-surface-sunken text-xs font-semibold text-content-secondary">
                    {initials(nameOf(person))}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-content">{nameOf(person)}</span>
                    <span className="block truncate text-xs text-content-tertiary">{locale === 'ar' ? person.roleAr : person.roleEn}</span>
                  </span>
                  <span
                    className={cn(
                      'shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums',
                      person.rights.enter ? 'bg-success-subtle text-success-text' : 'bg-surface-sunken text-content-tertiary',
                    )}
                  >
                    {person.rights.enter ? t('inboxAccess.full', { count, total: EVERY.length }) : t('inboxAccess.off')}
                  </span>
                  <ChevronDown className={cn('size-4 shrink-0 text-content-tertiary transition-transform', expanded && 'rotate-180')} />
                </button>
                {expanded && (
                  <>
                    {switches(person.id, [person])}
                    <p className="px-4 pb-3 text-xs text-content-tertiary">
                      {person.changedAt
                        ? t('inboxAccess.changed', { name: person.changedBy ?? '—', at: formatDateTime(person.changedAt, locale, 'Asia/Hebron') })
                        : t('inboxAccess.untouched')}
                    </p>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      </Card>

      {managers.length > 0 && (
        <Card className="overflow-hidden p-0">
          <div className="border-b border-border-subtle px-4 py-3">
            <p className="text-sm font-semibold text-content">{t('inboxAccess.managers')}</p>
            <p className="text-xs text-content-secondary">{t('inboxAccess.manager')}</p>
          </div>
          <ul className="divide-y divide-border-subtle">
            {managers.map((person) => (
              <li key={person.id} className="px-4 py-3">
                <Switch
                  className="items-center"
                  checked={person.rights.numbers}
                  disabled={busy !== null}
                  onCheckedChange={(on) => void change(person.id, [person.id], 'numbers', on)}
                  label={<span className="font-semibold">{nameOf(person)}</span>}
                  description={
                    t(person.rights.numbers ? 'inboxAccess.seesNumbers' : 'inboxAccess.numbersHidden') +
                    (person.changedAt
                      ? ` · ${t('inboxAccess.changed', { name: person.changedBy ?? '—', at: formatDateTime(person.changedAt, locale, 'Asia/Hebron') })}`
                      : '')
                  }
                />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

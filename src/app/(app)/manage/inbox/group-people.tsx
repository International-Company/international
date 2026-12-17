'use client';

import { useCallback, useEffect, useState } from 'react';
import { AtSign, Check, MessageSquarePlus, Phone, Search, SendHorizontal, UserPlus, Users, X } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import type { TranslateFn } from '@/i18n/translate';
import { api, ApiError } from '@/lib/api-client';
import { wordsMatch } from '@/lib/arabic-search';
import { say } from '@/lib/failure';
import type { Mention } from '@/modules/whatsapp/mentions';
import { candidateNumbers } from '@/modules/whatsapp/inbox-numbers';
import { MAX_GROUP_NAME, MAX_PEOPLE_AT_ONCE } from '@/modules/whatsapp/group-schemas';
import { Field, Input } from '@/ui/form';
import { Dialog, useToast } from '@/ui/overlay';
import { Badge, Button, Skeleton } from '@/ui/primitives';
import { isVeiled, searchable, shownPhone } from '@/lib/veiled-phone';
import { Avatar } from './chat-ui';

type PersonRef = { chatId: string } | { phone: string };

/** A conversation a person can be chosen from. */
export interface GroupCandidate {
  id: string;
  name: string | null;
  phone: string | null;
  group?: boolean;
}

interface Picked {
  key: string;
  ref: PersonRef;
  name: string | null;
  phone: string | null;
}

interface RefusedPerson {
  ref: PersonRef;
  name: string | null;
  phone: string | null;
  reason: 'privacy' | 'left' | 'noWhatsapp' | 'manager' | 'failed';
  canInvite: boolean;
}

interface Outcome {
  added: number;
  refused: RefusedPerson[];
}

const lastDigits = (phone: string | null) => (isVeiled(phone) ? phone! : (phone?.replace(/\D/g, '').slice(-9) ?? ''));
const keyOf = (ref: PersonRef) => ('chatId' in ref ? ref.chatId : `+${ref.phone}`);

function Who({ name, phone, t }: { name: string | null; phone: string | null; t: TranslateFn }) {
  // A number WhatsApp does not know stays as it was typed, with no country to put a + before.
  const number = phone ? (phone.startsWith('0') ? phone : shownPhone(phone)) : null;
  return (
    <span className="min-w-0 flex-1 text-start">
      <span className="block truncate text-sm font-semibold text-content">
        {name ?? (number ? <span className="ltr-content tabular-nums">{number}</span> : t('inbox.phoneHidden'))}
      </span>
      {name && number && !isVeiled(phone) && (
        <span className="block text-xs text-content-tertiary">
          <span className="ltr-content inline-block tabular-nums">{number}</span>
        </span>
      )}
    </span>
  );
}

function useFailure() {
  const { t } = useLocale();
  const toast = useToast();
  return useCallback(
    (cause: unknown) =>
      toast.error(
        t('errors.title'),
        cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'),
      ),
    [toast, t],
  );
}

/** People chosen for a group: from the conversations, or a number typed in the same box. */
function PeoplePicker({
  candidates,
  inside = [],
  picked,
  onChange,
}: {
  candidates: GroupCandidate[];
  /** Those already in the group: shown as such, not chosen again. */
  inside?: { phone: string | null; chatId: string | null }[];
  picked: Picked[];
  onChange: (picked: Picked[]) => void;
}) {
  const { t } = useLocale();
  const [query, setQuery] = useState('');
  const full = picked.length >= MAX_PEOPLE_AT_ONCE;
  const members = new Set(inside.map((member) => lastDigits(member.phone)).filter(Boolean));
  const chats = new Set(inside.map((member) => member.chatId).filter(Boolean));
  const isIn = (phone: string | null) => Boolean(phone) && members.has(lastDigits(phone));

  const people = candidates.filter((row) => !row.group);
  const digits = query.replace(/[^\d٠-٩]/g, '');
  const shown = people
    .filter(
      (row) =>
        !query.trim() ||
        wordsMatch(row.name ?? '', query) ||
        (digits.length > 0 && searchable(row.phone).includes((candidateNumbers(query)[0] ?? digits).slice(-9))),
    )
    .slice(0, 80);

  // A number typed that is nobody's conversation yet: offered as it is.
  const typed = candidateNumbers(query);
  const known = typed.length > 0 && people.some((row) => row.phone && typed.includes(row.phone));
  const fresh = typed.length > 0 && !known && !isIn(typed[0]!) ? query.trim() : null;

  const toggle = (person: Picked) => {
    if (picked.some((one) => one.key === person.key)) onChange(picked.filter((one) => one.key !== person.key));
    else if (!full) onChange([...picked, person]);
  };
  const addTyped = () => {
    if (!fresh || full) return;
    const key = `+${typed[0]}`;
    if (!picked.some((one) => one.key === key)) {
      onChange([...picked, { key, ref: { phone: fresh }, name: null, phone: typed.length === 1 ? typed[0]! : fresh }]);
    }
    setQuery('');
  };

  return (
    <div className="space-y-2">
      <Input
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            addTyped();
          }
        }}
        placeholder={t('inbox.groupMake.search')}
        aria-label={t('inbox.groupMake.search')}
        iconStart={<Search className="size-4" />}
      />
      {picked.length > 0 && (
        <ul className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
          {picked.map((person) => (
            <li key={person.key}>
              <button
                type="button"
                onClick={() => toggle(person)}
                title={t('common.remove')}
                className="inline-flex max-w-52 items-center gap-1 rounded-full bg-primary-subtle px-2.5 py-1 text-xs font-semibold text-primary-text hover:opacity-80"
              >
                <span className="truncate">
                  {person.name ?? <span className="ltr-content tabular-nums">{(isVeiled(person.phone) ? shownPhone(person.phone) : person.phone) ?? t('inbox.phoneHidden')}</span>}
                </span>
                <X className="size-3 shrink-0" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {full && <p className="text-xs text-warning-text">{t('inbox.groupMake.atMost', { count: MAX_PEOPLE_AT_ONCE })}</p>}
      <ul className="max-h-[38vh] divide-y divide-border-subtle overflow-y-auto rounded-xl ring-1 ring-border-subtle">
        {fresh && (
          <li>
            <button
              type="button"
              disabled={full}
              onClick={addTyped}
              className="flex w-full items-center gap-3 px-3 py-2 text-start hover:bg-surface-sunken disabled:opacity-60"
            >
              <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-success-subtle text-success-text">
                <Phone className="size-4" />
              </span>
              <span className="min-w-0 flex-1 text-sm font-semibold text-content">
                {t('inbox.groupMake.addNumber')} <span className="ltr-content inline-block tabular-nums">{fresh}</span>
              </span>
              <UserPlus className="size-4 text-content-tertiary" />
            </button>
          </li>
        )}
        {shown.map((row) => {
          // Found by the conversation too: WhatsApp keeps some people's numbers to itself.
          const already = chats.has(row.id) || isIn(row.phone);
          const on = picked.some((one) => one.key === row.id);
          return (
            <li key={row.id}>
              <button
                type="button"
                aria-pressed={on}
                disabled={already || (full && !on)}
                onClick={() => toggle({ key: row.id, ref: { chatId: row.id }, name: row.name, phone: row.phone })}
                className="flex w-full items-center gap-3 px-3 py-2 hover:bg-surface-sunken disabled:opacity-60"
              >
                <Avatar name={row.name} phone={row.phone} size="sm" />
                <Who name={row.name} phone={row.phone} t={t} />
                {already ? (
                  <span className="shrink-0 text-[11px] font-semibold text-content-tertiary">{t('inbox.groupMake.already')}</span>
                ) : (
                  <span
                    className={`inline-flex size-5 shrink-0 items-center justify-center rounded-full ${
                      on ? 'bg-primary text-white' : 'ring-1 ring-border-base'
                    }`}
                  >
                    {on && <Check className="size-3.5" />}
                  </span>
                )}
              </button>
            </li>
          );
        })}
        {shown.length === 0 && !fresh && (
          <li className="px-3 py-6 text-center text-sm text-content-tertiary">{t('inbox.groupMake.nobody')}</li>
        )}
      </ul>
      <p className="text-xs text-content-tertiary">{t('inbox.groupMake.seen')}</p>
    </div>
  );
}

/** Whom WhatsApp would not add, why, and the group's link to send them instead. */
function RefusedList({ chatId, refused }: { chatId: string; refused: RefusedPerson[] }) {
  const { t } = useLocale();
  const toast = useToast();
  const failure = useFailure();
  const [sending, setSending] = useState<string | null>(null);
  const [sent, setSent] = useState<string[]>([]);

  const invite = async (person: RefusedPerson) => {
    const key = keyOf(person.ref);
    setSending(key);
    try {
      await api.post(`/api/inbox/mine/${encodeURIComponent(chatId)}/invite`, { person: person.ref });
      setSent((current) => [...current, key]);
      toast.success(t('inbox.groupMake.linkSent'));
    } catch (cause) {
      failure(cause);
    } finally {
      setSending(null);
    }
  };

  return (
    <div className="space-y-2">
      <p className="text-sm font-semibold text-warning-text">{t('inbox.groupMake.notAdded', { count: refused.length })}</p>
      <ul className="max-h-[45vh] divide-y divide-border-subtle overflow-y-auto rounded-xl ring-1 ring-border-subtle">
        {refused.map((person) => {
          const key = keyOf(person.ref);
          return (
            <li key={key} className="flex items-center gap-3 px-3 py-2">
              <Avatar name={person.name} phone={person.phone} size="sm" />
              <span className="min-w-0 flex-1">
                <Who name={person.name} phone={person.phone} t={t} />
                <span className="block text-xs text-content-secondary">{t(`inbox.groupMake.reason.${person.reason}`)}</span>
              </span>
              {person.canInvite &&
                (sent.includes(key) ? (
                  <Badge tone="success">{t('inbox.groupMake.linkSent')}</Badge>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<SendHorizontal className="rtl:-scale-x-100" />}
                    loading={sending === key}
                    disabled={sending !== null}
                    onClick={() => void invite(person)}
                  >
                    {t('inbox.groupMake.sendLink')}
                  </Button>
                ))}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** A new group of the number: its name, and the people in it. Mounted while it is open. */
export function NewGroupDialog({
  candidates,
  onClose,
  onMade,
}: {
  candidates: GroupCandidate[];
  onClose: () => void;
  /** Made: the group's conversation, to be opened. */
  onMade: (chatId: string) => void;
}) {
  const { t } = useLocale();
  const toast = useToast();
  const failure = useFailure();
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<Picked[]>([]);
  const [making, setMaking] = useState(false);
  const [made, setMade] = useState<(Outcome & { id: string }) | null>(null);

  const make = async () => {
    if (making || !name.trim() || picked.length === 0) return;
    setMaking(true);
    try {
      const result = await api.post<Outcome & { id: string }>('/api/inbox/mine/groups/new', {
        name,
        people: picked.map((person) => person.ref),
      });
      toast.success(t('inbox.groupMake.made', { count: result.added }));
      onMade(result.id);
      if (result.refused.length === 0) onClose();
      else setMade(result);
    } catch (cause) {
      failure(cause);
    } finally {
      setMaking(false);
    }
  };

  return (
    <Dialog
      open
      onClose={making ? () => undefined : onClose}
      closeOnBackdrop={false}
      title={t('inbox.groupMake.title')}
      description={made ? undefined : t('inbox.groupMake.hint')}
      footer={
        made ? (
          <Button onClick={onClose}>{t('common.close')}</Button>
        ) : (
          <Button
            icon={<MessageSquarePlus />}
            loading={making}
            disabled={!name.trim() || picked.length === 0}
            onClick={() => void make()}
          >
            {t('inbox.groupMake.make')}
            {picked.length > 0 ? ` (${picked.length})` : ''}
          </Button>
        )
      }
    >
      {made ? (
        <RefusedList chatId={made.id} refused={made.refused} />
      ) : (
        <div className="space-y-3">
          <Field label={t('inbox.groupMake.name')} required>
            {(field) => (
              <Input {...field} autoFocus maxLength={MAX_GROUP_NAME} value={name} onChange={(event) => setName(event.target.value)} />
            )}
          </Field>
          <PeoplePicker candidates={candidates} picked={picked} onChange={setPicked} />
        </div>
      )}
    </Dialog>
  );
}

export interface Members {
  canAdd: boolean;
  members: { id: string; name: string | null; phone: string | null; admin: boolean; me: boolean; chatId: string | null; mention: Mention | null }[];
}

/** Who is in the group, in the panel beside it, and people added to it. */
export function GroupMembers({
  chatId,
  candidates,
  mayAdd,
  onMention,
}: {
  chatId: string;
  candidates: GroupCandidate[];
  /** The supervisor and the manager; the others see who is in it. */
  mayAdd: boolean;
  /** Asks one of them something in the group: their name put in the box. */
  onMention?: (person: Mention) => void;
}) {
  const { t } = useLocale();
  const toast = useToast();
  const failure = useFailure();
  const [group, setGroup] = useState<Members | null>(null);
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [picked, setPicked] = useState<Picked[]>([]);
  const [refused, setRefused] = useState<RefusedPerson[]>([]);
  const path = `/api/inbox/mine/${encodeURIComponent(chatId)}/members`;

  const load = useCallback(
    (current: () => boolean = () => true) =>
      api
        .get<Members>(path)
        .then((read) => {
          if (!current()) return;
          setGroup(read);
          setFailed(false);
        })
        .catch(() => {
          if (current()) setFailed(true);
        }),
    [path],
  );
  useEffect(() => {
    let here = true;
    setGroup(null);
    setFailed(false);
    void load(() => here);
    return () => {
      here = false;
    };
  }, [load]);

  const close = () => {
    setAdding(false);
    setPicked([]);
    setRefused([]);
  };
  const add = async () => {
    if (saving || picked.length === 0) return;
    setSaving(true);
    try {
      const result = await api.post<Outcome>(path, { people: picked.map((person) => person.ref) });
      if (result.added > 0) toast.success(t('inbox.groupMake.added', { count: result.added }));
      if (result.refused.length === 0) close();
      else setRefused(result.refused);
      void load();
    } catch (cause) {
      failure(cause);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-2xl bg-surface p-3 ring-1 ring-border-subtle">
      <div className="mb-2 flex items-center gap-1.5 text-xs font-bold text-content-tertiary">
        <Users className="size-3.5" />
        <span className="flex-1">{group ? t('inbox.groupMembers', { count: group.members.length }) : t('inbox.groupMake.members')}</span>
        {mayAdd && group?.canAdd && (
          <Button size="sm" variant="secondary" icon={<UserPlus />} onClick={() => setAdding(true)}>
            {t('inbox.groupMake.add')}
          </Button>
        )}
      </div>
      {mayAdd && group && !group.canAdd && <p className="mb-2 text-xs text-content-tertiary">{t('inbox.groupMake.adminsOnly')}</p>}
      {failed ? (
        <div className="space-y-2 py-3 text-center">
          <p className="text-sm text-content-tertiary">{t('errors.groupNoAnswer')}</p>
          <Button size="sm" variant="secondary" onClick={() => void load()}>
            {t('common.retry')}
          </Button>
        </div>
      ) : !group ? (
        <Skeleton className="h-32 w-full rounded-xl" />
      ) : (
        <ul className="max-h-80 divide-y divide-border-subtle overflow-y-auto">
          {group.members.map((member) => (
            <li key={member.id} className="flex items-center gap-2.5 py-2">
              <Avatar name={member.me ? t('inbox.you') : member.name} phone={member.phone} size="sm" />
              <Who name={member.me ? t('inbox.you') : member.name} phone={member.phone} t={t} />
              {member.admin && <Badge tone="success">{t('inbox.groupMake.admin')}</Badge>}
              {onMention && member.mention && (
                <button
                  type="button"
                  aria-label={t('inbox.mention.one', { name: member.mention.name })}
                  title={t('inbox.mention.one', { name: member.mention.name })}
                  onClick={() => onMention(member.mention!)}
                  className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-content-tertiary hover:bg-surface-sunken hover:text-primary-text"
                >
                  <AtSign className="size-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {adding && (
        <Dialog
          open
          onClose={saving ? () => undefined : close}
          closeOnBackdrop={false}
          title={t('inbox.groupMake.add')}
          footer={
            refused.length > 0 ? (
              <Button onClick={close}>{t('common.close')}</Button>
            ) : (
              <Button icon={<UserPlus />} loading={saving} disabled={picked.length === 0} onClick={() => void add()}>
                {t('inbox.groupMake.add')}
                {picked.length > 0 ? ` (${picked.length})` : ''}
              </Button>
            )
          }
        >
          {refused.length > 0 ? (
            <RefusedList chatId={chatId} refused={refused} />
          ) : (
            <PeoplePicker
              candidates={candidates}
              inside={group?.members}
              picked={picked}
              onChange={setPicked}
            />
          )}
        </Dialog>
      )}
    </div>
  );
}

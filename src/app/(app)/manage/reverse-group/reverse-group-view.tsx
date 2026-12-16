'use client';

import { useState } from 'react';
import { Plus, RotateCcw, X } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import {
  DEFAULT_WORDS,
  readReverseWord,
  reverseMoney,
  WORD_KINDS,
  wordRefusal,
  type ReverseWords,
  type WordKind,
} from '@/modules/bank/reverse-words';
import { readTransferRequests } from '@/modules/bank/transfer-request';
import { Input, Textarea } from '@/ui/form';
import { useToast } from '@/ui/overlay';
import { Button, Card, CardBody, CardHeader } from '@/ui/primitives';
import { GroupPicker } from '../settings/group-picker';

interface Group {
  id: string;
  name: string;
  size: number;
  account: 'main' | 'second' | 'private';
}

const ABOUT: Record<WordKind, { title: string; hint: string; example: string }> = {
  IN: { title: 'إضافة رصيد', hint: 'تُكتب مع المبلغ: «2000 قسم الذهب». وعلامة «…» تعني أي كلام بين الكلمتين.', example: 'مثلاً: ذهب' },
  OUT: { title: 'سحب من الرصيد', hint: 'تُكتب مع المبلغ: «سحب 500» أو «500 سحب».', example: 'مثلاً: أخذت' },
  DONE: { title: 'تم تنفيذ الحركة', hint: 'تُكتب وحدها رداً على الحركة، فيُخصم مبلغها.', example: 'مثلاً: نفذت' },
  ASK_LEFT: { title: 'السؤال عن المتبقي', hint: 'تُكتب وحدها، فيرد البوت بالرصيد.', example: 'مثلاً: كم ضل' },
  CANCEL: { title: 'إلغاء حركة', hint: 'تُكتب وحدها رداً على الحركة، فتُلغى من الحساب وتبقى محفوظة.', example: 'مثلاً: تراجع' },
};

/** What the bot would make of a message, in the manager's words. */
function meaningOf(text: string, words: ReverseWords, channels: string[]): { ok: boolean; line: string } | null {
  if (!text.trim()) return null;
  // Read in the bot's own order: a transfer asked for comes before any word.
  const transfers = readTransferRequests(text, channels);
  if (transfers.length > 0) {
    return { ok: true, line: `حركة للتنفيذ: ${transfers.map((entry) => reverseMoney(entry.amount, entry.currency)).join(' + ')}. تُخصم عند تنفيذها.` };
  }
  const word = readReverseWord(text, words);
  if (!word) return { ok: false, line: 'لن يفهمها البوت، ولن يُحسب شيء.' };
  switch (word.kind) {
    case 'IN':
      return { ok: true, line: `إضافة رصيد: ${reverseMoney(word.amount, word.currency)}` };
    case 'OUT':
      return { ok: true, line: `سحب من الرصيد: ${reverseMoney(word.amount, word.currency)}` };
    case 'DONE':
      return { ok: true, line: 'تم تنفيذ الحركة، إذا كُتبت رداً عليها.' };
    case 'ASK_LEFT':
      return { ok: true, line: 'سؤال عن المتبقي: يرد البوت بالرصيد.' };
    case 'CANCEL':
      return { ok: true, line: 'إلغاء الحركة، إذا كُتبت رداً عليها.' };
  }
}

/** The reverse-movements group in one place: which group it is, and what is understood of what is written in it. */
export function ReverseGroupView({
  group: linked,
  words: stored,
  channels,
  canManage,
}: {
  group: { id: string; name: string } | null;
  words: ReverseWords;
  channels: string[];
  canManage: boolean;
}) {
  const { t } = useLocale();
  const toast = useToast();
  const [group, setGroup] = useState(linked);
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [busy, setBusy] = useState<'groups' | 'group' | 'words' | null>(null);
  const [saved, setSaved] = useState(stored);
  const [words, setWords] = useState(stored);
  const [tried, setTried] = useState('');

  const changed = JSON.stringify(words) !== JSON.stringify(saved);
  const original = JSON.stringify(words) === JSON.stringify(DEFAULT_WORDS);
  const meaning = meaningOf(tried, words, channels);

  const failure = (cause: unknown) =>
    toast.error(
      t('errors.title'),
      cause instanceof ApiError
        ? cause.issues[0]?.message || say(t, cause.messageKey, cause.params) || cause.message
        : t('errors.generic'),
    );

  const openGroups = async () => {
    setBusy('groups');
    try {
      setGroups(await api.get<Group[]>('/api/admin/whatsapp/groups'));
    } catch (cause) {
      failure(cause);
    } finally {
      setBusy(null);
    }
  };

  const saveGroup = async (id: string) => {
    const name = groups?.find((entry) => entry.id === id)?.name ?? '';
    setBusy('group');
    try {
      await api.post('/api/admin/whatsapp', { action: 'route', category: 'REVERSE_MOVES', id, name });
      setGroup(id ? { id, name } : null);
      setGroups(null);
      toast.success(t('whatsapp.groupSaved'));
    } catch (cause) {
      failure(cause);
    } finally {
      setBusy(null);
    }
  };

  const saveWords = async () => {
    setBusy('words');
    try {
      const kept = await api.put<ReverseWords>('/api/admin/reverse-group', words);
      setSaved(kept);
      setWords(kept);
      toast.success('حُفظت الكلمات');
    } catch (cause) {
      failure(cause);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <Card className="overflow-visible">
        <CardHeader title="المجموعة" description="يعمل الحساب في هذه المجموعة وحدها." />
        <CardBody>
          <div className="flex flex-wrap items-center justify-between gap-3">
            {groups === null ? (
              <span className={group ? 'font-semibold text-content' : 'text-sm text-content-tertiary'}>
                {group ? group.name || group.id : 'لم تُربط مجموعة بعد'}
              </span>
            ) : (
              <GroupPicker
                groups={groups}
                value={group?.id ?? ''}
                currentName={group?.name}
                unsetLabel="بدون مجموعة"
                ariaLabel="المجموعة"
                disabled={busy === 'group'}
                labelOf={(entry) =>
                  `${entry.name} (${entry.size})${entry.account === 'main' ? '' : ` · ${t(entry.account === 'second' ? 'whatsapp.secondShort' : 'whatsapp.privateShort')}`}`
                }
                onChange={(id) => void saveGroup(id)}
              />
            )}
            {canManage &&
              (groups === null ? (
                <Button size="sm" variant="secondary" loading={busy === 'groups'} onClick={() => void openGroups()}>
                  {group ? 'تغيير المجموعة' : 'اختيار المجموعة'}
                </Button>
              ) : (
                <Button size="sm" variant="ghost" onClick={() => setGroups(null)}>
                  {t('common.close')}
                </Button>
              ))}
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="ما يفهمه البوت"
          description="تعمل الكلمات على ما يُكتب بعد الحفظ. صورة الإيصال و👍 تعملان دائماً."
        />
        <CardBody className="space-y-5">
          {WORD_KINDS.map((kind) => (
            <WordList
              key={kind}
              kind={kind}
              words={words}
              canManage={canManage}
              onChange={(list) => setWords((current) => ({ ...current, [kind]: list }))}
            />
          ))}
          {canManage && (
            <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle pt-4">
              <Button variant="primary" loading={busy === 'words'} disabled={!changed} onClick={() => void saveWords()}>
                حفظ الكلمات
              </Button>
              {!original && (
                <Button variant="ghost" icon={<RotateCcw />} onClick={() => setWords(DEFAULT_WORDS)}>
                  إرجاع الكلمات الأصلية
                </Button>
              )}
              {changed && <span className="text-xs font-semibold text-warning-text">تغييرات غير محفوظة</span>}
            </div>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="جرّب رسالة" description="اكتبها كما ستُكتب في المجموعة. لا يُرسل شيء ولا يُحسب." />
        <CardBody className="space-y-3">
          <Textarea value={tried} onChange={(event) => setTried(event.target.value)} rows={2} maxLength={500} placeholder="2000 قسم الذهب" aria-label="رسالة للتجربة" />
          {meaning && (
            <p
              role="status"
              className={`rounded-xl px-3 py-2.5 text-sm font-semibold ${meaning.ok ? 'bg-success-subtle text-success-text' : 'bg-surface-sunken text-content-secondary'}`}
            >
              {meaning.line}
              {changed && <span className="block text-xs font-normal">حسب الكلمات أعلاه بعد حفظها.</span>}
            </p>
          )}
        </CardBody>
      </Card>
    </div>
  );
}

function WordList({
  kind,
  words,
  canManage,
  onChange,
}: {
  kind: WordKind;
  words: ReverseWords;
  canManage: boolean;
  onChange: (list: string[]) => void;
}) {
  const [typed, setTyped] = useState('');
  const [refusal, setRefusal] = useState<string | null>(null);
  const about = ABOUT[kind];
  const list = words[kind];

  const add = () => {
    const word = typed.replace(/\s+/g, ' ').replace(/\.{2,}/g, '…').trim();
    if (!word) return;
    const why = wordRefusal(kind, word, words);
    setRefusal(why);
    if (why) return;
    onChange([...list, word]);
    setTyped('');
  };

  return (
    <section aria-label={about.title} className="space-y-2">
      <div>
        <h3 className="text-sm font-semibold text-content">{about.title}</h3>
        <p className="text-xs text-content-secondary">{about.hint}</p>
      </div>
      {list.length === 0 ? (
        <p className="text-xs font-semibold text-warning-text">لا كلمات: لن يفهم البوت هذا المعنى كتابةً.</p>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {list.map((word) => (
            <li key={word} className="inline-flex items-center rounded-full bg-surface-sunken ps-3 text-sm text-content ring-1 ring-border-subtle">
              <span className={canManage ? 'py-1.5' : 'py-1.5 pe-3'}>{word}</span>
              {canManage && (
                <button
                  type="button"
                  aria-label={`حذف «${word}»`}
                  onClick={() => onChange(list.filter((entry) => entry !== word))}
                  className="inline-flex size-9 items-center justify-center rounded-full text-content-tertiary hover:text-danger-text"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canManage && (
        <div className="flex max-w-md gap-2">
          <div className="min-w-0 flex-1">
            <Input
              value={typed}
              maxLength={40}
              placeholder={about.example}
              aria-label={`كلمة جديدة: ${about.title}`}
              onChange={(event) => {
                setTyped(event.target.value);
                setRefusal(null);
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                add();
              }}
            />
          </div>
          <Button variant="secondary" icon={<Plus />} disabled={!typed.trim()} onClick={add}>
            إضافة
          </Button>
        </div>
      )}
      {refusal && <p role="alert" className="text-xs font-semibold text-danger-text">{refusal}</p>}
    </section>
  );
}

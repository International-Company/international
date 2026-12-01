'use client';

import { useMemo, useRef, useState } from 'react';
import { CheckCircle2, FileUp, Loader2, Sparkles, TriangleAlert } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { say } from '@/lib/failure';
import { Badge, Button } from '@/ui/primitives';
import { Dialog, useToast } from '@/ui/overlay';
import { cn } from '@/ui/utils';
import { networkLabel } from '../inbox/notice-panel';

type Direction = 'IN' | 'OUT' | 'BOTH';

interface Read {
  country: string;
  written: string;
  network: string | null;
  direction: Direction;
  match: { chat: string; name: string; score: number } | null;
  exists: string | null;
}

interface Line extends Read {
  keep: boolean;
  groupChat: string;
}

const MAX_BYTES = 10 * 1024 * 1024;
const ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.xlsx,.csv,.txt,application/pdf,image/*';

/** A file as base64, without its data: prefix. */
function base64Of(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/**
 * Countries linked to groups from a file the office keeps: the file read by
 * the AI, each country shown with the group it names matched to the office's
 * own groups, for a person to correct and choose — then linked at once.
 */
export function ImportRoutes({
  open,
  onClose,
  groups,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  groups: { chat: string; name: string }[];
  onDone: () => void;
}) {
  const { t } = useLocale();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [stage, setStage] = useState<'pick' | 'reading' | 'review' | 'linking'>('pick');
  const [fileName, setFileName] = useState('');
  const [lines, setLines] = useState<Line[]>([]);

  const reset = () => {
    setStage('pick');
    setLines([]);
    setFileName('');
  };
  const close = () => {
    if (stage === 'reading' || stage === 'linking') return;
    reset();
    onClose();
  };

  const failure = (cause: unknown) =>
    toast.error(t('errors.title'), cause instanceof ApiError ? say(t, cause.messageKey, cause.params) || cause.message : t('errors.generic'));

  const read = async (file: File) => {
    if (file.size > MAX_BYTES) {
      toast.error('الملف كبير', 'الحد الأقصى 10 ميغابايت.');
      return;
    }
    setFileName(file.name);
    setStage('reading');
    try {
      const data = await base64Of(file);
      const result = await api.post<{ rows: Read[] }>('/api/remittance-routes/import', {
        action: 'read',
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        data,
      });
      setLines(result.rows.map((row) => ({ ...row, keep: Boolean(row.match) && !row.exists, groupChat: row.match?.chat ?? '' })));
      setStage('review');
    } catch (cause) {
      failure(cause);
      setStage('pick');
    }
  };

  const chosen = lines.filter((line) => line.keep && line.groupChat);
  const counts = useMemo(
    () => ({
      sure: lines.filter((line) => line.match && line.match.score >= 0.99).length,
      near: lines.filter((line) => line.match && line.match.score < 0.99).length,
      none: lines.filter((line) => !line.match).length,
      linked: lines.filter((line) => line.exists).length,
    }),
    [lines],
  );

  const link = async () => {
    setStage('linking');
    try {
      const result = await api.post<{ created: number; skipped: { country: string; reason?: string }[] }>('/api/remittance-routes/import', {
        action: 'apply',
        rows: chosen.map((line) => ({
          country: line.country.trim(),
          network: line.network,
          direction: line.direction,
          groupChat: line.groupChat,
          groupName: groups.find((group) => group.chat === line.groupChat)?.name ?? line.match?.name ?? null,
        })),
      });
      toast.success(
        `رُبطت ${result.created} دولة بمجموعاتها`,
        result.skipped.length ? `لم يُربط ${result.skipped.length}: ${result.skipped.map((row) => row.country).join('، ')} — مربوطة مسبقاً أو ناقصة.` : undefined,
      );
      onDone();
      reset();
      onClose();
    } catch (cause) {
      failure(cause);
      setStage('review');
    }
  };

  const update = (index: number, patch: Partial<Line>) => setLines((current) => current.map((line, at) => (at === index ? { ...line, ...patch } : line)));

  return (
    <Dialog
      open={open}
      onClose={close}
      closeOnBackdrop={false}
      size={stage === 'review' || stage === 'linking' ? 'xl' : 'md'}
      title="استيراد الدول والمجموعات من ملف"
      description={
        stage === 'review' || stage === 'linking'
          ? `قُرئ «${fileName}». راجع كل صف، وصحّح المجموعة إن لزم، ثم اضغط «ربط».`
          : 'ارفع ملف PDF أو صورة للقائمة أو ملف Excel، فيقرأ الذكاء الاصطناعي كل دولة ومجموعتها ويطابقها مع مجموعات واتساب لديك. لا يُربط شيء قبل مراجعتك.'
      }
      footer={
        stage === 'review' || stage === 'linking' ? (
          <div className="flex w-full flex-wrap items-center gap-2">
            <span className="text-xs text-content-tertiary">
              محدد للربط: <b className="text-content">{chosen.length}</b> من {lines.length}
            </span>
            <Button variant="secondary" className="ms-auto" onClick={reset} disabled={stage === 'linking'}>
              ملف آخر
            </Button>
            <Button variant="primary" loading={stage === 'linking'} disabled={chosen.length === 0} onClick={() => void link()}>
              ربط {chosen.length} دولة
            </Button>
          </div>
        ) : undefined
      }
    >
      {stage === 'pick' && (
        <button
          type="button"
          onClick={() => input.current?.click()}
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            const file = event.dataTransfer.files[0];
            if (file) void read(file);
          }}
          className="flex w-full flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-border-strong bg-surface-sunken/50 px-6 py-10 text-center transition hover:border-primary hover:bg-primary-subtle/40"
        >
          <span className="grid size-14 place-items-center rounded-2xl bg-primary-subtle text-primary-text">
            <FileUp className="size-7" />
          </span>
          <span className="text-sm font-black">اسحب الملف هنا أو اضغط لاختياره</span>
          <span className="text-xs text-content-tertiary">PDF، صورة (JPG / PNG)، Excel أو CSV — حتى 10 ميغابايت</span>
          <input
            ref={input}
            type="file"
            accept={ACCEPT}
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void read(file);
            }}
          />
        </button>
      )}

      {stage === 'reading' && (
        <div className="flex flex-col items-center gap-3 py-12 text-center">
          <span className="relative grid size-14 place-items-center rounded-2xl bg-primary-subtle text-primary-text">
            <Sparkles className="size-7" />
            <Loader2 className="absolute -end-1 -top-1 size-5 animate-spin text-primary" />
          </span>
          <span className="text-sm font-black">يقرأ الذكاء الاصطناعي «{fileName}»…</span>
          <span className="text-xs text-content-tertiary">يستخرج الدول والمجموعات ويطابقها مع مجموعاتك. قد يستغرق ذلك دقيقة.</span>
        </div>
      )}

      {(stage === 'review' || stage === 'linking') && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2 text-[11px]">
            <Badge tone="success">مطابقة تامة {counts.sure}</Badge>
            <Badge tone="primary">مطابقة تقريبية {counts.near}</Badge>
            <Badge tone="warning">بلا مطابقة {counts.none}</Badge>
            {counts.linked > 0 && <Badge tone="neutral">مربوطة مسبقاً {counts.linked}</Badge>}
          </div>
          {lines.length === 0 ? (
            <p className="rounded-xl bg-surface-sunken px-4 py-6 text-center text-sm text-content-tertiary">لم يُعثر في الملف على دول ومجموعات.</p>
          ) : (
            <div className="max-h-[55vh] overflow-auto rounded-xl ring-1 ring-border-subtle">
              <table className="w-full min-w-[720px] text-sm">
                <thead className="sticky top-0 z-10 bg-surface-sunken text-[11px] text-content-tertiary">
                  <tr>
                    <th className="w-10 px-3 py-2">
                      <input
                        type="checkbox"
                        aria-label="تحديد الكل"
                        checked={lines.length > 0 && lines.every((line) => line.keep || !line.groupChat)}
                        onChange={(event) => setLines((current) => current.map((line) => ({ ...line, keep: event.target.checked && Boolean(line.groupChat) })))}
                        className="size-4 accent-[var(--primary)]"
                      />
                    </th>
                    <th className="px-3 py-2 text-start font-semibold">الدولة</th>
                    <th className="px-3 py-2 text-start font-semibold">في الملف</th>
                    <th className="px-3 py-2 text-start font-semibold">مجموعة واتساب</th>
                    <th className="px-3 py-2 text-start font-semibold">الطريقة / الاتجاه</th>
                    <th className="px-3 py-2 text-start font-semibold">الحالة</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line, index) => (
                    <tr key={index} className={cn('border-t border-border-subtle', !line.keep && 'bg-surface-sunken/40 text-content-tertiary')}>
                      <td className="px-3 py-2">
                        <input
                          type="checkbox"
                          aria-label={line.country}
                          checked={line.keep}
                          disabled={!line.groupChat}
                          onChange={(event) => update(index, { keep: event.target.checked })}
                          className="size-4 accent-[var(--primary)]"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <input
                          value={line.country}
                          onChange={(event) => update(index, { country: event.target.value })}
                          className="h-8 w-32 rounded-lg bg-surface px-2 text-sm font-bold ring-1 ring-border-subtle focus:outline-none focus:ring-2 focus:ring-primary"
                        />
                      </td>
                      <td className="max-w-[10rem] truncate px-3 py-2 text-xs" title={line.written}>
                        {line.written}
                      </td>
                      <td className="px-3 py-2">
                        <select
                          value={line.groupChat}
                          onChange={(event) => update(index, { groupChat: event.target.value, keep: Boolean(event.target.value) && !line.exists })}
                          className={cn(
                            'h-8 w-52 rounded-lg bg-surface px-2 text-xs ring-1 focus:outline-none focus:ring-2 focus:ring-primary',
                            line.groupChat ? 'ring-border-subtle' : 'ring-warning',
                          )}
                        >
                          <option value="">— اختر مجموعة —</option>
                          {groups.map((group) => (
                            <option key={group.chat} value={group.chat}>
                              {group.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-2 text-xs">
                        {line.network ? networkLabel(t, line.network) : 'كل الطرق'} ·{' '}
                        {line.direction === 'IN' ? 'الواردة' : line.direction === 'OUT' ? 'الصادرة' : 'الاثنتان'}
                      </td>
                      <td className="px-3 py-2 text-xs">
                        {line.exists ? (
                          <span className="inline-flex items-center gap-1 text-content-tertiary" title={line.exists}>
                            <TriangleAlert className="size-3.5" /> مربوطة بـ {line.exists}
                          </span>
                        ) : !line.groupChat ? (
                          <span className="inline-flex items-center gap-1 font-bold text-warning-text">
                            <TriangleAlert className="size-3.5" /> اختر مجموعة
                          </span>
                        ) : line.match && line.match.chat === line.groupChat && line.match.score < 0.99 ? (
                          <span className="font-bold text-primary-text">مطابقة تقريبية — تأكد</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-bold text-success-text">
                            <CheckCircle2 className="size-3.5" /> جاهزة
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}

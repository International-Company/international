'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { api } from '@/lib/api-client';
import { Field, Textarea } from '@/ui/form';
import { cn } from '@/ui/utils';
import { addressGroups, checkAddress, type AddressCheck } from '@/modules/usdt/address-check';

interface Reading {
  available: boolean;
  check: AddressCheck | null;
  shownNetwork: string | null;
  memo: string | null;
}

/** What the screen named, in the families an address can be told apart by. */
function familyOf(shown: string): AddressCheck['network'] | null {
  const word = shown.toUpperCase();
  if (/TRC|TRON|TRX/.test(word)) return 'TRON';
  if (/BEP|BSC|BNB|ERC|ETH|ARB|POLYGON|MATIC|OP|BASE|AVAX/.test(word)) return 'EVM';
  if (/SOL/.test(word)) return 'SOLANA';
  if (/TON/.test(word)) return 'TON';
  if (/BTC|BITCOIN/.test(word)) return 'BTC';
  return null;
}

/**
 * The address the coins go to: pasted, or read off the customer's screenshot
 * the moment it is attached. Whatever is in the field is checked as it is —
 * its network, and its own checksum where it carries one — and shown in fours
 * with its ends marked, to compare against the customer's screen.
 */
export function AddressBox({
  label,
  hint,
  address,
  onAddress,
  photo,
}: {
  label: string;
  hint: string;
  address: string;
  onAddress: (value: string) => void;
  /** The address photo attached: read once, when it is. */
  photo: string | null;
}) {
  const [reading, setReading] = useState(false);
  const [read, setRead] = useState<Reading | null>(null);
  const lastPhoto = useRef<string | null>(null);
  const current = useRef(address);
  current.current = address;

  useEffect(() => {
    if (!photo) {
      lastPhoto.current = null;
      setRead(null);
      return;
    }
    if (photo === lastPhoto.current) return;
    lastPhoto.current = photo;
    let stopped = false;
    setReading(true);
    setRead(null);
    api
      .post<Reading>('/api/usdt/sales/read-address', { photo })
      .then((result) => {
        if (stopped || lastPhoto.current !== photo) return;
        setRead(result);
        // An empty field takes what was read; one already written is offered it instead.
        if (result.check?.address && !current.current.trim()) onAddress(result.check.address);
      })
      .catch(() => {
        if (!stopped) setRead({ available: true, check: null, shownNetwork: null, memo: null });
      })
      .finally(() => {
        if (!stopped) setReading(false);
      });
    return () => {
      stopped = true;
    };
    // onAddress is the parent's setter: stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photo]);

  const check = useMemo(() => checkAddress(address), [address]);
  const offered = read?.check?.address && check?.address !== read.check.address ? read.check.address : null;
  const shownFamily = read?.shownNetwork ? familyOf(read.shownNetwork) : null;
  const mismatch = Boolean(check && shownFamily && check.network !== 'UNKNOWN' && shownFamily !== check.network);

  return (
    <div className="space-y-2">
      <Field label={label} hint={hint}>
        {(props) => (
          <Textarea
            {...props}
            rows={2}
            dir="ltr"
            maxLength={300}
            spellCheck={false}
            autoComplete="off"
            value={address}
            onChange={(event) => onAddress(event.target.value)}
            className="font-mono"
          />
        )}
      </Field>

      {reading && (
        <p className="flex items-center gap-2 rounded-xl bg-surface-sunken px-3 py-2 text-xs text-content-secondary">
          <Loader2 className="size-4 animate-spin" />
          جارٍ قراءة العنوان من الصورة…
        </p>
      )}
      {!reading && read && !read.check && (
        <p className="rounded-xl bg-warning-subtle px-3 py-2 text-xs font-medium text-warning-text">
          {read.available ? 'لم يُقرأ عنوان واضح من الصورة — اكتبه أو الصقه يدوياً.' : 'قراءة الصور غير مفعّلة — اكتب العنوان يدوياً.'}
        </p>
      )}
      {!reading && offered && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-primary-subtle/60 px-3 py-2 text-xs">
          <span className="text-content-secondary">قُرئ من الصورة عنوان آخر:</span>
          <span dir="ltr" className="min-w-0 break-all font-mono font-semibold text-content">{offered}</span>
          <button
            type="button"
            onClick={() => onAddress(offered)}
            className="ms-auto rounded-lg bg-primary px-2.5 py-1 font-semibold text-white hover:bg-primary/90"
          >
            استعمل المقروء
          </button>
        </div>
      )}

      {check && (
        <div
          className={cn(
            'overflow-hidden rounded-xl ring-1',
            check.status === 'bad' || mismatch
              ? 'ring-danger-border'
              : check.status === 'ok'
                ? 'ring-success-border'
                : check.network === 'UNKNOWN'
                  ? 'ring-warning-border'
                  : 'ring-border-subtle',
          )}
        >
          <div
            className={cn(
              'flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-xs font-semibold',
              check.status === 'bad' || mismatch
                ? 'bg-danger-subtle text-danger-text'
                : check.status === 'ok'
                  ? 'bg-success-subtle text-success-text'
                  : check.network === 'UNKNOWN'
                    ? 'bg-warning-subtle text-warning-text'
                    : 'bg-surface-sunken text-content-secondary',
            )}
          >
            {check.label && <span className="rounded-md bg-surface px-2 py-0.5 text-content ring-1 ring-border-subtle">{check.label}</span>}
            <span>
              {check.status === 'ok'
                ? '✓ العنوان سليم — رمز التحقق مطابق'
                : check.status === 'bad'
                  ? 'العنوان فيه خطأ — حرف واحد على الأقل غير صحيح، قارنه بالصورة'
                  : check.network === 'UNKNOWN'
                    ? 'صيغة عنوان غير معروفة — تأكد منه قبل الإرسال'
                    : check.network === 'EVM'
                      ? 'صيغة صحيحة — هذا العنوان لا يحمل رمز تحقق، قارنه حرفاً حرفاً'
                      : 'صيغة صحيحة'}
            </span>
            <span className="ms-auto tabular-nums font-medium opacity-80">{check.address.length} حرفاً</span>
          </div>
          {mismatch && (
            <p className="border-t border-danger-border bg-danger-subtle/50 px-3 py-1.5 text-xs font-semibold text-danger-text">
              الصورة تقول الشبكة {read?.shownNetwork}، والعنوان من شبكة {check.label} — لا ترسل قبل التأكد.
            </p>
          )}
          {read?.memo && (
            <p className="border-t border-warning-border bg-warning-subtle/60 px-3 py-1.5 text-xs font-semibold text-warning-text">
              يتطلب Memo / Tag: <span dir="ltr" className="font-mono">{read.memo}</span>
            </p>
          )}
          <div dir="ltr" className="flex flex-wrap gap-1 bg-surface px-3 py-2.5 font-mono text-sm">
            {addressGroups(check.address).map((group, index, all) => (
              <span
                key={index}
                className={cn(
                  'rounded px-1 py-0.5',
                  index === 0 || index === all.length - 1 ? 'bg-primary-subtle font-bold text-primary-text' : 'text-content',
                )}
              >
                {group}
              </span>
            ))}
          </div>
          {read?.shownNetwork && !mismatch && (
            <p className="border-t border-border-subtle bg-surface px-3 py-1.5 text-[11px] text-content-tertiary">
              الشبكة كما في الصورة: <span dir="ltr">{read.shownNetwork}</span>
            </p>
          )}
        </div>
      )}
    </div>
  );
}

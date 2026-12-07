'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { Check, ClipboardCopy, Copy, Crop, Download, Loader2, ScanText, Sparkles, X } from 'lucide-react';
import { useLocale } from '@/i18n/provider';
import { api, ApiError } from '@/lib/api-client';
import { cn } from '@/ui/utils';

/**
 * Reading a photo with the AI, from inside any viewer.
 *
 * Two ways in: «اقرأ الصورة» reads the whole photo into what it is and each
 * figure on it by name, every one a tap from the clipboard; «تحديد» lets the
 * user draw a box over the part they want — the address, the order number — and
 * reads that part alone, with the cut-out itself to copy or save as a picture.
 *
 * The photo is drawn onto a canvas here and sent as a JPEG: whatever it came in
 * as, and only the part chosen. Nothing is read until asked.
 */

interface Reading {
  available: boolean;
  failed?: boolean;
  kind: string | null;
  fields: { label: string; value: string }[];
  text: string;
}

type Box = { x: number; y: number; w: number; h: number };

/** Where the picture itself sits inside an <img> drawn object-contain, with its padding. */
function pictureRect(img: HTMLImageElement) {
  const box = img.getBoundingClientRect();
  const style = getComputedStyle(img);
  const pl = parseFloat(style.paddingLeft) || 0;
  const pr = parseFloat(style.paddingRight) || 0;
  const pt = parseFloat(style.paddingTop) || 0;
  const pb = parseFloat(style.paddingBottom) || 0;
  const cw = box.width - pl - pr;
  const ch = box.height - pt - pb;
  const nw = img.naturalWidth || cw;
  const nh = img.naturalHeight || ch;
  const scale = Math.min(cw / nw, ch / nh);
  const w = nw * scale;
  const h = nh * scale;
  return { left: box.left + pl + (cw - w) / 2, top: box.top + pt + (ch - h) / 2, width: w, height: h, scale };
}

/** The picture, or a part of it in screen pixels, as a JPEG ready to send. */
function cut(img: HTMLImageElement, part?: Box): { base64: string; url: string } {
  const nw = img.naturalWidth;
  const nh = img.naturalHeight;
  let sx = 0;
  let sy = 0;
  let sw = nw;
  let sh = nh;
  if (part) {
    const rect = pictureRect(img);
    sx = Math.max(0, (part.x - rect.left) / rect.scale);
    sy = Math.max(0, (part.y - rect.top) / rect.scale);
    sw = Math.min(nw - sx, part.w / rect.scale);
    sh = Math.min(nh - sy, part.h / rect.scale);
  }
  // Small parts are enlarged so their print is read well; nothing beyond 2000 pixels.
  const longest = Math.max(sw, sh);
  const factor = Math.min(2000 / longest, part ? Math.max(1, 900 / longest) : 1, 3);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sw * factor));
  canvas.height = Math.max(1, Math.round(sh * factor));
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL('image/jpeg', 0.92);
  return { base64: url.slice(url.indexOf(',') + 1), url };
}

/** Copies text, even where the browser's clipboard is not offered (plain http). */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* falls through */
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  const done = document.execCommand('copy');
  area.remove();
  return done;
}

export function useImageReader(img: RefObject<HTMLImageElement | null>, key: string) {
  const [selecting, setSelecting] = useState(false);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [reading, setReading] = useState<Reading | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [crop, setCrop] = useState<string | null>(null);
  const asked = useRef(0);

  // Another photo: nothing of the last one stays.
  useEffect(() => {
    asked.current += 1;
    setSelecting(false);
    setOpen(false);
    setLoading(false);
    setReading(null);
    setError(null);
    setCrop(null);
  }, [key]);

  const read = useCallback(
    async (part?: Box) => {
      const element = img.current;
      if (!element || !element.naturalWidth) return;
      const ticket = ++asked.current;
      setSelecting(false);
      setOpen(true);
      setLoading(true);
      setReading(null);
      setError(null);
      try {
        const { base64, url } = cut(element, part);
        setCrop(part ? url : null);
        const result = await api.post<Reading>('/api/ai/read-image', { photo: base64, area: Boolean(part) });
        if (ticket !== asked.current) return;
        setReading(result);
      } catch (cause) {
        if (ticket !== asked.current) return;
        setError(cause instanceof ApiError ? cause.message : String(cause));
      } finally {
        if (ticket === asked.current) setLoading(false);
      }
    },
    [img],
  );

  const close = useCallback(() => {
    asked.current += 1;
    setOpen(false);
    setLoading(false);
  }, []);

  return { selecting, setSelecting, open, loading, reading, error, crop, read, close };
}

export type ImageReaderState = ReturnType<typeof useImageReader>;

/** The two buttons for a viewer's top bar. */
export function ReaderButtons({ reader, className }: { reader: ImageReaderState; className: string }) {
  const { t } = useLocale();
  return (
    <>
      <button
        type="button"
        onClick={() => void reader.read()}
        title={t('imageReader.read')}
        aria-label={t('imageReader.read')}
        className={cn(className, 'w-auto gap-1.5 px-2.5 sm:px-3')}
      >
        <ScanText className="size-5" />
        <span className="hidden text-xs font-semibold lg:inline">{t('imageReader.read')}</span>
      </button>
      <button
        type="button"
        onClick={() => reader.setSelecting(!reader.selecting)}
        title={t('imageReader.select')}
        aria-label={t('imageReader.select')}
        aria-pressed={reader.selecting}
        className={cn(className, 'w-auto gap-1.5 px-2.5 sm:px-3', reader.selecting && 'bg-white/20 text-white')}
      >
        <Crop className="size-5" />
        <span className="hidden text-xs font-semibold lg:inline">{t('imageReader.select')}</span>
      </button>
    </>
  );
}

/**
 * A layer over the photo where a box is drawn: by finger or by mouse. Letting
 * go reads what is inside it. Too small a box is taken as a slip.
 */
export function SelectLayer({ reader, img }: { reader: ImageReaderState; img: RefObject<HTMLImageElement | null> }) {
  const { t } = useLocale();
  const [box, setBox] = useState<Box | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  if (!reader.selecting) return null;

  const clamp = (x: number, y: number) => {
    const element = img.current;
    if (!element) return { x, y };
    const rect = pictureRect(element);
    return {
      x: Math.min(rect.left + rect.width, Math.max(rect.left, x)),
      y: Math.min(rect.top + rect.height, Math.max(rect.top, y)),
    };
  };

  return (
    <div
      className="fixed inset-0 z-[75] cursor-crosshair touch-none"
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => {
        event.stopPropagation();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        const at = clamp(event.clientX, event.clientY);
        start.current = at;
        setBox({ x: at.x, y: at.y, w: 0, h: 0 });
      }}
      onPointerMove={(event) => {
        const from = start.current;
        if (!from) return;
        const at = clamp(event.clientX, event.clientY);
        setBox({ x: Math.min(from.x, at.x), y: Math.min(from.y, at.y), w: Math.abs(at.x - from.x), h: Math.abs(at.y - from.y) });
      }}
      onPointerUp={() => {
        start.current = null;
        const drawn = box;
        setBox(null);
        if (drawn && drawn.w > 12 && drawn.h > 8) void reader.read(drawn);
      }}
    >
      {/* Everything outside the box dimmed, as a crop tool shows it. */}
      {box ? (
        <div
          className="pointer-events-none fixed rounded-sm border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.55)]"
          style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
        />
      ) : (
        <div className="pointer-events-none fixed inset-x-0 top-16 flex justify-center px-4">
          <span className="rounded-full bg-black/70 px-4 py-2 text-sm font-medium text-white shadow-lg ring-1 ring-white/20">
            {t('imageReader.drawHint')}
          </span>
        </div>
      )}
      <button
        type="button"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => reader.setSelecting(false)}
        className="fixed bottom-6 left-1/2 inline-flex h-10 -translate-x-1/2 items-center gap-1.5 rounded-full bg-white px-4 text-sm font-semibold text-black shadow-lg"
      >
        <X className="size-4" />
        {t('common.cancel')}
      </button>
    </div>
  );
}

/** What was read: beside the photo on a wide screen, rising from the bottom on a phone. */
export function ReaderPanel({ reader }: { reader: ImageReaderState }) {
  const { t } = useLocale();
  const [copied, setCopied] = useState<string | null>(null);
  const [showText, setShowText] = useState(false);
  if (!reader.open) return null;

  const copy = async (id: string, text: string) => {
    if (await copyText(text)) {
      setCopied(id);
      window.setTimeout(() => setCopied((current) => (current === id ? null : current)), 1500);
    }
  };

  const copyPicture = async () => {
    if (!reader.crop) return;
    try {
      const blob = await (await fetch(reader.crop)).blob();
      const png = await new Promise<Blob>((resolve, reject) => {
        const picture = new Image();
        picture.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = picture.naturalWidth;
          canvas.height = picture.naturalHeight;
          canvas.getContext('2d')!.drawImage(picture, 0, 0);
          canvas.toBlob((made) => (made ? resolve(made) : reject(new Error('png'))), 'image/png');
        };
        picture.onerror = reject;
        picture.src = URL.createObjectURL(blob);
      });
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      setCopied('picture');
      window.setTimeout(() => setCopied(null), 1500);
    } catch {
      setCopied(null);
    }
  };

  const { reading } = reader;
  const all = reading
    ? reading.fields.map((field) => `${field.label}: ${field.value}`).join('\n')
    : '';
  const tick = (id: string) => (copied === id ? <Check className="size-4 text-emerald-400" /> : <Copy className="size-4" />);

  return (
    <aside
      className={cn(
        'fixed z-[80] flex flex-col overflow-hidden bg-neutral-900/95 text-white shadow-2xl ring-1 ring-white/10 backdrop-blur',
        'inset-x-0 bottom-0 max-h-[65vh] rounded-t-2xl',
        'md:inset-x-auto md:bottom-4 md:end-4 md:top-20 md:max-h-none md:w-[24rem] md:rounded-2xl',
      )}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-white/10 px-4 py-3">
        <Sparkles className="size-4 text-sky-300" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{reading?.kind || t('imageReader.title')}</p>
          <p className="text-[11px] text-white/50">{reader.crop ? t('imageReader.partRead') : t('imageReader.wholeRead')}</p>
        </div>
        <button type="button" onClick={reader.close} aria-label={t('common.close')} className="inline-flex size-8 items-center justify-center rounded-full text-white/70 hover:bg-white/10 hover:text-white">
          <X className="size-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 select-text">
        {reader.crop && (
          <div className="rounded-xl bg-white/5 p-2 ring-1 ring-white/10">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={reader.crop} alt="" className="mx-auto max-h-32 rounded object-contain" />
            <div className="mt-2 flex justify-center gap-2">
              {typeof ClipboardItem !== 'undefined' && (
                <button type="button" onClick={() => void copyPicture()} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white/10 px-3 text-xs font-semibold hover:bg-white/20">
                  {copied === 'picture' ? <Check className="size-3.5 text-emerald-400" /> : <ClipboardCopy className="size-3.5" />}
                  {t('imageReader.copyPicture')}
                </button>
              )}
              <a href={reader.crop} download="part.jpg" className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white/10 px-3 text-xs font-semibold hover:bg-white/20">
                <Download className="size-3.5" />
                {t('imageReader.savePicture')}
              </a>
            </div>
          </div>
        )}

        {reader.loading && (
          <div className="space-y-2" aria-busy>
            <p className="flex items-center gap-2 text-sm text-white/70">
              <Loader2 className="size-4 animate-spin" />
              {t('imageReader.reading')}
            </p>
            {[0, 1, 2, 3].map((row) => (
              <div key={row} className="h-12 animate-pulse rounded-xl bg-white/5" />
            ))}
          </div>
        )}

        {!reader.loading && (reader.error || reading?.failed) && (
          <p className="rounded-xl bg-red-500/15 px-3 py-2 text-sm text-red-200">{reader.error || t('imageReader.failed')}</p>
        )}
        {!reader.loading && reading && !reading.available && (
          <p className="rounded-xl bg-amber-500/15 px-3 py-2 text-sm text-amber-100">{t('imageReader.unavailable')}</p>
        )}
        {!reader.loading && reading?.available && !reading.failed && reading.fields.length === 0 && !reading.text && (
          <p className="text-sm text-white/60">{t('imageReader.nothing')}</p>
        )}

        {!reader.loading && reading && reading.fields.length > 0 && (
          <ul className="space-y-1.5">
            {reading.fields.map((field, at) => (
              <li key={`${field.label}-${at}`}>
                <button
                  type="button"
                  onClick={() => void copy(`f${at}`, field.value)}
                  className={cn(
                    'group flex w-full items-center gap-3 rounded-xl bg-white/5 px-3 py-2 text-start ring-1 ring-transparent transition hover:bg-white/10 hover:ring-white/15',
                    copied === `f${at}` && 'ring-emerald-400/60',
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-[11px] text-white/50">{field.label}</span>
                    <span dir="auto" className="block break-all text-sm font-semibold tabular-nums">{field.value}</span>
                  </span>
                  <span className="shrink-0 text-white/50 group-hover:text-white">{tick(`f${at}`)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {!reader.loading && reading?.text && (
          <div>
            <button type="button" onClick={() => setShowText(!showText)} className="text-xs font-semibold text-sky-300 hover:underline">
              {showText ? t('imageReader.hideText') : t('imageReader.showText')}
            </button>
            {showText && (
              <div className="relative mt-2">
                <pre dir="auto" className="max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-black/40 p-3 pe-10 font-sans text-xs leading-relaxed text-white/85">
                  {reading.text}
                </pre>
                <button type="button" onClick={() => void copy('text', reading.text)} aria-label={t('imageReader.copyText')} className="absolute end-2 top-2 inline-flex size-7 items-center justify-center rounded-full bg-white/10 hover:bg-white/20">
                  {tick('text')}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {!reader.loading && reading && reading.fields.length > 1 && (
        <div className="flex shrink-0 gap-2 border-t border-white/10 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button type="button" onClick={() => void copy('all', all)} className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-white text-sm font-semibold text-black hover:bg-white/90">
            {copied === 'all' ? <Check className="size-4 text-emerald-600" /> : <Copy className="size-4" />}
            {t('imageReader.copyAll')}
          </button>
          <button type="button" onClick={() => reader.setSelecting(true)} className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-white/10 px-3 text-sm font-semibold hover:bg-white/20">
            <Crop className="size-4" />
            {t('imageReader.select')}
          </button>
        </div>
      )}
    </aside>
  );
}

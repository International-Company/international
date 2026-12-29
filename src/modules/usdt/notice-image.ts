import 'server-only';
import { Resvg } from '@resvg/resvg-js';
import { currencyName, hasArabicName } from '@/modules/whatsapp/currency-name';
import { C, FONTS, logoDataUri, PAD, RIGHT, t, W } from '@/modules/whatsapp/usdt-receipt-image';

/**
 * The notice of a USDT transfer that arrived, as the office's own picture:
 * the facts the network gave, under the office's name. Never drawn to look
 * like an exchange's own screen — it is the office that says this.
 */
export interface UsdtNotice {
  office: string;
  amount: string;
  token: string;
  network: string;
  confirmed: boolean;
  part: { number: number; amount: string } | null;
  /** What the deal was recorded at, in the money paid out for it. */
  recorded?: { amount: string; currency: string } | null;
  from: string;
  to: string;
  hash: string;
  block: string | null;
  when: string;
}

export function usdtNoticeSvg(notice: UsdtNotice, logoUri: string | null = logoDataUri()): string {
  const parts: string[] = [];
  const HEAD = 130;
  const mark = 72;
  const nameRight = logoUri ? RIGHT - mark - 26 : RIGHT;
  const name = notice.office || 'إشعار استلام';
  const nameSize = Math.max(18, Math.min(30, Math.floor((nameRight - PAD) / (name.length * 0.52))));
  parts.push(
    `<defs><linearGradient id="head" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${C.brand}"/><stop offset="1" stop-color="${C.brand2}"/></linearGradient></defs>`,
    `<rect x="0" y="0" width="${W}" height="${HEAD}" fill="url(#head)"/>`,
    t(nameRight, 60, name, nameSize, '#ffffff', { bold: true }),
    t(nameRight, 96, 'إشعار استلام', 21, '#c7d7fe'),
  );
  if (logoUri) {
    parts.push(
      `<rect x="${RIGHT - mark - 4}" y="${(HEAD - mark) / 2 - 4}" width="${mark + 8}" height="${mark + 8}" rx="20" fill="#ffffff"/>`,
      `<image x="${RIGHT - mark}" y="${(HEAD - mark) / 2}" width="${mark}" height="${mark}" href="${logoUri}"/>`,
    );
  }

  let y = HEAD + 86;
  parts.push(t(W / 2, y, `${notice.amount} ${notice.token}`, 58, C.ink, { bold: true, anchor: 'middle' }));
  y += 48;
  parts.push(
    t(W / 2, y, notice.confirmed ? 'تم الاستلام — حركة مؤكدة' : 'وصلت — قيد التأكيد', 23, notice.confirmed ? C.green : C.soft, {
      bold: true,
      anchor: 'middle',
    }),
  );
  y += 22;

  const line = (label: string, value: string) => {
    y += 52;
    parts.push(t(RIGHT, y, label, 21, C.soft), t(PAD, y, value, 23, C.ink, { bold: true, anchor: 'start' }));
    y += 18;
    parts.push(`<line x1="${PAD}" y1="${y}" x2="${RIGHT}" y2="${y}" stroke="${C.rule}" stroke-width="1.5"/>`);
  };
  /** An address or a hash: on a line of its own, made to fit it whole. */
  const long = (label: string, value: string) => {
    y += 44;
    parts.push(t(RIGHT, y, label, 21, C.soft));
    y += 36;
    const size = Math.min(23, Math.floor((W - PAD * 2) / (value.length * 0.6)));
    parts.push(t(PAD, y, value, size, C.ink, { bold: true, anchor: 'start' }));
    y += 20;
    parts.push(`<line x1="${PAD}" y1="${y}" x2="${RIGHT}" y2="${y}" stroke="${C.rule}" stroke-width="1.5"/>`);
  };

  if (notice.part) line(notice.part.number === 1 ? 'نصيب الحركة الأولى' : 'نصيب الحركة الثانية', `${notice.part.amount} ${notice.token}`);
  if (notice.recorded) {
    const { amount, currency } = notice.recorded;
    line('المسجّل في الحركة', hasArabicName(currency) ? `\u200f${amount} ${currencyName(currency)}` : `${amount} ${currency}`);
  }
  line('الشبكة', notice.network);
  line('وقت الوصول', notice.when);
  if (notice.block) line('رقم البلوك', notice.block);
  long('من', notice.from);
  long('إلى', notice.to);
  long('رقم العملية', notice.hash);

  y += 60;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${y}" viewBox="0 0 ${W} ${y}" font-family="Tajawal">`,
    `<rect x="0" y="0" width="${W}" height="${y}" fill="${C.card}"/>`,
    ...parts,
    '</svg>',
  ].join('');
}

/** Drawn at twice its size, for a sharp phone screen. */
export function usdtNoticeImage(notice: UsdtNotice): Buffer {
  return new Resvg(usdtNoticeSvg(notice), {
    font: { fontFiles: FONTS, loadSystemFonts: false, defaultFontFamily: 'Tajawal' },
    fitTo: { mode: 'width', value: W * 2 },
    background: C.card,
  })
    .render()
    .asPng();
}

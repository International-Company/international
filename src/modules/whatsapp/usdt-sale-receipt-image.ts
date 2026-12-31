import 'server-only';
import { Resvg } from '@resvg/resvg-js';
import { currencyName, hasArabicName } from './currency-name';
import { C, FONTS, PAD, RIGHT, W, logoDataUri, t } from './usdt-receipt-image';

/**
 * The receipt a customer is sent in their own group when the office sells them
 * USDT: the coins sent, to which address, what they paid and how, and when.
 * Drawn as the receiving receipt is, by the same hand and from the same font:
 * figures in their own column, never on a line with Arabic words.
 */

export interface SaleReceipt {
  office: string;
  customer: string | null;
  /** The coins sent: 1,000 */
  coins: string;
  /** The address, most of it hidden: TQx1ab…9fZk */
  address: string | null;
  /** Each currency paid in, as it was paid: a sale in two has two. */
  paid: { amount: string; currency: string; channel: string | null }[];
  when: string;
}

const money = (figure: string, currency: string) =>
  hasArabicName(currency) ? `\u200f${figure} ${currencyName(currency)}` : `${figure} ${currency}`;

function line(y: number, label: string, value: string, striped: boolean) {
  const parts: string[] = [];
  if (striped) parts.push(`<rect x="${PAD}" y="${y - 34}" width="${W - PAD * 2}" height="52" rx="12" fill="${C.stripe}"/>`);
  parts.push(t(RIGHT - 18, y, label, 22, C.soft));
  parts.push(t(PAD + 18, y, value, 24, C.ink, { bold: true, anchor: 'start' }));
  return parts.join('');
}

export function saleReceiptSvg(receipt: SaleReceipt, logoUri: string | null = logoDataUri()): string {
  const parts: string[] = [];
  const HEAD = 150;
  parts.push(
    `<defs><linearGradient id="head" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${C.brand}"/><stop offset="1" stop-color="${C.brand2}"/></linearGradient></defs>`,
    `<rect x="0" y="0" width="${W}" height="${HEAD}" fill="url(#head)"/>`,
  );
  const mark = 84;
  if (logoUri) {
    parts.push(
      `<rect x="${RIGHT - mark - 4}" y="${(HEAD - mark) / 2 - 4}" width="${mark + 8}" height="${mark + 8}" rx="22" fill="#ffffff"/>`,
      `<image x="${RIGHT - mark}" y="${(HEAD - mark) / 2}" width="${mark}" height="${mark}" href="${logoUri}"/>`,
    );
  }
  const nameRight = logoUri ? RIGHT - mark - 26 : RIGHT;
  const officeName = receipt.office || 'إيصال';
  const nameSize = Math.max(18, Math.min(32, Math.floor((nameRight - PAD) / (officeName.length * 0.52))));
  parts.push(t(nameRight, 68, officeName, nameSize, '#ffffff', { bold: true }));
  parts.push(t(nameRight, 106, 'إيصال بيع USDT', 22, '#c7d7fe'));
  let y = HEAD + 70;

  parts.push(
    `<circle cx="${W / 2}" cy="${y}" r="36" fill="${C.greenSoft}"/>`,
    `<path d="M ${W / 2 - 16} ${y + 1} L ${W / 2 - 4} ${y + 13} L ${W / 2 + 18} ${y - 12}" stroke="${C.green}" stroke-width="7" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
  );
  y += 82;
  parts.push(t(W / 2, y, 'تم إرسال USDT بنجاح', 26, C.green, { bold: true, anchor: 'middle' }));
  y += 76;
  parts.push(t(W / 2, y, `${receipt.coins} USDT`, 64, C.ink, { bold: true, anchor: 'middle' }));
  if (receipt.address) {
    y += 46;
    const width = receipt.address.length * 13 + 48;
    parts.push(
      `<rect x="${W / 2 - width / 2}" y="${y - 28}" width="${width}" height="40" rx="20" fill="${C.stripe}" stroke="${C.rule}"/>`,
      t(W / 2, y, receipt.address, 20, C.soft, { bold: true, anchor: 'middle', spacing: 1 }),
    );
  }

  y += 44;
  parts.push(`<line x1="${PAD}" y1="${y}" x2="${RIGHT}" y2="${y}" stroke="${C.rule}" stroke-width="2" stroke-dasharray="8 8"/>`);
  let striped = false;
  for (const part of receipt.paid) {
    y += 58;
    parts.push(line(y, part.channel ? `المدفوع · ${part.channel}` : 'المدفوع نقداً', money(part.amount, part.currency), striped));
    striped = !striped;
  }

  y += 40;
  parts.push(`<line x1="${PAD}" y1="${y}" x2="${RIGHT}" y2="${y}" stroke="${C.rule}" stroke-width="2"/>`);
  if (receipt.customer) {
    y += 54;
    parts.push(t(RIGHT - 18, y, 'العميل', 22, C.soft), t(PAD + 18, y, receipt.customer, 24, C.ink, { bold: true, anchor: 'start' }));
  }
  y += 54;
  parts.push(t(RIGHT - 18, y, 'التاريخ', 22, C.soft), t(PAD + 18, y, receipt.when, 24, C.ink, { bold: true, anchor: 'start' }));

  y += 50;
  const FOOT = 74;
  parts.push(
    `<rect x="0" y="${y}" width="${W}" height="${FOOT}" fill="${C.stripe}"/>`,
    `<rect x="0" y="${y}" width="${W}" height="2" fill="${C.rule}"/>`,
    t(W / 2, y + 46, ['شكراً لتعاملك معنا', receipt.office].filter(Boolean).join(' — '), 22, C.soft, { anchor: 'middle' }),
  );
  y += FOOT;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${y}" viewBox="0 0 ${W} ${y}" font-family="Tajawal">`,
    `<rect x="0" y="0" width="${W}" height="${y}" fill="${C.card}"/>`,
    ...parts,
    '</svg>',
  ].join('');
}

export function saleReceiptImage(receipt: SaleReceipt): Buffer {
  return new Resvg(saleReceiptSvg(receipt), {
    font: { fontFiles: FONTS, loadSystemFonts: false, defaultFontFamily: 'Tajawal' },
    fitTo: { mode: 'width', value: W * 2 },
    background: C.card,
  })
    .render()
    .asPng();
}

import 'server-only';
import { Resvg } from '@resvg/resvg-js';
import { encodeQr } from '@/core/qr/encoder';
import { C, FONTS, logoDataUri, PAD, RIGHT, t, W } from './usdt-receipt-image';

/**
 * The picture that goes with one of the office's USDT addresses: the office's
 * mark, the coin and its network, the address's QR with the coin's sign in its
 * middle, the address written out, and the warning every deposit screen
 * carries. Laid out as a wallet's deposit page is, under the office's own name.
 *
 * Drawn as SVG and rasterised by resvg from the font in the repository, as the
 * USDT receipt is. A line where Latin and Arabic meet is isolated right to left.
 */

export interface DepositCard {
  office: string;
  /** «BEP20 (BSC)», «TRC20», «Binance Pay». */
  network: string;
  address: string;
}

const TETHER = '#26a17b';
const AMBER = { fill: '#fffbeb', line: '#fde68a', ink: '#92400e', mark: '#d97706' };
/** A right-to-left line with Latin in it, isolated so the Latin stays where the Arabic puts it. */
const rtl = (text: string) => `\u2067${text}\u2069`;

const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The address in lines that fit the card, as even as they can be. */
function addressLines(address: string, most = 22): string[] {
  const count = Math.max(1, Math.ceil(address.length / most));
  const size = Math.ceil(address.length / count);
  const lines: string[] = [];
  for (let start = 0; start < address.length; start += size) lines.push(address.slice(start, start + size));
  return lines;
}

/** The coin's sign: a green disc with a white T and its ring, as the coin is drawn everywhere. */
function coinSign(cx: number, cy: number, r: number): string {
  const s = r / 30;
  return [
    `<circle cx="${cx}" cy="${cy}" r="${r + 7 * s}" fill="#ffffff"/>`,
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${TETHER}"/>`,
    `<rect x="${cx - 15 * s}" y="${cy - 16 * s}" width="${30 * s}" height="${6.5 * s}" rx="${1.5 * s}" fill="#ffffff"/>`,
    `<rect x="${cx - 3.6 * s}" y="${cy - 12 * s}" width="${7.2 * s}" height="${30 * s}" rx="${1.5 * s}" fill="#ffffff"/>`,
    `<ellipse cx="${cx}" cy="${cy - 1 * s}" rx="${17 * s}" ry="${4.6 * s}" fill="none" stroke="#ffffff" stroke-width="${3 * s}"/>`,
  ].join('');
}

export function depositCardSvg(card: DepositCard, logoUri: string | null = logoDataUri()): string {
  const parts: string[] = [];
  const payId = card.network === 'Binance Pay';
  const address = card.address.trim();

  // The heading: the office's mark and name on its blue, as on the receipt.
  const HEAD = 130;
  const mark = 72;
  parts.push(
    `<defs><linearGradient id="head" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${C.brand}"/><stop offset="1" stop-color="${C.brand2}"/></linearGradient></defs>`,
    `<rect x="0" y="0" width="${W}" height="${HEAD}" fill="url(#head)"/>`,
  );
  if (logoUri) {
    parts.push(
      `<rect x="${RIGHT - mark - 4}" y="${(HEAD - mark) / 2 - 4}" width="${mark + 8}" height="${mark + 8}" rx="20" fill="#ffffff"/>`,
      `<image x="${RIGHT - mark}" y="${(HEAD - mark) / 2}" width="${mark}" height="${mark}" href="${logoUri}"/>`,
    );
  }
  const nameRight = logoUri ? RIGHT - mark - 26 : RIGHT;
  const name = card.office || 'إيداع USDT';
  const nameSize = Math.max(18, Math.min(30, Math.floor((nameRight - PAD) / (name.length * 0.52))));
  parts.push(t(nameRight, 60, name, nameSize, '#ffffff', { bold: true }), t(nameRight, 96, payId ? rtl('الدفع عبر Binance Pay') : 'عنوان الإيداع', 21, '#c7d7fe'));

  // The coin and its network.
  let y = HEAD + 62;
  parts.push(t(W / 2, y, rtl('إيداع USDT'), 34, C.ink, { bold: true, anchor: 'middle' }));
  y += 40;
  const pill = payId ? 200 : card.network.length * 13 + 120;
  parts.push(
    `<rect x="${W / 2 - pill / 2}" y="${y - 26}" width="${pill}" height="42" rx="21" fill="#ecfdf5" stroke="#a7f3d0"/>`,
    `<circle cx="${W / 2 + pill / 2 - 24}" cy="${y - 5}" r="6" fill="${TETHER}"/>`,
    t(W / 2 + pill / 2 - 40, y + 2, payId ? 'Binance Pay' : `الشبكة`, 19, '#047857', { bold: !payId }),
  );
  if (!payId) parts.push(t(W / 2 - pill / 2 + 22, y + 2, card.network, 19, '#047857', { bold: true, anchor: 'start' }));

  // The code, the coin's sign in its middle: level H reads through it.
  y += 40;
  const matrix = encodeQr(address, { level: 'H' });
  const box = 430;
  const quiet = 26;
  const cell = (box - quiet * 2) / matrix.size;
  const left = (W - box) / 2;
  parts.push(`<rect x="${left}" y="${y}" width="${box}" height="${box}" rx="26" fill="#ffffff" stroke="${C.rule}" stroke-width="2"/>`);
  const path: string[] = [];
  matrix.modules.forEach((row, my) =>
    row.forEach((dark, mx) => {
      if (dark) path.push(`M${(left + quiet + mx * cell).toFixed(2)} ${(y + quiet + my * cell).toFixed(2)}h${cell.toFixed(2)}v${cell.toFixed(2)}h-${cell.toFixed(2)}z`);
    }),
  );
  parts.push(`<path d="${path.join('')}" fill="${C.ink}" shape-rendering="crispEdges"/>`, coinSign(W / 2, y + box / 2, 30));
  y += box;

  // The address written out, its ends in colour: the part a customer checks after pasting.
  y += 50;
  parts.push(t(W / 2, y, payId ? 'Pay ID' : 'عنوان المحفظة', 20, C.soft, { anchor: 'middle', bold: true }));
  const lines = addressLines(address);
  const LINE = 40;
  const top = y + 18;
  const height = lines.length * LINE + 30;
  parts.push(`<rect x="${PAD}" y="${top}" width="${W - PAD * 2}" height="${height}" rx="16" fill="${C.stripe}" stroke="${C.rule}"/>`);
  const ends = address.length > 12 ? 6 : 0;
  let at = 0;
  lines.forEach((line, index) => {
    const spans: string[] = [];
    for (const char of line) {
      const strong = ends > 0 && (at < ends || at >= address.length - ends);
      const last = spans[spans.length - 1];
      const fill = strong ? C.brand2 : C.ink;
      if (last && last.startsWith(`<tspan fill="${fill}">`)) spans[spans.length - 1] = last.replace('</tspan>', `${esc(char)}</tspan>`);
      else spans.push(`<tspan fill="${fill}">${esc(char)}</tspan>`);
      at++;
    }
    parts.push(
      `<text x="${W / 2}" y="${top + 15 + LINE * (index + 1) - 10}" font-size="27" font-weight="700" text-anchor="middle" direction="ltr" letter-spacing="1.5">${spans.join('')}</text>`,
    );
  });
  y = top + height;

  // The warning, as every deposit screen has it.
  y += 26;
  const say = payId
    ? [rtl('أرسل من تطبيق Binance عبر خدمة Pay إلى هذا الرقم'), 'تأكّد من الرقم قبل الإرسال']
    : [rtl('أرسل USDT على هذه الشبكة فقط'), 'الإرسال على شبكة أخرى يُفقد المبلغ نهائياً'];
  const warn = 112;
  parts.push(
    `<rect x="${PAD}" y="${y}" width="${W - PAD * 2}" height="${warn}" rx="16" fill="${AMBER.fill}" stroke="${AMBER.line}"/>`,
    `<path d="M ${RIGHT - 40} ${y + 30} L ${RIGHT - 22} ${y + 62} L ${RIGHT - 58} ${y + 62} Z" fill="${AMBER.mark}" stroke="${AMBER.mark}" stroke-width="4" stroke-linejoin="round"/>`,
    `<rect x="${RIGHT - 41.5}" y="${y + 40}" width="3" height="11" rx="1.5" fill="#ffffff"/>`,
    `<circle cx="${RIGHT - 40}" cy="${y + 56}" r="1.9" fill="#ffffff"/>`,
    t(RIGHT - 74, y + 46, say[0]!, 22, AMBER.ink, { bold: true }),
    t(RIGHT - 74, y + 84, say[1]!, 20, AMBER.ink),
  );
  y += warn;

  // The foot.
  y += 30;
  const FOOT = 74;
  parts.push(
    `<rect x="0" y="${y}" width="${W}" height="${FOOT}" fill="${C.stripe}"/>`,
    `<rect x="0" y="${y}" width="${W}" height="2" fill="${C.rule}"/>`,
    t(W / 2, y + 46, 'بعد التحويل أرسل لنا صورة الإيصال', 22, C.soft, { anchor: 'middle' }),
  );
  y += FOOT;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${y}" viewBox="0 0 ${W} ${y}" font-family="Tajawal">`,
    `<rect x="0" y="0" width="${W}" height="${y}" fill="${C.card}"/>`,
    ...parts,
    '</svg>',
  ].join('');
}

/** The card as a PNG, at twice its size for a sharp phone screen. */
export function depositCardImage(card: DepositCard): Buffer {
  return new Resvg(depositCardSvg(card), {
    font: { fontFiles: FONTS, loadSystemFonts: false, defaultFontFamily: 'Tajawal' },
    fitTo: { mode: 'width', value: W * 2 },
    background: C.card,
  })
    .render()
    .asPng();
}

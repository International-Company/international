import 'server-only';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { BRAND } from '@/app/_shell/brand';
import { money, type StatementInput, type StatementLine } from './ewallet-statement';

/**
 * A wallet's statement as pictures, for its group: the figures at the top —
 * what it opened with, what came in and went out, what is left — then every
 * transfer it sent, line by line. Drawn as SVG and rasterised by resvg with
 * the Arabic font shipped in the repository, as the teller's report is.
 */

const FONTS = ['Tajawal-Regular.ttf', 'Tajawal-Bold.ttf'].map((file) => path.join(process.cwd(), 'src', 'assets', 'fonts', file));

let logo: string | null | undefined;
function logoDataUri(): string | null {
  if (logo !== undefined) return logo;
  try {
    logo = `data:image/png;base64,${readFileSync(path.join(process.cwd(), 'public', BRAND.logo)).toString('base64')}`;
  } catch {
    logo = null;
  }
  return logo;
}

const WIDTH = 900;
const PAD = 36;
const RIGHT = WIDTH - PAD;
const ROW = 46;
const HEAD = 150;

const COLOR = {
  card: '#ffffff',
  ink: '#111827',
  soft: '#6b7280',
  rule: '#e5e7eb',
  brand: '#123a8f',
  brandSoft: '#e0e9ff',
  onBrand: '#c9d8ff',
  stripe: '#f9fafb',
  good: '#047857',
  goodSoft: '#ecfdf5',
  danger: '#b91c1c',
  dangerSoft: '#fef2f2',
};

const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const text = (x: number, y: number, value: string, size = 22, options: { bold?: boolean; color?: string; anchor?: 'end' | 'start' | 'middle' } = {}) =>
  `<text x="${x}" y="${y}" font-size="${size}" font-weight="${options.bold ? 700 : 400}" fill="${options.color ?? COLOR.ink}" text-anchor="${options.anchor ?? 'end'}">${escape(value)}</text>`;

const clock = (at: Date, withDay: boolean) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Hebron',
    ...(withDay ? { day: '2-digit', month: '2-digit' } : {}),
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(at)
    .replace(',', '');

const sum = (lines: StatementLine[]) => lines.reduce((total, line) => total + line.amount, 0n);

/** Cut without an ellipsis: the bidi rules would carry it to the wrong end. */
const cut = (value: string | null | undefined, chars: number) => {
  const whole = (value ?? '').trim();
  if (whole.length <= chars) return whole;
  // At a word's end, never in the middle of one.
  const part = whole.slice(0, chars);
  const space = part.lastIndexOf(' ');
  return (space > chars / 2 ? part.slice(0, space) : part).trim();
};

function heading(input: StatementInput, unit: string, asOf: string, page: { index: number; of: number }): string[] {
  const parts: string[] = [];
  const title = /محفظ/.test(input.walletName) ? `مطابقة ${input.walletName}` : `مطابقة محفظة ${input.walletName}`;
  parts.push(`<rect x="0" y="0" width="${WIDTH}" height="${HEAD}" fill="${COLOR.brand}"/>`);
  parts.push(text(RIGHT, 66, cut(title, 34), 36, { bold: true, color: '#ffffff' }));
  parts.push(text(RIGHT, 108, `${input.period}  —  حتى الساعة ${asOf}`, 21, { color: COLOR.onBrand }));
  const logoUri = logoDataUri();
  const mark = 110;
  if (logoUri) {
    parts.push(`<circle cx="${PAD - 6 + mark / 2}" cy="${HEAD / 2}" r="${mark / 2 + 3}" fill="#ffffff"/>`);
    parts.push(`<image x="${PAD - 6}" y="${(HEAD - mark) / 2}" width="${mark}" height="${mark}" href="${logoUri}"/>`);
  }
  if (page.of > 1) {
    parts.push(text(logoUri ? PAD + mark + 10 : PAD, HEAD / 2 + 8, `صفحة ${page.index + 1} من ${page.of}`, 18, { color: COLOR.onBrand, anchor: 'start' }));
  }
  void unit;
  return parts;
}

/** The figures: each a row, the balance left the last and largest. */
function summary(input: StatementInput, unit: string, top: number): { parts: string[]; y: number } {
  const parts: string[] = [];
  const received = input.received ?? [];
  const rows: { label: string; value: bigint; sign?: '+' | '−' }[] = [
    { label: 'الرصيد في بداية الفترة', value: input.opening },
    { label: `التغذية (${input.toppedUp.length})`, value: sum(input.toppedUp), sign: '+' },
    ...(received.length ? [{ label: `المستلم على المحفظة (${received.length})`, value: sum(received), sign: '+' as const }] : []),
    ...(input.withdrawn.length ? [{ label: `السحب من المحفظة (${input.withdrawn.length})`, value: sum(input.withdrawn), sign: '−' as const }] : []),
    { label: `الحركات المنفّذة (${input.sent.length})`, value: sum(input.sent), sign: '−' },
    ...(input.counted.length ? [{ label: 'فروقات الجرد', value: sum(input.counted) }] : []),
    ...(input.other !== 0n ? [{ label: 'تسويات أخرى', value: input.other }] : []),
  ];
  let y = top;
  parts.push(text(PAD, y - 10, `المبالغ بال${unit}`, 17, { color: COLOR.soft, anchor: 'start' }));
  parts.push(`<rect x="${PAD}" y="${y}" width="${WIDTH - 2 * PAD}" height="${rows.length * ROW + 8}" rx="14" fill="${COLOR.card}" stroke="${COLOR.rule}"/>`);
  y += 4;
  rows.forEach((row, index) => {
    if (index % 2 === 1) parts.push(`<rect x="${PAD + 1}" y="${y}" width="${WIDTH - 2 * PAD - 2}" height="${ROW}" fill="${COLOR.stripe}"/>`);
    const color = row.sign === '+' ? COLOR.good : row.sign === '−' ? COLOR.danger : COLOR.ink;
    parts.push(text(RIGHT - 20, y + 31, row.label, 22, { color: COLOR.soft }));
    parts.push(text(PAD + 24, y + 31, `${row.sign ? `${row.sign} ` : ''}${money(row.value)}`, 23, { bold: true, color, anchor: 'start' }));
    y += ROW;
  });
  y += 22;
  const negative = input.closing < 0n;
  parts.push(`<rect x="${PAD}" y="${y}" width="${WIDTH - 2 * PAD}" height="84" rx="14" fill="${negative ? COLOR.dangerSoft : COLOR.brandSoft}"/>`);
  parts.push(text(RIGHT - 24, y + 52, `الرصيد المتبقي (${unit})`, 28, { bold: true, color: negative ? COLOR.danger : COLOR.brand }));
  parts.push(text(PAD + 24, y + 55, money(input.closing), 36, { bold: true, color: negative ? COLOR.danger : COLOR.brand, anchor: 'start' }));
  return { parts, y: y + 84 };
}

interface ListLine {
  at: Date;
  account: string;
  name: string;
  amount: bigint;
}

function list(title: string, lines: ListLine[], startIndex: number, unit: string, withDay: boolean, top: number, total: bigint | null): { parts: string[]; y: number } {
  const parts: string[] = [];
  let y = top;
  parts.push(text(RIGHT, y, title, 26, { bold: true }));
  y += 16;
  const columns = { n: RIGHT - 14, at: RIGHT - 64, account: RIGHT - (withDay ? 230 : 160), name: RIGHT - (withDay ? 440 : 380), amount: PAD + 18 };
  parts.push(`<rect x="${PAD}" y="${y}" width="${WIDTH - 2 * PAD}" height="${ROW - 4}" rx="10" fill="${COLOR.brandSoft}"/>`);
  const titleY = y + 29;
  parts.push(text(columns.n, titleY, '#', 19, { bold: true, color: COLOR.brand }));
  parts.push(text(columns.at, titleY, 'الوقت', 19, { bold: true, color: COLOR.brand }));
  const accounts = lines.some((line) => line.account);
  if (accounts) parts.push(text(columns.account, titleY, 'الحساب', 19, { bold: true, color: COLOR.brand }));
  parts.push(text(accounts ? columns.name : columns.account, titleY, accounts ? 'الاسم' : 'ملاحظة', 19, { bold: true, color: COLOR.brand }));
  parts.push(text(columns.amount, titleY, `المبلغ (${unit})`, 19, { bold: true, color: COLOR.brand, anchor: 'start' }));
  y += ROW - 4;
  lines.forEach((line, index) => {
    if (index % 2 === 1) parts.push(`<rect x="${PAD}" y="${y}" width="${WIDTH - 2 * PAD}" height="${ROW}" fill="${COLOR.stripe}"/>`);
    const at = y + 31;
    parts.push(text(columns.n, at, String(startIndex + index + 1), 19, { color: COLOR.soft }));
    parts.push(text(columns.at, at, clock(line.at, withDay), 20));
    if (accounts) parts.push(text(columns.account, at, cut(line.account, 18) || '—', 20, { bold: true }));
    parts.push(text(accounts ? columns.name : columns.account, at, cut(line.name, accounts ? (withDay ? 15 : 18) : 34) || '—', 20, { color: COLOR.soft }));
    parts.push(text(columns.amount, at, money(line.amount), 21, { bold: true, anchor: 'start' }));
    y += ROW;
    parts.push(`<line x1="${PAD}" y1="${y}" x2="${RIGHT}" y2="${y}" stroke="${COLOR.rule}"/>`);
  });
  if (total !== null) {
    parts.push(`<rect x="${PAD}" y="${y}" width="${WIDTH - 2 * PAD}" height="${ROW}" fill="${COLOR.brandSoft}"/>`);
    parts.push(text(columns.at, y + 31, 'المجموع', 21, { bold: true, color: COLOR.brand }));
    parts.push(text(columns.amount, y + 31, money(total), 22, { bold: true, color: COLOR.brand, anchor: 'start' }));
    y += ROW;
  }
  return { parts, y };
}

/** Lines that fit a picture before WhatsApp shrinks it past reading. */
const LINES_ON_FIRST = 14;
const LINES_ON_REST = 24;

/** Every picture's SVG, in order — exported so a test can read what they say. */
export function statementSvgs(input: StatementInput, asOf: string): string[] {
  const unit = input.currency === 'ILS' ? 'شيكل' : input.currency;
  const withDay = Boolean(input.withDates);
  const sections: { title: string; lines: ListLine[]; total: bigint }[] = [
    {
      title: 'الحركات المنفّذة',
      lines: input.sent.map((line) => ({ at: line.at, account: line.account ?? '', name: line.name ?? '', amount: line.amount })),
      total: sum(input.sent),
    },
    ...((input.received ?? []).length
      ? [{ title: 'المستلم على المحفظة', lines: (input.received ?? []).map((line) => ({ at: line.at, account: '', name: line.note ?? '', amount: line.amount })), total: sum(input.received ?? []) }]
      : []),
    ...(input.toppedUp.length
      ? [{ title: 'التغذية', lines: input.toppedUp.map((line) => ({ at: line.at, account: '', name: line.note ?? '', amount: line.amount })), total: sum(input.toppedUp) }]
      : []),
  ].filter((section) => section.lines.length > 0);

  // Laid out across pictures: a section split only where a page runs out, its total with its last line.
  type Part = { title: string; lines: ListLine[]; start: number; total: bigint | null };
  const pages: Part[][] = [[]];
  let room = LINES_ON_FIRST;
  for (const section of sections) {
    let start = 0;
    while (start < section.lines.length) {
      if (room < 4) {
        pages.push([]);
        room = LINES_ON_REST;
      }
      const space = room - 3;
      const left = section.lines.length - start;
      const take = Math.min(left, space);
      const ends = take === left;
      pages[pages.length - 1]!.push({
        title: start > 0 ? `${section.title} (تابع)` : section.title,
        lines: section.lines.slice(start, start + take),
        start,
        total: ends ? section.total : null,
      });
      room -= 3 + take + (ends ? 1 : 0);
      start += take;
    }
  }

  return pages.map((parts, index) => {
    const drawn = heading(input, unit, asOf, { index, of: pages.length });
    let y = HEAD + 36;
    if (index === 0) {
      const top = summary(input, unit, y);
      drawn.push(...top.parts);
      y = top.y + 58;
      if (sections.length === 0) {
        drawn.push(text(RIGHT, y, 'لا حركات في هذه الفترة', 22, { color: COLOR.soft }));
        y += 30;
      }
    }
    for (const part of parts) {
      const body = list(part.title, part.lines, part.start, unit, withDay, y, part.total);
      drawn.push(...body.parts);
      y = body.y + 54;
    }
    const height = y;
    return [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}" font-family="Tajawal">`,
      `<rect width="${WIDTH}" height="${height}" fill="${COLOR.card}"/>`,
      ...drawn,
      '</svg>',
    ].join('');
  });
}

/** The pictures themselves, as PNGs at twice the size for a sharp phone screen. */
export function statementImages(input: StatementInput, asOf: string): Buffer[] {
  return statementSvgs(input, asOf).map((svg) =>
    new Resvg(svg, {
      font: { fontFiles: FONTS, loadSystemFonts: false, defaultFontFamily: 'Tajawal' },
      fitTo: { mode: 'width', value: WIDTH * 2 },
      background: COLOR.card,
    })
      .render()
      .asPng(),
  );
}

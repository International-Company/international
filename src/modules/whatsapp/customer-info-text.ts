import { BASES, BASE_NAMES, LOCAL, figure, fmt, methodServes, plain, type Direction, type Method, type Rates } from '@/modules/remit-info/remit-info';

/**
 * The office's information as a customer reads it on WhatsApp: a country's
 * remittance prices and ways, the USDT prices, and where to pay. Written for
 * the customer — no internal figures, nobody's name but the office's — and
 * put in the reply box for the person answering to read over before it goes.
 *
 * Pure: the figures in, the words out. The same in the browser and on the server.
 */

export interface InfoCountryInput {
  nameAr: string;
  currencyAr: string;
  rates: Rates;
  methods: Method[];
  notes: string;
}

const WAY_TITLE: Record<Direction, string> = { SEND: '📤 *الإرسال إلى {country}*', RECEIVE: '📥 *الاستقبال من {country}*' };

function feeWords(method: Method, country: InfoCountryInput): string | null {
  const fee = figure(method.fee);
  if (fee === null) return null;
  if (method.feeKind === 'PERCENT') return `${plain(fee)}%`;
  const unit = method.feeCurrency === LOCAL ? country.currencyAr : (BASE_NAMES[method.feeCurrency as keyof typeof BASE_NAMES] ?? method.feeCurrency);
  return `${fmt(fee)} ${unit}`;
}

function limitWords(method: Method, country: InfoCountryInput): string | null {
  const min = figure(method.min);
  const max = figure(method.max);
  if (min === null && max === null) return null;
  const unit = method.limitCurrency === LOCAL ? country.currencyAr : (BASE_NAMES[method.limitCurrency as keyof typeof BASE_NAMES] ?? method.limitCurrency);
  if (min !== null && max !== null) return `من ${fmt(min)} إلى ${fmt(max)} ${unit}`;
  return min !== null ? `من ${fmt(min)} ${unit}` : `حتى ${fmt(max!)} ${unit}`;
}

/** A country's prices and ways, one direction or both. */
export function countryInfoText(country: InfoCountryInput, directions: Direction[]): string {
  const lines: string[] = [`🌍 *حوالات ${country.nameAr}*`];
  for (const direction of directions) {
    const priced = BASES.map((base) => ({ base, rate: figure(direction === 'SEND' ? country.rates[base].send : country.rates[base].receive) })).filter(
      (entry): entry is { base: (typeof BASES)[number]; rate: bigint } => entry.rate !== null,
    );
    const methods = country.methods.filter((method) => method.active && methodServes(method, direction));
    if (priced.length === 0 && methods.length === 0) continue;
    lines.push('', WAY_TITLE[direction].replace('{country}', country.nameAr));
    for (const { base, rate } of priced) lines.push(`• 1 ${BASE_NAMES[base]} = ${plain(rate, 4)} ${country.currencyAr}`);
    if (methods.length > 0) {
      lines.push('', direction === 'SEND' ? '*طرق الإرسال:*' : '*طرق الاستلام:*');
      for (const method of methods) {
        const details = [
          feeWords(method, country) ? `العمولة ${feeWords(method, country)}` : null,
          method.duration ? `المدة ${method.duration}` : null,
          limitWords(method, country),
        ].filter(Boolean);
        lines.push(`▪️ ${method.name}${details.length ? ` — ${details.join(' · ')}` : ''}`);
        if (method.requirements) lines.push(`   المطلوب: ${method.requirements}`);
        if (method.notes) lines.push(`   ${method.notes}`);
      }
    }
  }
  if (lines.length === 1) lines.push('', 'لا أسعار منشورة لهذه الدولة حالياً، تواصل معنا للتسعير.');
  if (country.notes.trim()) lines.push('', `📌 ${country.notes.trim()}`);
  lines.push('', '_الأسعار قابلة للتغيير — يُثبَّت السعر عند التنفيذ._');
  return lines.join('\n');
}

export interface UsdtRateInput {
  baseCode: string;
  quoteCode: string;
  quoteName: string;
  channel: string;
  buyRate: bigint;
  sellRate: bigint;
}

/** USDT's prices as the office publishes them: what it pays for one, and what it asks. */
export function usdtInfoText(rates: UsdtRateInput[]): string {
  const lines = ['💵 *أسعار USDT اليوم*'];
  const usdt = rates.filter((rate) => rate.baseCode === 'USDT');
  if (usdt.length === 0) {
    lines.push('', 'تواصل معنا لمعرفة السعر الحالي.');
    return lines.join('\n');
  }
  const channels = new Set(usdt.map((rate) => rate.channel));
  for (const rate of usdt) {
    const where = channels.size > 1 ? (rate.channel === 'BROKER' ? ' (تحويل بنكي)' : ' (نقداً)') : '';
    lines.push('', `*مقابل ${rate.quoteName}${where}*`);
    lines.push(`• نشتري منك: 1 USDT = ${plain(rate.buyRate, 4)} ${rate.quoteName}`);
    lines.push(`• نبيعك: 1 USDT = ${plain(rate.sellRate, 4)} ${rate.quoteName}`);
  }
  lines.push('', '_الأسعار قابلة للتغيير — يُثبَّت السعر عند التنفيذ._');
  return lines.join('\n');
}

export interface OfficeAccount {
  id: string;
  /** «بنك فلسطين»، «جوال باي»، «USDT — TRC20». */
  title: string;
  /** As the customer copies it: name, number, IBAN — one per line. */
  details: string;
}

export interface OfficeAddress {
  id: string;
  label: string;
  network: string;
  address: string;
}

/** Where the customer pays: the accounts chosen, then the USDT addresses chosen, each easy to copy. */
export function accountsInfoText(accounts: OfficeAccount[], addresses: OfficeAddress[]): string {
  const lines = ['🏦 *حساباتنا للتحويل*'];
  for (const account of accounts) {
    lines.push('', `*${account.title.trim()}*`);
    for (const line of account.details.split(/\r?\n/).map((entry) => entry.trim()).filter(Boolean)) lines.push(line);
  }
  for (const address of addresses) {
    lines.push('', `*USDT — ${address.network}*`);
    // Its own line in monospace: one long press copies it whole.
    lines.push(`\`\`\`${address.address}\`\`\``);
  }
  if (addresses.length > 0) lines.push('', '⚠️ أرسل على نفس الشبكة المكتوبة فقط، وأرسل لنا صورة التحويل بعد الإرسال.');
  else lines.push('', 'أرسل لنا صورة التحويل بعد الإرسال.');
  return lines.join('\n');
}

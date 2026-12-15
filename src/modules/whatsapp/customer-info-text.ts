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
  const lines = ['*حساباتنا للتحويل*'];
  for (const account of accounts) {
    lines.push('', `*${account.title.trim()}*`);
    for (const line of account.details.split(/\r?\n/).map((entry) => entry.trim()).filter(Boolean)) lines.push(line);
  }
  for (const address of addresses) {
    lines.push('', `*USDT — ${address.network}*`);
    // Its own line in monospace: one long press copies it whole.
    lines.push(`\`\`\`${address.address}\`\`\``);
  }
  if (addresses.length > 0) lines.push('', 'أرسل على نفس الشبكة المكتوبة فقط، وأرسل لنا صورة التحويل بعد الإرسال.');
  else lines.push('', 'أرسل لنا صورة التحويل بعد الإرسال.');
  return lines.join('\n');
}

/** One WhatsApp message of the accounts: words that name an account, or a number alone. */
export interface AccountMessage {
  text: string;
  /** The number or address itself, with nothing else in its message. */
  copy: boolean;
  /** The address whose QR may go with the words that name it. */
  addressId?: string;
}

const latinDigits = (text: string) => text.replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660));

/** The check every IBAN carries in its third and fourth characters; a Palestinian one is 29 long. */
function isIban(value: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(value) || (value.startsWith('PS') && value.length !== 29)) return false;
  let rest = 0;
  for (const char of value.slice(4) + value.slice(0, 4)) {
    const part = parseInt(char, 36);
    rest = (rest * (part > 9 ? 100 : 10) + part) % 97;
  }
  return rest === 1;
}

/** The IBAN at the start of these words, however it is spaced; null when none checks out. */
function ibanIn(words: string): string | null {
  const groups = words.toUpperCase().trim().split(/ +/);
  for (let count = groups.length; count > 0; count--) {
    const value = groups.slice(0, count).join('');
    if (isIban(value)) return value;
  }
  return null;
}

const IBAN_LIKE = /(?<![A-Za-z0-9])[A-Za-z]{2}\d{2}(?: *[A-Za-z0-9])+/g;
const COIN_ADDRESS = /(?<![A-Za-z0-9])(?:0x[0-9a-fA-F]{40}|T[1-9A-HJ-NP-Za-km-z]{33})(?![A-Za-z0-9])/g;
const NUMBER = /(?<![A-Za-z0-9.@_/-])\+?\d(?:[ /-]?\d){4,}(?![/-]?\.?[A-Za-z0-9@_])/g;

/**
 * The numbers in an account's lines a customer would copy: IBANs, coin
 * addresses, account and wallet numbers, without the spaces they are written
 * with. Money follows them, so what is not surely whole is left out: it still
 * stands in the account's own message, as it was written.
 */
export function copyableNumbers(details: string): string[] {
  const found: string[] = [];
  const keep = (value: string | null) => {
    if (value && !found.includes(value)) found.push(value);
    return ' | ';
  };
  for (const line of latinDigits(details).split(/\r?\n/)) {
    line
      .replace(COIN_ADDRESS, (match) => keep(match))
      .replace(IBAN_LIKE, (match) => keep(ibanIn(match)))
      .replace(NUMBER, (match) => keep(match.replace(/ /g, '')));
  }
  return found;
}

/**
 * Where the customer pays, as messages one after another. Holding a message on
 * WhatsApp copies all of it, so each number goes alone, with no marks around
 * it, right after the message that names it: what is copied is what is pasted.
 */
export function accountMessages(accounts: OfficeAccount[], addresses: OfficeAddress[]): AccountMessage[] {
  const messages: AccountMessage[] = [];
  for (const account of accounts) {
    const lines = account.details.split(/\r?\n/).map((entry) => entry.trim()).filter(Boolean);
    messages.push({ text: [`*${account.title.trim()}*`, ...lines].join('\n'), copy: false });
    for (const value of copyableNumbers(account.details)) messages.push({ text: value, copy: true });
  }
  for (const address of addresses) {
    // Binance Pay is paid to an ID inside Binance; the others are networks, and the wrong one loses the money.
    const how = address.network === 'Binance Pay' ? 'من تطبيق Binance إلى هذا الرقم (Pay ID)' : `أرسل على شبكة ${address.network} فقط`;
    messages.push({ text: `*USDT — ${address.network}*\n${how}`, copy: false, addressId: address.id });
    messages.push({ text: address.address.trim(), copy: true });
  }
  if (messages.length === 0) return [];
  const copying = messages.some((message) => message.copy) ? 'للنسخ: اضغط مطوّلاً على رسالة الرقم ثم «نسخ».\n' : '';
  messages[0] = { ...messages[0]!, text: `*حساباتنا للتحويل*\n${copying}بعد التحويل أرسل لنا صورته.\n\n${messages[0]!.text}` };
  return messages;
}

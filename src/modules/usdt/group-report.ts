/**
 * The day's USDT receipts, told to the office's group: the pure half.
 *
 * What is kept of the page's settings, when a day ends, and the words sent.
 * Apart from WhatsApp and the database, so each can be tested on its own, and
 * so the settings page can use it too.
 */

const ZONE = 'Asia/Hebron';

export interface GroupReportSettings {
  enabled: boolean;
  /** When the day ends and is reported, as the office's clock shows it. 00:00 is midnight. */
  time: string;
  /** Addresses left out. A new counter address is in the report until it is put here. */
  excluded: string[];
  showCount: boolean;
  showNetwork: boolean;
  /** An address nothing reached that day is still named, at zero. */
  showEmpty: boolean;
}

export const DEFAULT_GROUP_REPORT: GroupReportSettings = {
  enabled: false,
  time: '00:00',
  excluded: [],
  showCount: true,
  showNetwork: true,
  showEmpty: true,
};

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The settings as stored; anything missing or unreadable is the default. */
export function parseGroupReport(raw: unknown): GroupReportSettings {
  const stored = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const flag = (key: 'enabled' | 'showCount' | 'showNetwork' | 'showEmpty') =>
    typeof stored[key] === 'boolean' ? (stored[key] as boolean) : DEFAULT_GROUP_REPORT[key];
  return {
    enabled: flag('enabled'),
    time: typeof stored.time === 'string' && TIME.test(stored.time) ? stored.time : DEFAULT_GROUP_REPORT.time,
    excluded: Array.isArray(stored.excluded)
      ? stored.excluded.filter((id): id is string => typeof id === 'string')
      : [],
    showCount: flag('showCount'),
    showNetwork: flag('showNetwork'),
    showEmpty: flag('showEmpty'),
  };
}

const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE });
const CLOCK = new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const WEEKDAY = new Intl.DateTimeFormat('ar', { timeZone: 'UTC', weekday: 'long' });

const dayOf = (at: Date) => DAY.format(at);

function shiftDay(day: string, by: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + by);
  return date.toISOString().slice(0, 10);
}

/** The moment the office's clock shows this time on this day, summer time or not. */
export function officeMoment(day: string, time: string): Date {
  const wanted = Date.parse(`${day}T${time}:00Z`);
  let at = wanted;
  // Twice: the first guess can fall on the other side of a clock change.
  for (let pass = 0; pass < 2; pass += 1) {
    const guess = new Date(at);
    const shown = Date.parse(`${dayOf(guess)}T${CLOCK.format(guess)}:00Z`);
    at += wanted - shown;
  }
  return new Date(at);
}

export interface ReportPeriod {
  from: Date;
  to: Date;
  /** The day it is called by, YYYY-MM-DD. */
  day: string;
  /** The day has not ended: what has come so far. */
  open: boolean;
}

/** The day a period ending at this time is called by: ending before noon, it is the day before's. */
function nameOf(endDay: string, time: string): string {
  return Number(time.slice(0, 2)) < 12 ? shiftDay(endDay, -1) : endDay;
}

/** The last day that has ended. Each day runs from one report's time to the next's, so nothing falls between two. */
export function lastPeriod(now: Date, time: string): ReportPeriod {
  let endDay = dayOf(now);
  if (officeMoment(endDay, time) > now) endDay = shiftDay(endDay, -1);
  return {
    from: officeMoment(shiftDay(endDay, -1), time),
    to: officeMoment(endDay, time),
    day: nameOf(endDay, time),
    open: false,
  };
}

/** The day still running, up to now. */
export function openPeriod(now: Date, time: string): ReportPeriod {
  const last = lastPeriod(now, time);
  return { from: last.to, to: now, day: shiftDay(last.day, 1), open: true };
}

/** When the day now running will be reported. */
export function nextReport(now: Date, time: string): Date {
  const today = dayOf(now);
  const at = officeMoment(today, time);
  return at > now ? at : officeMoment(shiftDay(today, 1), time);
}

export interface AddressTotal {
  label: string;
  network: string;
  count: number;
  coins: { coin: string; amount: bigint }[];
}

/** A coin's figure as it is: 1,250 or 0.0125, never rounded, so the lines add up to the total. */
export function coinFigure(amount: bigint): string {
  const digits = amount.toString().padStart(9, '0');
  const whole = digits.slice(0, -8).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = digits.slice(-8).replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}

/** Each coin's sum, USDT first and the rest by size. */
export function sumCoins(lists: { coin: string; amount: bigint }[]): { coin: string; amount: bigint }[] {
  const sums = new Map<string, bigint>();
  for (const { coin, amount } of lists) sums.set(coin, (sums.get(coin) ?? 0n) + amount);
  return [...sums]
    .map(([coin, amount]) => ({ coin, amount }))
    .filter((entry) => entry.amount > 0n)
    .sort((a, b) =>
      a.coin === 'USDT' ? -1 : b.coin === 'USDT' ? 1 : a.amount > b.amount ? -1 : a.amount < b.amount ? 1 : 0,
    );
}

const SHORT_NETWORK: Record<string, string> = { TRON: 'TRC20', ETHEREUM: 'ERC20', BSC: 'BEP20', BINANCE: 'Binance' };

/**
 * Amounts as one left-to-right piece within the Arabic. WhatsApp takes a long
 * figure's digits for a phone number and shows them as a link, which threw the
 * thousands to the other side: 1,476.668989 read as 476.668989,1. The mark after
 * the point parts the digits, so they look less like a number to ring.
 */
const coinWords = (coins: { coin: string; amount: bigint }[]) =>
  `\u2066${
    coins.length > 0
      ? coins.map((entry) => `${coinFigure(entry.amount).replace('.', '.\u200e')} ${entry.coin}`).join(' + ')
      : '0 USDT'
  }\u2069`;

/** The marks that only set direction: hidden while the message is edited by hand. */
export const plainText = (text: string) => text.replace(/[\u2066\u2069\u200e]/g, '');

const AMOUNT = String.raw`-?\d[\d,]*(?:\.\d+)? ?[A-Z]{2,6}`;
const AMOUNTS = new RegExp(`${AMOUNT}(?: \\+ ${AMOUNT})*`, 'g');

/**
 * A message written by hand, made to read as the bot's own: every amount with
 * its coin kept in one left-to-right piece, as coinWords keeps them. A date or a
 * time has no coin after it and is left as typed.
 */
export function keepAmountsWhole(text: string): string {
  return plainText(text)
    .replace(/\r\n/g, '\n')
    .trim()
    .replace(AMOUNTS, (run) => `\u2066${run.replace(/(\d)\.(\d)/g, '$1.\u200e$2')}\u2069`);
}

/** A signed USDT figure, kept in one piece like the rest. */
const signedWords = (amount: bigint) =>
  amount < 0n ? `\u2066-${coinFigure(-amount).replace('.', '.\u200e')} USDT\u2069` : coinWords([{ coin: 'USDT', amount }]);

/** What the tellers sold by «بيع (تسجيل)» in the period: the coins and how many sales. */
export interface SoldTotal {
  count: number;
  usdt: bigint;
}

/** The message: each address by its name, then all of them together, then what was sold and what is left. */
export function reportText(
  period: ReportPeriod,
  addresses: AddressTotal[],
  options: Pick<GroupReportSettings, 'showCount' | 'showNetwork' | 'showEmpty'>,
  sold: SoldTotal = { count: 0, usdt: 0n },
): string {
  const [year, month, day] = period.day.split('-');
  const shown = addresses.filter((entry) => options.showEmpty || entry.count > 0);
  const count = addresses.reduce((sum, entry) => sum + entry.count, 0);
  const times = (many: number) => (options.showCount ? `\nعدد الاستلامات: ${many}` : '');

  const lines = [
    `📥 *${period.open ? 'استلامات USDT المسجّلة حتى الآن' : 'إجمالي استلامات USDT المسجّلة'}*`,
    `${WEEKDAY.format(new Date(`${period.day}T00:00:00Z`))} ${day}/${month}/${year}`,
  ];
  // A day that does not run from midnight to midnight says what it covers.
  const start = CLOCK.format(period.from);
  if (period.open) lines.push(`حتى الساعة ${CLOCK.format(period.to)}`);
  else if (start !== '00:00') lines.push(`من ${start} أمس إلى ${CLOCK.format(period.to)}`);

  for (const entry of shown) {
    lines.push(
      '',
      `*${entry.label}*${options.showNetwork ? ` (${SHORT_NETWORK[entry.network] ?? entry.network})` : ''}`,
      `${coinWords(entry.coins)}${entry.count > 0 ? times(entry.count) : ''}`,
    );
  }
  if (count === 0 && shown.length === 0) lines.push('', 'لا استلامات مسجّلة.');

  lines.push('', '━━━━━━━━━━', `*الإجمالي: ${coinWords(sumCoins(addresses.flatMap((entry) => entry.coins)))}*${count > 0 ? times(count) : ''}`);
  // Sold coins come out of what came in: USDT only, the other coins stay as they were.
  if (sold.count > 0) {
    const received = sumCoins(addresses.flatMap((entry) => entry.coins));
    const usdtIn = received.find((entry) => entry.coin === 'USDT')?.amount ?? 0n;
    const others = received.filter((entry) => entry.coin !== 'USDT');
    const left = usdtIn - sold.usdt;
    lines.push(
      '',
      `*المبيعات: ${coinWords([{ coin: 'USDT', amount: sold.usdt }])}*${options.showCount ? `\nعدد عمليات البيع: ${sold.count}` : ''}`,
      '',
      `*المتبقي: ${signedWords(left)}${others.length > 0 ? ` + ${coinWords(others)}` : ''}*`,
    );
  }
  return lines.join('\n');
}

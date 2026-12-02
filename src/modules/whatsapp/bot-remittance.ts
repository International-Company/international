/**
 * A remittance notice taken in by the private number's bot: the questions it
 * asks in turn, what it reads in the answers, and the card it posts in the
 * requests group. Pure, so all of it is pinned by tests.
 */

export interface BotRemittanceSettings {
  /** Off until the office turns it on: the bot answers as it always has. */
  enabled: boolean;
  /** The requests group the cards are posted in; the private number must be in it. */
  group: string | null;
  groupName: string | null;
  /** The teller whose number sends notices to the agents' groups — a member of them. */
  senderId: string | null;
  /** Sent to the agent's group by itself, by the country's route, once the card is posted. */
  autoSend: boolean;
  received: string;
  done: string;
}

export const DEFAULT_RECEIVED = 'وصلنا إشعار حوالتك ✅';
export const DEFAULT_DONE = 'شكراً لك ✅ حوالتك قيد التحقق الآن، ونبلغك فور تأكيدها 🙏';

const words = (value: unknown, fallback: string) =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, 1000) : fallback;
const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, 120) : null);

export function parseBotRemittance(value: unknown): BotRemittanceSettings {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  return {
    enabled: raw.enabled === true,
    group: text(raw.group),
    groupName: text(raw.groupName),
    senderId: text(raw.senderId),
    autoSend: raw.autoSend === true,
    received: words(raw.received, DEFAULT_RECEIVED),
    done: words(raw.done, DEFAULT_DONE),
  };
}

export type Step = 'NAME' | 'COUNTRY' | 'METHOD' | 'ACCOUNT' | 'DONE';

export interface Draft {
  name: string | null;
  country: string | null;
  method: string | null;
  account: string | null;
}

export const CASH = 'CASH';

/** The next thing to ask: the name, the country when the photo did not show it, how it is paid, and where. */
export function nextStep(draft: Draft): Step {
  if (!draft.name) return 'NAME';
  if (!draft.country) return 'COUNTRY';
  if (!draft.method) return 'METHOD';
  if (draft.method !== CASH && !draft.account) return 'ACCOUNT';
  return 'DONE';
}

/** The ways to be paid, numbered: in notes first, then each of the office's transfer channels. */
export function methodMenu(channels: string[]): string {
  return [
    'كيف تريد استلام الحوالة؟ اكتب الرقم:',
    '1) نقداً من المكتب',
    ...channels.map((channel, index) => `${index + 2}) ${channel}`),
  ].join('\n');
}

/** Arabic spelt one way, for comparing what was written. */
const plain = (value: string) =>
  value
    .toLowerCase()
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** The way chosen: by its number, or its name written. Null when the answer names none. */
export function readMethod(answer: string, channels: string[]): string | null {
  const said = plain(answer);
  if (!said) return null;
  const number = /^\d{1,2}$/.test(said) ? Number(said) : null;
  if (number !== null) {
    if (number === 1) return CASH;
    return channels[number - 2] ?? null;
  }
  if (/(نقد|كاش|cash|مكتب|استلام باليد)/.test(said)) return CASH;
  const found = channels.filter((channel) => {
    const name = plain(channel);
    return name.length > 1 && (said.includes(name) || name.includes(said));
  });
  return found.length === 1 ? found[0]! : null;
}

/**
 * Not an answer to what was asked: a question of its own, or a thanks or a
 * greeting. The bot answers it as it always does, and the request waits on.
 */
export function notAnAnswer(text: string): boolean {
  const said = plain(text);
  if (!said) return true;
  if (/[?؟]/.test(text)) return true;
  const words = said.split(' ');
  if (QUESTION_WORDS.has(words[0]!)) return true;
  return words.every((word) => SMALL_TALK.has(word));
}

const QUESTION_WORDS = new Set(['كم', 'شو', 'ايش', 'وين', 'متي', 'ليش', 'ليه', 'هل', 'كيف', 'بدي', 'ممكن', 'لو', 'اديش', 'قديش', 'سعر']);
const SMALL_TALK = new Set([
  'شكرا', 'مشكور', 'تسلم', 'تمام', 'اوكي', 'اوك', 'ok', 'طيب', 'ماشي', 'مرحبا', 'اهلا', 'هلا', 'السلام', 'عليكم', 'وعليكم', 'صباح', 'مساء', 'الخير', 'النور',
  'يعطيك', 'العافيه', 'الله', 'حبيبي', 'اخي', 'اخوي', 'نعم', 'اه', 'لا', 'خلص', 'انتظر', 'لحظه', 'ثواني',
]);

/** A name as written on the remittance: letters, two words at least, and not words of talk. */
export function readName(answer: string): string | null {
  const name = answer.replace(/[^\p{L}\s'-]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (name.length < 3 || name.length > 80) return null;
  if (plain(name).split(' ').some((word) => SMALL_TALK.has(word) || QUESTION_WORDS.has(word))) return null;
  return name.split(' ').length >= 2 ? name : null;
}

/** An account, a wallet or a phone number: digits and letters, long enough to be one. */
export function readAccount(answer: string): string | null {
  const value = answer.replace(/[^\p{L}\p{N}\s+-]/gu, ' ').replace(/\s+/g, ' ').trim();
  const digits = value.replace(/\D/g, '');
  return digits.length >= 4 && value.length <= 80 ? value : null;
}

export const CANCEL = /^(الغاء|إلغاء|الغ|cancel|stop)$/i;

/** What the bot asks for a step. */
export function question(step: Step, channels: string[], method: string | null): string {
  switch (step) {
    case 'NAME':
      return 'ما اسم المستلم الكامل كما هو مكتوب في الحوالة؟';
    case 'COUNTRY':
      return 'من أي دولة أُرسلت الحوالة؟ 🌍';
    case 'METHOD':
      return methodMenu(channels);
    case 'ACCOUNT':
      return `اكتب رقم ${method ?? 'الحساب'} الذي نحوّل إليه (رقم المحفظة أو الحساب) 📲`;
    default:
      return '';
  }
}

export interface CardFacts {
  number: string;
  country: string | null;
  network: string | null;
  amount: string | null;
  reference: string | null;
  name: string | null;
  phone: string | null;
  method: string | null;
  account: string | null;
  /** Posted before the customer answered everything. */
  missing: string[];
}

/** The card posted in the requests group, under the notice's photo. */
export function cardCaption(facts: CardFacts): string {
  const way = facts.method === CASH ? 'نقداً من المكتب' : facts.method ? `${facts.method}${facts.account ? ` — ${facts.account}` : ''}` : null;
  return [
    `📥 حوالة واردة ${facts.number}`,
    [facts.country ? `🌍 ${facts.country}` : null, facts.network, facts.amount].filter(Boolean).join(' · ') || null,
    facts.reference ? `🔢 رقم الحوالة: ${facts.reference}` : null,
    facts.name ? `👤 ${facts.name}` : null,
    facts.phone ? `📞 +${facts.phone}` : null,
    way ? `💳 الاستلام: ${way}` : null,
    facts.missing.length ? `⚠️ لم يُكمل الزبون: ${facts.missing.join('، ')}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

/** What the customer left unsaid: each step still owed, in order. */
export function missingOf(draft: Draft): Exclude<Step, 'DONE'>[] {
  const missing: Exclude<Step, 'DONE'>[] = [];
  if (!draft.name) missing.push('NAME');
  if (!draft.country) missing.push('COUNTRY');
  if (!draft.method) missing.push('METHOD');
  else if (draft.method !== CASH && !draft.account) missing.push('ACCOUNT');
  return missing;
}

/** The words a missing step is said by on the card. */
export const MISSING_WORD: Record<Exclude<Step, 'DONE'>, string> = {
  NAME: 'الاسم',
  COUNTRY: 'الدولة',
  METHOD: 'طريقة الاستلام',
  ACCOUNT: 'رقم الحساب',
};

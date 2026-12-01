/**
 * The watcher's rules alone, without the database or WhatsApp, so they are
 * pinned by tests: what the office set for each group, and the words said in a
 * group about a refused receipt.
 */

export interface WatchRule {
  /** Minutes without a receipt before the bot asks «هل تم؟» under the transfer; null: never by itself. */
  askAfter: number | null;
  /** Minutes before the desk and the manager are told; null: never by itself. */
  alertAfter: number | null;
  /** A receipt refused is answered in the group, saying why — never who or which account. */
  replyInGroup: boolean;
  /** Watched on the board, but nothing is asked or told. */
  paused: boolean;
}

export const NO_RULE: WatchRule = { askAfter: null, alertAfter: null, replyInGroup: false, paused: false };

export const minutesOrNull = (value: unknown): number | null => {
  const number = Number(value);
  return Number.isFinite(number) && number >= 1 && number <= 24 * 60 ? Math.round(number) : null;
};

/** What the office set for each group, by its id. Anything unreadable counts as nothing set. */
export function parseRules(raw: unknown): Record<string, WatchRule> {
  const rules: Record<string, WatchRule> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return rules;
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!id.endsWith('@g.us') || !value || typeof value !== 'object') continue;
    const entry = value as Record<string, unknown>;
    rules[id] = {
      askAfter: minutesOrNull(entry.askAfter),
      alertAfter: minutesOrNull(entry.alertAfter),
      replyInGroup: entry.replyInGroup === true,
      paused: entry.paused === true,
    };
  }
  return rules;
}

/** Why a receipt was refused, in words fit for the group: never a name, an account or a sum of the customer's. */
export const REFUSAL_WORDS: Record<string, string> = {
  FAILED: 'الصورة ليست إشعار تحويل ناجح',
  NOT_A_RECEIPT: 'الصورة ليست إشعار تحويل',
  OTHER_TRANSFER: 'الإشعار لحساب غير الحساب المطلوب',
  OVER_AMOUNT: 'مبلغ الإشعار أكبر من المطلوب',
  DUP_REFERENCE: 'رقم العملية في الإشعار مستخدم لتحويل آخر',
};


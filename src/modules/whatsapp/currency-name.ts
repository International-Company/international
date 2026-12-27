/** Currencies a customer is told of by their Arabic name rather than their code. */
const ARABIC_NAMES: Record<string, string> = { ILS: 'شيكل' };

/** What a customer reads a currency as: the shekel in Arabic, the rest by code. */
export const currencyName = (code: string) => ARABIC_NAMES[code] ?? code;

/** Whether the currency is written to customers by an Arabic name. */
export const hasArabicName = (code: string) => code in ARABIC_NAMES;

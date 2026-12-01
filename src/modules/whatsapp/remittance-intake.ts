/**
 * Remittance notices taken in by themselves on the numbers the office chose:
 * how the customer is answered, and the country read from what they write
 * back when the photo did not show it. Pure, so it is pinned by tests.
 */

export interface IntakeSettings {
  /** The tellers whose numbers take notices in by themselves. None: nothing happens, as before. */
  numbers: string[];
  /** Said to the customer once the notice is taken and on its way to be checked. */
  received: string;
  /** Asked when the photo does not show the country it was sent from. */
  askCountry: string;
}

export const DEFAULT_RECEIVED = 'وصلنا إشعار حوالتك ✅\nجارٍ التحقق منها الآن، ونبلغك فور تأكيدها 🙏';
export const DEFAULT_ASK_COUNTRY = 'وصلنا إشعار حوالتك ✅\nمن أي دولة أُرسلت الحوالة؟ 🌍';

const words = (value: unknown, fallback: string) =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, 1000) : fallback;

/** What the office set, the rest as it starts: no number chosen. */
export function parseIntake(value: unknown): IntakeSettings {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const numbers = Array.isArray(raw.numbers)
    ? [...new Set(raw.numbers.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0 && entry.length < 64))].slice(0, 100)
    : [];
  return {
    numbers,
    received: words(raw.received, DEFAULT_RECEIVED),
    askCountry: words(raw.askCountry, DEFAULT_ASK_COUNTRY),
  };
}

/** Arabic spelt one way, without «ال» and the little words a country is said with. */
function plain(value: string): string {
  return value
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(' ')
    .filter(Boolean)
    .map((word) => word.replace(/^(من|في|ب)(?=ال)/, '').replace(/^ال(?=..)/, ''))
    .join(' ')
    .trim();
}

/**
 * The country a customer's short answer names, from the office's own list:
 * the whole answer, or a country written inside it — the longest when two are.
 * Null when it names none, or more than one country of different names.
 */
export function countryFromText(text: string, countries: string[]): string | null {
  const said = plain(text);
  if (!said || said.length > 80) return null;
  const padded = ` ${said} `;
  const found = countries
    .map((country) => ({ country, key: plain(country) }))
    .filter((entry) => entry.key.length > 1 && (entry.key === said || padded.includes(` ${entry.key} `)))
    .sort((a, b) => b.key.length - a.key.length);
  if (!found.length) return null;
  // «مصر» inside «مصر الجديدة» is the same answer; two different countries are not one.
  const first = found[0]!;
  return found.every((entry) => first.key.includes(entry.key)) ? first.country : null;
}

/** A remittance's number as compared: its digits and letters alone. */
export const referenceKey = (value: string | null | undefined) => (value ?? '').replace(/[^\p{L}\p{N}]/gu, '').toUpperCase();

/** A remittance's number as a notice's note carries it — «رقم الحوالة: …» — or nothing. */
export function noteReference(note: string | null | undefined): string {
  return /رقم الحوالة:\s*([^·\n]+)/.exec(note ?? '')?.[1]?.trim() ?? '';
}

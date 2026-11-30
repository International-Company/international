/**
 * Matching what people type against names, accounts and numbers, the way they
 * type it: hamza or none, ة or ه, ى or ي, with «ال» or without, Arabic-Indic
 * digits or Western, any order of the words. Shared by the screens that search
 * as you type, in the browser.
 */

/** One letter written the one way, so «أحمد» and «احمد» are the same word. Length is kept, for marking the match. */
function fold(letter: string): string {
  if ('أإآٱ'.includes(letter)) return 'ا';
  if (letter === 'ى' || letter === 'ئ') return 'ي';
  if (letter === 'ة') return 'ه';
  if (letter === 'ؤ') return 'و';
  const code = letter.charCodeAt(0);
  if (code >= 0x0660 && code <= 0x0669) return String(code - 0x0660);
  return letter.toLowerCase();
}

/** The text with every letter folded, one for one: a match found in it is at the same place in the original. */
export function folded(text: string): string {
  let out = '';
  for (const letter of text) out += fold(letter);
  return out;
}

/** The text folded and tidied for comparing: no marks or stretching, «عبد ال…» as one word. */
export function plain(text: string | null | undefined): string {
  return folded(text ?? '')
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/عبد\s+ال/g, 'عبدال')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A word without its article: «الخليلي» and «خليلي» are one name. */
const bare = (word: string) => (word.length > 3 && word.startsWith('ال') ? word.slice(2) : word);

/** Every word typed found in the text, whole or begun, in any order. */
export function wordsMatch(text: string, query: string): boolean {
  const words = plain(text).split(' ').filter(Boolean).map(bare);
  const joined = words.join(' ');
  return plain(query)
    .split(' ')
    .filter(Boolean)
    .map(bare)
    .every((token) => joined.includes(token) || words.some((word) => word.startsWith(token)));
}

/** The digits of what was typed, when it is a number: an account, a phone, a sum. */
export function typedDigits(query: string): string {
  const text = folded(query.trim());
  return /^[\d\s.,+\-#]+$/.test(text) ? text.replace(/\D/g, '') : '';
}

/**
 * Where what was typed sits in a text, to be marked: the first word of it, or
 * its digits in a number written with spaces or dashes. Null when it cannot be
 * pointed to — the match was made another way.
 */
export function matchSpan(text: string, query: string): [number, number] | null {
  if (!text) return null;
  const digits = typedDigits(query);
  if (digits.length >= 2) {
    // Through the digits only, then back to where they sit among the spaces and dashes.
    const places: number[] = [];
    let only = '';
    [...text].forEach((letter, index) => {
      const value = fold(letter);
      if (/\d/.test(value)) {
        only += value;
        places.push(index);
      }
    });
    const at = only.indexOf(digits);
    return at < 0 ? null : [places[at]!, places[at + digits.length - 1]! + 1];
  }
  const first = plain(query).split(' ').filter(Boolean).map(bare)[0];
  if (!first) return null;
  const at = folded(text).indexOf(first);
  return at < 0 ? null : [at, at + first.length];
}

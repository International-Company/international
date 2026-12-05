/**
 * A word in a wallet's group saying money came into the wallet: «استلام 500»,
 * «وارد: 1,250», «500 استلام». The first line holds the word and the sum and
 * nothing else — so an ordinary message that only mentions a receipt is never
 * taken for one — and any lines under it are kept as its note (who paid).
 *
 * Pure: the words in, the sum and the note out, or null.
 */

const WORD = '(?:استلام|استلمت|استلمنا|وارد|واردة)';
const SUM = '([0-9][0-9,]*(?:\\.[0-9]+)?)';
const UNIT = '(?:\\s*(?:₪|شيكل|شيقل|شواكل|ش|ils|nis))?';
const SEP = '\\s*[:：\\-–—]?\\s*';

const WORD_FIRST = new RegExp(`^${WORD}${SEP}${SUM}${UNIT}$`, 'i');
const SUM_FIRST = new RegExp(`^${SUM}${UNIT}${SEP}${WORD}$`, 'i');
const WORD_ALONE = new RegExp(`^${WORD}\\s*[:：\\-–—]?$`, 'i');
const SUM_ALONE = new RegExp(`^${SUM}${UNIT}$`, 'i');

/** Arabic and Persian digits as Latin ones, their separators as «.» and «,». */
function latin(text: string): string {
  return text
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.')
    .replace(/٬/g, ',');
}

/** WhatsApp's bold and a phone's direction marks taken off a line. */
function bare(line: string): string {
  return line.replace(/[‎‏‪-‮⁦-⁩*_~]/g, '').replace(/\s+/g, ' ').trim();
}

export function readReceivedWord(text: string | null | undefined): { amount: string; note: string | null } | null {
  if (!text) return null;
  const lines = latin(text).split(/\r?\n/).map(bare).filter(Boolean);
  const first = lines[0];
  if (!first) return null;
  let match = WORD_FIRST.exec(first) ?? SUM_FIRST.exec(first);
  let used = 1;
  // The word on its line and the sum on the next: «استلام» then «1670 ش».
  if (!match && WORD_ALONE.test(first) && lines[1]) {
    match = SUM_ALONE.exec(lines[1]);
    used = 2;
  }
  if (!match) return null;
  const digits = match[1]!.replace(/,/g, '');
  // A comma that grouped nothing — «1,2» — is not a sum this reads.
  if (/,/.test(match[1]!) && !/^[0-9]{1,3}(,[0-9]{3})+(\.[0-9]+)?$/.test(match[1]!)) return null;
  const [whole, fraction = ''] = digits.split('.');
  if (!whole || whole.length > 10 || fraction.length > 2) return null;
  if (Number(digits) <= 0) return null;
  const note = lines.slice(used).join(' — ').slice(0, 80) || null;
  return { amount: fraction ? `${whole}.${fraction}` : whole, note };
}

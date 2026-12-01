/**
 * A group's name as written in a file, matched to the office's own groups:
 * the same name in any spelling of alif, ya, ta marbuta and spaces first, then
 * one written inside the other, then the most words in common. Pure, so the
 * matching is pinned by tests.
 */

const folded = (value: string) =>
  value
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const words = (value: string) => folded(value).split(' ').filter((word) => word.length > 1);

/** The best of the office's groups for a name, with how sure: 1 the same, 0.85 one inside the other, else the share of words. */
export function matchGroup<T extends { chat: string; name: string }>(written: string | null | undefined, groups: T[]): { group: T; score: number } | null {
  const want = folded(written ?? '');
  if (!want) return null;
  let best: { group: T; score: number } | null = null;
  const wanted = new Set(words(want));
  for (const group of groups) {
    const have = folded(group.name);
    if (!have) continue;
    let score = 0;
    if (have === want) score = 1;
    else if (have.includes(want) || want.includes(have)) score = 0.85;
    else if (wanted.size) {
      const mine = words(have);
      const shared = mine.filter((word) => wanted.has(word)).length;
      score = shared / Math.max(wanted.size, mine.length);
    }
    if (!best || score > best.score) best = { group, score };
  }
  return best && best.score >= 0.5 ? best : null;
}

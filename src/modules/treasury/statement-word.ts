/**
 * «مطابقة» written in a wallet's group, asking the bot for the wallet's
 * statement: alone for today, «مطابقة امس» for yesterday, «مطابقة اسبوع» for
 * the last seven days. The message is the word and nothing more, so a
 * sentence that only mentions a statement is never taken for a request.
 *
 * Pure: the words in, the days asked for out, or null.
 */

export type StatementAsk = 'today' | 'yesterday' | 'week';

const WORD = '(?:ال)?مطابق[ةه]';

const ASKS: [RegExp, StatementAsk][] = [
  [new RegExp(`^${WORD}(?:\\s+(?:ال)?يوم)?$`), 'today'],
  [new RegExp(`^${WORD}\\s+(?:امس|أمس|الامس|الأمس|البارح[ةه]|مبارح)$`), 'yesterday'],
  [new RegExp(`^${WORD}\\s+(?:ال)?(?:اسبوع|أسبوع)$`), 'week'],
];

export function readStatementWord(text: string | null | undefined): StatementAsk | null {
  if (!text) return null;
  const words = text
    .replace(/[‎‏‪-‮⁦-⁩*_~.!؟?،,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  for (const [pattern, ask] of ASKS) if (pattern.test(words)) return ask;
  return null;
}

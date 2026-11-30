import { env } from '@/core/config/env';

/**
 * Portable case-insensitive text matching.
 *
 * SQLite's `LIKE` is case-insensitive for ASCII by default, so `contains`
 * already ignores case there. PostgreSQL's `LIKE` is case-sensitive, and Prisma
 * only accepts `mode: 'insensitive'` on PostgreSQL — passing it to SQLite is a
 * query-time error.
 *
 * Without this, the same search box would behave differently depending on which
 * database the deployment happens to use: a teller typing "ahmad" would find
 * "Ahmad" locally and nothing at all in production. Every text search in the
 * system goes through here so that cannot happen.
 */

export type DatabaseProvider = 'sqlite' | 'postgresql' | 'mysql';

/** Derived from the connection string — the same signal the schema uses. */
export function databaseProvider(url = env.DATABASE_URL): DatabaseProvider {
  if (url.startsWith('postgres://') || url.startsWith('postgresql://')) return 'postgresql';
  if (url.startsWith('mysql://')) return 'mysql';
  return 'sqlite';
}

const PROVIDER = databaseProvider();

/** True when the provider needs an explicit insensitive mode. */
const NEEDS_EXPLICIT_MODE = PROVIDER === 'postgresql';

export interface ContainsFilter {
  contains: string;
  mode?: 'insensitive';
}

/**
 * Builds a case-insensitive "contains" filter for the active provider.
 *
 *   { fullNameEn: containsInsensitive(term) }
 */
export function containsInsensitive(value: string): ContainsFilter {
  return NEEDS_EXPLICIT_MODE ? { contains: value, mode: 'insensitive' } : { contains: value };
}

/** Same, for an exact match that should ignore case (codes, references). */
export function equalsInsensitive(value: string): { equals: string; mode?: 'insensitive' } {
  return NEEDS_EXPLICIT_MODE ? { equals: value, mode: 'insensitive' } : { equals: value };
}

/*
 * The ways one Arabic word is written in what is kept. A teller types «احمد»
 * and the file says «أحمد»; types «اسامه» and the file says «أسامة». The
 * database compares letters as they are, so a word is looked for in each of
 * the spellings people mix up: a hamza on the first alif or none, ة or ه at
 * the end, ى or ي at the end. A dozen at most, never a guess at a new word.
 */
export function spellings(word: string): string[] {
  const base = word
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة$/, 'ه')
    .replace(/ى$/, 'ي');
  const starts = base.startsWith('ا') ? [base, `أ${base.slice(1)}`, `إ${base.slice(1)}`] : [base];
  const out = new Set<string>([word]);
  for (const start of starts) {
    out.add(start);
    if (start.endsWith('ه')) out.add(`${start.slice(0, -1)}ة`);
    if (start.endsWith('ي')) out.add(`${start.slice(0, -1)}ى`);
  }
  return [...out];
}

/**
 * Every word typed found in one of these fields, in any of its spellings:
 * «زياده احمد» finds «أحمد زيادة». Fields are given as a function from a
 * contains-filter to a Prisma condition, so nested fields work too.
 */
export function wordsIn<T>(term: string, fields: ((filter: ContainsFilter) => T)[]): { AND: { OR: T[] }[] } {
  const words = term.trim().split(/\s+/).filter(Boolean).slice(0, 4);
  return {
    AND: words.map((word) => ({
      OR: spellings(word).flatMap((spelling) => fields.map((field) => field(containsInsensitive(spelling)))),
    })),
  };
}

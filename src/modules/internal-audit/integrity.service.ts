import 'server-only';
import { prisma } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import * as settings from '@/modules/settings/settings.service';
import { isSupervisor, type Actor } from './review.service';

/**
 * سجل النزاهة — each teller over the days asked: the shortages their counts
 * found, the blind counts that did not match, the deals they deleted after
 * taking the cash, the prices they asked to break, and the review notes given
 * them. One of these is a mistake; the same one again and again is a pattern,
 * and the record says so.
 */

export type Warning = 'SHORTAGES' | 'BLIND_DIFFS' | 'REVERSED_AFTER_CASH' | 'NOTES' | 'UNANSWERED';

export interface IntegrityRow {
  id: string;
  name: string;
  deals: number;
  shortages: number;
  shortSums: { currency: string; amount: string }[];
  surpluses: number;
  blindCounts: number;
  blindDiffs: number;
  ownReversals: number;
  reversedAfterCash: number;
  priceExceptions: number;
  notes: number;
  unanswered: number;
  warnings: Warning[];
  level: 'CLEAN' | 'WATCH' | 'RISK';
}

/** What a teller's figures make of them: each figure at the line or past it is a warning. */
export function warningsOf(row: Omit<IntegrityRow, 'warnings' | 'level' | 'id' | 'name'>, atLeast: number): { warnings: Warning[]; level: IntegrityRow['level'] } {
  const line = Math.max(1, atLeast);
  const warnings: Warning[] = [];
  if (row.shortages >= line) warnings.push('SHORTAGES');
  if (row.blindDiffs >= Math.max(1, line - 1)) warnings.push('BLIND_DIFFS');
  if (row.reversedAfterCash >= line) warnings.push('REVERSED_AFTER_CASH');
  if (row.notes >= line) warnings.push('NOTES');
  if (row.unanswered > 0) warnings.push('UNANSWERED');
  const serious = warnings.filter((warning) => warning !== 'UNANSWERED').length;
  return { warnings, level: serious >= 2 ? 'RISK' : warnings.length ? 'WATCH' : 'CLEAN' };
}

const nameOf = (user: { fullNameAr: string | null; fullNameEn: string | null } | null | undefined) =>
  user?.fullNameAr?.trim() || user?.fullNameEn?.trim() || '—';

export async function integrity(days: number, actor: Actor): Promise<{ days: number; atLeast: number; rows: IntegrityRow[] }> {
  if (!isSupervisor(actor)) throw errors.forbidden('treasury.supervise');
  const since = new Date(Date.now() - days * 86_400_000);
  const atLeast = (await settings.getNumber('audit.patternCount').catch(() => 3)) || 3;

  const [deals, discrepancies, blind, reversals, exceptions, reviews] = await Promise.all([
    prisma.transaction.groupBy({
      by: ['createdById'],
      where: { createdAt: { gte: since }, reversalOfId: null },
      _count: { _all: true },
    }),
    prisma.discrepancy.findMany({
      where: { createdAt: { gte: since } },
      select: { tellerId: true, currencyCode: true, amount: true },
    }),
    prisma.blindCount.findMany({
      where: { requestedAt: { gte: since }, status: { in: ['SUBMITTED', 'ACCEPTED'] } },
      select: { tellerId: true, hasDifference: true },
    }),
    prisma.transaction.findMany({
      where: { createdAt: { gte: since }, reversalOfId: { not: null } },
      select: { createdById: true, reversalOf: { select: { createdById: true, intakeCashAmount: true } } },
    }),
    prisma.priceException.groupBy({
      by: ['requestedById'],
      where: { createdAt: { gte: since } },
      _count: { _all: true },
    }),
    prisma.auditReview.findMany({
      where: { reviewedAt: { gte: since }, status: { in: ['FLAGGED', 'ANSWERED', 'CLOSED'] } },
      select: { tellerId: true, status: true },
    }),
  ]);

  const rows = new Map<string, Omit<IntegrityRow, 'warnings' | 'level' | 'name' | 'shortSums'> & { shortBy: Map<string, bigint> }>();
  const of = (id: string) => {
    let row = rows.get(id);
    if (!row) {
      row = {
        id,
        deals: 0,
        shortages: 0,
        shortBy: new Map(),
        surpluses: 0,
        blindCounts: 0,
        blindDiffs: 0,
        ownReversals: 0,
        reversedAfterCash: 0,
        priceExceptions: 0,
        notes: 0,
        unanswered: 0,
      };
      rows.set(id, row);
    }
    return row;
  };

  for (const entry of deals) of(entry.createdById).deals = entry._count._all;
  for (const entry of discrepancies) {
    const row = of(entry.tellerId);
    if (entry.amount > 0n) {
      row.shortages += 1;
      row.shortBy.set(entry.currencyCode, (row.shortBy.get(entry.currencyCode) ?? 0n) + entry.amount);
    } else if (entry.amount < 0n) {
      row.surpluses += 1;
    }
  }
  for (const entry of blind) {
    const row = of(entry.tellerId);
    row.blindCounts += 1;
    if (entry.hasDifference) row.blindDiffs += 1;
  }
  for (const entry of reversals) {
    const owner = entry.reversalOf?.createdById;
    if (!owner) continue;
    const row = of(owner);
    if (entry.createdById === owner) row.ownReversals += 1;
    if ((entry.reversalOf?.intakeCashAmount ?? 0n) > 0n) row.reversedAfterCash += 1;
  }
  for (const entry of exceptions) of(entry.requestedById).priceExceptions = entry._count._all;
  for (const entry of reviews) {
    const row = of(entry.tellerId);
    row.notes += 1;
    if (entry.status === 'FLAGGED') row.unanswered += 1;
  }

  const people = await prisma.user.findMany({
    where: { id: { in: [...rows.keys()] } },
    select: { id: true, fullNameAr: true, fullNameEn: true, status: true },
  });
  const result: IntegrityRow[] = [];
  for (const person of people) {
    const { shortBy, ...row } = rows.get(person.id)!;
    // Someone who never worked the counter in the period is not on the record.
    if (!row.deals && !row.shortages && !row.blindCounts && !row.notes) continue;
    const shortSums = [...shortBy.entries()].map(([currency, amount]) => ({ currency, amount: amount.toString() }));
    const judged = warningsOf({ ...row, shortSums }, atLeast);
    result.push({ ...row, name: nameOf(person), shortSums, ...judged });
  }
  const rank = { RISK: 0, WATCH: 1, CLEAN: 2 } as const;
  result.sort((a, b) => rank[a.level] - rank[b.level] || b.warnings.length - a.warnings.length || a.name.localeCompare(b.name, 'ar'));
  return { days, atLeast, rows: result };
}

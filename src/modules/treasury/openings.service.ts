import 'server-only';
import { prisma } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import type { Actor } from './shift.service';

/**
 * The opening boxes the tellers entered for a day, for the manager: what each
 * said they started with, what their own cash deals moved since, where the box
 * stands now — the same closing figure the teller sees — and every correction
 * made to it, so an opening raised later in the day is seen as one.
 */

export interface OpeningLine {
  currency: string;
  opening: bigint;
  received: bigint;
  paid: bigint;
  closing: bigint;
}

export interface DayOpening {
  tellerId: string;
  set: boolean;
  /** When it was first entered, and last changed. */
  at: Date | null;
  changedAt: Date | null;
  lines: OpeningLine[];
  /** Each saving after the first: the box before it and after. */
  edits: { at: Date; before: string[]; after: string[] }[];
}

const box = (text: string | null): string[] => {
  try {
    const value = (JSON.parse(text ?? 'null') as { box?: unknown } | null)?.box;
    return Array.isArray(value) ? value.map(String) : [];
  } catch {
    return [];
  }
};

export async function dayOpenings(
  input: { day: string; from: Date; to: Date },
  actor: Actor,
): Promise<DayOpening[]> {
  if (!actor.permissions.includes('treasury.handover.manage')) throw errors.forbidden('treasury.handover.manage');

  const [openings, movements, changes] = await Promise.all([
    prisma.tellerOpening.findMany({
      where: { day: input.day },
      select: { tellerId: true, currencyCode: true, amount: true, createdAt: true },
    }),
    // The same notes the teller's own list is made of: a reversal belongs to whose deal it undid.
    prisma.drawerMovement.findMany({
      where: {
        createdAt: { gte: input.from, lte: input.to },
        reason: { in: ['TRANSACTION', 'REVERSAL'] },
        drawer: { kind: 'CASH' },
        transactionId: { not: null },
      },
      select: {
        direction: true,
        amount: true,
        drawer: { select: { currencyCode: true } },
        transaction: { select: { createdById: true, reversalOf: { select: { createdById: true } } } },
      },
    }),
    prisma.auditLog.findMany({
      where: { entityType: 'TellerOpening', entityId: { endsWith: `:${input.day}` } },
      orderBy: { id: 'asc' },
      select: { at: true, entityId: true, beforeData: true, afterData: true },
    }),
  ]);

  const people = new Map<string, { row: DayOpening; lines: Map<string, OpeningLine> }>();
  const person = (tellerId: string) => {
    let found = people.get(tellerId);
    if (!found) {
      found = { row: { tellerId, set: false, at: null, changedAt: null, lines: [], edits: [] }, lines: new Map() };
      people.set(tellerId, found);
    }
    return found;
  };
  const line = (tellerId: string, currency: string) => {
    const { lines } = person(tellerId);
    let found = lines.get(currency);
    if (!found) {
      found = { currency, opening: 0n, received: 0n, paid: 0n, closing: 0n };
      lines.set(currency, found);
    }
    return found;
  };

  for (const entry of openings) {
    const { row } = person(entry.tellerId);
    row.set = true;
    if (!row.at || entry.createdAt < row.at) row.at = entry.createdAt;
    // A currency left empty is kept as zero: not worth a line of its own.
    if (entry.amount !== 0n) line(entry.tellerId, entry.currencyCode).opening = entry.amount;
  }
  for (const entry of movements) {
    const deal = entry.transaction;
    if (!deal) continue;
    const target = line(deal.reversalOf?.createdById ?? deal.createdById, entry.drawer.currencyCode);
    if (entry.direction === 'IN') target.received += entry.amount;
    else target.paid += entry.amount;
  }
  for (const entry of changes) {
    const before = box(entry.beforeData);
    const after = box(entry.afterData);
    if (entry.beforeData === null || before.join() === after.join()) continue;
    const { row } = person(entry.entityId!.slice(0, -(input.day.length + 1)));
    row.changedAt = entry.at;
    row.edits.push({ at: entry.at, before, after });
  }

  return [...people.values()].map(({ row, lines }) => ({
    ...row,
    lines: [...lines.values()]
      .map((entry) => ({ ...entry, closing: entry.opening + entry.received - entry.paid }))
      .sort((a, b) => a.currency.localeCompare(b.currency)),
  }));
}

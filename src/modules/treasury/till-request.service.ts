import 'server-only';
import { prisma, withTransaction } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import * as audit from '@/modules/audit/audit.service';
import * as tills from './till-count.service';
import type { Actor } from './shift.service';

/**
 * A teller counting their own drawer, for a manager to approve.
 *
 * The teller sends what they counted and is not shown what it should have been.
 * Nothing is booked by that: the count is recorded — and any difference with
 * it — only when somebody who counts approves it, so the second pair of eyes
 * every count needs is the approval. The books are read as they stood when the
 * teller counted, so deals made while it waited belong to the next count.
 */

const COUNTER = 'treasury.handover.manage';
const WAITING = 'SUBMITTED';

export interface RequestLine {
  currency: string;
  counted: bigint;
}

const pack = (lines: RequestLine[]) =>
  JSON.stringify(lines.map((line) => ({ currency: line.currency, counted: line.counted.toString() })));

const unpack = (text: string): RequestLine[] =>
  (JSON.parse(text) as { currency: string; counted: string }[]).map((line) => ({
    currency: line.currency,
    counted: BigInt(line.counted),
  }));

function requireCounter(actor: Actor): void {
  if (!actor.permissions.includes(COUNTER)) throw errors.forbidden(COUNTER);
}

/** The teller's figures, sent to be approved. */
export async function submit(lines: RequestLine[], note: string | null, actor: Actor) {
  const seen = new Set<string>();
  for (const line of lines) {
    if (line.counted < 0n || seen.has(line.currency)) {
      throw errors.validation([{ path: `lines.${line.currency}`, message: 'Out of range' }]);
    }
    seen.add(line.currency);
  }
  const known = await prisma.currency.count({
    where: { code: { in: [...seen] }, isActive: true, kind: { not: 'CRYPTO' } },
  });
  if (lines.length === 0 || known !== seen.size) {
    throw errors.validation([{ path: 'lines', message: 'Unknown currency' }]);
  }

  const row = await withTransaction(async (tx) => {
    const [shift, waiting] = await Promise.all([
      tx.shift.findFirst({ where: { tellerId: actor.id, status: 'OPEN' }, select: { id: true } }),
      tx.tillCountRequest.findFirst({ where: { tellerId: actor.id, status: WAITING }, select: { id: true } }),
    ]);
    if (shift) throw errors.precondition('On a shift', 'errors.tillOwnShift');
    if (waiting) throw errors.conflict('A count is waiting already', 'errors.tillRequestWaiting');
    const made = await tx.tillCountRequest.create({
      data: { tellerId: actor.id, status: WAITING, countedAt: new Date(), lines: pack(lines), note: note?.trim() || null },
    });
    await audit.record(
      {
        action: 'CREATE',
        module: 'exchange',
        entityType: 'TillCountRequest',
        entityId: made.id,
        summaryEn: `${actor.name} sent a count of their own till for approval`,
        summaryAr: `أرسل ${actor.name} جرد صندوقه بانتظار موافقة المدير`,
        actor,
      },
      tx,
    );
    return made;
  });

  return { id: row.id };
}

/** The teller's own: the latest sent, and whether a shift keeps them from counting. */
export async function mine(actor: Actor) {
  const [rows, shift] = await Promise.all([
    prisma.tillCountRequest.findMany({ where: { tellerId: actor.id }, orderBy: { countedAt: 'desc' }, take: 5 }),
    prisma.shift.findFirst({ where: { tellerId: actor.id, status: 'OPEN' }, select: { id: true } }),
  ]);
  return {
    onShift: shift !== null,
    rows: rows.map((row) => ({
      id: row.id,
      status: row.status,
      countedAt: row.countedAt.toISOString(),
      decisionNote: row.decisionNote,
      decidedByName: row.decidedByName,
      lines: unpack(row.lines).map((line) => ({ currency: line.currency, counted: line.counted.toString() })),
    })),
  };
}

/** What waits for a counter, each beside the books as they stood when it was counted. */
export async function waiting(actor: Actor) {
  requireCounter(actor);
  const rows = await prisma.tillCountRequest.findMany({
    where: { status: WAITING, tellerId: { not: actor.id } },
    orderBy: { countedAt: 'asc' },
  });
  return Promise.all(
    rows.map(async (row) => ({
      id: row.id,
      countedAt: row.countedAt,
      note: row.note,
      counted: unpack(row.lines),
      books: await tills.preview(row.tellerId, actor, prisma, row.countedAt),
    })),
  );
}

/** How many wait, for the number beside the page in the menu. */
export async function waitingCount(actor: Actor) {
  requireCounter(actor);
  return { waiting: await prisma.tillCountRequest.count({ where: { status: WAITING, tellerId: { not: actor.id } } }) };
}

async function take(id: string) {
  const row = await prisma.tillCountRequest.findUnique({ where: { id } });
  if (!row) throw errors.notFound('TillCountRequest', id);
  return row;
}

const decided = () => errors.conflict('Decided already', 'errors.tillRequestDecided');

/**
 * Approved: the teller's figures recorded as a count, by the books of when they
 * counted. A currency the teller left out was counted as nothing. What stays
 * with them, and a first count's opening, are the manager's to say.
 */
export async function approve(
  id: string,
  given: { currency: string; kept?: bigint | null; opening?: bigint | null }[],
  actor: Actor,
) {
  requireCounter(actor);
  const row = await take(id);
  if (row.tellerId === actor.id) throw errors.precondition('Not their own', 'errors.countOwnTill');

  const count = await withTransaction(async (tx) => {
    // Taken first, so two managers pressing together record it once.
    const taken = await tx.tillCountRequest.updateMany({
      where: { id, status: WAITING },
      data: { status: 'APPROVED', decidedById: actor.id, decidedByName: actor.name, decidedAt: new Date() },
    });
    if (taken.count === 0) throw decided();

    const books = await tills.preview(row.tellerId, actor, tx, row.countedAt);
    // Counted by a manager, or by a shift's close, since it was sent: its period is gone.
    if (books.periodStart >= row.countedAt) throw errors.conflict('Counted since', 'errors.tillRequestStale');

    const counted = new Map(unpack(row.lines).map((line) => [line.currency, line.counted]));
    for (const line of books.lines) if (!counted.has(line.currency)) counted.set(line.currency, 0n);
    const extra = new Map(given.map((line) => [line.currency, line]));

    const made = await tills.record(
      {
        tellerId: row.tellerId,
        note: [row.note, 'عدّه التلر بنفسه واعتمده المدير'].filter(Boolean).join(' — '),
        lines: [...counted].map(([currency, amount]) => ({
          currency,
          counted: amount,
          kept: extra.get(currency)?.kept ?? null,
          opening: extra.get(currency)?.opening ?? null,
        })),
      },
      actor,
      tx,
      row.countedAt,
    );
    await tx.tillCountRequest.update({ where: { id }, data: { countId: made.id } });
    return made;
  });

  return { id: count.id, reference: count.reference };
}

/** Sent back to be counted again. Nothing was booked, so nothing is undone. */
export async function giveBack(id: string, reason: string | null, actor: Actor) {
  requireCounter(actor);
  const row = await take(id);
  if (row.tellerId === actor.id) throw errors.precondition('Not their own', 'errors.countOwnTill');
  await withTransaction(async (tx) => {
    const taken = await tx.tillCountRequest.updateMany({
      where: { id, status: WAITING },
      data: {
        status: 'RETURNED',
        decidedById: actor.id,
        decidedByName: actor.name,
        decidedAt: new Date(),
        decisionNote: reason?.trim() || null,
      },
    });
    if (taken.count === 0) throw decided();
    await audit.record(
      {
        action: 'UPDATE',
        module: 'exchange',
        entityType: 'TillCountRequest',
        entityId: id,
        summaryEn: 'Returned a till count to be counted again',
        summaryAr: 'إرجاع جرد صندوق للتلر ليعدّه من جديد',
        actor,
      },
      tx,
    );
  });
  return { id };
}

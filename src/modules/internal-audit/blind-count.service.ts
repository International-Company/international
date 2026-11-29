import 'server-only';
import { prisma } from '@/core/db/prisma';
import { errors } from '@/core/errors/app-error';
import { createLogger } from '@/core/logger/logger';
import * as notifications from '@/modules/notifications/notifications.service';
import * as tills from '@/modules/treasury/till-count.service';
import { isSupervisor, SUPERVISE, type Actor } from './review.service';

const log = createLogger('internal-audit:blind');

/**
 * الجرد الأعمى — the teller counts and enters what is in the drawer, and is
 * never shown what it should hold. What it should hold is worked out by the
 * server at the moment they submit, from the same books the supervisor's
 * count uses; only then is the difference shown, to both. A surprise count is
 * asked by the supervisor at any hour and stays on the teller's screen until
 * it is done; the teller may also count on their own at the end of their day.
 *
 * Nothing moves: it is a check, not the count that settles the drawer.
 */

export interface CountLine {
  currency: string;
  counted: string;
  expected: string;
  difference: string;
}

const nameOf = (user: { fullNameAr: string | null; fullNameEn: string | null } | null | undefined) =>
  user?.fullNameAr?.trim() || user?.fullNameEn?.trim() || '—';

/** The supervisor asks a teller to count, now. One open request a teller at a time. */
export async function requestCount(tellerId: string, actor: Actor) {
  if (!isSupervisor(actor)) throw errors.forbidden('treasury.supervise');
  if (tellerId === actor.id) throw errors.conflict('A supervisor does not ask themselves', 'internalAudit.err.self');
  const teller = await prisma.user.findUnique({ where: { id: tellerId }, select: { id: true, status: true } });
  if (!teller || teller.status !== 'ACTIVE') throw errors.notFound('User', tellerId);
  const open = await prisma.blindCount.findFirst({ where: { tellerId, status: 'REQUESTED' }, select: { id: true } });
  if (open) throw errors.conflict('This teller already has a count to do', 'internalAudit.err.countOpen');
  const row = await prisma.blindCount.create({
    data: { tellerId, kind: 'SURPRISE', status: 'REQUESTED', requestedById: actor.id },
  });
  await notifications
    .notify(
      {
        severity: 'WARNING',
        eventKey: 'audit.surpriseCount',
        module: 'audit',
        titleEn: 'Surprise count: count your drawer now',
        titleAr: 'جرد مفاجئ: اعدد صندوقك الآن',
        bodyEn: `${actor.name} asked you to count your drawer.`,
        bodyAr: `طلب ${actor.name} جرد صندوقك الآن.`,
        entityType: 'BlindCount',
        entityId: row.id,
      },
      { userIds: [tellerId] },
    )
    .catch(() => undefined);
  return { id: row.id };
}

/** The teller starts a count of their own, at the end of their day. */
export async function startOwn(actor: Actor) {
  const open = await prisma.blindCount.findFirst({ where: { tellerId: actor.id, status: 'REQUESTED' }, select: { id: true } });
  if (open) return { id: open.id };
  const row = await prisma.blindCount.create({ data: { tellerId: actor.id, kind: 'ROUTINE', status: 'REQUESTED' } });
  return { id: row.id };
}

/** What waits for this teller: the count to do now, and the currencies to count. */
export async function mine(actor: Actor) {
  const open = await prisma.blindCount.findFirst({
    where: { tellerId: actor.id, status: 'REQUESTED' },
    orderBy: { requestedAt: 'desc' },
  });
  if (!open) return { open: null };
  const [by, currencies] = await Promise.all([
    open.requestedById
      ? prisma.user.findUnique({ where: { id: open.requestedById }, select: { fullNameAr: true, fullNameEn: true } })
      : null,
    prisma.currency.findMany({
      where: { isActive: true, kind: { not: 'CRYPTO' } },
      orderBy: { sortOrder: 'asc' },
      select: { code: true, nameAr: true, nameEn: true, decimals: true },
    }),
  ]);
  return {
    open: {
      id: open.id,
      kind: open.kind,
      requestedAt: open.requestedAt.toISOString(),
      requestedBy: open.requestedById ? nameOf(by) : null,
    },
    currencies,
  };
}

/** The teller's figures, in. The expected ones are fixed now, and the difference shown. */
export async function submit(id: string, counted: { currency: string; amount: string }[], note: string | null, actor: Actor) {
  const row = await prisma.blindCount.findUnique({ where: { id } });
  if (!row) throw errors.notFound('BlindCount', id);
  if (row.tellerId !== actor.id) throw errors.forbidden('audit.count');
  if (row.status !== 'REQUESTED') throw errors.conflict('This count is already in', 'internalAudit.err.countDone');

  // The books as the supervisor's count reads them, taken by the server alone.
  const books = await tills.preview(actor.id, { id: actor.id, name: actor.name, permissions: ['treasury.handover.manage'] });
  const given = new Map<string, bigint>();
  for (const entry of counted) {
    const amount = BigInt(entry.amount || '0');
    if (amount < 0n) throw errors.validation([{ path: 'counted', message: 'Counted cannot be negative' }]);
    given.set(entry.currency, (given.get(entry.currency) ?? 0n) + amount);
  }
  const currencies = new Set([...given.keys(), ...books.lines.map((line) => line.currency)]);
  const lines: CountLine[] = [...currencies]
    .map((currency) => {
      const expected = books.lines.find((line) => line.currency === currency)?.expected ?? 0n;
      const have = given.get(currency) ?? 0n;
      return { currency, counted: have.toString(), expected: expected.toString(), difference: (expected - have).toString() };
    })
    .filter((line) => line.counted !== '0' || line.expected !== '0');
  const hasDifference = lines.some((line) => line.difference !== '0');

  await prisma.blindCount.update({
    where: { id },
    data: {
      status: 'SUBMITTED',
      submittedAt: new Date(),
      lines: JSON.stringify(lines),
      hasDifference,
      tellerNote: note?.trim() || null,
    },
  });

  // A difference is told at once, to the supervisor who asked and to whoever supervises.
  const short = lines.filter((line) => BigInt(line.difference) > 0n);
  const words = lines
    .filter((line) => line.difference !== '0')
    .map((line) => {
      const value = BigInt(line.difference);
      const figure = (Number(value < 0n ? -value : value) / 1e8).toLocaleString('en-US', { maximumFractionDigits: 2 });
      return `${line.currency}: ${value > 0n ? 'عجز' : 'زيادة'} ${figure}`;
    })
    .join('، ');
  const input = {
    severity: (short.length ? 'CRITICAL' : hasDifference ? 'WARNING' : 'INFO') as 'CRITICAL' | 'WARNING' | 'INFO',
    eventKey: 'audit.blindCount',
    module: 'audit',
    titleEn: hasDifference ? 'A blind count shows a difference' : 'A blind count matched',
    titleAr: hasDifference ? `فرق في الجرد الأعمى — ${actor.name}` : `جرد أعمى مطابق — ${actor.name}`,
    bodyEn: hasDifference ? words : 'Counted exactly as the books say.',
    bodyAr: hasDifference ? words : 'الصندوق مطابق للحساب تماماً.',
    entityType: 'BlindCount',
    entityId: id,
    link: '/treasury/audit?tab=counts',
  };
  for (const permission of SUPERVISE) {
    await notifications.notify(input, { permission }).catch(() => undefined);
  }
  if (short.length) {
    void import('@/modules/bank/alerts.service')
      .then(({ alertManager }) =>
        alertManager({
          key: `blind:${id}`,
          titleAr: 'عجز في جرد أعمى',
          bodyAr: `${actor.name}: ${words}`,
          link: '/treasury/audit?tab=counts',
        }),
      )
      .catch(() => undefined);
  }
  log.info('A blind count was submitted', { id, hasDifference });
  return { lines, hasDifference };
}

/** The supervisor's list: open requests, and counts in, the latest first. */
export async function list(actor: Actor, days = 14) {
  if (!isSupervisor(actor)) throw errors.forbidden('treasury.supervise');
  const rows = await prisma.blindCount.findMany({
    where: { requestedAt: { gte: new Date(Date.now() - days * 86_400_000) }, status: { not: 'CANCELLED' } },
    orderBy: { requestedAt: 'desc' },
    take: 200,
  });
  const ids = [...new Set(rows.flatMap((row) => [row.tellerId, row.requestedById, row.decidedById].filter((value): value is string => Boolean(value))))];
  const people = new Map(
    (await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullNameAr: true, fullNameEn: true } })).map((person) => [
      person.id,
      nameOf(person),
    ]),
  );
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    status: row.status,
    teller: { id: row.tellerId, name: people.get(row.tellerId) ?? '—' },
    requestedBy: row.requestedById ? (people.get(row.requestedById) ?? '—') : null,
    requestedAt: row.requestedAt.toISOString(),
    submittedAt: row.submittedAt?.toISOString() ?? null,
    minutesToSubmit: row.submittedAt ? Math.round((row.submittedAt.getTime() - row.requestedAt.getTime()) / 60_000) : null,
    lines: row.lines ? (JSON.parse(row.lines) as CountLine[]) : [],
    hasDifference: row.hasDifference,
    tellerNote: row.tellerNote,
    decidedBy: row.decidedById ? (people.get(row.decidedById) ?? '—') : null,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    decisionNote: row.decisionNote,
  }));
}

/** The supervisor accepts a count in, with what they make of it; or calls off one not yet done. */
export async function decide(id: string, action: 'ACCEPT' | 'CANCEL', note: string | null, actor: Actor) {
  if (!isSupervisor(actor)) throw errors.forbidden('treasury.supervise');
  const row = await prisma.blindCount.findUnique({ where: { id } });
  if (!row) throw errors.notFound('BlindCount', id);
  if (row.tellerId === actor.id) throw errors.conflict('Not your own count', 'internalAudit.err.self');
  if (action === 'CANCEL' && row.status !== 'REQUESTED') throw errors.conflict('Only a count not yet done is called off', 'internalAudit.err.countDone');
  if (action === 'ACCEPT' && row.status !== 'SUBMITTED') throw errors.conflict('Nothing in to accept yet', 'internalAudit.err.countNotIn');
  await prisma.blindCount.update({
    where: { id },
    data: {
      status: action === 'ACCEPT' ? 'ACCEPTED' : 'CANCELLED',
      decidedById: actor.id,
      decidedAt: new Date(),
      decisionNote: note?.trim() || null,
    },
  });
  return { id };
}

/** The tellers a supervisor may ask to count: anyone who records deals, but themselves. */
export async function tellers(actor: Actor) {
  if (!isSupervisor(actor)) throw errors.forbidden('treasury.supervise');
  const keys = ['exchange.machine.use', 'exchange.transaction.create'];
  const people = await prisma.user.findMany({
    where: {
      status: 'ACTIVE',
      id: { not: actor.id },
      OR: [
        { roles: { some: { role: { permissions: { some: { permission: { key: { in: keys } } } } } } } },
        { permissions: { some: { permission: { key: { in: keys } }, effect: 'ALLOW' } } },
      ],
    },
    select: { id: true, fullNameAr: true, fullNameEn: true },
    orderBy: { fullNameAr: 'asc' },
  });
  const open = await prisma.blindCount.findMany({
    where: { tellerId: { in: people.map((person) => person.id) }, status: 'REQUESTED' },
    select: { tellerId: true },
  });
  const waiting = new Set(open.map((row) => row.tellerId));
  return people.map((person) => ({ id: person.id, name: nameOf(person), waiting: waiting.has(person.id) }));
}
